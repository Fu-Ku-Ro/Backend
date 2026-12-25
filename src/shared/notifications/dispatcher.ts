import { and, eq, inArray } from 'drizzle-orm';
import { getFirebaseMessaging } from '../../config/firebase';
import { AppDb, DbExecutor, fcmTokens, notificationRecipients, notifications, spaceMemberships, users } from '../../db';
import { logger } from '../logging/logger';

export interface SpaceNotificationInput {
  spaceId: string;
  eventType: string;
  priority?: 'low' | 'medium' | 'high' | 'urgent';
  title: string;
  message: string;
  relatedEntityType?: string;
  relatedEntityId?: string;
  metadata?: Record<string, unknown>;
}

export interface PersistedSpaceNotification {
  notificationId: string;
  recipientUserIds: string[];
  title: string;
  message: string;
  eventType: string;
}

const FCM_TIMEOUT_MS = 2500;
const FCM_MAX_MULTICAST_BATCH = 500;
const INVALID_TOKEN_ERROR_CODES = new Set([
  'messaging/registration-token-not-registered',
  'messaging/invalid-registration-token'
]);

function isNotificationTypeEnabled(
  eventType: string,
  prefs: { budgetWarnings?: boolean; debtReminders?: boolean; push?: boolean } | null | undefined
): boolean {
  if (!prefs) return true;
  if (eventType === 'BUDGET_WARNING_80') {
    return prefs.budgetWarnings !== false;
  }
  if (eventType === 'DEBT_DUE_REMINDER') {
    return prefs.debtReminders !== false;
  }
  return true;
}

/**
 * Persists an in-app notification broadcast to eligible active/suspended space members inside tx,
 * respecting user active status and notification preference flags.
 */
export async function insertSpaceNotificationInTx(
  tx: DbExecutor,
  input: SpaceNotificationInput
): Promise<PersistedSpaceNotification | null> {
  const members = await tx
    .select({
      userId: spaceMemberships.userId,
      notificationPreferences: users.notificationPreferences
    })
    .from(spaceMemberships)
    .innerJoin(users, eq(spaceMemberships.userId, users.id))
    .where(
      and(
        eq(spaceMemberships.spaceId, input.spaceId),
        inArray(spaceMemberships.status, ['active', 'suspended']),
        eq(users.isActive, true)
      )
    );

  const recipientUserIds = members
    .filter((m) => isNotificationTypeEnabled(input.eventType, m.notificationPreferences))
    .map((m) => m.userId);

  if (recipientUserIds.length === 0) {
    return null;
  }

  const [created] = await tx
    .insert(notifications)
    .values({
      spaceId: input.spaceId,
      eventType: input.eventType,
      priority: input.priority ?? 'medium',
      title: input.title,
      message: input.message,
      relatedEntityType: input.relatedEntityType ?? null,
      relatedEntityId: input.relatedEntityId ?? null,
      metadata: input.metadata ?? {}
    })
    .returning({ id: notifications.id });

  await tx.insert(notificationRecipients).values(
    recipientUserIds.map((userId) => ({
      notificationId: created.id,
      userId
    }))
  );

  return {
    notificationId: created.id,
    recipientUserIds,
    title: input.title,
    message: input.message,
    eventType: input.eventType
  };
}

/**
 * Canonical helper emitting the once-per-month >= 80% budget warning notification inside tx.
 */
export async function insertBudgetWarningNotificationInTx(
  tx: DbExecutor,
  params: {
    spaceId: string;
    categoryId: string;
    categoryName: string;
    yearMonth: string;
    spentAmount: number;
    allocatedAmount: number;
  }
): Promise<PersistedSpaceNotification | null> {
  const usagePct = params.allocatedAmount > 0 ? Math.round((params.spentAmount / params.allocatedAmount) * 100) : 100;

  return insertSpaceNotificationInTx(tx, {
    spaceId: params.spaceId,
    eventType: 'BUDGET_WARNING_80',
    priority: 'high',
    title: `Budget Alert: ${params.categoryName}`,
    message: `${params.categoryName} spending has reached ${usagePct}% of its ${params.yearMonth} budget.`,
    relatedEntityType: 'category',
    relatedEntityId: params.categoryId,
    metadata: {
      categoryId: params.categoryId,
      categoryName: params.categoryName,
      yearMonth: params.yearMonth,
      spentAmount: params.spentAmount,
      allocatedAmount: params.allocatedAmount,
      usagePct
    }
  });
}

/**
 * Sends FCM multicast post-commit with a bounded timeout, respecting push opt-out and pruning invalid tokens.
 * Never throws or rolls back committed financial transactions (ADR-0005).
 */
export async function dispatchFcmBestEffort(db: AppDb, payload: PersistedSpaceNotification | null): Promise<void> {
  if (!payload || payload.recipientUserIds.length === 0) {
    return;
  }

  let timeoutHandle: NodeJS.Timeout | undefined;
  try {
    const messaging = getFirebaseMessaging();
    if (!messaging) {
      return;
    }

    const tokenRows = await db
      .select({
        userId: fcmTokens.userId,
        token: fcmTokens.token,
        notificationPreferences: users.notificationPreferences
      })
      .from(fcmTokens)
      .innerJoin(users, eq(fcmTokens.userId, users.id))
      .where(and(inArray(fcmTokens.userId, payload.recipientUserIds), eq(users.isActive, true)));

    const eligibleRows = tokenRows.filter(
      (row) =>
        row.notificationPreferences?.push !== false &&
        isNotificationTypeEnabled(payload.eventType, row.notificationPreferences)
    );

    if (eligibleRows.length === 0) {
      return;
    }

    const invalidTokens: string[] = [];
    const deliveredUserIds = new Set<string>();

    for (let start = 0; start < eligibleRows.length; start += FCM_MAX_MULTICAST_BATCH) {
      const chunk = eligibleRows.slice(start, start + FCM_MAX_MULTICAST_BATCH);
      const chunkTokens = chunk.map((row) => row.token);

      const sendPromise = messaging.sendEachForMulticast({
        tokens: chunkTokens,
        notification: { title: payload.title, body: payload.message },
        data: {
          notificationId: payload.notificationId,
          eventType: payload.eventType
        }
      });
      void sendPromise.catch(() => undefined);

      const timeoutPromise = new Promise<never>((_, reject) => {
        timeoutHandle = setTimeout(() => reject(new Error('FCM dispatch timeout')), FCM_TIMEOUT_MS);
      });

      const response = await Promise.race([sendPromise, timeoutPromise]);
      if (timeoutHandle) {
        clearTimeout(timeoutHandle);
        timeoutHandle = undefined;
      }

      response.responses.forEach((item, index) => {
        if (item.success) {
          deliveredUserIds.add(chunk[index].userId);
        } else if (item.error && INVALID_TOKEN_ERROR_CODES.has(item.error.code)) {
          invalidTokens.push(chunkTokens[index]);
        }
      });
    }

    if (invalidTokens.length > 0) {
      await db.delete(fcmTokens).where(inArray(fcmTokens.token, invalidTokens));
    }

    if (deliveredUserIds.size > 0) {
      await db
        .update(notificationRecipients)
        .set({ fcmDispatchedAt: new Date() })
        .where(
          and(
            eq(notificationRecipients.notificationId, payload.notificationId),
            inArray(notificationRecipients.userId, [...deliveredUserIds])
          )
        );
    }
  } catch (err) {
    logger.warn(
      {
        notificationId: payload.notificationId,
        err: err instanceof Error ? err.message : 'FCM failure'
      },
      'fcm_dispatch_best_effort_failed'
    );
  } finally {
    if (timeoutHandle) {
      clearTimeout(timeoutHandle);
    }
  }
}

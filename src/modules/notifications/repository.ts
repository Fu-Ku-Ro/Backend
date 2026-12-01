import { and, count, desc, eq, inArray } from 'drizzle-orm';
import { DbExecutor, notificationRecipients, notifications } from '../../db';
import { ListNotificationsQuery } from './schema';

export class NotificationsRepository {
  async listNotificationsPaginated(db: DbExecutor, spaceId: string, userId: string, query: ListNotificationsQuery) {
    const baseConditions = [eq(notifications.spaceId, spaceId), eq(notificationRecipients.userId, userId)];
    const filteredConditions = [...baseConditions];
    if (query.isRead !== undefined) {
      filteredConditions.push(eq(notificationRecipients.isRead, query.isRead));
    }

    const offset = (query.page - 1) * query.limit;

    const [rows, totalRows, unreadRows] = await Promise.all([
      db
        .select({
          notificationId: notifications.id,
          eventType: notifications.eventType,
          priority: notifications.priority,
          title: notifications.title,
          message: notifications.message,
          relatedEntityType: notifications.relatedEntityType,
          relatedEntityId: notifications.relatedEntityId,
          metadata: notifications.metadata,
          createdAt: notifications.createdAt,
          isRead: notificationRecipients.isRead,
          readAt: notificationRecipients.readAt
        })
        .from(notificationRecipients)
        .innerJoin(notifications, eq(notificationRecipients.notificationId, notifications.id))
        .where(and(...filteredConditions))
        .orderBy(desc(notifications.createdAt), desc(notifications.id))
        .limit(query.limit)
        .offset(offset),
      db
        .select({ total: count() })
        .from(notificationRecipients)
        .innerJoin(notifications, eq(notificationRecipients.notificationId, notifications.id))
        .where(and(...filteredConditions)),
      db
        .select({ total: count() })
        .from(notificationRecipients)
        .innerJoin(notifications, eq(notificationRecipients.notificationId, notifications.id))
        .where(and(...baseConditions, eq(notificationRecipients.isRead, false)))
    ]);

    return {
      items: rows,
      totalItems: Number(totalRows[0]?.total ?? 0),
      unreadCount: Number(unreadRows[0]?.total ?? 0)
    };
  }

  async markSingleRead(db: DbExecutor, spaceId: string, userId: string, notificationId: string, now: Date) {
    const [target] = await db
      .select({
        notificationId: notificationRecipients.notificationId,
        isRead: notificationRecipients.isRead,
        readAt: notificationRecipients.readAt
      })
      .from(notificationRecipients)
      .innerJoin(notifications, eq(notificationRecipients.notificationId, notifications.id))
      .where(
        and(
          eq(notifications.spaceId, spaceId),
          eq(notificationRecipients.userId, userId),
          eq(notificationRecipients.notificationId, notificationId)
        )
      )
      .limit(1);

    if (!target) {
      return null;
    }

    if (target.isRead && target.readAt) {
      return {
        notificationId: target.notificationId,
        isRead: true as const,
        readAt: target.readAt
      };
    }

    const [updated] = await db
      .update(notificationRecipients)
      .set({
        isRead: true,
        readAt: now
      })
      .where(and(eq(notificationRecipients.notificationId, notificationId), eq(notificationRecipients.userId, userId)))
      .returning({
        notificationId: notificationRecipients.notificationId,
        isRead: notificationRecipients.isRead,
        readAt: notificationRecipients.readAt
      });

    return {
      notificationId: updated.notificationId,
      isRead: true as const,
      readAt: updated.readAt ?? now
    };
  }

  async markAllRead(db: DbExecutor, spaceId: string, userId: string, now: Date): Promise<number> {
    const spaceNotificationsSubquery = db
      .select({ id: notifications.id })
      .from(notifications)
      .where(eq(notifications.spaceId, spaceId));

    const updated = await db
      .update(notificationRecipients)
      .set({
        isRead: true,
        readAt: now
      })
      .where(
        and(
          eq(notificationRecipients.userId, userId),
          eq(notificationRecipients.isRead, false),
          inArray(notificationRecipients.notificationId, spaceNotificationsSubquery)
        )
      )
      .returning({ notificationId: notificationRecipients.notificationId });

    return updated.length;
  }
}

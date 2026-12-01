import { getDb } from '../../config/db';
import { AppDb } from '../../db';
import { AppError } from '../../shared/errors/appError';
import { ErrorCodes } from '../../shared/errors/errorCodes';
import { buildPaginationMeta, PaginationMeta } from '../../shared/http/response';
import { AuthUser, SpaceContext } from '../../shared/types/express';
import { NotificationsRepository } from './repository';
import { ListNotificationsQuery } from './schema';

export interface NotificationItemDto {
  notificationId: string;
  eventType: string;
  priority: string;
  title: string;
  message: string;
  relatedEntityType: string | null;
  relatedEntityId: string | null;
  metadata: Record<string, unknown>;
  isRead: boolean;
  readAt: string | null;
  createdAt: string;
}

export class NotificationsService {
  constructor(
    private readonly repo: NotificationsRepository = new NotificationsRepository(),
    private readonly dbProvider: () => Promise<AppDb> = getDb
  ) {}

  async listNotifications(
    spaceContext: SpaceContext,
    actor: AuthUser,
    query: ListNotificationsQuery
  ): Promise<{ items: NotificationItemDto[]; meta: { pagination: PaginationMeta; unreadCount: number } }> {
    const db = await this.dbProvider();
    const { items, totalItems, unreadCount } = await this.repo.listNotificationsPaginated(
      db,
      spaceContext.spaceId,
      actor.id,
      query
    );

    return {
      items: items.map((row) => ({
        notificationId: row.notificationId,
        eventType: row.eventType,
        priority: row.priority,
        title: row.title,
        message: row.message,
        relatedEntityType: row.relatedEntityType,
        relatedEntityId: row.relatedEntityId,
        metadata: row.metadata,
        isRead: row.isRead,
        readAt: row.readAt ? row.readAt.toISOString() : null,
        createdAt: row.createdAt.toISOString()
      })),
      meta: {
        pagination: buildPaginationMeta(query.page, query.limit, totalItems),
        unreadCount
      }
    };
  }

  async markRead(
    spaceContext: SpaceContext,
    actor: AuthUser,
    notificationId: string
  ): Promise<{ notificationId: string; isRead: true; readAt: string }> {
    const db = await this.dbProvider();
    const updated = await this.repo.markSingleRead(db, spaceContext.spaceId, actor.id, notificationId, new Date());
    if (!updated) {
      throw new AppError(ErrorCodes.RESOURCE_NOT_FOUND, 404, 'Notification not found');
    }

    return {
      notificationId: updated.notificationId,
      isRead: true,
      readAt: updated.readAt.toISOString()
    };
  }

  async markAllRead(spaceContext: SpaceContext, actor: AuthUser): Promise<{ markedReadCount: number }> {
    const db = await this.dbProvider();
    const markedReadCount = await this.repo.markAllRead(db, spaceContext.spaceId, actor.id, new Date());
    return { markedReadCount };
  }
}

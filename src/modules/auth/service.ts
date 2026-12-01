import { getDb } from '../../config/db';
import { AppDb } from '../../db';
import { AppError } from '../../shared/errors/appError';
import { ErrorCodes } from '../../shared/errors/errorCodes';
import { generatePersonalApiKey } from '../../shared/security/tokens';
import { AuthUser } from '../../shared/types/express';
import { AuthRepository } from './repository';
import { CreateApiKeyBody, DeleteFcmTokenBody, RegisterFcmTokenBody, UpdateMeBody } from './schema';

function oauthDefaults(authUser: AuthUser): { displayName: string | null; photoUrl: string | null } {
  return {
    displayName: authUser.displayName ?? null,
    photoUrl: authUser.photoUrl ?? null
  };
}

export class AuthService {
  constructor(
    private readonly repo: AuthRepository = new AuthRepository(),
    private readonly dbProvider: () => Promise<AppDb> = getDb
  ) {}

  async getMe(authUser: AuthUser) {
    const db = await this.dbProvider();
    const profile = await this.repo.upsertUserOnAccess(db, authUser.id, authUser.email, oauthDefaults(authUser));
    const spaceMembership = await this.repo.findSpaceMembershipSummary(db, authUser.id);
    return {
      ...profile,
      spaceMembership
    };
  }

  async updateMe(authUser: AuthUser, input: UpdateMeBody) {
    const db = await this.dbProvider();
    const current = await this.repo.upsertUserOnAccess(db, authUser.id, authUser.email, oauthDefaults(authUser));

    const patch: Parameters<AuthRepository['updateUserProfile']>[2] = {};
    if (input.displayName !== undefined) {
      patch.displayName = input.displayName;
    }
    if (input.photoUrl !== undefined) {
      patch.photoUrl = input.photoUrl;
    }
    if (input.notificationPreferences !== undefined) {
      patch.notificationPreferences = {
        ...current.notificationPreferences,
        ...input.notificationPreferences
      };
    }

    const updated = await this.repo.updateUserProfile(db, authUser.id, patch);
    const spaceMembership = await this.repo.findSpaceMembershipSummary(db, authUser.id);
    return {
      ...updated,
      spaceMembership
    };
  }

  async registerFcmToken(authUser: AuthUser, input: RegisterFcmTokenBody) {
    const db = await this.dbProvider();
    await this.repo.upsertUserOnAccess(db, authUser.id, authUser.email, oauthDefaults(authUser));
    await this.repo.upsertFcmToken(db, authUser.id, input.token, input.deviceType);
    return { registered: true, deviceType: input.deviceType };
  }

  async unregisterFcmToken(authUser: AuthUser, input: DeleteFcmTokenBody) {
    const db = await this.dbProvider();
    await this.repo.deleteFcmToken(db, authUser.id, input.token);
    return { deleted: true };
  }

  async listApiKeys(authUser: AuthUser) {
    const db = await this.dbProvider();
    await this.repo.upsertUserOnAccess(db, authUser.id, authUser.email, oauthDefaults(authUser));
    const keys = await this.repo.listApiKeys(db, authUser.id);
    return keys.map((key) => ({
      id: key.id,
      name: key.name,
      keyPrefix: key.keyPrefix,
      scopes: key.scopes,
      lastUsedAt: key.lastUsedAt ? key.lastUsedAt.toISOString() : null,
      revokedAt: key.revokedAt ? key.revokedAt.toISOString() : null,
      createdAt: key.createdAt.toISOString()
    }));
  }

  async createApiKey(authUser: AuthUser, input: CreateApiKeyBody) {
    const db = await this.dbProvider();
    await this.repo.upsertUserOnAccess(db, authUser.id, authUser.email, oauthDefaults(authUser));
    const generated = generatePersonalApiKey();
    const created = await this.repo.createApiKey(db, {
      userId: authUser.id,
      name: input.name,
      keyHash: generated.keyHash,
      keyPrefix: generated.keyPrefix
    });
    return {
      id: created.id,
      name: created.name,
      apiKey: generated.apiKey,
      keyPrefix: created.keyPrefix,
      scopes: created.scopes,
      createdAt: created.createdAt.toISOString()
    };
  }

  async revokeApiKey(authUser: AuthUser, keyId: string) {
    const db = await this.dbProvider();
    const revoked = await this.repo.revokeApiKey(db, authUser.id, keyId);
    if (!revoked) {
      throw new AppError(ErrorCodes.RESOURCE_NOT_FOUND, 404, 'API key not found');
    }
    return { deleted: true, id: keyId };
  }
}

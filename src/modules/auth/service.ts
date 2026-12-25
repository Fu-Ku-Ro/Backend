import { getDb } from '../../config/db';
import { AppDb } from '../../db';
import { AppError } from '../../shared/errors/appError';
import { ErrorCodes } from '../../shared/errors/errorCodes';
import { generatePersonalApiKey } from '../../shared/security/tokens';
import { AuthUser } from '../../shared/types/express';
import { AuthRepository, UserProfileRow } from './repository';
import { CreateApiKeyBody, DeleteFcmTokenBody, RegisterFcmTokenBody, UpdateMeBody } from './schema';

const MAX_FCM_TOKENS_PER_USER = 20;
const MAX_ACTIVE_API_KEYS_PER_USER = 20;

function oauthDefaults(authUser: AuthUser): { displayName: string | null; photoUrl: string | null } {
  return {
    displayName: authUser.displayName ?? null,
    photoUrl: authUser.photoUrl ?? null
  };
}

function assertAccountActive(profile: UserProfileRow): void {
  if (!profile.isActive) {
    throw new AppError(ErrorCodes.FORBIDDEN, 403, 'User account is deactivated');
  }
}

function toPublicProfile(profile: UserProfileRow) {
  return {
    id: profile.id,
    email: profile.email,
    displayName: profile.displayName,
    photoUrl: profile.photoUrl,
    planTier: profile.planTier,
    notificationPreferences: profile.notificationPreferences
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
    assertAccountActive(profile);
    const spaceMembership = await this.repo.findSpaceMembershipSummary(db, authUser.id);
    return {
      ...toPublicProfile(profile),
      spaceMembership
    };
  }

  async updateMe(authUser: AuthUser, input: UpdateMeBody) {
    const db = await this.dbProvider();
    const initial = await this.repo.upsertUserOnAccess(db, authUser.id, authUser.email, oauthDefaults(authUser));
    assertAccountActive(initial);

    const updated = await db.transaction(async (tx) => {
      await this.repo.lockUserRow(tx, authUser.id);
      const current = await this.repo.upsertUserOnAccess(tx, authUser.id, authUser.email, oauthDefaults(authUser));
      assertAccountActive(current);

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

      return this.repo.updateUserProfile(tx, authUser.id, patch);
    });

    const spaceMembership = await this.repo.findSpaceMembershipSummary(db, authUser.id);
    return {
      ...toPublicProfile(updated),
      spaceMembership
    };
  }

  async registerFcmToken(authUser: AuthUser, input: RegisterFcmTokenBody) {
    const db = await this.dbProvider();
    const profile = await this.repo.upsertUserOnAccess(db, authUser.id, authUser.email, oauthDefaults(authUser));
    assertAccountActive(profile);

    await db.transaction(async (tx) => {
      await this.repo.lockUserRow(tx, authUser.id);
      const existingOwner = await this.repo.findFcmTokenOwner(tx, input.token);
      if (existingOwner !== authUser.id) {
        const currentCount = await this.repo.countFcmTokensByUser(tx, authUser.id);
        if (currentCount >= MAX_FCM_TOKENS_PER_USER) {
          throw new AppError(
            ErrorCodes.TIER_LIMIT_EXCEEDED,
            422,
            `Maximum registered devices (${MAX_FCM_TOKENS_PER_USER}) reached`
          );
        }
      }
      await this.repo.upsertFcmToken(tx, authUser.id, input.token, input.deviceType);
    });

    return { registered: true, deviceType: input.deviceType };
  }

  async unregisterFcmToken(authUser: AuthUser, input: DeleteFcmTokenBody) {
    const db = await this.dbProvider();
    await this.repo.deleteFcmToken(db, authUser.id, input.token);
    return { deleted: true };
  }

  async listApiKeys(authUser: AuthUser) {
    const db = await this.dbProvider();
    const profile = await this.repo.upsertUserOnAccess(db, authUser.id, authUser.email, oauthDefaults(authUser));
    assertAccountActive(profile);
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
    const profile = await this.repo.upsertUserOnAccess(db, authUser.id, authUser.email, oauthDefaults(authUser));
    assertAccountActive(profile);
    const generated = generatePersonalApiKey();

    const created = await db.transaction(async (tx) => {
      await this.repo.lockUserRow(tx, authUser.id);
      const activeCount = await this.repo.countActiveApiKeysByUser(tx, authUser.id);
      if (activeCount >= MAX_ACTIVE_API_KEYS_PER_USER) {
        throw new AppError(
          ErrorCodes.TIER_LIMIT_EXCEEDED,
          422,
          `Maximum active API keys limit (${MAX_ACTIVE_API_KEYS_PER_USER}) reached`
        );
      }
      return this.repo.createApiKey(tx, {
        userId: authUser.id,
        name: input.name,
        keyHash: generated.keyHash,
        keyPrefix: generated.keyPrefix
      });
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

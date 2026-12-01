import { describe, expect, it } from 'vitest';
import {
  computeAdditionalWalletStatusesForTier,
  computeMemberStatusesForTier
} from '../../src/shared/domain/tierEnforcement';
import {
  generateInviteCode,
  generatePersonalApiKey,
  hashSecret,
  normalizeInviteCode
} from '../../src/shared/security/tokens';

describe('INV-13 tier enforcement and security token helpers', () => {
  it('keeps Owner active first and suspends newest excess members on downgrade or cross-tier transfer', () => {
    const members = [
      { id: 'old-owner', role: 'owner' as const, joinedAt: new Date('2026-01-01T00:00:00Z') },
      { id: 'm-early', role: 'member' as const, joinedAt: new Date('2026-02-01T00:00:00Z') },
      { id: 'm-late', role: 'member' as const, joinedAt: new Date('2026-03-01T00:00:00Z') }
    ];

    // Pro (maxMembers = 3) -> Free (maxMembers = 1) keeping original owner
    expect(computeMemberStatusesForTier(members, 'old-owner', 1)).toEqual([
      { id: 'old-owner', role: 'owner', status: 'active' },
      { id: 'm-early', role: 'member', status: 'suspended' },
      { id: 'm-late', role: 'member', status: 'suspended' }
    ]);

    // Cross-tier ownership transfer: m-late (on Free tier, maxMembers = 1) becomes Owner
    expect(computeMemberStatusesForTier(members, 'm-late', 1)).toEqual([
      { id: 'm-late', role: 'owner', status: 'active' },
      { id: 'old-owner', role: 'member', status: 'suspended' },
      { id: 'm-early', role: 'member', status: 'suspended' }
    ]);

    // Pro (maxMembers = 3) keeps all 3 active; upgrading/2 slots keeps earliest member active
    expect(computeMemberStatusesForTier(members, 'm-late', 2)).toEqual([
      { id: 'm-late', role: 'owner', status: 'active' },
      { id: 'old-owner', role: 'member', status: 'active' },
      { id: 'm-early', role: 'member', status: 'suspended' }
    ]);
  });

  it('keeps default wallets active and blocks newest additional wallets exceeding tier quota without touching archived', () => {
    const wallets = [
      {
        id: 'def-cash',
        isDefault: true,
        status: 'active' as const,
        createdAt: new Date('2026-01-01T00:00:00Z')
      },
      {
        id: 'add-archived',
        isDefault: false,
        status: 'archived' as const,
        createdAt: new Date('2026-01-02T00:00:00Z')
      },
      {
        id: 'add-1',
        isDefault: false,
        status: 'active' as const,
        createdAt: new Date('2026-01-03T00:00:00Z')
      },
      {
        id: 'add-2',
        isDefault: false,
        status: 'active' as const,
        createdAt: new Date('2026-01-04T00:00:00Z')
      }
    ];

    expect(computeAdditionalWalletStatusesForTier(wallets, 1)).toEqual([
      { id: 'def-cash', status: 'active' },
      { id: 'add-archived', status: 'archived' },
      { id: 'add-1', status: 'active' },
      { id: 'add-2', status: 'blocked' }
    ]);

    expect(computeAdditionalWalletStatusesForTier(wallets, null)).toEqual([
      { id: 'def-cash', status: 'active' },
      { id: 'add-archived', status: 'archived' },
      { id: 'add-1', status: 'active' },
      { id: 'add-2', status: 'active' }
    ]);
  });

  it('generates and hashes Invite Codes and Personal API Keys deterministically', () => {
    const invite = generateInviteCode();
    expect(invite.code).toMatch(/^FKR-[A-Z2-9]{4}-[A-Z2-9]{4}$/);
    expect(invite.codePrefix).toBe(invite.code.slice(0, 8));
    expect(invite.codeHash).toBe(hashSecret(normalizeInviteCode(` ${invite.code.toLowerCase()} `)));

    const apiKey = generatePersonalApiKey();
    expect(apiKey.apiKey).toMatch(/^fkr_live_[a-f0-9]{48}$/);
    expect(apiKey.keyPrefix).toBe(apiKey.apiKey.slice(0, 12));
    expect(apiKey.keyHash).toBe(hashSecret(apiKey.apiKey));
  });
});

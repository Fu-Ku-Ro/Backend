export interface MemberTierInput {
  id: string;
  role: 'owner' | 'member';
  joinedAt: Date;
}

export interface MemberTierResult {
  id: string;
  role: 'owner' | 'member';
  status: 'active' | 'suspended';
}

export interface WalletTierInput {
  id: string;
  isDefault: boolean;
  status: 'active' | 'blocked' | 'archived';
  createdAt: Date;
}

export interface WalletTierResult {
  id: string;
  status: 'active' | 'blocked' | 'archived';
}

/**
 * Computes non-destructive member statuses under a target tier (INV-13).
 * The active Owner stays Active first, followed by earliest-joined members up to maxMembers - 1.
 */
export function computeMemberStatusesForTier(
  members: MemberTierInput[],
  ownerId: string,
  maxMembers: number
): MemberTierResult[] {
  const nonOwners = members
    .filter((m) => m.id !== ownerId)
    .sort((a, b) => {
      const timeDiff = a.joinedAt.getTime() - b.joinedAt.getTime();
      return timeDiff !== 0 ? timeDiff : a.id.localeCompare(b.id);
    });

  const activeNonOwnerLimit = Math.max(0, maxMembers - 1);
  const results: MemberTierResult[] = [];

  const owner = members.find((m) => m.id === ownerId);
  if (owner) {
    results.push({ id: owner.id, role: 'owner', status: 'active' });
  }

  nonOwners.forEach((member, index) => {
    results.push({
      id: member.id,
      role: 'member',
      status: index < activeNonOwnerLimit ? 'active' : 'suspended'
    });
  });

  return results;
}

/**
 * Computes non-destructive wallet statuses under an additionalWalletLimit (INV-06, INV-13).
 * Default wallets always stay Active; archived wallets remain untouched; earliest additional wallets stay Active.
 */
export function computeAdditionalWalletStatusesForTier(
  wallets: WalletTierInput[],
  additionalWalletLimit: number | null
): WalletTierResult[] {
  const additionalActiveEligible = wallets
    .filter((w) => !w.isDefault && w.status !== 'archived')
    .sort((a, b) => {
      const timeDiff = a.createdAt.getTime() - b.createdAt.getTime();
      return timeDiff !== 0 ? timeDiff : a.id.localeCompare(b.id);
    });

  const activeAdditionalIds = new Set(
    additionalWalletLimit === null
      ? additionalActiveEligible.map((w) => w.id)
      : additionalActiveEligible.slice(0, additionalWalletLimit).map((w) => w.id)
  );

  return wallets.map((wallet) => {
    if (wallet.isDefault) {
      return { id: wallet.id, status: 'active' };
    }
    if (wallet.status === 'archived') {
      return { id: wallet.id, status: 'archived' };
    }
    return {
      id: wallet.id,
      status: activeAdditionalIds.has(wallet.id) ? 'active' : 'blocked'
    };
  });
}

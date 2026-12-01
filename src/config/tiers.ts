export type PlanTier = 'free' | 'pro' | 'enterprise';

export interface TierLimitConfig {
  tierName: PlanTier;
  additionalWalletLimit: number | null;
  maxMembers: number;
}

/**
 * Default Plan Tier quotas aligned with plan_tier_configs seed in docs/05-database-design.md.
 */
export const DEFAULT_TIER_CONFIGS: Record<PlanTier, TierLimitConfig> = {
  free: { tierName: 'free', additionalWalletLimit: 1, maxMembers: 1 },
  pro: { tierName: 'pro', additionalWalletLimit: 5, maxMembers: 3 },
  enterprise: { tierName: 'enterprise', additionalWalletLimit: null, maxMembers: 10 }
};

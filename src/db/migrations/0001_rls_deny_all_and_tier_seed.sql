-- Seed configurable Plan Tiers (Free, Pro, Enterprise)
INSERT INTO "public"."plan_tier_configs" ("tier_name", "additional_wallet_limit", "max_members")
VALUES
  ('free', 1, 1),
  ('pro', 5, 3),
  ('enterprise', NULL, 10)
ON CONFLICT ("tier_name") DO NOTHING;
--> statement-breakpoint

-- Backend-Only Data Access: Enable RLS on all 32 tables with zero permissive policies (deny-all default)
ALTER TABLE "public"."plan_tier_configs" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "public"."users" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "public"."fcm_tokens" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "public"."user_api_keys" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "public"."shared_spaces" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "public"."space_memberships" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "public"."invite_codes" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "public"."invite_code_attempts" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "public"."wallets" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "public"."wallet_transfers" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "public"."wallet_balance_adjustments" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "public"."categories" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "public"."member_category_permissions" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "public"."budgeting_rules" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "public"."budgeting_rule_lines" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "public"."monthly_category_budgets" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "public"."recurring_schedules" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "public"."transactions" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "public"."transaction_budget_allocations" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "public"."recurring_execution_logs" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "public"."debt_loan_parties" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "public"."debt_loan_contracts" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "public"."debt_loan_events" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "public"."debt_loan_event_allocations" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "public"."asset_holdings" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "public"."asset_trades" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "public"."monthly_summary_snapshots" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "public"."notifications" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "public"."notification_recipients" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "public"."ai_ingestion_logs" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "public"."space_job_idempotency" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "public"."job_execution_logs" ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint

-- Revoke direct schema table/sequence privileges from Supabase client roles
REVOKE ALL ON ALL TABLES IN SCHEMA public FROM anon, authenticated;
REVOKE ALL ON ALL SEQUENCES IN SCHEMA public FROM anon, authenticated;

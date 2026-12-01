CREATE TABLE "asset_holdings" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"space_id" uuid NOT NULL,
	"rdn_wallet_id" uuid NOT NULL,
	"asset_type" text NOT NULL,
	"symbol" text NOT NULL,
	"name" text NOT NULL,
	"quantity" numeric(24, 8) DEFAULT '0' NOT NULL,
	"total_cost_basis" bigint DEFAULT 0 NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "chk_asset_holdings_type" CHECK ("asset_holdings"."asset_type" IN ('stock', 'crypto', 'gold', 'sbn', 'rdpu', 'bond')),
	CONSTRAINT "chk_asset_holdings_symbol_len" CHECK (length(trim("asset_holdings"."symbol")) BETWEEN 1 AND 50),
	CONSTRAINT "chk_asset_holdings_name_len" CHECK (length(trim("asset_holdings"."name")) BETWEEN 1 AND 120),
	CONSTRAINT "chk_asset_holdings_qty_non_neg" CHECK ("asset_holdings"."quantity" >= 0),
	CONSTRAINT "chk_asset_holdings_basis_non_neg" CHECK ("asset_holdings"."total_cost_basis" >= 0),
	CONSTRAINT "chk_asset_holdings_zero_qty_zero_basis" CHECK ("asset_holdings"."quantity" > 0 OR "asset_holdings"."total_cost_basis" = 0)
);
--> statement-breakpoint
CREATE TABLE "asset_trades" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"space_id" uuid NOT NULL,
	"holding_id" uuid NOT NULL,
	"rdn_wallet_id" uuid NOT NULL,
	"side" text NOT NULL,
	"expense_category_id" uuid,
	"quantity_delta" numeric(24, 8) NOT NULL,
	"total_amount" bigint NOT NULL,
	"cost_basis_removed" bigint,
	"occurred_date" date NOT NULL,
	"occurred_at" timestamp with time zone NOT NULL,
	"year_month" text NOT NULL,
	"note" text,
	"created_by" uuid NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "chk_asset_trades_side" CHECK ("asset_trades"."side" IN ('buy', 'sell')),
	CONSTRAINT "chk_asset_trades_qty_pos" CHECK ("asset_trades"."quantity_delta" > 0),
	CONSTRAINT "chk_asset_trades_amount_non_neg" CHECK ("asset_trades"."total_amount" >= 0),
	CONSTRAINT "chk_asset_trades_basis_non_neg" CHECK ("asset_trades"."cost_basis_removed" IS NULL OR "asset_trades"."cost_basis_removed" >= 0),
	CONSTRAINT "chk_asset_trades_year_month_fmt" CHECK ("asset_trades"."year_month" ~ '^\d{4}-(0[1-9]|1[0-2])$'),
	CONSTRAINT "chk_asset_trades_side_rules" CHECK (("asset_trades"."side" = 'buy' AND "asset_trades"."expense_category_id" IS NOT NULL AND "asset_trades"."total_amount" > 0 AND "asset_trades"."cost_basis_removed" IS NULL) OR ("asset_trades"."side" = 'sell' AND "asset_trades"."expense_category_id" IS NULL AND "asset_trades"."cost_basis_removed" IS NOT NULL))
);
--> statement-breakpoint
CREATE TABLE "budgeting_rule_lines" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"rule_id" uuid NOT NULL,
	"expense_category_id" uuid NOT NULL,
	"percentage" smallint NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "uq_budgeting_rule_lines_pair" UNIQUE("rule_id","expense_category_id"),
	CONSTRAINT "chk_budgeting_rule_lines_pct" CHECK ("budgeting_rule_lines"."percentage" BETWEEN 1 AND 100)
);
--> statement-breakpoint
CREATE TABLE "budgeting_rules" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"space_id" uuid NOT NULL,
	"income_category_id" uuid NOT NULL,
	"status" text NOT NULL,
	"effective_month" text NOT NULL,
	"activated_at" timestamp with time zone,
	"retired_at" timestamp with time zone,
	"created_by" uuid NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "chk_budgeting_rules_status" CHECK ("budgeting_rules"."status" IN ('scheduled', 'active', 'historical', 'canceled')),
	CONSTRAINT "chk_budgeting_rules_month_fmt" CHECK ("budgeting_rules"."effective_month" ~ '^\d{4}-(0[1-9]|1[0-2])$')
);
--> statement-breakpoint
CREATE TABLE "categories" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"space_id" uuid NOT NULL,
	"parent_category_id" uuid,
	"name" text NOT NULL,
	"type" text NOT NULL,
	"icon" text DEFAULT 'tag' NOT NULL,
	"color" text DEFAULT '#64748B' NOT NULL,
	"is_system" boolean DEFAULT false NOT NULL,
	"status" text DEFAULT 'active' NOT NULL,
	"archived_at" timestamp with time zone,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "chk_categories_name_len" CHECK (length(trim("categories"."name")) BETWEEN 1 AND 100),
	CONSTRAINT "chk_categories_type" CHECK ("categories"."type" IN ('income', 'expense')),
	CONSTRAINT "chk_categories_status" CHECK ("categories"."status" IN ('active', 'archived')),
	CONSTRAINT "chk_categories_no_self_parent" CHECK ("categories"."parent_category_id" IS DISTINCT FROM "categories"."id"),
	CONSTRAINT "chk_categories_system_dana_sisa" CHECK (NOT "categories"."is_system" OR ("categories"."type" = 'expense' AND "categories"."parent_category_id" IS NULL AND "categories"."status" = 'active'))
);
--> statement-breakpoint
CREATE TABLE "member_category_permissions" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"space_id" uuid NOT NULL,
	"membership_id" uuid NOT NULL,
	"category_id" uuid NOT NULL,
	"granted_by" uuid NOT NULL,
	"granted_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "uq_member_category_permissions_pair" UNIQUE("membership_id","category_id")
);
--> statement-breakpoint
CREATE TABLE "monthly_category_budgets" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"space_id" uuid NOT NULL,
	"category_id" uuid NOT NULL,
	"year_month" text NOT NULL,
	"opening_balance" bigint DEFAULT 0 NOT NULL,
	"allocated_amount" bigint DEFAULT 0 NOT NULL,
	"rollover_in_amount" bigint DEFAULT 0 NOT NULL,
	"spent_amount" bigint DEFAULT 0 NOT NULL,
	"remaining_balance" bigint DEFAULT 0 NOT NULL,
	"warning_notified" boolean DEFAULT false NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "uq_monthly_category_budgets_key" UNIQUE("space_id","year_month","category_id"),
	CONSTRAINT "chk_mcb_year_month_fmt" CHECK ("monthly_category_budgets"."year_month" ~ '^\d{4}-(0[1-9]|1[0-2])$'),
	CONSTRAINT "chk_mcb_opening_non_neg" CHECK ("monthly_category_budgets"."opening_balance" >= 0),
	CONSTRAINT "chk_mcb_allocated_non_neg" CHECK ("monthly_category_budgets"."allocated_amount" >= 0),
	CONSTRAINT "chk_mcb_rollover_non_neg" CHECK ("monthly_category_budgets"."rollover_in_amount" >= 0),
	CONSTRAINT "chk_mcb_spent_non_neg" CHECK ("monthly_category_budgets"."spent_amount" >= 0),
	CONSTRAINT "chk_mcb_remaining_non_neg" CHECK ("monthly_category_budgets"."remaining_balance" >= 0)
);
--> statement-breakpoint
CREATE TABLE "debt_loan_contracts" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"space_id" uuid NOT NULL,
	"party_id" uuid NOT NULL,
	"direction" text NOT NULL,
	"principal_amount" bigint NOT NULL,
	"remaining_balance" bigint NOT NULL,
	"due_date" date,
	"status" text DEFAULT 'active' NOT NULL,
	"note" text,
	"completed_at" timestamp with time zone,
	"created_by" uuid NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "chk_debt_contract_direction" CHECK ("debt_loan_contracts"."direction" IN ('debt', 'loan')),
	CONSTRAINT "chk_debt_contract_principal_pos" CHECK ("debt_loan_contracts"."principal_amount" > 0),
	CONSTRAINT "chk_debt_contract_remaining_bounds" CHECK ("debt_loan_contracts"."remaining_balance" >= 0 AND "debt_loan_contracts"."remaining_balance" <= "debt_loan_contracts"."principal_amount"),
	CONSTRAINT "chk_debt_contract_status" CHECK ("debt_loan_contracts"."status" IN ('active', 'completed')),
	CONSTRAINT "chk_debt_contract_state_consistency" CHECK (("debt_loan_contracts"."status" = 'active' AND "debt_loan_contracts"."remaining_balance" > 0 AND "debt_loan_contracts"."completed_at" IS NULL) OR ("debt_loan_contracts"."status" = 'completed' AND "debt_loan_contracts"."remaining_balance" = 0))
);
--> statement-breakpoint
CREATE TABLE "debt_loan_event_allocations" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"space_id" uuid NOT NULL,
	"event_id" uuid NOT NULL,
	"contract_id" uuid NOT NULL,
	"applied_amount" bigint NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "uq_debt_loan_event_allocations_pair" UNIQUE("event_id","contract_id"),
	CONSTRAINT "chk_debt_alloc_amount_pos" CHECK ("debt_loan_event_allocations"."applied_amount" > 0)
);
--> statement-breakpoint
CREATE TABLE "debt_loan_events" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"space_id" uuid NOT NULL,
	"party_id" uuid NOT NULL,
	"kind" text NOT NULL,
	"wallet_id" uuid NOT NULL,
	"expense_category_id" uuid NOT NULL,
	"amount" bigint NOT NULL,
	"occurred_date" date NOT NULL,
	"occurred_at" timestamp with time zone NOT NULL,
	"year_month" text NOT NULL,
	"note" text,
	"created_by" uuid NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "chk_debt_event_kind" CHECK ("debt_loan_events"."kind" IN ('borrow', 'debt_repayment', 'lend', 'loan_repayment')),
	CONSTRAINT "chk_debt_event_amount_pos" CHECK ("debt_loan_events"."amount" > 0),
	CONSTRAINT "chk_debt_event_year_month_fmt" CHECK ("debt_loan_events"."year_month" ~ '^\d{4}-(0[1-9]|1[0-2])$')
);
--> statement-breakpoint
CREATE TABLE "debt_loan_parties" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"space_id" uuid NOT NULL,
	"name" text NOT NULL,
	"contact" text,
	"note" text,
	"created_by" uuid NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "chk_debt_parties_name_len" CHECK (length(trim("debt_loan_parties"."name")) BETWEEN 1 AND 120)
);
--> statement-breakpoint
CREATE TABLE "fcm_tokens" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"user_id" uuid NOT NULL,
	"token" text NOT NULL,
	"device_type" text NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "fcm_tokens_token_unique" UNIQUE("token"),
	CONSTRAINT "chk_fcm_token_len" CHECK (length(trim("fcm_tokens"."token")) BETWEEN 10 AND 512),
	CONSTRAINT "chk_fcm_device_type" CHECK ("fcm_tokens"."device_type" IN ('android', 'ios', 'web'))
);
--> statement-breakpoint
CREATE TABLE "plan_tier_configs" (
	"tier_name" text PRIMARY KEY NOT NULL,
	"additional_wallet_limit" integer,
	"max_members" integer NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "chk_plan_tier_name" CHECK ("plan_tier_configs"."tier_name" IN ('free', 'pro', 'enterprise')),
	CONSTRAINT "chk_plan_tier_wallet_limit" CHECK ("plan_tier_configs"."additional_wallet_limit" IS NULL OR "plan_tier_configs"."additional_wallet_limit" >= 0),
	CONSTRAINT "chk_plan_tier_max_members" CHECK ("plan_tier_configs"."max_members" > 0)
);
--> statement-breakpoint
CREATE TABLE "user_api_keys" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"user_id" uuid NOT NULL,
	"name" text NOT NULL,
	"key_hash" text NOT NULL,
	"key_prefix" text NOT NULL,
	"scopes" text[] DEFAULT ARRAY['ai:ingest']::text[] NOT NULL,
	"last_used_at" timestamp with time zone,
	"revoked_at" timestamp with time zone,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "user_api_keys_key_hash_unique" UNIQUE("key_hash"),
	CONSTRAINT "chk_user_api_keys_name_len" CHECK (length(trim("user_api_keys"."name")) BETWEEN 1 AND 80),
	CONSTRAINT "chk_user_api_keys_prefix_len" CHECK (length("user_api_keys"."key_prefix") BETWEEN 6 AND 16)
);
--> statement-breakpoint
CREATE TABLE "users" (
	"id" uuid PRIMARY KEY NOT NULL,
	"email" text NOT NULL,
	"display_name" text,
	"photo_url" text,
	"plan_tier" text DEFAULT 'free' NOT NULL,
	"notification_preferences" jsonb DEFAULT '{"budgetWarnings":true,"debtReminders":true,"push":true}'::jsonb NOT NULL,
	"is_active" boolean DEFAULT true NOT NULL,
	"last_login_at" timestamp with time zone,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "users_email_unique" UNIQUE("email"),
	CONSTRAINT "chk_users_email_len" CHECK (length(trim("users"."email")) BETWEEN 3 AND 320),
	CONSTRAINT "chk_users_display_name_len" CHECK ("users"."display_name" IS NULL OR length(trim("users"."display_name")) <= 120)
);
--> statement-breakpoint
CREATE TABLE "ai_ingestion_logs" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"space_id" uuid NOT NULL,
	"user_id" uuid NOT NULL,
	"source_channel" text NOT NULL,
	"mode" text NOT NULL,
	"idempotency_key" text,
	"status" text NOT NULL,
	"detected_operation" text,
	"result_entity_type" text,
	"result_entity_id" uuid,
	"model_name" text NOT NULL,
	"latency_ms" integer NOT NULL,
	"error_code" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "chk_ai_logs_channel" CHECK ("ai_ingestion_logs"."source_channel" IN ('telegram', 'web', 'android', 'ios', 'external')),
	CONSTRAINT "chk_ai_logs_mode" CHECK ("ai_ingestion_logs"."mode" IN ('preview', 'commit')),
	CONSTRAINT "chk_ai_logs_idem_len" CHECK ("ai_ingestion_logs"."idempotency_key" IS NULL OR length(trim("ai_ingestion_logs"."idempotency_key")) BETWEEN 8 AND 128),
	CONSTRAINT "chk_ai_logs_status" CHECK ("ai_ingestion_logs"."status" IN ('previewed', 'committed', 'ambiguous', 'unsupported', 'rejected', 'provider_error')),
	CONSTRAINT "chk_ai_logs_operation" CHECK ("ai_ingestion_logs"."detected_operation" IS NULL OR "ai_ingestion_logs"."detected_operation" IN ('expense', 'borrow', 'debt_repayment', 'lend', 'loan_repayment')),
	CONSTRAINT "chk_ai_logs_result_entity" CHECK ("ai_ingestion_logs"."result_entity_type" IS NULL OR "ai_ingestion_logs"."result_entity_type" IN ('transaction', 'debt_loan_event')),
	CONSTRAINT "chk_ai_logs_latency_non_neg" CHECK ("ai_ingestion_logs"."latency_ms" >= 0)
);
--> statement-breakpoint
CREATE TABLE "job_execution_logs" (
	"id" bigint PRIMARY KEY GENERATED ALWAYS AS IDENTITY (sequence name "job_execution_logs_id_seq" INCREMENT BY 1 MINVALUE 1 MAXVALUE 9223372036854775807 START WITH 1 CACHE 1),
	"job_name" text NOT NULL,
	"target_wib_date" date NOT NULL,
	"status" text NOT NULL,
	"spaces_processed" integer DEFAULT 0 NOT NULL,
	"spaces_succeeded" integer DEFAULT 0 NOT NULL,
	"spaces_failed" integer DEFAULT 0 NOT NULL,
	"error_summary" text,
	"started_at" timestamp with time zone DEFAULT now() NOT NULL,
	"finished_at" timestamp with time zone,
	CONSTRAINT "chk_job_exec_name" CHECK ("job_execution_logs"."job_name" IN ('month-end-reset', 'daily-wib')),
	CONSTRAINT "chk_job_exec_status" CHECK ("job_execution_logs"."status" IN ('running', 'succeeded', 'partial_failed', 'failed')),
	CONSTRAINT "chk_job_exec_processed" CHECK ("job_execution_logs"."spaces_processed" >= 0),
	CONSTRAINT "chk_job_exec_succeeded" CHECK ("job_execution_logs"."spaces_succeeded" >= 0),
	CONSTRAINT "chk_job_exec_failed" CHECK ("job_execution_logs"."spaces_failed" >= 0)
);
--> statement-breakpoint
CREATE TABLE "monthly_summary_snapshots" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"space_id" uuid NOT NULL,
	"year_month" text NOT NULL,
	"total_regular_income" bigint DEFAULT 0 NOT NULL,
	"total_regular_expense" bigint DEFAULT 0 NOT NULL,
	"net_regular_cashflow" bigint GENERATED ALWAYS AS (total_regular_income - total_regular_expense) STORED,
	"total_asset_purchases" bigint DEFAULT 0 NOT NULL,
	"total_asset_sales" bigint DEFAULT 0 NOT NULL,
	"total_borrowed" bigint DEFAULT 0 NOT NULL,
	"total_debt_repaid" bigint DEFAULT 0 NOT NULL,
	"total_lent" bigint DEFAULT 0 NOT NULL,
	"total_loan_collected" bigint DEFAULT 0 NOT NULL,
	"dana_sisa_opening" bigint DEFAULT 0 NOT NULL,
	"dana_sisa_inflows" bigint DEFAULT 0 NOT NULL,
	"dana_sisa_spent" bigint DEFAULT 0 NOT NULL,
	"dana_sisa_rollover_in" bigint DEFAULT 0 NOT NULL,
	"dana_sisa_closing" bigint DEFAULT 0 NOT NULL,
	"dana_sisa_usage_pct" numeric(5, 2) DEFAULT '0.00' NOT NULL,
	"category_breakdown" jsonb DEFAULT '[]'::jsonb NOT NULL,
	"sealed_at" timestamp with time zone DEFAULT now() NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "uq_monthly_summary_snapshots_space_month" UNIQUE("space_id","year_month"),
	CONSTRAINT "chk_mss_year_month_fmt" CHECK ("monthly_summary_snapshots"."year_month" ~ '^\d{4}-(0[1-9]|1[0-2])$'),
	CONSTRAINT "chk_mss_reg_income" CHECK ("monthly_summary_snapshots"."total_regular_income" >= 0),
	CONSTRAINT "chk_mss_reg_expense" CHECK ("monthly_summary_snapshots"."total_regular_expense" >= 0),
	CONSTRAINT "chk_mss_asset_buy" CHECK ("monthly_summary_snapshots"."total_asset_purchases" >= 0),
	CONSTRAINT "chk_mss_asset_sell" CHECK ("monthly_summary_snapshots"."total_asset_sales" >= 0),
	CONSTRAINT "chk_mss_borrowed" CHECK ("monthly_summary_snapshots"."total_borrowed" >= 0),
	CONSTRAINT "chk_mss_debt_repaid" CHECK ("monthly_summary_snapshots"."total_debt_repaid" >= 0),
	CONSTRAINT "chk_mss_lent" CHECK ("monthly_summary_snapshots"."total_lent" >= 0),
	CONSTRAINT "chk_mss_loan_collected" CHECK ("monthly_summary_snapshots"."total_loan_collected" >= 0),
	CONSTRAINT "chk_mss_ds_open" CHECK ("monthly_summary_snapshots"."dana_sisa_opening" >= 0),
	CONSTRAINT "chk_mss_ds_in" CHECK ("monthly_summary_snapshots"."dana_sisa_inflows" >= 0),
	CONSTRAINT "chk_mss_ds_spent" CHECK ("monthly_summary_snapshots"."dana_sisa_spent" >= 0),
	CONSTRAINT "chk_mss_ds_roll" CHECK ("monthly_summary_snapshots"."dana_sisa_rollover_in" >= 0),
	CONSTRAINT "chk_mss_ds_close" CHECK ("monthly_summary_snapshots"."dana_sisa_closing" >= 0),
	CONSTRAINT "chk_mss_ds_pct" CHECK ("monthly_summary_snapshots"."dana_sisa_usage_pct" >= 0)
);
--> statement-breakpoint
CREATE TABLE "notification_recipients" (
	"notification_id" uuid NOT NULL,
	"user_id" uuid NOT NULL,
	"is_read" boolean DEFAULT false NOT NULL,
	"read_at" timestamp with time zone,
	"fcm_dispatched_at" timestamp with time zone,
	CONSTRAINT "notification_recipients_notification_id_user_id_pk" PRIMARY KEY("notification_id","user_id")
);
--> statement-breakpoint
CREATE TABLE "notifications" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"space_id" uuid,
	"event_type" text NOT NULL,
	"priority" text DEFAULT 'medium' NOT NULL,
	"title" text NOT NULL,
	"message" text NOT NULL,
	"related_entity_type" text,
	"related_entity_id" uuid,
	"metadata" jsonb DEFAULT '{}'::jsonb NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "chk_notifications_priority" CHECK ("notifications"."priority" IN ('low', 'medium', 'high', 'urgent'))
);
--> statement-breakpoint
CREATE TABLE "space_job_idempotency" (
	"space_id" uuid NOT NULL,
	"job_type" text NOT NULL,
	"period_key" text NOT NULL,
	"completed_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "space_job_idempotency_space_id_job_type_period_key_pk" PRIMARY KEY("space_id","job_type","period_key"),
	CONSTRAINT "chk_space_job_type" CHECK ("space_job_idempotency"."job_type" IN ('month_end_reset', 'daily_rule_income', 'daily_due_debt_reminder'))
);
--> statement-breakpoint
CREATE TABLE "invite_code_attempts" (
	"id" bigint PRIMARY KEY GENERATED ALWAYS AS IDENTITY (sequence name "invite_code_attempts_id_seq" INCREMENT BY 1 MINVALUE 1 MAXVALUE 9223372036854775807 START WITH 1 CACHE 1),
	"user_id" uuid NOT NULL,
	"succeeded" boolean DEFAULT false NOT NULL,
	"attempted_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "invite_codes" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"space_id" uuid NOT NULL,
	"code_hash" text NOT NULL,
	"code_prefix" text NOT NULL,
	"status" text DEFAULT 'active' NOT NULL,
	"expires_at" timestamp with time zone NOT NULL,
	"created_by" uuid NOT NULL,
	"used_by" uuid,
	"used_at" timestamp with time zone,
	"revoked_at" timestamp with time zone,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "invite_codes_code_hash_unique" UNIQUE("code_hash"),
	CONSTRAINT "chk_invite_codes_prefix_len" CHECK (length("invite_codes"."code_prefix") BETWEEN 4 AND 12),
	CONSTRAINT "chk_invite_codes_status" CHECK ("invite_codes"."status" IN ('active', 'used', 'expired', 'revoked'))
);
--> statement-breakpoint
CREATE TABLE "shared_spaces" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"name" text NOT NULL,
	"owner_user_id" uuid NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "chk_shared_spaces_name_len" CHECK (length(trim("shared_spaces"."name")) BETWEEN 1 AND 120)
);
--> statement-breakpoint
CREATE TABLE "space_memberships" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"space_id" uuid NOT NULL,
	"user_id" uuid NOT NULL,
	"role" text NOT NULL,
	"status" text DEFAULT 'active' NOT NULL,
	"joined_at" timestamp with time zone DEFAULT now() NOT NULL,
	"suspended_at" timestamp with time zone,
	"removed_at" timestamp with time zone,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "chk_space_memberships_role" CHECK ("space_memberships"."role" IN ('owner', 'member')),
	CONSTRAINT "chk_space_memberships_status" CHECK ("space_memberships"."status" IN ('active', 'suspended', 'removed')),
	CONSTRAINT "chk_space_memberships_owner_active" CHECK ("space_memberships"."role" != 'owner' OR "space_memberships"."status" = 'active'),
	CONSTRAINT "chk_space_memberships_removed_at" CHECK ("space_memberships"."status" != 'removed' OR "space_memberships"."removed_at" IS NOT NULL)
);
--> statement-breakpoint
CREATE TABLE "recurring_execution_logs" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"space_id" uuid NOT NULL,
	"schedule_id" uuid NOT NULL,
	"scheduled_date" date NOT NULL,
	"status" text NOT NULL,
	"transaction_id" uuid,
	"failure_reason" text,
	"executed_at" timestamp with time zone DEFAULT now() NOT NULL,
	"retried_at" timestamp with time zone,
	"retried_by" uuid,
	CONSTRAINT "uq_recurring_execution_logs_run" UNIQUE("schedule_id","scheduled_date"),
	CONSTRAINT "chk_recurring_exec_status" CHECK ("recurring_execution_logs"."status" IN ('succeeded', 'failed', 'manually_retried'))
);
--> statement-breakpoint
CREATE TABLE "recurring_schedules" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"space_id" uuid NOT NULL,
	"purpose" text NOT NULL,
	"type" text NOT NULL,
	"frequency" text NOT NULL,
	"wallet_id" uuid NOT NULL,
	"category_id" uuid NOT NULL,
	"amount" bigint NOT NULL,
	"day_of_week" smallint,
	"day_of_month" smallint,
	"month_of_year" smallint,
	"start_date" date NOT NULL,
	"end_date" date,
	"next_run_date" date NOT NULL,
	"last_run_date" date,
	"status" text DEFAULT 'active' NOT NULL,
	"note" text,
	"created_by" uuid NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "chk_recurring_purpose" CHECK ("recurring_schedules"."purpose" IN ('rule_income', 'fixed_expense')),
	CONSTRAINT "chk_recurring_type" CHECK ("recurring_schedules"."type" IN ('income', 'expense')),
	CONSTRAINT "chk_recurring_frequency" CHECK ("recurring_schedules"."frequency" IN ('daily', 'weekly', 'monthly', 'yearly')),
	CONSTRAINT "chk_recurring_amount_pos" CHECK ("recurring_schedules"."amount" > 0),
	CONSTRAINT "chk_recurring_dow" CHECK ("recurring_schedules"."day_of_week" IS NULL OR "recurring_schedules"."day_of_week" BETWEEN 0 AND 6),
	CONSTRAINT "chk_recurring_dom" CHECK ("recurring_schedules"."day_of_month" IS NULL OR "recurring_schedules"."day_of_month" BETWEEN 1 AND 31),
	CONSTRAINT "chk_recurring_moy" CHECK ("recurring_schedules"."month_of_year" IS NULL OR "recurring_schedules"."month_of_year" BETWEEN 1 AND 12),
	CONSTRAINT "chk_recurring_status" CHECK ("recurring_schedules"."status" IN ('active', 'paused', 'deleted')),
	CONSTRAINT "chk_recurring_purpose_rules" CHECK (("recurring_schedules"."purpose" = 'rule_income' AND "recurring_schedules"."type" = 'income' AND "recurring_schedules"."frequency" = 'monthly' AND "recurring_schedules"."day_of_month" = 1) OR ("recurring_schedules"."purpose" = 'fixed_expense' AND "recurring_schedules"."type" = 'expense')),
	CONSTRAINT "chk_recurring_dates" CHECK ("recurring_schedules"."end_date" IS NULL OR "recurring_schedules"."end_date" >= "recurring_schedules"."start_date")
);
--> statement-breakpoint
CREATE TABLE "transaction_budget_allocations" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"space_id" uuid NOT NULL,
	"transaction_id" uuid NOT NULL,
	"category_id" uuid NOT NULL,
	"allocation_kind" text NOT NULL,
	"amount" bigint NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "chk_tx_alloc_kind" CHECK ("transaction_budget_allocations"."allocation_kind" IN ('manual', 'rule', 'rounding_remainder')),
	CONSTRAINT "chk_tx_alloc_amount_pos" CHECK ("transaction_budget_allocations"."amount" > 0)
);
--> statement-breakpoint
CREATE TABLE "transactions" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"space_id" uuid NOT NULL,
	"type" text NOT NULL,
	"wallet_id" uuid NOT NULL,
	"category_id" uuid NOT NULL,
	"amount" bigint NOT NULL,
	"occurred_date" date NOT NULL,
	"occurred_at" timestamp with time zone NOT NULL,
	"year_month" text NOT NULL,
	"note" text,
	"source" text DEFAULT 'manual' NOT NULL,
	"ocr_submission_key" text,
	"recurring_schedule_id" uuid,
	"created_by" uuid NOT NULL,
	"updated_by" uuid,
	"is_deleted" boolean DEFAULT false NOT NULL,
	"deleted_at" timestamp with time zone,
	"deleted_by" uuid,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "chk_tx_type" CHECK ("transactions"."type" IN ('income', 'expense')),
	CONSTRAINT "chk_tx_amount_pos" CHECK ("transactions"."amount" > 0),
	CONSTRAINT "chk_tx_year_month_fmt" CHECK ("transactions"."year_month" ~ '^\d{4}-(0[1-9]|1[0-2])$'),
	CONSTRAINT "chk_tx_source" CHECK ("transactions"."source" IN ('manual', 'ocr', 'recurring', 'ai_chat')),
	CONSTRAINT "chk_tx_ocr_key_len" CHECK ("transactions"."ocr_submission_key" IS NULL OR length(trim("transactions"."ocr_submission_key")) BETWEEN 8 AND 128)
);
--> statement-breakpoint
CREATE TABLE "wallet_balance_adjustments" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"space_id" uuid NOT NULL,
	"wallet_id" uuid NOT NULL,
	"previous_balance" bigint NOT NULL,
	"target_balance" bigint NOT NULL,
	"delta_amount" bigint GENERATED ALWAYS AS (target_balance - previous_balance) STORED,
	"occurred_date" date NOT NULL,
	"occurred_at" timestamp with time zone NOT NULL,
	"note" text,
	"created_by" uuid NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "chk_wallet_adj_prev_non_neg" CHECK ("wallet_balance_adjustments"."previous_balance" >= 0),
	CONSTRAINT "chk_wallet_adj_target_non_neg" CHECK ("wallet_balance_adjustments"."target_balance" >= 0)
);
--> statement-breakpoint
CREATE TABLE "wallet_transfers" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"space_id" uuid NOT NULL,
	"source_wallet_id" uuid NOT NULL,
	"dest_wallet_id" uuid NOT NULL,
	"amount" bigint NOT NULL,
	"occurred_date" date NOT NULL,
	"occurred_at" timestamp with time zone NOT NULL,
	"rdn_confirmed" boolean DEFAULT false NOT NULL,
	"note" text,
	"created_by" uuid NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "chk_wallet_transfers_amount_pos" CHECK ("wallet_transfers"."amount" > 0),
	CONSTRAINT "chk_wallet_transfers_distinct_wallets" CHECK ("wallet_transfers"."source_wallet_id" <> "wallet_transfers"."dest_wallet_id")
);
--> statement-breakpoint
CREATE TABLE "wallets" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"space_id" uuid NOT NULL,
	"name" text NOT NULL,
	"type" text NOT NULL,
	"is_default" boolean DEFAULT false NOT NULL,
	"balance" bigint DEFAULT 0 NOT NULL,
	"status" text DEFAULT 'active' NOT NULL,
	"description" text,
	"archived_at" timestamp with time zone,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "chk_wallets_name_len" CHECK (length(trim("wallets"."name")) BETWEEN 1 AND 100),
	CONSTRAINT "chk_wallets_type" CHECK ("wallets"."type" IN ('cash', 'bank', 'ewallet', 'rdn')),
	CONSTRAINT "chk_wallets_balance_non_neg" CHECK ("wallets"."balance" >= 0),
	CONSTRAINT "chk_wallets_status" CHECK ("wallets"."status" IN ('active', 'blocked', 'archived')),
	CONSTRAINT "chk_wallets_default_active" CHECK (NOT "wallets"."is_default" OR "wallets"."status" = 'active'),
	CONSTRAINT "chk_wallets_archived_zero" CHECK ("wallets"."status" != 'archived' OR "wallets"."balance" = 0)
);
--> statement-breakpoint
ALTER TABLE "asset_holdings" ADD CONSTRAINT "asset_holdings_space_id_shared_spaces_id_fk" FOREIGN KEY ("space_id") REFERENCES "public"."shared_spaces"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "asset_holdings" ADD CONSTRAINT "asset_holdings_rdn_wallet_id_wallets_id_fk" FOREIGN KEY ("rdn_wallet_id") REFERENCES "public"."wallets"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "asset_trades" ADD CONSTRAINT "asset_trades_space_id_shared_spaces_id_fk" FOREIGN KEY ("space_id") REFERENCES "public"."shared_spaces"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "asset_trades" ADD CONSTRAINT "asset_trades_holding_id_asset_holdings_id_fk" FOREIGN KEY ("holding_id") REFERENCES "public"."asset_holdings"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "asset_trades" ADD CONSTRAINT "asset_trades_rdn_wallet_id_wallets_id_fk" FOREIGN KEY ("rdn_wallet_id") REFERENCES "public"."wallets"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "asset_trades" ADD CONSTRAINT "asset_trades_expense_category_id_categories_id_fk" FOREIGN KEY ("expense_category_id") REFERENCES "public"."categories"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "asset_trades" ADD CONSTRAINT "asset_trades_created_by_users_id_fk" FOREIGN KEY ("created_by") REFERENCES "public"."users"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "budgeting_rule_lines" ADD CONSTRAINT "budgeting_rule_lines_rule_id_budgeting_rules_id_fk" FOREIGN KEY ("rule_id") REFERENCES "public"."budgeting_rules"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "budgeting_rule_lines" ADD CONSTRAINT "budgeting_rule_lines_expense_category_id_categories_id_fk" FOREIGN KEY ("expense_category_id") REFERENCES "public"."categories"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "budgeting_rules" ADD CONSTRAINT "budgeting_rules_space_id_shared_spaces_id_fk" FOREIGN KEY ("space_id") REFERENCES "public"."shared_spaces"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "budgeting_rules" ADD CONSTRAINT "budgeting_rules_income_category_id_categories_id_fk" FOREIGN KEY ("income_category_id") REFERENCES "public"."categories"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "budgeting_rules" ADD CONSTRAINT "budgeting_rules_created_by_users_id_fk" FOREIGN KEY ("created_by") REFERENCES "public"."users"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "categories" ADD CONSTRAINT "categories_space_id_shared_spaces_id_fk" FOREIGN KEY ("space_id") REFERENCES "public"."shared_spaces"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "categories" ADD CONSTRAINT "categories_parent_category_id_fkey" FOREIGN KEY ("parent_category_id") REFERENCES "public"."categories"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "member_category_permissions" ADD CONSTRAINT "member_category_permissions_space_id_shared_spaces_id_fk" FOREIGN KEY ("space_id") REFERENCES "public"."shared_spaces"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "member_category_permissions" ADD CONSTRAINT "member_category_permissions_membership_id_space_memberships_id_fk" FOREIGN KEY ("membership_id") REFERENCES "public"."space_memberships"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "member_category_permissions" ADD CONSTRAINT "member_category_permissions_category_id_categories_id_fk" FOREIGN KEY ("category_id") REFERENCES "public"."categories"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "member_category_permissions" ADD CONSTRAINT "member_category_permissions_granted_by_users_id_fk" FOREIGN KEY ("granted_by") REFERENCES "public"."users"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "monthly_category_budgets" ADD CONSTRAINT "monthly_category_budgets_space_id_shared_spaces_id_fk" FOREIGN KEY ("space_id") REFERENCES "public"."shared_spaces"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "monthly_category_budgets" ADD CONSTRAINT "monthly_category_budgets_category_id_categories_id_fk" FOREIGN KEY ("category_id") REFERENCES "public"."categories"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "debt_loan_contracts" ADD CONSTRAINT "debt_loan_contracts_space_id_shared_spaces_id_fk" FOREIGN KEY ("space_id") REFERENCES "public"."shared_spaces"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "debt_loan_contracts" ADD CONSTRAINT "debt_loan_contracts_party_id_debt_loan_parties_id_fk" FOREIGN KEY ("party_id") REFERENCES "public"."debt_loan_parties"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "debt_loan_contracts" ADD CONSTRAINT "debt_loan_contracts_created_by_users_id_fk" FOREIGN KEY ("created_by") REFERENCES "public"."users"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "debt_loan_event_allocations" ADD CONSTRAINT "debt_loan_event_allocations_space_id_shared_spaces_id_fk" FOREIGN KEY ("space_id") REFERENCES "public"."shared_spaces"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "debt_loan_event_allocations" ADD CONSTRAINT "debt_loan_event_allocations_event_id_debt_loan_events_id_fk" FOREIGN KEY ("event_id") REFERENCES "public"."debt_loan_events"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "debt_loan_event_allocations" ADD CONSTRAINT "debt_loan_event_allocations_contract_id_debt_loan_contracts_id_fk" FOREIGN KEY ("contract_id") REFERENCES "public"."debt_loan_contracts"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "debt_loan_events" ADD CONSTRAINT "debt_loan_events_space_id_shared_spaces_id_fk" FOREIGN KEY ("space_id") REFERENCES "public"."shared_spaces"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "debt_loan_events" ADD CONSTRAINT "debt_loan_events_party_id_debt_loan_parties_id_fk" FOREIGN KEY ("party_id") REFERENCES "public"."debt_loan_parties"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "debt_loan_events" ADD CONSTRAINT "debt_loan_events_wallet_id_wallets_id_fk" FOREIGN KEY ("wallet_id") REFERENCES "public"."wallets"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "debt_loan_events" ADD CONSTRAINT "debt_loan_events_expense_category_id_categories_id_fk" FOREIGN KEY ("expense_category_id") REFERENCES "public"."categories"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "debt_loan_events" ADD CONSTRAINT "debt_loan_events_created_by_users_id_fk" FOREIGN KEY ("created_by") REFERENCES "public"."users"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "debt_loan_parties" ADD CONSTRAINT "debt_loan_parties_space_id_shared_spaces_id_fk" FOREIGN KEY ("space_id") REFERENCES "public"."shared_spaces"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "debt_loan_parties" ADD CONSTRAINT "debt_loan_parties_created_by_users_id_fk" FOREIGN KEY ("created_by") REFERENCES "public"."users"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "fcm_tokens" ADD CONSTRAINT "fcm_tokens_user_id_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."users"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "user_api_keys" ADD CONSTRAINT "user_api_keys_user_id_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."users"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "users" ADD CONSTRAINT "users_plan_tier_plan_tier_configs_tier_name_fk" FOREIGN KEY ("plan_tier") REFERENCES "public"."plan_tier_configs"("tier_name") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "ai_ingestion_logs" ADD CONSTRAINT "ai_ingestion_logs_space_id_shared_spaces_id_fk" FOREIGN KEY ("space_id") REFERENCES "public"."shared_spaces"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "ai_ingestion_logs" ADD CONSTRAINT "ai_ingestion_logs_user_id_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."users"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "monthly_summary_snapshots" ADD CONSTRAINT "monthly_summary_snapshots_space_id_shared_spaces_id_fk" FOREIGN KEY ("space_id") REFERENCES "public"."shared_spaces"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "notification_recipients" ADD CONSTRAINT "notification_recipients_notification_id_notifications_id_fk" FOREIGN KEY ("notification_id") REFERENCES "public"."notifications"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "notification_recipients" ADD CONSTRAINT "notification_recipients_user_id_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."users"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "notifications" ADD CONSTRAINT "notifications_space_id_shared_spaces_id_fk" FOREIGN KEY ("space_id") REFERENCES "public"."shared_spaces"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "space_job_idempotency" ADD CONSTRAINT "space_job_idempotency_space_id_shared_spaces_id_fk" FOREIGN KEY ("space_id") REFERENCES "public"."shared_spaces"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "invite_code_attempts" ADD CONSTRAINT "invite_code_attempts_user_id_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."users"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "invite_codes" ADD CONSTRAINT "invite_codes_space_id_shared_spaces_id_fk" FOREIGN KEY ("space_id") REFERENCES "public"."shared_spaces"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "invite_codes" ADD CONSTRAINT "invite_codes_created_by_users_id_fk" FOREIGN KEY ("created_by") REFERENCES "public"."users"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "invite_codes" ADD CONSTRAINT "invite_codes_used_by_users_id_fk" FOREIGN KEY ("used_by") REFERENCES "public"."users"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "shared_spaces" ADD CONSTRAINT "shared_spaces_owner_user_id_users_id_fk" FOREIGN KEY ("owner_user_id") REFERENCES "public"."users"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "space_memberships" ADD CONSTRAINT "space_memberships_space_id_shared_spaces_id_fk" FOREIGN KEY ("space_id") REFERENCES "public"."shared_spaces"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "space_memberships" ADD CONSTRAINT "space_memberships_user_id_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."users"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "recurring_execution_logs" ADD CONSTRAINT "recurring_execution_logs_space_id_shared_spaces_id_fk" FOREIGN KEY ("space_id") REFERENCES "public"."shared_spaces"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "recurring_execution_logs" ADD CONSTRAINT "recurring_execution_logs_schedule_id_recurring_schedules_id_fk" FOREIGN KEY ("schedule_id") REFERENCES "public"."recurring_schedules"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "recurring_execution_logs" ADD CONSTRAINT "recurring_execution_logs_transaction_id_transactions_id_fk" FOREIGN KEY ("transaction_id") REFERENCES "public"."transactions"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "recurring_execution_logs" ADD CONSTRAINT "recurring_execution_logs_retried_by_users_id_fk" FOREIGN KEY ("retried_by") REFERENCES "public"."users"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "recurring_schedules" ADD CONSTRAINT "recurring_schedules_space_id_shared_spaces_id_fk" FOREIGN KEY ("space_id") REFERENCES "public"."shared_spaces"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "recurring_schedules" ADD CONSTRAINT "recurring_schedules_wallet_id_wallets_id_fk" FOREIGN KEY ("wallet_id") REFERENCES "public"."wallets"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "recurring_schedules" ADD CONSTRAINT "recurring_schedules_category_id_categories_id_fk" FOREIGN KEY ("category_id") REFERENCES "public"."categories"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "recurring_schedules" ADD CONSTRAINT "recurring_schedules_created_by_users_id_fk" FOREIGN KEY ("created_by") REFERENCES "public"."users"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "transaction_budget_allocations" ADD CONSTRAINT "transaction_budget_allocations_space_id_shared_spaces_id_fk" FOREIGN KEY ("space_id") REFERENCES "public"."shared_spaces"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "transaction_budget_allocations" ADD CONSTRAINT "transaction_budget_allocations_transaction_id_transactions_id_fk" FOREIGN KEY ("transaction_id") REFERENCES "public"."transactions"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "transaction_budget_allocations" ADD CONSTRAINT "transaction_budget_allocations_category_id_categories_id_fk" FOREIGN KEY ("category_id") REFERENCES "public"."categories"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "transactions" ADD CONSTRAINT "transactions_space_id_shared_spaces_id_fk" FOREIGN KEY ("space_id") REFERENCES "public"."shared_spaces"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "transactions" ADD CONSTRAINT "transactions_wallet_id_wallets_id_fk" FOREIGN KEY ("wallet_id") REFERENCES "public"."wallets"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "transactions" ADD CONSTRAINT "transactions_category_id_categories_id_fk" FOREIGN KEY ("category_id") REFERENCES "public"."categories"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "transactions" ADD CONSTRAINT "transactions_recurring_schedule_id_recurring_schedules_id_fk" FOREIGN KEY ("recurring_schedule_id") REFERENCES "public"."recurring_schedules"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "transactions" ADD CONSTRAINT "transactions_created_by_users_id_fk" FOREIGN KEY ("created_by") REFERENCES "public"."users"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "transactions" ADD CONSTRAINT "transactions_updated_by_users_id_fk" FOREIGN KEY ("updated_by") REFERENCES "public"."users"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "transactions" ADD CONSTRAINT "transactions_deleted_by_users_id_fk" FOREIGN KEY ("deleted_by") REFERENCES "public"."users"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "wallet_balance_adjustments" ADD CONSTRAINT "wallet_balance_adjustments_space_id_shared_spaces_id_fk" FOREIGN KEY ("space_id") REFERENCES "public"."shared_spaces"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "wallet_balance_adjustments" ADD CONSTRAINT "wallet_balance_adjustments_wallet_id_wallets_id_fk" FOREIGN KEY ("wallet_id") REFERENCES "public"."wallets"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "wallet_balance_adjustments" ADD CONSTRAINT "wallet_balance_adjustments_created_by_users_id_fk" FOREIGN KEY ("created_by") REFERENCES "public"."users"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "wallet_transfers" ADD CONSTRAINT "wallet_transfers_space_id_shared_spaces_id_fk" FOREIGN KEY ("space_id") REFERENCES "public"."shared_spaces"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "wallet_transfers" ADD CONSTRAINT "wallet_transfers_source_wallet_id_wallets_id_fk" FOREIGN KEY ("source_wallet_id") REFERENCES "public"."wallets"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "wallet_transfers" ADD CONSTRAINT "wallet_transfers_dest_wallet_id_wallets_id_fk" FOREIGN KEY ("dest_wallet_id") REFERENCES "public"."wallets"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "wallet_transfers" ADD CONSTRAINT "wallet_transfers_created_by_users_id_fk" FOREIGN KEY ("created_by") REFERENCES "public"."users"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "wallets" ADD CONSTRAINT "wallets_space_id_shared_spaces_id_fk" FOREIGN KEY ("space_id") REFERENCES "public"."shared_spaces"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "uq_asset_holdings_per_rdn_asset" ON "asset_holdings" USING btree ("rdn_wallet_id","asset_type",upper("symbol"));--> statement-breakpoint
CREATE INDEX "idx_asset_holdings_space" ON "asset_holdings" USING btree ("space_id");--> statement-breakpoint
CREATE INDEX "idx_asset_trades_space_month" ON "asset_trades" USING btree ("space_id","year_month","side");--> statement-breakpoint
CREATE INDEX "idx_asset_trades_holding" ON "asset_trades" USING btree ("holding_id","occurred_date" DESC NULLS LAST);--> statement-breakpoint
CREATE INDEX "idx_asset_trades_rdn_wallet" ON "asset_trades" USING btree ("rdn_wallet_id");--> statement-breakpoint
CREATE INDEX "idx_asset_trades_expense_cat" ON "asset_trades" USING btree ("expense_category_id") WHERE "asset_trades"."expense_category_id" IS NOT NULL;--> statement-breakpoint
CREATE INDEX "idx_asset_trades_created_by" ON "asset_trades" USING btree ("created_by");--> statement-breakpoint
CREATE INDEX "idx_budgeting_rule_lines_cat" ON "budgeting_rule_lines" USING btree ("expense_category_id");--> statement-breakpoint
CREATE UNIQUE INDEX "uq_budgeting_rules_one_active_per_space" ON "budgeting_rules" USING btree ("space_id") WHERE "budgeting_rules"."status" = 'active';--> statement-breakpoint
CREATE UNIQUE INDEX "uq_budgeting_rules_one_scheduled_per_space" ON "budgeting_rules" USING btree ("space_id") WHERE "budgeting_rules"."status" = 'scheduled';--> statement-breakpoint
CREATE INDEX "idx_budgeting_rules_space_status" ON "budgeting_rules" USING btree ("space_id","status","created_at" DESC NULLS LAST);--> statement-breakpoint
CREATE INDEX "idx_budgeting_rules_income_cat" ON "budgeting_rules" USING btree ("income_category_id");--> statement-breakpoint
CREATE INDEX "idx_budgeting_rules_created_by" ON "budgeting_rules" USING btree ("created_by");--> statement-breakpoint
CREATE UNIQUE INDEX "uq_categories_one_dana_sisa_per_space" ON "categories" USING btree ("space_id") WHERE "categories"."is_system" = true;--> statement-breakpoint
CREATE UNIQUE INDEX "uq_categories_active_name" ON "categories" USING btree ("space_id",coalesce("parent_category_id", '00000000-0000-0000-0000-000000000000'::uuid),"type",lower("name")) WHERE "categories"."status" = 'active';--> statement-breakpoint
CREATE INDEX "idx_categories_space_type" ON "categories" USING btree ("space_id","type","status");--> statement-breakpoint
CREATE INDEX "idx_categories_parent" ON "categories" USING btree ("parent_category_id") WHERE "categories"."parent_category_id" IS NOT NULL;--> statement-breakpoint
CREATE INDEX "idx_member_cat_perms_space" ON "member_category_permissions" USING btree ("space_id");--> statement-breakpoint
CREATE INDEX "idx_member_cat_perms_category" ON "member_category_permissions" USING btree ("category_id");--> statement-breakpoint
CREATE INDEX "idx_member_cat_perms_granted_by" ON "member_category_permissions" USING btree ("granted_by");--> statement-breakpoint
CREATE INDEX "idx_monthly_budgets_category" ON "monthly_category_budgets" USING btree ("category_id");--> statement-breakpoint
CREATE INDEX "idx_monthly_budgets_space_month" ON "monthly_category_budgets" USING btree ("space_id","year_month");--> statement-breakpoint
CREATE INDEX "idx_debt_contracts_fifo_active" ON "debt_loan_contracts" USING btree ("space_id","party_id","direction","created_at","id") WHERE "debt_loan_contracts"."status" = 'active';--> statement-breakpoint
CREATE INDEX "idx_debt_contracts_due_reminders" ON "debt_loan_contracts" USING btree ("due_date") WHERE "debt_loan_contracts"."status" = 'active' AND "debt_loan_contracts"."due_date" IS NOT NULL;--> statement-breakpoint
CREATE INDEX "idx_debt_contracts_party" ON "debt_loan_contracts" USING btree ("party_id");--> statement-breakpoint
CREATE INDEX "idx_debt_contracts_created_by" ON "debt_loan_contracts" USING btree ("created_by");--> statement-breakpoint
CREATE INDEX "idx_debt_alloc_space" ON "debt_loan_event_allocations" USING btree ("space_id");--> statement-breakpoint
CREATE INDEX "idx_debt_alloc_contract" ON "debt_loan_event_allocations" USING btree ("contract_id");--> statement-breakpoint
CREATE INDEX "idx_debt_events_space_month" ON "debt_loan_events" USING btree ("space_id","year_month","kind");--> statement-breakpoint
CREATE INDEX "idx_debt_events_party" ON "debt_loan_events" USING btree ("party_id","occurred_date" DESC NULLS LAST);--> statement-breakpoint
CREATE INDEX "idx_debt_events_wallet" ON "debt_loan_events" USING btree ("wallet_id");--> statement-breakpoint
CREATE INDEX "idx_debt_events_category" ON "debt_loan_events" USING btree ("expense_category_id");--> statement-breakpoint
CREATE INDEX "idx_debt_events_created_by" ON "debt_loan_events" USING btree ("created_by");--> statement-breakpoint
CREATE UNIQUE INDEX "uq_debt_loan_parties_name_per_space" ON "debt_loan_parties" USING btree ("space_id",lower("name"));--> statement-breakpoint
CREATE INDEX "idx_debt_parties_created_by" ON "debt_loan_parties" USING btree ("created_by");--> statement-breakpoint
CREATE INDEX "idx_fcm_tokens_user_id" ON "fcm_tokens" USING btree ("user_id");--> statement-breakpoint
CREATE INDEX "idx_user_api_keys_user_active" ON "user_api_keys" USING btree ("user_id","created_at" DESC NULLS LAST) WHERE "user_api_keys"."revoked_at" IS NULL;--> statement-breakpoint
CREATE INDEX "idx_users_plan_tier" ON "users" USING btree ("plan_tier");--> statement-breakpoint
CREATE UNIQUE INDEX "uq_ai_ingestion_commit_idempotency" ON "ai_ingestion_logs" USING btree ("space_id","idempotency_key") WHERE "ai_ingestion_logs"."mode" = 'commit' AND "ai_ingestion_logs"."idempotency_key" IS NOT NULL AND "ai_ingestion_logs"."status" = 'committed';--> statement-breakpoint
CREATE INDEX "idx_ai_logs_user_recent" ON "ai_ingestion_logs" USING btree ("user_id","created_at" DESC NULLS LAST);--> statement-breakpoint
CREATE INDEX "idx_ai_logs_space_recent" ON "ai_ingestion_logs" USING btree ("space_id","created_at" DESC NULLS LAST);--> statement-breakpoint
CREATE INDEX "idx_job_exec_logs_lookup" ON "job_execution_logs" USING btree ("job_name","target_wib_date" DESC NULLS LAST);--> statement-breakpoint
CREATE INDEX "idx_notif_recipients_user_unread" ON "notification_recipients" USING btree ("user_id","notification_id" DESC NULLS LAST) WHERE "notification_recipients"."is_read" = false;--> statement-breakpoint
CREATE INDEX "idx_notifications_space_created" ON "notifications" USING btree ("space_id","created_at" DESC NULLS LAST);--> statement-breakpoint
CREATE INDEX "idx_invite_attempts_recent_failures" ON "invite_code_attempts" USING btree ("user_id","attempted_at" DESC NULLS LAST) WHERE "invite_code_attempts"."succeeded" = false;--> statement-breakpoint
CREATE INDEX "idx_invite_codes_space_active" ON "invite_codes" USING btree ("space_id","status","expires_at" DESC NULLS LAST);--> statement-breakpoint
CREATE INDEX "idx_invite_codes_created_by" ON "invite_codes" USING btree ("created_by");--> statement-breakpoint
CREATE INDEX "idx_invite_codes_used_by" ON "invite_codes" USING btree ("used_by") WHERE "invite_codes"."used_by" IS NOT NULL;--> statement-breakpoint
CREATE INDEX "idx_shared_spaces_owner_user_id" ON "shared_spaces" USING btree ("owner_user_id");--> statement-breakpoint
CREATE UNIQUE INDEX "uq_space_memberships_one_active_space_per_user" ON "space_memberships" USING btree ("user_id") WHERE "space_memberships"."status" IN ('active', 'suspended');--> statement-breakpoint
CREATE UNIQUE INDEX "uq_space_memberships_one_owner_per_space" ON "space_memberships" USING btree ("space_id") WHERE "space_memberships"."role" = 'owner' AND "space_memberships"."status" = 'active';--> statement-breakpoint
CREATE UNIQUE INDEX "uq_space_memberships_active_pair" ON "space_memberships" USING btree ("space_id","user_id") WHERE "space_memberships"."status" IN ('active', 'suspended');--> statement-breakpoint
CREATE INDEX "idx_space_memberships_live_lookup" ON "space_memberships" USING btree ("user_id","space_id") WHERE "space_memberships"."status" IN ('active', 'suspended');--> statement-breakpoint
CREATE INDEX "idx_space_memberships_space_joined" ON "space_memberships" USING btree ("space_id","status","joined_at");--> statement-breakpoint
CREATE INDEX "idx_recurring_logs_space_date" ON "recurring_execution_logs" USING btree ("space_id","scheduled_date" DESC NULLS LAST);--> statement-breakpoint
CREATE INDEX "idx_recurring_logs_tx" ON "recurring_execution_logs" USING btree ("transaction_id") WHERE "recurring_execution_logs"."transaction_id" IS NOT NULL;--> statement-breakpoint
CREATE INDEX "idx_recurring_logs_retried_by" ON "recurring_execution_logs" USING btree ("retried_by") WHERE "recurring_execution_logs"."retried_by" IS NOT NULL;--> statement-breakpoint
CREATE INDEX "idx_recurring_due_active" ON "recurring_schedules" USING btree ("next_run_date") WHERE "recurring_schedules"."status" = 'active';--> statement-breakpoint
CREATE INDEX "idx_recurring_space_status" ON "recurring_schedules" USING btree ("space_id","status");--> statement-breakpoint
CREATE INDEX "idx_recurring_wallet" ON "recurring_schedules" USING btree ("wallet_id");--> statement-breakpoint
CREATE INDEX "idx_recurring_category" ON "recurring_schedules" USING btree ("category_id");--> statement-breakpoint
CREATE INDEX "idx_recurring_created_by" ON "recurring_schedules" USING btree ("created_by");--> statement-breakpoint
CREATE INDEX "idx_tx_alloc_space_cat" ON "transaction_budget_allocations" USING btree ("space_id","category_id","created_at" DESC NULLS LAST);--> statement-breakpoint
CREATE INDEX "idx_tx_alloc_tx" ON "transaction_budget_allocations" USING btree ("transaction_id");--> statement-breakpoint
CREATE INDEX "idx_tx_alloc_cat" ON "transaction_budget_allocations" USING btree ("category_id");--> statement-breakpoint
CREATE UNIQUE INDEX "uq_transactions_space_ocr_key" ON "transactions" USING btree ("space_id","ocr_submission_key") WHERE "transactions"."ocr_submission_key" IS NOT NULL;--> statement-breakpoint
CREATE INDEX "idx_tx_space_feed" ON "transactions" USING btree ("space_id","occurred_date" DESC NULLS LAST,"created_at" DESC NULLS LAST) WHERE "transactions"."is_deleted" = false;--> statement-breakpoint
CREATE INDEX "idx_tx_open_month_summary" ON "transactions" USING btree ("space_id","year_month","type","category_id") WHERE "transactions"."is_deleted" = false;--> statement-breakpoint
CREATE INDEX "idx_tx_wallet" ON "transactions" USING btree ("wallet_id");--> statement-breakpoint
CREATE INDEX "idx_tx_category" ON "transactions" USING btree ("category_id");--> statement-breakpoint
CREATE INDEX "idx_tx_recurring_schedule" ON "transactions" USING btree ("recurring_schedule_id") WHERE "transactions"."recurring_schedule_id" IS NOT NULL;--> statement-breakpoint
CREATE INDEX "idx_tx_created_by" ON "transactions" USING btree ("created_by");--> statement-breakpoint
CREATE INDEX "idx_tx_updated_by" ON "transactions" USING btree ("updated_by") WHERE "transactions"."updated_by" IS NOT NULL;--> statement-breakpoint
CREATE INDEX "idx_tx_deleted_by" ON "transactions" USING btree ("deleted_by") WHERE "transactions"."deleted_by" IS NOT NULL;--> statement-breakpoint
CREATE INDEX "idx_wallet_adjustments_wallet_date" ON "wallet_balance_adjustments" USING btree ("wallet_id","occurred_date" DESC NULLS LAST,"created_at" DESC NULLS LAST);--> statement-breakpoint
CREATE INDEX "idx_wallet_adjustments_space_date" ON "wallet_balance_adjustments" USING btree ("space_id","occurred_date" DESC NULLS LAST);--> statement-breakpoint
CREATE INDEX "idx_wallet_adjustments_created_by" ON "wallet_balance_adjustments" USING btree ("created_by");--> statement-breakpoint
CREATE INDEX "idx_wallet_transfers_space_date" ON "wallet_transfers" USING btree ("space_id","occurred_date" DESC NULLS LAST,"created_at" DESC NULLS LAST);--> statement-breakpoint
CREATE INDEX "idx_wallet_transfers_source_wallet" ON "wallet_transfers" USING btree ("source_wallet_id");--> statement-breakpoint
CREATE INDEX "idx_wallet_transfers_dest_wallet" ON "wallet_transfers" USING btree ("dest_wallet_id");--> statement-breakpoint
CREATE INDEX "idx_wallet_transfers_created_by" ON "wallet_transfers" USING btree ("created_by");--> statement-breakpoint
CREATE UNIQUE INDEX "uq_wallets_active_name_per_space" ON "wallets" USING btree ("space_id",lower("name")) WHERE "wallets"."status" != 'archived';--> statement-breakpoint
CREATE INDEX "idx_wallets_space_created" ON "wallets" USING btree ("space_id","is_default" DESC NULLS LAST,"created_at");
-- Drop redundant indexes covered by leading prefixes of existing unique constraints
DROP INDEX IF EXISTS "idx_monthly_budgets_space_month";
--> statement-breakpoint
DROP INDEX IF EXISTS "idx_space_memberships_live_lookup";
--> statement-breakpoint

-- Recreate covering summary indexes with INCLUDE columns for index-only scans (docs/05-database-design.md)
DROP INDEX IF EXISTS "idx_tx_open_month_summary";
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "idx_tx_open_month_summary"
  ON "transactions" USING btree ("space_id", "year_month", "type", "category_id")
  INCLUDE ("amount")
  WHERE "transactions"."is_deleted" = false;
--> statement-breakpoint

DROP INDEX IF EXISTS "idx_debt_events_space_month";
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "idx_debt_events_space_month"
  ON "debt_loan_events" USING btree ("space_id", "year_month", "kind")
  INCLUDE ("amount");
--> statement-breakpoint

DROP INDEX IF EXISTS "idx_asset_trades_space_month";
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "idx_asset_trades_space_month"
  ON "asset_trades" USING btree ("space_id", "year_month", "side")
  INCLUDE ("total_amount");
--> statement-breakpoint

-- Add inbox index for unfiltered GET /api/v1/notifications
CREATE INDEX IF NOT EXISTS "idx_notif_recipients_user_all"
  ON "notification_recipients" USING btree ("user_id", "notification_id" DESC);
--> statement-breakpoint

-- Include space_id on due-date reminder index to match listDueContractsForDate predicate
DROP INDEX IF EXISTS "idx_debt_contracts_due_reminders";
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "idx_debt_contracts_due_reminders"
  ON "debt_loan_contracts" USING btree ("space_id", "due_date")
  WHERE "debt_loan_contracts"."status" = 'active' AND "debt_loan_contracts"."due_date" IS NOT NULL;

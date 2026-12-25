# Fukuro Backend — Database Design (PostgreSQL / Supabase)

- **Status:** Finalized (v1 Baseline)
- **Scope:** Legacy Schema Audit, Entity-Relationship Model, Full PostgreSQL DDL, Constraints, Indexing, RLS Deny-All, Locking, and Migration Rules
- **Sources of Truth:** `docs/01-prd.md`, `docs/02-domain-model.md`, `docs/03-architecture.md`, `docs/04-concerns-and-nfr.md`
- **Legacy Reference Audited:** Legacy prototype SQL schema (retired from repository)
- **Audience:** Product Owner and AI Agents

> **Context Notes:**
>
> - This document defines the greenfield v1 PostgreSQL schema designed after auditing the retired legacy prototype SQL schema.
> - All 32 tables are ordered topologically in SQL blocks so they can be executed cleanly from top to bottom.
> - Column names and schema rules map directly to Drizzle ORM definitions (`src/db/schema/`) and `drizzle-kit` migrations (`src/db/migrations/`).

---

## 1. Legacy Schema Audit (Retired Legacy Prototype to Greenfield v1)

Auditing the retired legacy prototype SQL schema against `01-prd.md` through `04-concerns-and-nfr.md` identified structural mismatches, timezone bugs, and missing v1 tables. Every item below is resolved in the greenfield v1 design:

| Legacy Issue in Retired Prototype Schema                                                                                                                                     | Greenfield v1 Enhancement                                                                                                                                                                                                                                                                                                                                            |
| ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Single-user ownership (`user_id` directly on all tables)                                                                                                                     | Multi-tenant `shared_spaces` + `space_memberships` (`Owner` / `Member`, `Active` / `Suspended` / `Removed`) + `invite_codes` + `plan_tier_configs`.                                                                                                                                                                                                                  |
| Out-of-scope features (`goals`, `goal_id`, debt `interest_config`/`'interest'`, `'biweekly'` recurring, referral & onboarding bloat)                                         | Removed completely (`Goals` deferred to future phases; v1 debts are principal-only; recurring uses `daily`/`weekly`/`monthly`/`yearly`).                                                                                                                                                                                                                             |
| 4 PL/pgSQL business-logic triggers (`trg_wallet_balance_adjustment`, `trg_budget_spent_adjustment`, `trg_goal_current_amount_adjustment`, `trg_debt_loan_status_adjustment`) | **Removed completely** per `ARCH-03`. All balance/budget/debt/asset updates run in explicit Drizzle ACID transactions in TypeScript Services; PostgreSQL `CHECK`/`UNIQUE`/`FK` constraints act as the safety net.                                                                                                                                                    |
| UTC timezone bug in `trg_budget_spent_adjustment` (`to_char(NEW.date, 'YYYY-MM')` uses DB session TZ)                                                                        | Removed trigger and added explicit WIB (`Asia/Jakarta`) `occurred_date DATE` + `year_month TEXT` columns derived in `src/shared/time/`.                                                                                                                                                                                                                              |
| `NUMERIC(15, 2)` for IDR amounts and `VARCHAR(n)` for strings                                                                                                                | Whole integer IDR stored as `BIGINT`; exact fractional asset quantities stored as `NUMERIC(24, 8)`; strings stored as `TEXT` + `CHECK` lengths.                                                                                                                                                                                                                      |
| Separate `subcategories` table + `wallet.type` mismatch (`debit`/`credit`/`investment`)                                                                                      | Unified self-referencing `categories.parent_category_id`; wallet types strictly `cash`, `bank`, `ewallet`, `rdn` (`is_default`, `status`).                                                                                                                                                                                                                           |
| Untyped JSONB `budget_rules.rules` array & `unique_user_month_rules`                                                                                                         | Normalized `budgeting_rules` + `budgeting_rule_lines` (`percentage SMALLINT`), enforcing 1 `active` + max 1 `scheduled` rule per space (`INV-08`).                                                                                                                                                                                                                   |
| Missing core v1 domain tables                                                                                                                                                | Added `user_api_keys`, `member_category_permissions`, `wallet_transfers`, `wallet_balance_adjustments`, `debt_loan_parties`, `debt_loan_events`, `debt_loan_event_allocations`, `asset_holdings`, `asset_trades`, `recurring_execution_logs`, `notification_recipients`, `ai_ingestion_logs`, `invite_code_attempts`, `space_job_idempotency`, `job_execution_logs`. |
| Unindexed FK columns (e.g., `budget_rules`, `summaries`, `transaction_budget_allocations`)                                                                                   | Added explicit B-tree indexes covering every FK column plus composite/partial indexes for FIFO, summaries, and unread feeds.                                                                                                                                                                                                                                         |
| No RLS rules defined                                                                                                                                                         | Enabled PostgreSQL Row-Level Security (`RLS`) with **deny-all default** (`anon`, `authenticated`) on every table ("Backend-Only Data Access").                                                                                                                                                                                                                       |

---

## 2. Database Design Standards and Type Conventions

- **Naming:** Unquoted lowercase `snake_case` for all tables, columns, constraints, and indexes.
- **Primary Keys:**
  - `UUID` (`DEFAULT gen_random_uuid()`) for all domain entities (`users`, `shared_spaces`, `wallets`, `transactions`, etc.) to align with Supabase Auth user IDs and prevent sequential ID enumeration.
  - `BIGINT GENERATED ALWAYS AS IDENTITY` for high-append internal operational logs (`invite_code_attempts`, `job_execution_logs`).
- **Monetary Amounts (IDR):** `BIGINT` whole Indonesian Rupiah (`CHECK (amount > 0)` or `CHECK (balance >= 0)`). Never use `FLOAT`, `REAL`, `DOUBLE PRECISION`, or `MONEY`.
- **Asset Quantities:** `NUMERIC(24, 8)` for exact decimal asset quantities.
- **Strings & Enums:** `TEXT` with explicit `CHECK (length(trim(col)) ...)` limits where bounded; evolving enum fields use `TEXT` + `CHECK (col IN (...))` instead of rigid `CREATE TYPE ... AS ENUM`.
- **Timezones & WIB Windows:** Store instants as `TIMESTAMPTZ NOT NULL DEFAULT now()`. Store WIB calendar dates as `DATE` (`YYYY-MM-DD`) and WIB billing/summary months as `year_month TEXT CHECK (year_month ~ '^\d{4}-(0[1-9]|1[0-2])$')`.

---

## 3. Entity-Relationship Diagram

```mermaid
erDiagram
    PLAN_TIER_CONFIGS ||--o{ USERS : "governs tier"
    USERS ||--o{ FCM_TOKENS : "registers"
    USERS ||--o{ USER_API_KEYS : "issues for AI"
    USERS ||--o{ SHARED_SPACES : "owns"
    USERS ||--o{ SPACE_MEMBERSHIPS : "joins"
    SHARED_SPACES ||--o{ SPACE_MEMBERSHIPS : "contains"
    SHARED_SPACES ||--o{ INVITE_CODES : "issues"
    SHARED_SPACES ||--o{ WALLETS : "owns"
    SHARED_SPACES ||--o{ CATEGORIES : "owns"
    SPACE_MEMBERSHIPS ||--o{ MEMBER_CATEGORY_PERMISSIONS : "granted"
    CATEGORIES ||--o{ MEMBER_CATEGORY_PERMISSIONS : "allows"
    CATEGORIES ||--o{ CATEGORIES : "parent of"

    WALLETS ||--o{ WALLET_TRANSFERS : "source or dest"
    WALLETS ||--o{ WALLET_BALANCE_ADJUSTMENTS : "reconciles"
    CATEGORIES ||--o{ BUDGETING_RULES : "income trigger"
    BUDGETING_RULES ||--o{ BUDGETING_RULE_LINES : "splits"
    CATEGORIES ||--o{ MONTHLY_CATEGORY_BUDGETS : "tracks monthly"

    WALLETS ||--o{ TRANSACTIONS : "funds"
    CATEGORIES ||--o{ TRANSACTIONS : "classifies"
    RECURRING_SCHEDULES ||--o{ TRANSACTIONS : "generates"
    RECURRING_SCHEDULES ||--o{ RECURRING_EXECUTION_LOGS : "records"
    TRANSACTIONS ||--o{ TRANSACTION_BUDGET_ALLOCATIONS : "allocates"

    DEBT_LOAN_PARTIES ||--o{ DEBT_LOAN_CONTRACTS : "groups"
    DEBT_LOAN_PARTIES ||--o{ DEBT_LOAN_EVENTS : "settles"
    DEBT_LOAN_EVENTS ||--o{ DEBT_LOAN_EVENT_ALLOCATIONS : "FIFO splits"
    DEBT_LOAN_CONTRACTS ||--o{ DEBT_LOAN_EVENT_ALLOCATIONS : "reduces"

    WALLETS ||--o{ ASSET_HOLDINGS : "RDN holds"
    ASSET_HOLDINGS ||--o{ ASSET_TRADES : "buys or sells"
    SHARED_SPACES ||--o{ MONTHLY_SUMMARY_SNAPSHOTS : "seals month"
    SHARED_SPACES ||--o{ NOTIFICATIONS : "emits"
    SHARED_SPACES ||--o{ AI_INGESTION_LOGS : "records AI parses"
    NOTIFICATIONS ||--o{ NOTIFICATION_RECIPIENTS : "delivers to"
```

---

## 4. Complete PostgreSQL Schema (32 Tables)

All tables below run in dependency order inside the `public` schema.

### 4.1 Global Tier Config, Users, and FCM Tokens

```sql
-- 1. Configurable Plan Tiers (Free, Pro, Enterprise)
CREATE TABLE plan_tier_configs (
    tier_name TEXT PRIMARY KEY CHECK (tier_name IN ('free', 'pro', 'enterprise')),
    additional_wallet_limit INT CHECK (additional_wallet_limit IS NULL OR additional_wallet_limit >= 0),
    max_members INT NOT NULL CHECK (max_members > 0),
    created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
    updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

INSERT INTO plan_tier_configs (tier_name, additional_wallet_limit, max_members)
VALUES
    ('free', 1, 1),
    ('pro', 5, 3),
    ('enterprise', NULL, 10)
ON CONFLICT (tier_name) DO NOTHING;

-- 2. Authenticated User Profiles (UUID aligned with Supabase Auth user id)
CREATE TABLE users (
    id UUID PRIMARY KEY,
    email TEXT NOT NULL UNIQUE CHECK (length(trim(email)) BETWEEN 3 AND 320),
    display_name TEXT CHECK (display_name IS NULL OR length(trim(display_name)) <= 120),
    photo_url TEXT,
    plan_tier TEXT NOT NULL DEFAULT 'free' REFERENCES plan_tier_configs(tier_name) ON DELETE RESTRICT,
    notification_preferences JSONB NOT NULL DEFAULT '{
        "budgetWarnings": true,
        "debtReminders": true,
        "push": true
    }'::jsonb,
    is_active BOOLEAN NOT NULL DEFAULT true,
    last_login_at TIMESTAMPTZ,
    created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
    updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

-- 3. Multi-Device Push Tokens
CREATE TABLE fcm_tokens (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    user_id UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    token TEXT NOT NULL UNIQUE CHECK (length(trim(token)) BETWEEN 10 AND 512),
    device_type TEXT NOT NULL CHECK (device_type IN ('android', 'ios', 'web')),
    created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
    updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

-- 3b. Revocable Personal API Keys (Scoped strictly to POST /api/v1/ai/ingest)
CREATE TABLE user_api_keys (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    user_id UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    name TEXT NOT NULL CHECK (length(trim(name)) BETWEEN 1 AND 80),
    key_hash TEXT NOT NULL UNIQUE,
    key_prefix TEXT NOT NULL CHECK (length(key_prefix) BETWEEN 6 AND 16),
    scopes TEXT[] NOT NULL DEFAULT ARRAY['ai:ingest']::TEXT[],
    last_used_at TIMESTAMPTZ,
    revoked_at TIMESTAMPTZ,
    created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);
```

### 4.2 Shared Spaces, Memberships, and Invite Codes

```sql
-- 4. Tenant Boundary (Sole Financial Workspace)
CREATE TABLE shared_spaces (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    name TEXT NOT NULL CHECK (length(trim(name)) BETWEEN 1 AND 120),
    owner_user_id UUID NOT NULL REFERENCES users(id) ON DELETE RESTRICT,
    created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
    updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

-- 5. Membership Binding (Live-checked per request for instant revocation)
CREATE TABLE space_memberships (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    space_id UUID NOT NULL REFERENCES shared_spaces(id) ON DELETE CASCADE,
    user_id UUID NOT NULL REFERENCES users(id) ON DELETE RESTRICT,
    role TEXT NOT NULL CHECK (role IN ('owner', 'member')),
    status TEXT NOT NULL DEFAULT 'active' CHECK (status IN ('active', 'suspended', 'removed')),
    joined_at TIMESTAMPTZ NOT NULL DEFAULT now(),
    suspended_at TIMESTAMPTZ,
    removed_at TIMESTAMPTZ,
    created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
    updated_at TIMESTAMPTZ NOT NULL DEFAULT now(),
    CHECK (role != 'owner' OR status = 'active'),
    CHECK (status != 'removed' OR removed_at IS NOT NULL)
);

-- INV-02: Max 1 active/suspended space per user; INV-13: 1 active owner per space
CREATE UNIQUE INDEX uq_space_memberships_one_active_space_per_user
    ON space_memberships (user_id)
    WHERE status IN ('active', 'suspended');

CREATE UNIQUE INDEX uq_space_memberships_one_owner_per_space
    ON space_memberships (space_id)
    WHERE role = 'owner' AND status = 'active';

CREATE UNIQUE INDEX uq_space_memberships_active_pair
    ON space_memberships (space_id, user_id)
    WHERE status IN ('active', 'suspended');

-- 6. Single-Use 24h Invite Codes (hashed at rest)
CREATE TABLE invite_codes (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    space_id UUID NOT NULL REFERENCES shared_spaces(id) ON DELETE CASCADE,
    code_hash TEXT NOT NULL UNIQUE,
    code_prefix TEXT NOT NULL CHECK (length(code_prefix) BETWEEN 4 AND 12),
    status TEXT NOT NULL DEFAULT 'active' CHECK (status IN ('active', 'used', 'expired', 'revoked')),
    expires_at TIMESTAMPTZ NOT NULL,
    created_by UUID NOT NULL REFERENCES users(id) ON DELETE RESTRICT,
    used_by UUID REFERENCES users(id) ON DELETE SET NULL,
    used_at TIMESTAMPTZ,
    revoked_at TIMESTAMPTZ,
    created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
    updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

-- 7. Invite Redemption Brute-Force Guard Log (NFR-02)
CREATE TABLE invite_code_attempts (
    id BIGINT GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
    user_id UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    succeeded BOOLEAN NOT NULL DEFAULT false,
    attempted_at TIMESTAMPTZ NOT NULL DEFAULT now()
);
```

### 4.3 Wallets, Transfers, and Balance Reconciliations

```sql
-- 8. Wallets (3 non-deletable defaults + additional wallets capped by Owner tier)
CREATE TABLE wallets (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    space_id UUID NOT NULL REFERENCES shared_spaces(id) ON DELETE CASCADE,
    name TEXT NOT NULL CHECK (length(trim(name)) BETWEEN 1 AND 100),
    type TEXT NOT NULL CHECK (type IN ('cash', 'bank', 'ewallet', 'rdn')),
    is_default BOOLEAN NOT NULL DEFAULT false,
    balance BIGINT NOT NULL DEFAULT 0 CHECK (balance >= 0),
    status TEXT NOT NULL DEFAULT 'active' CHECK (status IN ('active', 'blocked', 'archived')),
    description TEXT,
    archived_at TIMESTAMPTZ,
    created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
    updated_at TIMESTAMPTZ NOT NULL DEFAULT now(),
    CHECK (NOT is_default OR status = 'active'),
    CHECK (status != 'archived' OR balance = 0)
);

CREATE UNIQUE INDEX uq_wallets_active_name_per_space
    ON wallets (space_id, LOWER(name))
    WHERE status != 'archived';

-- 9. Append-Only Intra-Space Transfers
CREATE TABLE wallet_transfers (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    space_id UUID NOT NULL REFERENCES shared_spaces(id) ON DELETE CASCADE,
    source_wallet_id UUID NOT NULL REFERENCES wallets(id) ON DELETE RESTRICT,
    dest_wallet_id UUID NOT NULL REFERENCES wallets(id) ON DELETE RESTRICT,
    amount BIGINT NOT NULL CHECK (amount > 0),
    occurred_date DATE NOT NULL,
    occurred_at TIMESTAMPTZ NOT NULL,
    rdn_confirmed BOOLEAN NOT NULL DEFAULT false,
    note TEXT,
    created_by UUID NOT NULL REFERENCES users(id) ON DELETE RESTRICT,
    created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
    CHECK (source_wallet_id <> dest_wallet_id)
);

-- 10. Append-Only Opening Balance & Target-Balance Reconciliation Log
CREATE TABLE wallet_balance_adjustments (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    space_id UUID NOT NULL REFERENCES shared_spaces(id) ON DELETE CASCADE,
    wallet_id UUID NOT NULL REFERENCES wallets(id) ON DELETE RESTRICT,
    previous_balance BIGINT NOT NULL CHECK (previous_balance >= 0),
    target_balance BIGINT NOT NULL CHECK (target_balance >= 0),
    delta_amount BIGINT GENERATED ALWAYS AS (target_balance - previous_balance) STORED,
    occurred_date DATE NOT NULL,
    occurred_at TIMESTAMPTZ NOT NULL,
    note TEXT,
    created_by UUID NOT NULL REFERENCES users(id) ON DELETE RESTRICT,
    created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);
```

### 4.4 Categories, Member Permissions, Budgeting Rules, and Monthly Budgets

```sql
-- 11. Income & Expense Categories (includes optional subcategory self-reference & system "Dana Sisa")
CREATE TABLE categories (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    space_id UUID NOT NULL REFERENCES shared_spaces(id) ON DELETE CASCADE,
    parent_category_id UUID REFERENCES categories(id) ON DELETE RESTRICT,
    name TEXT NOT NULL CHECK (length(trim(name)) BETWEEN 1 AND 100),
    type TEXT NOT NULL CHECK (type IN ('income', 'expense')),
    icon TEXT NOT NULL DEFAULT 'tag',
    color TEXT NOT NULL DEFAULT '#64748B',
    is_system BOOLEAN NOT NULL DEFAULT false,
    status TEXT NOT NULL DEFAULT 'active' CHECK (status IN ('active', 'archived')),
    archived_at TIMESTAMPTZ,
    created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
    updated_at TIMESTAMPTZ NOT NULL DEFAULT now(),
    CHECK (parent_category_id IS DISTINCT FROM id),
    CHECK (NOT is_system OR (type = 'expense' AND parent_category_id IS NULL AND status = 'active'))
);

CREATE UNIQUE INDEX uq_categories_one_dana_sisa_per_space
    ON categories (space_id)
    WHERE is_system = true;

CREATE UNIQUE INDEX uq_categories_active_name
    ON categories (space_id, COALESCE(parent_category_id, '00000000-0000-0000-0000-000000000000'::uuid), type, LOWER(name))
    WHERE status = 'active';

-- 12. Granular Per-Category Spending Permission for Non-Owner Members
CREATE TABLE member_category_permissions (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    space_id UUID NOT NULL REFERENCES shared_spaces(id) ON DELETE CASCADE,
    membership_id UUID NOT NULL REFERENCES space_memberships(id) ON DELETE CASCADE,
    category_id UUID NOT NULL REFERENCES categories(id) ON DELETE CASCADE,
    granted_by UUID NOT NULL REFERENCES users(id) ON DELETE RESTRICT,
    granted_at TIMESTAMPTZ NOT NULL DEFAULT now(),
    UNIQUE (membership_id, category_id)
);

-- 13. Versioned Budgeting Rules (Max 1 Active + Max 1 Scheduled per Space)
CREATE TABLE budgeting_rules (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    space_id UUID NOT NULL REFERENCES shared_spaces(id) ON DELETE CASCADE,
    income_category_id UUID NOT NULL REFERENCES categories(id) ON DELETE RESTRICT,
    status TEXT NOT NULL CHECK (status IN ('scheduled', 'active', 'historical', 'canceled')),
    effective_month TEXT NOT NULL CHECK (effective_month ~ '^\d{4}-(0[1-9]|1[0-2])$'),
    activated_at TIMESTAMPTZ,
    retired_at TIMESTAMPTZ,
    created_by UUID NOT NULL REFERENCES users(id) ON DELETE RESTRICT,
    created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
    updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE UNIQUE INDEX uq_budgeting_rules_one_active_per_space
    ON budgeting_rules (space_id)
    WHERE status = 'active';

CREATE UNIQUE INDEX uq_budgeting_rules_one_scheduled_per_space
    ON budgeting_rules (space_id)
    WHERE status = 'scheduled';

-- 14. Percentage Split Lines (Service verifies sum == 100% and Expense categories only)
CREATE TABLE budgeting_rule_lines (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    rule_id UUID NOT NULL REFERENCES budgeting_rules(id) ON DELETE CASCADE,
    expense_category_id UUID NOT NULL REFERENCES categories(id) ON DELETE RESTRICT,
    percentage SMALLINT NOT NULL CHECK (percentage BETWEEN 1 AND 100),
    created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
    UNIQUE (rule_id, expense_category_id)
);

-- 15. Monthly Expense Category Budget Tracking ("Dana Sisa" carries opening_balance across months)
CREATE TABLE monthly_category_budgets (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    space_id UUID NOT NULL REFERENCES shared_spaces(id) ON DELETE CASCADE,
    category_id UUID NOT NULL REFERENCES categories(id) ON DELETE RESTRICT,
    year_month TEXT NOT NULL CHECK (year_month ~ '^\d{4}-(0[1-9]|1[0-2])$'),
    opening_balance BIGINT NOT NULL DEFAULT 0 CHECK (opening_balance >= 0),
    allocated_amount BIGINT NOT NULL DEFAULT 0 CHECK (allocated_amount >= 0),
    rollover_in_amount BIGINT NOT NULL DEFAULT 0 CHECK (rollover_in_amount >= 0),
    spent_amount BIGINT NOT NULL DEFAULT 0 CHECK (spent_amount >= 0),
    remaining_balance BIGINT NOT NULL DEFAULT 0 CHECK (remaining_balance >= 0),
    warning_notified BOOLEAN NOT NULL DEFAULT false,
    created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
    updated_at TIMESTAMPTZ NOT NULL DEFAULT now(),
    UNIQUE (space_id, year_month, category_id)
);
```

### 4.5 Recurring Schedules, Regular Transactions, and Allocations

```sql
-- 16. Recurring Schedules (Day-1 Rule Income & Any-Day Fixed Expenses; Owner-only)
CREATE TABLE recurring_schedules (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    space_id UUID NOT NULL REFERENCES shared_spaces(id) ON DELETE CASCADE,
    purpose TEXT NOT NULL CHECK (purpose IN ('rule_income', 'fixed_expense')),
    type TEXT NOT NULL CHECK (type IN ('income', 'expense')),
    frequency TEXT NOT NULL CHECK (frequency IN ('daily', 'weekly', 'monthly', 'yearly')),
    wallet_id UUID NOT NULL REFERENCES wallets(id) ON DELETE RESTRICT,
    category_id UUID NOT NULL REFERENCES categories(id) ON DELETE RESTRICT,
    amount BIGINT NOT NULL CHECK (amount > 0),
    day_of_week SMALLINT CHECK (day_of_week BETWEEN 0 AND 6),
    day_of_month SMALLINT CHECK (day_of_month BETWEEN 1 AND 31),
    month_of_year SMALLINT CHECK (month_of_year BETWEEN 1 AND 12),
    start_date DATE NOT NULL,
    end_date DATE,
    next_run_date DATE NOT NULL,
    last_run_date DATE,
    status TEXT NOT NULL DEFAULT 'active' CHECK (status IN ('active', 'paused', 'deleted')),
    note TEXT,
    created_by UUID NOT NULL REFERENCES users(id) ON DELETE RESTRICT,
    created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
    updated_at TIMESTAMPTZ NOT NULL DEFAULT now(),
    CHECK (
        (purpose = 'rule_income' AND type = 'income' AND frequency = 'monthly' AND day_of_month = 1)
        OR (purpose = 'fixed_expense' AND type = 'expense')
    ),
    CHECK (end_date IS NULL OR end_date >= start_date)
);

-- 17. Regular Income & Expense Transactions (Non-RDN wallets only; enforced in ACID service)
CREATE TABLE transactions (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    space_id UUID NOT NULL REFERENCES shared_spaces(id) ON DELETE CASCADE,
    type TEXT NOT NULL CHECK (type IN ('income', 'expense')),
    wallet_id UUID NOT NULL REFERENCES wallets(id) ON DELETE RESTRICT,
    category_id UUID NOT NULL REFERENCES categories(id) ON DELETE RESTRICT,
    amount BIGINT NOT NULL CHECK (amount > 0),
    occurred_date DATE NOT NULL,
    occurred_at TIMESTAMPTZ NOT NULL,
    year_month TEXT NOT NULL CHECK (year_month ~ '^\d{4}-(0[1-9]|1[0-2])$'),
    note TEXT,
    source TEXT NOT NULL DEFAULT 'manual' CHECK (source IN ('manual', 'ocr', 'recurring', 'ai_chat')),
    ocr_submission_key TEXT CHECK (ocr_submission_key IS NULL OR length(trim(ocr_submission_key)) BETWEEN 8 AND 128),
    recurring_schedule_id UUID REFERENCES recurring_schedules(id) ON DELETE SET NULL,
    created_by UUID NOT NULL REFERENCES users(id) ON DELETE RESTRICT,
    updated_by UUID REFERENCES users(id) ON DELETE SET NULL,
    is_deleted BOOLEAN NOT NULL DEFAULT false,
    deleted_at TIMESTAMPTZ,
    deleted_by UUID REFERENCES users(id) ON DELETE SET NULL,
    created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
    updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

-- Per-scan OCR deduplication inside Shared Space (survives mobile retries)
CREATE UNIQUE INDEX uq_transactions_space_ocr_key
    ON transactions (space_id, ocr_submission_key)
    WHERE ocr_submission_key IS NOT NULL;

-- 18. Income-to-Budget Allocation Breakdown (100% Manual, Rule Split, or Rounding Remainder)
CREATE TABLE transaction_budget_allocations (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    space_id UUID NOT NULL REFERENCES shared_spaces(id) ON DELETE CASCADE,
    transaction_id UUID NOT NULL REFERENCES transactions(id) ON DELETE CASCADE,
    category_id UUID NOT NULL REFERENCES categories(id) ON DELETE RESTRICT,
    allocation_kind TEXT NOT NULL CHECK (allocation_kind IN ('manual', 'rule', 'rounding_remainder')),
    amount BIGINT NOT NULL CHECK (amount > 0),
    created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

-- 19. Recurring Execution Audit & Manual Catch-Up Log
CREATE TABLE recurring_execution_logs (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    space_id UUID NOT NULL REFERENCES shared_spaces(id) ON DELETE CASCADE,
    schedule_id UUID NOT NULL REFERENCES recurring_schedules(id) ON DELETE CASCADE,
    scheduled_date DATE NOT NULL,
    status TEXT NOT NULL CHECK (status IN ('succeeded', 'failed', 'manually_retried')),
    transaction_id UUID REFERENCES transactions(id) ON DELETE SET NULL,
    failure_reason TEXT,
    executed_at TIMESTAMPTZ NOT NULL DEFAULT now(),
    retried_at TIMESTAMPTZ,
    retried_by UUID REFERENCES users(id) ON DELETE SET NULL,
    UNIQUE (schedule_id, scheduled_date)
);
```

### 4.6 Party-Grouped Debts and Loans (Principal-Only + FIFO)

```sql
-- 20. Counterparties Grouping Active Debts & Loans
CREATE TABLE debt_loan_parties (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    space_id UUID NOT NULL REFERENCES shared_spaces(id) ON DELETE CASCADE,
    name TEXT NOT NULL CHECK (length(trim(name)) BETWEEN 1 AND 120),
    contact TEXT,
    note TEXT,
    created_by UUID NOT NULL REFERENCES users(id) ON DELETE RESTRICT,
    created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
    updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE UNIQUE INDEX uq_debt_loan_parties_name_per_space
    ON debt_loan_parties (space_id, LOWER(name));

-- 21. Principal-Only Debt & Loan Contracts
CREATE TABLE debt_loan_contracts (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    space_id UUID NOT NULL REFERENCES shared_spaces(id) ON DELETE CASCADE,
    party_id UUID NOT NULL REFERENCES debt_loan_parties(id) ON DELETE RESTRICT,
    direction TEXT NOT NULL CHECK (direction IN ('debt', 'loan')),
    principal_amount BIGINT NOT NULL CHECK (principal_amount > 0),
    remaining_balance BIGINT NOT NULL CHECK (remaining_balance >= 0 AND remaining_balance <= principal_amount),
    due_date DATE,
    status TEXT NOT NULL DEFAULT 'active' CHECK (status IN ('active', 'completed')),
    note TEXT,
    completed_at TIMESTAMPTZ,
    created_by UUID NOT NULL REFERENCES users(id) ON DELETE RESTRICT,
    created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
    updated_at TIMESTAMPTZ NOT NULL DEFAULT now(),
    CHECK (
        (status = 'active' AND remaining_balance > 0 AND completed_at IS NULL)
        OR (status = 'completed' AND remaining_balance = 0)
    )
);

-- 22. Append-Only Debt/Loan Cash Events (separated from regular income/expense in summaries)
CREATE TABLE debt_loan_events (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    space_id UUID NOT NULL REFERENCES shared_spaces(id) ON DELETE CASCADE,
    party_id UUID NOT NULL REFERENCES debt_loan_parties(id) ON DELETE RESTRICT,
    kind TEXT NOT NULL CHECK (kind IN ('borrow', 'debt_repayment', 'lend', 'loan_repayment')),
    wallet_id UUID NOT NULL REFERENCES wallets(id) ON DELETE RESTRICT,
    expense_category_id UUID NOT NULL REFERENCES categories(id) ON DELETE RESTRICT,
    amount BIGINT NOT NULL CHECK (amount > 0),
    occurred_date DATE NOT NULL,
    occurred_at TIMESTAMPTZ NOT NULL,
    year_month TEXT NOT NULL CHECK (year_month ~ '^\d{4}-(0[1-9]|1[0-2])$'),
    note TEXT,
    created_by UUID NOT NULL REFERENCES users(id) ON DELETE RESTRICT,
    created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

-- 23. Immutable FIFO Contract Allocation Entries
CREATE TABLE debt_loan_event_allocations (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    space_id UUID NOT NULL REFERENCES shared_spaces(id) ON DELETE CASCADE,
    event_id UUID NOT NULL REFERENCES debt_loan_events(id) ON DELETE CASCADE,
    contract_id UUID NOT NULL REFERENCES debt_loan_contracts(id) ON DELETE RESTRICT,
    applied_amount BIGINT NOT NULL CHECK (applied_amount > 0),
    created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
    UNIQUE (event_id, contract_id)
);
```

### 4.7 Asset Holdings and Append-Only Trades (`RDN` Only)

```sql
-- 24. Investment Positions Grouped per (RDN Wallet, AssetType, Symbol)
CREATE TABLE asset_holdings (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    space_id UUID NOT NULL REFERENCES shared_spaces(id) ON DELETE CASCADE,
    rdn_wallet_id UUID NOT NULL REFERENCES wallets(id) ON DELETE RESTRICT,
    asset_type TEXT NOT NULL CHECK (asset_type IN ('stock', 'crypto', 'gold', 'sbn', 'rdpu', 'bond')),
    symbol TEXT NOT NULL CHECK (length(trim(symbol)) BETWEEN 1 AND 50),
    name TEXT NOT NULL CHECK (length(trim(name)) BETWEEN 1 AND 120),
    quantity NUMERIC(24, 8) NOT NULL DEFAULT 0 CHECK (quantity >= 0),
    total_cost_basis BIGINT NOT NULL DEFAULT 0 CHECK (total_cost_basis >= 0),
    created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
    updated_at TIMESTAMPTZ NOT NULL DEFAULT now(),
    CHECK (quantity > 0 OR total_cost_basis = 0)
);

CREATE UNIQUE INDEX uq_asset_holdings_per_rdn_asset
    ON asset_holdings (rdn_wallet_id, asset_type, UPPER(symbol));

-- 25. Append-Only Asset Buy/Sell Trades
CREATE TABLE asset_trades (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    space_id UUID NOT NULL REFERENCES shared_spaces(id) ON DELETE CASCADE,
    holding_id UUID NOT NULL REFERENCES asset_holdings(id) ON DELETE RESTRICT,
    rdn_wallet_id UUID NOT NULL REFERENCES wallets(id) ON DELETE RESTRICT,
    side TEXT NOT NULL CHECK (side IN ('buy', 'sell')),
    expense_category_id UUID REFERENCES categories(id) ON DELETE RESTRICT,
    quantity_delta NUMERIC(24, 8) NOT NULL CHECK (quantity_delta > 0),
    total_amount BIGINT NOT NULL CHECK (total_amount >= 0),
    cost_basis_removed BIGINT CHECK (cost_basis_removed >= 0),
    occurred_date DATE NOT NULL,
    occurred_at TIMESTAMPTZ NOT NULL,
    year_month TEXT NOT NULL CHECK (year_month ~ '^\d{4}-(0[1-9]|1[0-2])$'),
    note TEXT,
    created_by UUID NOT NULL REFERENCES users(id) ON DELETE RESTRICT,
    created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
    CHECK (
        (side = 'buy' AND expense_category_id IS NOT NULL AND total_amount > 0 AND cost_basis_removed IS NULL)
        OR (side = 'sell' AND expense_category_id IS NULL AND cost_basis_removed IS NOT NULL)
    )
);
```

### 4.8 Closed-Month Snapshots, Notifications, and Cron Operations

```sql
-- 26. Immutable Closed-Month Summary Snapshots (O(1) Historical Reads; ARCH-08)
CREATE TABLE monthly_summary_snapshots (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    space_id UUID NOT NULL REFERENCES shared_spaces(id) ON DELETE CASCADE,
    year_month TEXT NOT NULL CHECK (year_month ~ '^\d{4}-(0[1-9]|1[0-2])$'),
    total_regular_income BIGINT NOT NULL DEFAULT 0 CHECK (total_regular_income >= 0),
    total_regular_expense BIGINT NOT NULL DEFAULT 0 CHECK (total_regular_expense >= 0),
    net_regular_cashflow BIGINT GENERATED ALWAYS AS (total_regular_income - total_regular_expense) STORED,
    total_asset_purchases BIGINT NOT NULL DEFAULT 0 CHECK (total_asset_purchases >= 0),
    total_asset_sales BIGINT NOT NULL DEFAULT 0 CHECK (total_asset_sales >= 0),
    total_borrowed BIGINT NOT NULL DEFAULT 0 CHECK (total_borrowed >= 0),
    total_debt_repaid BIGINT NOT NULL DEFAULT 0 CHECK (total_debt_repaid >= 0),
    total_lent BIGINT NOT NULL DEFAULT 0 CHECK (total_lent >= 0),
    total_loan_collected BIGINT NOT NULL DEFAULT 0 CHECK (total_loan_collected >= 0),
    dana_sisa_opening BIGINT NOT NULL DEFAULT 0 CHECK (dana_sisa_opening >= 0),
    dana_sisa_inflows BIGINT NOT NULL DEFAULT 0 CHECK (dana_sisa_inflows >= 0),
    dana_sisa_spent BIGINT NOT NULL DEFAULT 0 CHECK (dana_sisa_spent >= 0),
    dana_sisa_rollover_in BIGINT NOT NULL DEFAULT 0 CHECK (dana_sisa_rollover_in >= 0),
    dana_sisa_closing BIGINT NOT NULL DEFAULT 0 CHECK (dana_sisa_closing >= 0),
    dana_sisa_usage_pct NUMERIC(5, 2) NOT NULL DEFAULT 0.00 CHECK (dana_sisa_usage_pct >= 0),
    category_breakdown JSONB NOT NULL DEFAULT '[]'::jsonb,
    sealed_at TIMESTAMPTZ NOT NULL DEFAULT now(),
    created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
    updated_at TIMESTAMPTZ NOT NULL DEFAULT now(),
    UNIQUE (space_id, year_month)
);

-- 27. Space Broadcast Notifications
CREATE TABLE notifications (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    space_id UUID REFERENCES shared_spaces(id) ON DELETE CASCADE,
    event_type TEXT NOT NULL,
    priority TEXT NOT NULL DEFAULT 'medium' CHECK (priority IN ('low', 'medium', 'high', 'urgent')),
    title TEXT NOT NULL,
    message TEXT NOT NULL,
    related_entity_type TEXT,
    related_entity_id UUID,
    metadata JSONB NOT NULL DEFAULT '{}'::jsonb,
    created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

-- 28. Per-Member Inbox Read & FCM Delivery State
CREATE TABLE notification_recipients (
    notification_id UUID NOT NULL REFERENCES notifications(id) ON DELETE CASCADE,
    user_id UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    is_read BOOLEAN NOT NULL DEFAULT false,
    read_at TIMESTAMPTZ,
    fcm_dispatched_at TIMESTAMPTZ,
    PRIMARY KEY (notification_id, user_id)
);

-- 29. AI Text Intake Audit, Rate-Limit & Idempotency Log
CREATE TABLE ai_ingestion_logs (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    space_id UUID NOT NULL REFERENCES shared_spaces(id) ON DELETE CASCADE,
    user_id UUID NOT NULL REFERENCES users(id) ON DELETE RESTRICT,
    source_channel TEXT NOT NULL CHECK (source_channel IN ('telegram', 'web', 'android', 'ios', 'external')),
    mode TEXT NOT NULL CHECK (mode IN ('preview', 'commit')),
    idempotency_key TEXT CHECK (idempotency_key IS NULL OR length(trim(idempotency_key)) BETWEEN 8 AND 128),
    status TEXT NOT NULL CHECK (status IN ('previewed', 'committed', 'ambiguous', 'unsupported', 'rejected', 'provider_error')),
    detected_operation TEXT CHECK (detected_operation IS NULL OR detected_operation IN ('expense', 'borrow', 'debt_repayment', 'lend', 'loan_repayment')),
    result_entity_type TEXT CHECK (result_entity_type IS NULL OR result_entity_type IN ('transaction', 'debt_loan_event')),
    result_entity_id UUID,
    model_name TEXT NOT NULL,
    latency_ms INT NOT NULL CHECK (latency_ms >= 0),
    error_code TEXT,
    created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE UNIQUE INDEX uq_ai_ingestion_commit_idempotency
    ON ai_ingestion_logs (space_id, idempotency_key)
    WHERE mode = 'commit' AND idempotency_key IS NOT NULL AND status = 'committed';

-- 30. Per-Space Cron Idempotency Guard
CREATE TABLE space_job_idempotency (
    space_id UUID NOT NULL REFERENCES shared_spaces(id) ON DELETE CASCADE,
    job_type TEXT NOT NULL CHECK (job_type IN ('month_end_reset', 'daily_rule_income', 'daily_due_debt_reminder')),
    period_key TEXT NOT NULL,
    completed_at TIMESTAMPTZ NOT NULL DEFAULT now(),
    PRIMARY KEY (space_id, job_type, period_key)
);

-- 31. Global Internal Cron Run Audit Log (NFR-04)
CREATE TABLE job_execution_logs (
    id BIGINT GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
    job_name TEXT NOT NULL CHECK (job_name IN ('month-end-reset', 'daily-wib')),
    target_wib_date DATE NOT NULL,
    status TEXT NOT NULL CHECK (status IN ('running', 'succeeded', 'partial_failed', 'failed')),
    spaces_processed INT NOT NULL DEFAULT 0 CHECK (spaces_processed >= 0),
    spaces_succeeded INT NOT NULL DEFAULT 0 CHECK (spaces_succeeded >= 0),
    spaces_failed INT NOT NULL DEFAULT 0 CHECK (spaces_failed >= 0),
    error_summary TEXT,
    started_at TIMESTAMPTZ NOT NULL DEFAULT now(),
    finished_at TIMESTAMPTZ
);
```

---

## 5. Indexing Strategy (FK Coverage and Hot Query Paths)

PostgreSQL does **not** create indexes automatically on foreign key columns. Every foreign key column and every hot query path (live membership check, open-month summary aggregation, FIFO locking, due recurring/debt jobs, and unread notification inbox) must be indexed:

```sql
-- Identity, Membership & Invite Rate-Limiting
CREATE INDEX idx_users_plan_tier ON users (plan_tier);
CREATE INDEX idx_fcm_tokens_user_id ON fcm_tokens (user_id);
CREATE INDEX idx_user_api_keys_user_active ON user_api_keys (user_id, created_at DESC) WHERE revoked_at IS NULL;
CREATE INDEX idx_shared_spaces_owner_user_id ON shared_spaces (owner_user_id);
CREATE INDEX idx_space_memberships_space_joined
    ON space_memberships (space_id, status, joined_at ASC);
CREATE INDEX idx_invite_codes_space_active
    ON invite_codes (space_id, status, expires_at DESC);
CREATE INDEX idx_invite_codes_created_by ON invite_codes (created_by);
CREATE INDEX idx_invite_codes_used_by ON invite_codes (used_by) WHERE used_by IS NOT NULL;
CREATE INDEX idx_invite_attempts_recent_failures
    ON invite_code_attempts (user_id, attempted_at DESC)
    WHERE succeeded = false;

-- Wallets & Balance Operations
CREATE INDEX idx_wallets_space_created ON wallets (space_id, is_default DESC, created_at ASC);
CREATE INDEX idx_wallet_transfers_space_date ON wallet_transfers (space_id, occurred_date DESC, created_at DESC);
CREATE INDEX idx_wallet_transfers_source_wallet ON wallet_transfers (source_wallet_id);
CREATE INDEX idx_wallet_transfers_dest_wallet ON wallet_transfers (dest_wallet_id);
CREATE INDEX idx_wallet_transfers_created_by ON wallet_transfers (created_by);
CREATE INDEX idx_wallet_adjustments_wallet_date ON wallet_balance_adjustments (wallet_id, occurred_date DESC, created_at DESC);
CREATE INDEX idx_wallet_adjustments_space_date ON wallet_balance_adjustments (space_id, occurred_date DESC);
CREATE INDEX idx_wallet_adjustments_created_by ON wallet_balance_adjustments (created_by);

-- Categories, Permissions & Budgeting
CREATE INDEX idx_categories_space_type ON categories (space_id, type, status);
CREATE INDEX idx_categories_parent ON categories (parent_category_id) WHERE parent_category_id IS NOT NULL;
CREATE INDEX idx_member_cat_perms_space ON member_category_permissions (space_id);
CREATE INDEX idx_member_cat_perms_category ON member_category_permissions (category_id);
CREATE INDEX idx_member_cat_perms_granted_by ON member_category_permissions (granted_by);
CREATE INDEX idx_budgeting_rules_space_status ON budgeting_rules (space_id, status, created_at DESC);
CREATE INDEX idx_budgeting_rules_income_cat ON budgeting_rules (income_category_id);
CREATE INDEX idx_budgeting_rules_created_by ON budgeting_rules (created_by);
CREATE INDEX idx_budgeting_rule_lines_cat ON budgeting_rule_lines (expense_category_id);
CREATE INDEX idx_monthly_budgets_category ON monthly_category_budgets (category_id);

-- Recurring & Transactions (Open-Month Summary & Paginated Feed)
CREATE INDEX idx_recurring_due_active ON recurring_schedules (next_run_date) WHERE status = 'active';
CREATE INDEX idx_recurring_space_status ON recurring_schedules (space_id, status);
CREATE INDEX idx_recurring_wallet ON recurring_schedules (wallet_id);
CREATE INDEX idx_recurring_category ON recurring_schedules (category_id);
CREATE INDEX idx_recurring_created_by ON recurring_schedules (created_by);
CREATE INDEX idx_recurring_logs_space_date ON recurring_execution_logs (space_id, scheduled_date DESC);
CREATE INDEX idx_recurring_logs_tx ON recurring_execution_logs (transaction_id) WHERE transaction_id IS NOT NULL;
CREATE INDEX idx_recurring_logs_retried_by ON recurring_execution_logs (retried_by) WHERE retried_by IS NOT NULL;

CREATE INDEX idx_tx_space_feed
    ON transactions (space_id, occurred_date DESC, created_at DESC)
    WHERE is_deleted = false;
CREATE INDEX idx_tx_open_month_summary
    ON transactions (space_id, year_month, type, category_id)
    INCLUDE (amount)
    WHERE is_deleted = false;
CREATE INDEX idx_tx_wallet ON transactions (wallet_id);
CREATE INDEX idx_tx_category ON transactions (category_id);
CREATE INDEX idx_tx_recurring_schedule ON transactions (recurring_schedule_id) WHERE recurring_schedule_id IS NOT NULL;
CREATE INDEX idx_tx_created_by ON transactions (created_by);
CREATE INDEX idx_tx_updated_by ON transactions (updated_by) WHERE updated_by IS NOT NULL;
CREATE INDEX idx_tx_deleted_by ON transactions (deleted_by) WHERE deleted_by IS NOT NULL;

CREATE INDEX idx_tx_alloc_space_cat ON transaction_budget_allocations (space_id, category_id, created_at DESC);
CREATE INDEX idx_tx_alloc_tx ON transaction_budget_allocations (transaction_id);
CREATE INDEX idx_tx_alloc_cat ON transaction_budget_allocations (category_id);

-- Debts & Loans (Party Grouping, FIFO Locking, Due Reminders)
CREATE INDEX idx_debt_parties_created_by ON debt_loan_parties (created_by);
CREATE INDEX idx_debt_contracts_fifo_active
    ON debt_loan_contracts (space_id, party_id, direction, created_at ASC, id ASC)
    WHERE status = 'active';
CREATE INDEX idx_debt_contracts_due_reminders
    ON debt_loan_contracts (space_id, due_date)
    WHERE status = 'active' AND due_date IS NOT NULL;
CREATE INDEX idx_debt_contracts_party ON debt_loan_contracts (party_id);
CREATE INDEX idx_debt_contracts_created_by ON debt_loan_contracts (created_by);

CREATE INDEX idx_debt_events_space_month ON debt_loan_events (space_id, year_month, kind) INCLUDE (amount);
CREATE INDEX idx_debt_events_party ON debt_loan_events (party_id, occurred_date DESC);
CREATE INDEX idx_debt_events_wallet ON debt_loan_events (wallet_id);
CREATE INDEX idx_debt_events_category ON debt_loan_events (expense_category_id);
CREATE INDEX idx_debt_events_created_by ON debt_loan_events (created_by);
CREATE INDEX idx_debt_alloc_space ON debt_loan_event_allocations (space_id);
CREATE INDEX idx_debt_alloc_contract ON debt_loan_event_allocations (contract_id);

-- Assets
CREATE INDEX idx_asset_holdings_space ON asset_holdings (space_id);
CREATE INDEX idx_asset_trades_space_month ON asset_trades (space_id, year_month, side) INCLUDE (total_amount);
CREATE INDEX idx_asset_trades_holding ON asset_trades (holding_id, occurred_date DESC);
CREATE INDEX idx_asset_trades_rdn_wallet ON asset_trades (rdn_wallet_id);
CREATE INDEX idx_asset_trades_expense_cat ON asset_trades (expense_category_id) WHERE expense_category_id IS NOT NULL;
CREATE INDEX idx_asset_trades_created_by ON asset_trades (created_by);

-- Notifications & Jobs
CREATE INDEX idx_notifications_space_created ON notifications (space_id, created_at DESC);
CREATE INDEX idx_notif_recipients_user_all
    ON notification_recipients (user_id, notification_id DESC);
CREATE INDEX idx_notif_recipients_user_unread
    ON notification_recipients (user_id, notification_id DESC)
    WHERE is_read = false;
CREATE INDEX idx_ai_logs_user_recent ON ai_ingestion_logs (user_id, created_at DESC);
CREATE INDEX idx_ai_logs_space_recent ON ai_ingestion_logs (space_id, created_at DESC);
CREATE INDEX idx_job_exec_logs_lookup ON job_execution_logs (job_name, target_wib_date DESC);
```

---

## 6. Row-Level Security (RLS) Deny-All Hardening

Per **Backend-Only Data Access** (`ARCH-04` and `NFR-01`), clients never query Supabase PostgreSQL directly. Every table has RLS enabled with **zero permissive policies** for Supabase's `anon` and `authenticated` roles, plus direct privilege revocation:

```sql
-- Apply to all 32 application tables in public schema
ALTER TABLE plan_tier_configs ENABLE ROW LEVEL SECURITY;
ALTER TABLE users ENABLE ROW LEVEL SECURITY;
ALTER TABLE fcm_tokens ENABLE ROW LEVEL SECURITY;
ALTER TABLE user_api_keys ENABLE ROW LEVEL SECURITY;
ALTER TABLE shared_spaces ENABLE ROW LEVEL SECURITY;
ALTER TABLE space_memberships ENABLE ROW LEVEL SECURITY;
ALTER TABLE invite_codes ENABLE ROW LEVEL SECURITY;
ALTER TABLE invite_code_attempts ENABLE ROW LEVEL SECURITY;
ALTER TABLE wallets ENABLE ROW LEVEL SECURITY;
ALTER TABLE wallet_transfers ENABLE ROW LEVEL SECURITY;
ALTER TABLE wallet_balance_adjustments ENABLE ROW LEVEL SECURITY;
ALTER TABLE categories ENABLE ROW LEVEL SECURITY;
ALTER TABLE member_category_permissions ENABLE ROW LEVEL SECURITY;
ALTER TABLE budgeting_rules ENABLE ROW LEVEL SECURITY;
ALTER TABLE budgeting_rule_lines ENABLE ROW LEVEL SECURITY;
ALTER TABLE monthly_category_budgets ENABLE ROW LEVEL SECURITY;
ALTER TABLE recurring_schedules ENABLE ROW LEVEL SECURITY;
ALTER TABLE transactions ENABLE ROW LEVEL SECURITY;
ALTER TABLE transaction_budget_allocations ENABLE ROW LEVEL SECURITY;
ALTER TABLE recurring_execution_logs ENABLE ROW LEVEL SECURITY;
ALTER TABLE debt_loan_parties ENABLE ROW LEVEL SECURITY;
ALTER TABLE debt_loan_contracts ENABLE ROW LEVEL SECURITY;
ALTER TABLE debt_loan_events ENABLE ROW LEVEL SECURITY;
ALTER TABLE debt_loan_event_allocations ENABLE ROW LEVEL SECURITY;
ALTER TABLE asset_holdings ENABLE ROW LEVEL SECURITY;
ALTER TABLE asset_trades ENABLE ROW LEVEL SECURITY;
ALTER TABLE monthly_summary_snapshots ENABLE ROW LEVEL SECURITY;
ALTER TABLE notifications ENABLE ROW LEVEL SECURITY;
ALTER TABLE notification_recipients ENABLE ROW LEVEL SECURITY;
ALTER TABLE ai_ingestion_logs ENABLE ROW LEVEL SECURITY;
ALTER TABLE space_job_idempotency ENABLE ROW LEVEL SECURITY;
ALTER TABLE job_execution_logs ENABLE ROW LEVEL SECURITY;

REVOKE ALL ON ALL TABLES IN SCHEMA public FROM anon, authenticated;
REVOKE ALL ON ALL SEQUENCES IN SCHEMA public FROM anon, authenticated;
```

---

## 7. ACID Transaction and Canonical Locking Patterns

### Canonical `SELECT ... FOR UPDATE` Pattern (Deadlock Prevention)

Every mutating Service transaction acquires row locks in the fixed order `shared_spaces` → `wallets (ORDER BY id ASC)` → `monthly_category_budgets (ORDER BY category_id ASC)` → `debt_loan_contracts (ORDER BY created_at ASC, id ASC)` / `asset_holdings`.

Example SQL sequence for a concurrent `WalletTransfer`:

```sql
BEGIN;

-- 1. Lock Shared Space (verifies tenant exists and serializes tier/close state if needed)
SELECT id FROM shared_spaces WHERE id = $1 FOR UPDATE;

-- 2. Lock BOTH wallets in ascending UUID order so A->B and B->A never deadlock
SELECT id, type, status, balance
FROM wallets
WHERE space_id = $1 AND id IN ($2, $3)
ORDER BY id ASC
FOR UPDATE;

-- 3. Service validates: count = 2, both status = 'active', if either type = 'rdn' then rdnConfirmed = true, source.balance >= amount
UPDATE wallets SET balance = balance - $4, updated_at = now() WHERE id = $2;
UPDATE wallets SET balance = balance + $4, updated_at = now() WHERE id = $3;

INSERT INTO wallet_transfers (...) VALUES (...);

COMMIT;
```

### Invariant Enforcement Split (DB Constraints vs Service ACID)

| Invariant Group                                                          | Enforced by PostgreSQL Constraint / Index                  | Enforced Inside Service Layer ACID Transaction                                     |
| ------------------------------------------------------------------------ | ---------------------------------------------------------- | ---------------------------------------------------------------------------------- |
| Non-negative wallet/budget/debt/holding balances (`INV-03`, `04`, `15`)  | `CHECK (balance >= 0)`, `CHECK (remaining_balance >= 0)`   | Reject early with descriptive `400` / `422` domain errors before attempting update |
| Single space per user & 1 active owner (`INV-02`, `13`)                  | Partial `UNIQUE` indexes on `space_memberships`            | Live membership check in middleware + tier member/wallet quota calculation         |
| `"Dana Sisa"` protection & mandatory note (`INV-11`)                     | Partial unique `is_system` + `CHECK` on `categories`       | Enforce `note` `>= 3` non-whitespace chars & block archive/reset of `"Dana Sisa"`  |
| 100% budgeting rule & floor-rounding conservation (`INV-08`, `09`, `10`) | `1 active` + `1 scheduled` partial unique indexes on rules | Verify exact sum `= 100%` (or manual sum `= A`), compute `floor`, route remainder  |
| OCR duplicate scan rejection (`4.9` in `02-domain-model.md`)             | `UNIQUE (space_id, ocr_submission_key)` partial index      | Catch `23505` / pre-check key and return clean domain conflict/dedup response      |
| Period lock, RDN restrictions, FIFO splits (`INV-07`, `12`, `14`)        | `CHECK` on `asset_trades` & `debt_loan_contracts` status   | Enforce open-month WIB date check, `RDN` vs non-`RDN` rules, and FIFO allocation   |

---

## 8. Supabase `pg_cron` + `pg_net` Job Configuration Reference

Scheduled jobs run via Supabase extensions `pg_cron` and `pg_net` calling the Vercel `syd1` endpoints, retrieving the endpoint URL and `CRON_SECRET` from Supabase Vault (never hardcoded in migrations):

> **Batch Cursor Note (`NFR-01`):** Each internal job invocation processes at most `20` spaces and returns `nextCursorSpaceId` (`null` when finished). Beyond `20` active spaces, schedule a thin orchestrator (e.g., Supabase Edge Function or GitHub Actions loop) to keep invoking the endpoint with `{ "cursorSpaceId": "<nextCursorSpaceId>" }` until `nextCursorSpaceId` is `null`.

```sql
CREATE EXTENSION IF NOT EXISTS pg_cron;
CREATE EXTENSION IF NOT EXISTS pg_net;

-- 23:59 WIB daily check (16:59 UTC); Express verifies isLastDayOfWibMonth(nowWib)
SELECT cron.schedule(
    'fukuro-month-end-reset',
    '59 16 * * *',
    $$
    SELECT net.http_post(
        url := (SELECT decrypted_secret FROM vault.decrypted_secrets WHERE name = 'fukuro_api_base_url') || '/api/internal/jobs/month-end-reset',
        headers := jsonb_build_object(
            'Content-Type', 'application/json',
            'x-cron-secret', (SELECT decrypted_secret FROM vault.decrypted_secrets WHERE name = 'fukuro_cron_secret')
        ),
        body := '{}'::jsonb
    );
    $$
);

-- 00:05 WIB daily automation (17:05 UTC previous UTC calendar day)
SELECT cron.schedule(
    'fukuro-daily-wib',
    '5 17 * * *',
    $$
    SELECT net.http_post(
        url := (SELECT decrypted_secret FROM vault.decrypted_secrets WHERE name = 'fukuro_api_base_url') || '/api/internal/jobs/daily-wib',
        headers := jsonb_build_object(
            'Content-Type', 'application/json',
            'x-cron-secret', (SELECT decrypted_secret FROM vault.decrypted_secrets WHERE name = 'fukuro_cron_secret')
        ),
        body := '{}'::jsonb
    );
    $$
);
```

---

## 9. Drizzle ORM and Migration Guidelines

1. **Pool Separation:** Application runtime uses Supabase's **Transaction Pooler** (`DATABASE_URL`, port `6543`) with `prepare: false` and `max: 1–3`. Schema migrations via `drizzle-kit` use **`DIRECT_URL`** (port `5432`).
2. **Forward-Only SQL Migrations:** Store Drizzle-generated migrations in `src/db/migrations/` and review generated DDL before applying to production.
3. **Idempotent Constraint Edits:** PostgreSQL does not support `ADD CONSTRAINT IF NOT EXISTS`. Any hand-written migration adding a constraint must check `pg_constraint` inside a `DO $$ BEGIN ... END $$;` block.
4. **Explicit `updated_at`:** Update `updated_at = now()` explicitly in Drizzle repository `UPDATE` queries rather than attaching PostgreSQL `BEFORE UPDATE` triggers everywhere, keeping persistence behavior uniform and transparent.

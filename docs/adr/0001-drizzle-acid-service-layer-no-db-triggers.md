# ADR-0001: Use Drizzle ORM with Explicit ACID Service Transactions (No DB Triggers)

- **Status:** Accepted
- **Date:** 2026-11-27

## Context

The legacy prototype relied on `@supabase/supabase-js` HTTP PostgREST calls (which do not support multi-step interactive database transactions) combined with 4 PostgreSQL `AFTER INSERT/UPDATE/DELETE` triggers to adjust wallet balances, monthly budgets, goals, and debt statuses (legacy prototype schema). In v1, Priority #1 is financial correctness across complex atomic flows: 100% manual/rule budget allocations with floor-rounding remainder to `"Dana Sisa"`, opposing concurrent transfers, symmetric party-grouped FIFO debt/loan settlements, and proportional average-cost asset sales.

## Decision Drivers

- **Priority #1 Financial Correctness:** Multi-table mutations must succeed or roll back atomically.
- **Deadlock Safety:** Concurrent transfers and shared-space writes require strict deterministic row locking (`SELECT ... FOR UPDATE`).
- **Maintainability:** One source of truth in strict TypeScript (`src/modules/*/service.ts`), easily testable with Vitest + Supertest.
- **Timezone Correctness:** Legacy trigger `to_char(NEW.date, 'YYYY-MM')` introduced subtle UTC vs `Asia/Jakarta` (WIB) bugs.

## Considered Options

### Option 1: Keep `@supabase/supabase-js` PostgREST + PL/pgSQL Triggers

- **Pros:** Minimal ORM setup; triggers run inside single-statement writes.
- **Cons:** No multi-step interactive transaction control from TypeScript; business logic fragmented between JS and PL/pgSQL; hard to unit/integration test; vulnerable to deadlocks without deterministic multi-row locking.

### Option 2: Direct Postgres via Drizzle ORM + Explicit ACID Service Layer Transactions (Chosen)

- **Pros:** Full control over `BEGIN ... COMMIT`, canonical `SELECT ... FOR UPDATE` lock order (`shared_spaces` → `wallets` → `monthly_category_budgets` → `debt_loan_contracts` / `asset_holdings`), type-safe queries, zero hidden trigger side effects.
- **Cons:** Services must manage every mutation explicitly through transactions and maintain `updated_at` timestamps deliberately.

## Decision

Adopt **Drizzle ORM over direct PostgreSQL (`postgres` driver via Supabase Transaction Pooler `prepare: false`)** with **explicit ACID transactions in TypeScript Services**, and **retire all business-logic PostgreSQL triggers**. PostgreSQL `CHECK`, `FOREIGN KEY`, and `UNIQUE` constraints remain enabled as the database safety net.

## Consequences

### Positive

- Atomic rollbacks guarantee zero wallet, budget, debt, or asset holding drift.
- Canonical lock ordering prevents circular deadlocks under concurrent space activity.
- Business rules are 100% visible, type-checked, and covered by Vitest integration tests.

### Negative

- Every repository accepting transactional work must pass `tx` (`DbExecutor`) explicitly, and developers must follow the canonical lock sequence without exception.

### Risks and Mitigations

- **Risk:** Serverless connection exhaustion during traffic bursts.
- **Mitigation:** Use Supabase Transaction Pooler (port `6543`, `prepare: false`, `max: 1–3` connections per instance); reserve `DIRECT_URL` (port `5432`) strictly for `drizzle-kit` migrations.

## Related Decisions

- `docs/03-architecture.md` (Section 6)
- `docs/05-database-design.md` (Sections 1 & 7)

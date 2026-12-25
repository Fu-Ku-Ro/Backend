# Fukuro Backend — Technical Architecture

- **Status:** Finalized (v1 Baseline)
- **Scope:** System Topology, Tech Stack, Codebase Layout, ACID & Concurrency Model, Scheduled Jobs, Integrations, Summaries, and Testing
- **Sources of Truth:** `docs/01-prd.md`, `docs/02-domain-model.md`
- **Audience:** Product Owner and AI Agents

> **Context Notes:**
>
> - This document defines the greenfield v1 technical architecture rebuilding `src/` inside this repository. Existing legacy `src/` files are retired during the greenfield rebuild.
> - It bridges `docs/01-prd.md` and `docs/02-domain-model.md` to `04-concerns-and-nfr.md`, `05-database-design.md`, `06-api-standards.md`, and `07-api-contract.md`.
> - Full PostgreSQL table DDL belongs in `docs/05-database-design.md`. Full HTTP endpoint definitions and error catalogs belong in `docs/06-api-standards.md` and `docs/07-api-contract.md`.
> - All 8 architecture decisions (`ARCH-01` through `ARCH-08`) are finalized.

---

## 1. Architectural Principles

The architecture directly reflects the three v1 product priorities and the solo-developer operating model:

1. **Financial Correctness First (Priority #1):** Every money, budget, debt, and asset mutation executes inside an explicit PostgreSQL ACID transaction with deterministic row-level locking and database integrity constraints. Zero silent balance or budget drift is allowed.
2. **Strict Tenant and Permission Isolation (Priority #2):** Clients communicate exclusively through the Express backend ("Backend-Only Data Access"). Every space-scoped request checks live `SpaceMembership` state in PostgreSQL so access revocation and `Suspended` write blocks apply immediately. Database RLS defaults to deny-all.
3. **Predictable Performance for Monthly Summaries (Priority #3):** Open-month summaries run indexed SQL aggregations directly over committed rows for exact real-time accuracy. Closed calendar months read immutable snapshots sealed at month-end reset in `O(1)` time.
4. **Solo-Developer and AI-Agent Simplicity:** The system is a single feature-first modular monolith in strict TypeScript. It avoids distributed microservices, external message brokers, and external caches in v1.
5. **Single Source of Truth in TypeScript:** Business rules, validation, balance updates, budget math, FIFO debt allocation, and asset cost calculations live in TypeScript Services rather than hidden PostgreSQL business-logic triggers.
6. **Fixed Timezone and Exact Numeric Boundaries:** All calendar logic, period locks, resets, and summaries use fixed `Asia/Jakarta` (`WIB`, `UTC+7`, no DST). Money is stored as whole integer IDR (`BIGINT`), and asset quantities use exact fixed-precision decimals (`NUMERIC`).

---

## 2. Technology Stack

| Layer               | Technology                                                 | Responsibility & Boundary                                                      |
| ------------------- | ---------------------------------------------------------- | ------------------------------------------------------------------------------ |
| Runtime             | Node.js `>= 24.22.3` (Node 24 LTS)                         | Server execution runtime                                                       |
| Language            | TypeScript (`strict: true`)                                | Type-safe domain logic, services, and contracts                                |
| HTTP Framework      | Express 5 (`express`)                                      | REST API routing, middleware pipeline, async error forwarding                  |
| Hosting / Compute   | Vercel Serverless Functions (`api/index.ts`)               | Stateless HTTPS compute hosting the Express 5 application                      |
| Database            | Supabase PostgreSQL                                        | Primary relational store, ACID transactions, row locks, integrity constraints  |
| ORM & Migrations    | Drizzle ORM + Postgres driver (`postgres`) + `drizzle-kit` | Type-safe SQL queries, explicit transactions, schema-as-code migrations        |
| Authentication      | Supabase Auth (`@supabase/supabase-js` Auth only)          | User identity, sign-up/login/token refresh, and JWT verification only          |
| Boundary Validation | Zod                                                        | Request validation (`body`, `query`, `params`) and static type inference       |
| Push Notifications  | Firebase Cloud Messaging (`firebase-admin`)                | Mobile push delivery (Messaging module only)                                   |
| AI Text Parsing     | Google AI Studio (`@google/genai`, Gemini 3.5 Flash Lite)  | Structured JSON parsing for natural-language Expense & Debt/Loan chat intake   |
| Scheduled Jobs      | Supabase `pg_cron` + `pg_net`                              | Triggers secret-authenticated internal Express job endpoints on WIB schedule   |
| Testing             | Vitest + Supertest                                         | Unit tests for domain math and HTTP/DB integration tests against real Postgres |
| Security & Tooling  | `helmet`, `cors`, ESLint, Prettier, Bruno (`bruno/`)       | Security headers, CORS, code quality enforcement, and manual/API verification  |

### Explicitly Out of Scope in v1

- **No Redis or in-memory cross-request cache:** Vercel Serverless instances are stateless; PostgreSQL handles all persistence and locks.
- **No external message queue or background worker service:** Notifications use in-DB inbox rows plus bounded post-commit FCM dispatch; cron triggers use Supabase `pg_cron` + `pg_net`.
- **No receipt file or object storage:** Receipt OCR runs entirely on-device on mobile clients; the backend stores only parsed structured fields and `ocrSubmissionKey`.
- **No payment/billing gateway, email service, or FX currency engine:** Plan tiers are stored as space owner configuration; notifications are in-app + FCM; IDR is the sole currency.

---

## 3. High-Level System Topology

```mermaid
flowchart LR
    web["Web App"] -->|"Auth (Login/Refresh)"| sbAuth["Supabase Auth"]
    mobile["Android & iOS Apps (On-Device OCR + FCM)"] -->|"Auth (Login/Refresh)"| sbAuth
    bots["Telegram / Chat Bots"] -->|"POST /api/v1/ai/ingest (X-Api-Key)"| vercel["Vercel Serverless (Express 5 API)"]
    web -->|"HTTPS REST JSON (/api/v1/*)"| vercel
    mobile -->|"HTTPS REST JSON (/api/v1/*)"| vercel

    vercel -->|"Verify JWT / Manage Session"| sbAuth
    vercel -->|"Drizzle ORM via Transaction Pooler"| pg["Supabase PostgreSQL (ACID + RLS Deny-All)"]
    vercel -->|"Structured Text Parse (5s Timeout)"| gemini["Google AI Studio (Gemini API)"]
    vercel -->|"Post-Commit Bounded Push"| fcm["Firebase Cloud Messaging"]
    fcm -->|"Push Delivery"| mobile

    pgCron["Supabase pg_cron + pg_net"] -->|"POST /api/internal/jobs/* (CRON_SECRET)"| vercel
```

### Topology Rules

1. **Backend-Only Data Access:** Web, Android, and iOS clients never query Supabase PostgREST, Supabase tables, or database RPC functions directly. Clients talk to Supabase Auth for login/refresh and to the Express API for every application operation.
2. **Stateless Serverless Compute:** Vercel runs `api/index.ts`, which exports the Express 5 `app`. No request relies on sticky sessions, local disk state, or in-memory timers.
3. **On-Device OCR Boundary:** Mobile clients scan receipts locally, extract fields (`amount`, `date`, `note`, items), generate a unique `ocrSubmissionKey`, and submit the JSON payload to the same transaction creation pipeline used for manual entries.

---

## 4. Codebase Structure (Feature-First Modular Monolith)

The `src/` codebase follows a feature-first modular monolith layout so each domain feature owns its routes, validation schemas, controllers, services, and repositories in one folder.

```text
api/
  index.ts                  # Vercel Serverless entrypoint exporting the Express app
src/
  app.ts                    # Express app factory (security middlewares, routes, errorMiddleware)
  server.ts                 # Local development HTTP listener (not used on Vercel)
  config/
    env.ts                  # Zod-validated environment variables (fail fast at startup)
    db.ts                   # Drizzle + Postgres pool config (Transaction Pooler & shutdown)
    supabaseAuth.ts         # Supabase Auth client wrapper (Auth only)
    firebase.ts             # Lazy firebase-admin Messaging singleton
    gemini.ts               # Lazy @google/genai Google AI Studio client wrapper
    tiers.ts                # Plan Tier limit definitions (Free, Pro, Enterprise)
  db/
    index.ts                # Drizzle schema registry export
    schema/                 # Drizzle table definitions grouped by domain
    migrations/             # SQL migrations generated and applied via drizzle-kit
  shared/
    errors/                 # AppError hierarchy and canonical error codes
    http/                   # Unified response envelope helpers & async wrappers
    middlewares/            # auth, membership, role, validation, cronAuth, errorMiddleware
    time/                   # Fixed Asia/Jakarta (WIB) calendar & period-lock utilities
    money/                  # Integer IDR helpers, floor-rounding split, decimal asset math
  modules/
    auth/                   # Profile bootstrap, FCM tokens, and Personal API Key management
    spaces/                 # Shared Space lifecycle, Invite Codes, leave/remove, tier switch
    permissions/            # Member per-expense-category grant/revoke management
    wallets/                # Default/Additional Wallets, Transfers, Balance Reconciliations
    categories/             # Income/Expense categories, subcategories, system "Dana Sisa"
    budgeting/              # MonthlyCategoryBudget tracking, BudgetingRule, manual allocation
    transactions/           # Regular Income/Expense, OCR dedup, edit/delete, "Dana Sisa" note/%
    recurring/              # Day-1 rule income & fixed recurring schedules + manual catch-up
    debts/                  # DebtLoanParty, DebtLoanContract, FIFO Pay Debt / Loan Repaid
    assets/                 # Asset tracking per RDN wallet, average-cost buy/sell trades
    summaries/              # Current-month live SQL summaries & closed-month snapshots
    notifications/          # In-app notification inbox + bounded FCM push dispatcher
    ai-intake/              # Gemini AI text parser + preview/commit orchestrator (Expense & Debt)
    internal-jobs/          # Secret-protected month-end-reset and daily-wib handlers
tests/
  unit/                     # Pure math, rounding, FIFO, WIB calendar, and schema unit tests
  integration/              # Supertest + real PostgreSQL ACID, concurrency, and auth tests
```

### Module Layering Rules

Each feature module under `src/modules/<feature>/` keeps strict unidirectional dependencies:

| File / Layer    | Responsibility                                                                                                  | Allowed Dependencies                              |
| --------------- | --------------------------------------------------------------------------------------------------------------- | ------------------------------------------------- |
| `routes.ts`     | Mounts paths, auth/membership/role middlewares, Zod `validate` middleware, and controller handlers              | `shared/middlewares`, `schema.ts`, `controller`   |
| `schema.ts`     | Zod validation schemas (`params`, `query`, `body`) and exported TypeScript DTO types                            | `zod`, `shared`                                   |
| `controller.ts` | Reads validated request + `req.auth` / `req.spaceContext`, calls Service, sends unified JSON response           | `service.ts`, `shared/http`                       |
| `service.ts`    | Owns business rules, ACID `db.transaction(...)` boundaries, lock ordering, permission checks, and push dispatch | Own/other module Services/Repos, `shared/*`, `db` |
| `repository.ts` | Pure Drizzle queries accepting `db` or `tx` (`DbExecutor`), including `SELECT ... FOR UPDATE` row-lock queries  | `db`, `db/schema`, `drizzle-orm`                  |

**Cross-Module Rule:** Repositories never manage transactions or HTTP concerns, and modules never bypass another module's Service business rules. When an operation spans multiple domains atomically (for example, an Asset Purchase touching `wallets`, `budgeting`, `assets`, and `notifications`), the owning Service opens one `db.transaction` and passes `tx` to the participating Repositories.

---

## 5. Request Lifecycle, Auth, and Authorization Pipeline

### Express Middleware Pipeline Order

1. **Global Security & Parsing (`src/app.ts`):** `helmet()`, `cors()` (allowlisted origins), `express.json({ limit })`, and correlation `requestId` attachment.
2. **Route Split:**
   - `GET /api/health`: public liveness check (no sensitive config exposed).
   - `POST /api/internal/jobs/*`: verified by `requireCronSecret` using `crypto.timingSafeEqual` against `CRON_SECRET`; does not use user JWTs.
   - `/api/v1/*`: protected by `authenticateJwt`.
3. **Authentication (`authenticateJwt` or `authenticateJwtOrApiKey`):** Most `/api/v1/*` routes verify the `Authorization: Bearer <token>` JWT via Supabase Auth (`req.user`). Solely `POST /api/v1/ai/ingest` accepts either a Bearer JWT **or** `X-Api-Key` (validated against hashed `user_api_keys` in PostgreSQL to populate `req.user`). API Keys cannot manage profiles, create other API Keys, or call administrative endpoints. Users without a Shared Space can only access profile, FCM token, space-creation, and invite-join endpoints.
4. **Live Space Membership Guard (`requireSpaceMembership`):** For every space-scoped route, queries `space_memberships` in PostgreSQL in real time (never trusting JWT claims for space membership, role, or suspension state).
   - If no active membership row exists (including after leaving or being removed), returns `403` / `404` immediately even before JWT expiration.
   - Attaches `req.spaceContext` (`spaceId`, `role`, `membershipStatus`, `ownerTier`).
5. **Role & Suspension Guards:**
   - `requireActiveMemberForWrite`: rejects `Suspended` members on financial and space-administration write endpoints (`POST`, `PATCH`, `DELETE`), while still allowing `Suspended` members to leave the space (`POST /api/v1/space/leave`) and manage their own notification read state (`PATCH /api/v1/notifications/:notificationId/read`, `POST /api/v1/notifications/read-all`).
   - `requireOwner`: rejects non-owner `Member` requests with `403`.
   - Every mutating Service also re-verifies live membership, role, `isActive`, and Owner `plan_tier` inside its ACID transaction right after `lockSpaceRow` so concurrent ownership transfers cannot leave stale `req.spaceContext` privileges in flight.
6. **Input Validation (`validate`):** Validates `params`, `query`, and `body` with Zod schemas; rejects unknown/disallowed fields so mass assignment cannot reach Services.
7. **Service-Level Granular Checks:** For permitted non-owner expense writes (`Regular Expense`, `Pay Debt`, `Lend`), Services verify inside the transaction that the Member holds an explicit `MemberCategoryPermission` for the requested `Expense` category (and `"Dana Sisa"` cannot be used unless explicitly granted by the Owner).
8. **Unified Error Handling (`errorMiddleware`):** Catches all errors forwarded via `next(error)` (including Express 5 rejected async promises), maps domain/validation/PostgreSQL constraint errors to canonical HTTP statuses and codes, hides raw SQL messages and stack traces in production, and emits the error envelope.

### Space-Scoped Write Request Sequence

```mermaid
sequenceDiagram
    participant Client as Client App
    participant API as Express Auth & Guards
    participant Service as Domain Service
    participant DB as Supabase PostgreSQL
    participant FCM as FCM (Post-Commit)

    Client->>API: POST /api/v1/transactions (Bearer JWT)
    API->>API: Verify JWT via Supabase Auth
    API->>DB: Query live space_memberships + shared_spaces
    alt Not a member (left or removed)
        DB-->>API: No membership row
        API-->>Client: 403 Forbidden (instant revocation)
    else Status is Suspended
        DB-->>API: membershipStatus = Suspended
        API-->>Client: 403 Forbidden (read-only downgrade lock)
    else Active member
        DB-->>API: req.spaceContext (role, tier)
        API->>Service: Validated DTO + spaceContext
        Service->>DB: BEGIN + SELECT ... FOR UPDATE (canonical lock order)
        DB-->>Service: Locked wallet, budget, and space state
        Service->>Service: Validate period lock, balance >= 0, budget >= 0, permissions
        Service->>DB: INSERT transaction, UPDATE wallet & budget, INSERT inbox notification + COMMIT
        DB-->>Service: Committed result
        opt Space event requires push alert
            Service->>FCM: Best-effort multicast (bounded 2-3s timeout)
            FCM-->>Service: Delivery / unregistered token list
        end
        Service-->>Client: 201 Created { success: true, data }
    end
```

### Database-Level Defense-in-Depth

- PostgreSQL Row-Level Security (RLS) is **enabled on every application table with a deny-all default** for Supabase `anon` and `authenticated` roles.
- Even if a client extracts the public Supabase URL and anon key from a mobile binary, direct queries against Supabase data endpoints return empty/denied responses.

### Unified JSON Response Envelope

Every endpoint—including health checks, auth rejections, validation failures, and unexpected server errors—returns one consistent structure:

- **Success:** `{ "success": true, "data": <payload>, "meta": <optional pagination/window metadata> }`
- **Error:** `{ "success": false, "error": { "code": "<MACHINE_ERROR_CODE>", "message": "<Human-readable summary>", "details": <optional field validation errors> } }`

---

## 6. Data Access, ACID Transactions, and Concurrency Model

### Direct Postgres + Drizzle ORM (No Business-Logic Triggers)

- All domain mutations run in explicit Drizzle transactions (`db.transaction(async (tx) => { ... })`) inside the TypeScript Service Layer.
- **No hidden business-logic triggers:** Wallet balances, monthly category budgets, `"Dana Sisa"` totals, debt remaining balances, and asset holding quantities are updated strictly inside Service Layer ACID transactions—never via PostgreSQL triggers.
- PostgreSQL `CHECK` constraints (`wallet.balance >= 0`, `budget.remaining >= 0`, `debt.remaining >= 0`), `FOREIGN KEY` constraints, and `UNIQUE` constraints (such as `(space_id, ocr_submission_key)` and job idempotency keys) remain active as the final database-level safety net.

### Canonical Lock Order (Deadlock Prevention)

Concurrent requests in the same Shared Space (for example, two family members spending from the same wallet, or concurrent transfers `Wallet A -> Wallet B` and `Wallet B -> Wallet A`) must acquire `SELECT ... FOR UPDATE` row locks in this strict ascending canonical order:

1. `shared_spaces` (space row, when checking/changing tier, rule state, or lock boundaries)
2. `wallets` (all involved wallet rows locked in ascending `id ASC` order)
3. `monthly_category_budgets` (all involved budget rows locked in ascending `category_id ASC` order)
4. Target obligation/holding rows:
   - `debt_loan_contracts` (for a given `(space_id, party_id)` locked in FIFO order `created_at ASC, id ASC`)
   - `asset_holdings` (locked by `(rdn_wallet_id, asset_id)`)

Transactions that respect this exact sequence cannot form circular lock waits (deadlocks).

### Serverless Connection Pooling

- **Runtime queries (`DATABASE_URL`):** Connect through Supabase's Transaction Pooler (PgBouncer, port `6543`) with prepared statements disabled (`prepare: false`) and a small per-instance connection pool (`max: 1` to `3`, short idle timeout) so Vercel Serverless scaling does not exhaust database connections.
- **Schema migrations (`DIRECT_URL`):** `drizzle-kit` migrations and CLI tasks use the direct PostgreSQL connection (port `5432`) where DDL and session features are supported.

### Numeric and Timezone Representation

- **IDR amounts:** Stored as `BIGINT` whole integers in PostgreSQL and manipulated as integer numbers/BigInt in TypeScript. Floating-point types (`FLOAT`, `DOUBLE PRECISION`) are forbidden for money.
- **Budgeting Rule splits:** Integer percentages summing strictly to `100`, computed with `Math.floor` per category and adding any integer remainder to `"Dana Sisa"`.
- **Asset quantities:** Stored as exact PostgreSQL `NUMERIC` values and serialized safely as decimal strings between Postgres, services, and JSON responses.
- **Timestamps and Calendar Windows:** Stored as `TIMESTAMPTZ` (UTC). `src/shared/time/` converts between UTC instants and fixed `Asia/Jakarta` (`UTC+7`, no DST) dates (`YYYY-MM-DD`, `YYYY-MM`) for period locks, `00:05`/`23:59` cutoffs, and monthly summaries.

---

## 7. Scheduled Jobs Architecture

All automated schedules run outside Vercel using **Supabase `pg_cron` + `pg_net`**, which sends `HTTPS POST` requests to internal Express endpoints. Because WIB (`Asia/Jakarta`) is fixed at `UTC+7` with no Daylight Saving Time, cron schedules map deterministically in UTC:

| Job                        | Target WIB Time               | UTC Cron Expression (`pg_cron`) | Endpoint                                  | Primary Responsibilities                                                                                                                                |
| -------------------------- | ----------------------------- | ------------------------------- | ----------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------- |
| **Month-End Budget Reset** | Last day of month `23:59 WIB` | `59 16 * * *`                   | `POST /api/internal/jobs/month-end-reset` | Handler verifies `isLastDayOfWibMonth(nowWib)` (no-op on other days), zeroes regular budgets into `"Dana Sisa"`, writes closed `MonthlySummarySnapshot` |
| **Daily WIB Automation**   | Every day `00:05 WIB`         | `5 17 * * *`                    | `POST /api/internal/jobs/daily-wib`       | Runs day-1 missed-reset safeguard, promotes `Scheduled` Budgeting Rules, runs day-1 rule income, runs due fixed expenses, sends due debt alerts         |

> **UTC Date Rollover Note:** Because `WIB = UTC+7`, `00:05 WIB` on the 1st of a month occurs at `17:05 UTC` on the **previous UTC calendar day** (for example, `2026-12-01 00:05 WIB` = `2026-11-30 17:05 UTC`). Scheduling `5 17 * * *` daily in `pg_cron` and resolving the exact WIB date inside TypeScript prevents off-by-one month-boundary errors.

### Job Security, Idempotency, and Recovery

1. **Secret Authentication:** Both internal endpoints require the `CRON_SECRET` header verified in constant time via `crypto.timingSafeEqual`.
2. **Per-Space Isolation and Idempotency:** Each Shared Space executes in its own independent ACID transaction with an idempotency record keyed by `(space_id, job_type, period_or_date_wib)`. Retrying the endpoint never double-credits wallets, double-resets budgets, or duplicates recurring transactions.
3. **Missed Month-End Reset Safeguard:** On day 1 of a WIB month (or before any new-month Day-1 rule income executes), `daily-wib` verifies that the prior WIB month's reset and snapshot completed for each space; if not, it completes the prior month's reset atomically first.
4. **Failure Policy:** If a recurring expense or rule income fails due to insufficient wallet balance or a `Blocked` wallet, the job skips transaction creation, logs no auto-retry, inserts an in-app alert, and broadcasts an FCM notification so the Owner resolves it manually.
5. **Serverless Timeout Safety:** Internal job handlers process active spaces in bounded batches and cursor checkpoints so execution stays well inside Vercel Serverless function time limits as the number of spaces grows.

---

## 8. External Integrations

### Supabase Auth

- Used strictly for user sign-up, password/session login, JWT verification, and token refresh.
- The backend holds server-side Supabase Auth credentials (`SUPABASE_URL`, `SUPABASE_ANON_KEY`, and verified JWT keys/API) via `src/config/env.ts`; secrets are never exposed in responses or logs.

### Firebase Cloud Messaging (`firebase-admin`)

- Initialized lazily once per warm serverless instance using service account credentials from environment variables (`Messaging` module only).
- Users may register multiple device FCM tokens (Android, iOS, multiple devices).
- **Post-Commit, Bounded Best-Effort Dispatch:**
  1. Notification inbox rows are persisted inside the same ACID PostgreSQL transaction as the triggering domain event (or immediately in the job's space transaction), guaranteeing reliable in-app delivery.
  2. **After `COMMIT` succeeds**, the notification dispatcher sends an FCM multicast awaited inside a `try/catch` with a strict bounded timeout (`2–3 seconds`). Awaiting inside a bounded timeout prevents Vercel Serverless from terminating unawaited background work before delivery while ensuring FCM outages never roll back committed financial state.
  3. Tokens rejected by FCM as unregistered or invalid are pruned automatically from the device-token store.

### Google AI Studio (`@google/genai`)

- Initialized lazily once per warm serverless instance using `GEMINI_API_KEY` and `GEMINI_MODEL` (default `gemini-3.5-flash-lite`) via `src/config/gemini.ts`.
- Used exclusively by `src/modules/ai-intake/` (`POST /api/v1/ai/ingest`) with structured JSON response schemas (`responseSchema`).
- **Pre-Transaction Isolation & Bounded Timeout:** The Gemini API call runs with a strict **`5 second` timeout** **before** opening any PostgreSQL ACID transaction or acquiring row locks, using read-only space context (wallets, categories, debt parties). Once validated deterministically against `Expense` and `Debt/Loan` schemas, `mode: "commit"` delegates into existing Transactions or Debts Service ACID workflows.

---

## 9. Monthly Summary Strategy

Fukuro uses a hybrid summary design so current-month numbers never drift and closed-month dashboards load instantaneously:

1. **Open (Current) WIB Month — On-Demand Indexed Aggregation:**
   - Queries committed regular transactions, debt events, asset purchases, and `"Dana Sisa"` monthly usage directly from indexed PostgreSQL tables filtered by `space_id` and the current WIB month range.
   - Edits and deletes in the current month immediately reflect in summary responses with zero synchronization bugs.
2. **Closed WIB Months — Immutable Persisted Snapshot:**
   - During the `23:59 WIB` month-end reset transaction, the backend computes and saves an immutable `MonthlySummarySnapshot` per Shared Space containing total regular income, total regular expense, net regular cashflow, category/subcategory totals, `"Dana Sisa"` monthly window breakdown (`start + added`, `spent`, `end`, usage `%`), and separated debt/asset cashflow totals.
   - All closed-month reads serve directly from the snapshot in `O(1)` time because closed months are locked against mutations.
3. **Recovery Recalculation:** An internal administrative service function can deterministically recompute a closed-month snapshot from the immutable ledger if operational recovery or backfilling is ever required.

---

## 10. Testing Strategy and Environments

### Testing Stack (Vitest + Supertest)

| Test Suite            | Location             | Database      | Scope & What Must Be Verified                                                                                                                                                                                                                                                                                                                                   |
| --------------------- | -------------------- | ------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| **Unit Tests**        | `tests/unit/`        | None          | Budget floor rounding & remainder to `"Dana Sisa"`, `"Dana Sisa"` monthly window `%`, symmetric FIFO debt splits, asset average-cost reduction, 80% threshold trigger, WIB calendar/day-29–31 normalization, Zod schemas                                                                                                                                        |
| **Integration Tests** | `tests/integration/` | Real Postgres | Express API via Supertest (`POST/GET/PATCH/DELETE`), ACID rollback on failure, concurrent `SELECT ... FOR UPDATE` race conditions (transfers, shared wallet spend, double FIFO payment), live membership revocation & `Suspended` write blocks, tier downgrade caps, OCR `ocrSubmissionKey` deduplication, month-end reset & missed-reset safeguard idempotency |

All unit and integration test runs execute against a dedicated local/test database with mocked Supabase Auth JWT verification and mocked FCM client adapters where appropriate, keeping runs fast, isolated, and repeatable.

### Environments

- **v1 Environments:** `Local` (developer machine running local Express + local/dev Postgres) and `Production` (Vercel Serverless + Supabase Postgres/Auth + Firebase FCM).
- **Environment-Driven Configuration:** All database URLs, Supabase Auth keys, Firebase credentials, `CRON_SECRET`, and `NODE_ENV` settings load through `src/config/env.ts` so a `Staging` environment can be added before multi-tenant public launch without code changes.

---

## 11. Legacy Transition Notes

This greenfield v1 architecture replaces the legacy codebase currently in the repository. When Phase 2/3 implementation begins, the following legacy components are retired cleanly:

- Legacy controllers and routes under `src/controllers/*` and `src/routes/*` (including `/api/goals`, `/api/db`, and old single-user budget/transaction handlers).
- In-process `node-cron` scheduler (`src/config/cronScheduler.ts`), replaced by `pg_cron` + `pg_net` calling `src/modules/internal-jobs/`.
- Direct `@supabase/supabase-js` database data queries (`src/config/supabase.ts`), replaced by Drizzle ORM over direct PostgreSQL pools (`src/config/db.ts`), keeping `@supabase/supabase-js` strictly for Auth.
- Any legacy PostgreSQL business-logic triggers, replaced by explicit TypeScript Service Layer ACID transactions.
- Mixed legacy JSON response envelopes, replaced by the single `{ success, data / error }` contract.
- Repository guardrails (`AGENTS.md`, `.prettierignore`, and `eslint.config.mjs`) will be updated after the remaining specification docs (`04`–`07`) are finalized.

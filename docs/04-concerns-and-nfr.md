# Fukuro Backend — Concerns and Non-Functional Requirements (NFR)

- **Status:** Finalized (v1 Baseline)
- **Scope:** Security Threat Model, Financial Integrity & Concurrency Risks, Rate Limiting, Hosting & Free-Tier Limits, Observability, Backup/Recovery, and Performance SLOs
- **Sources of Truth:** `docs/01-prd.md`, `docs/02-domain-model.md`, `docs/03-architecture.md`
- **Audience:** Product Owner and AI Agents

> **Context Notes:**
>
> - This document captures all cross-cutting security, reliability, hosting, operational, and performance guardrails for v1.
> - It bridges `docs/03-architecture.md` to `05-database-design.md`, `06-api-standards.md`, and `07-api-contract.md`.
> - All 6 NFR decisions (`NFR-01` through `NFR-06`) are finalized.

---

## 1. Security Threat Model and Mitigations

Because Fukuro handles shared household finances with strict role and per-category restrictions, security controls must hold even when a client token is stale or a user inspects network traffic.

| Threat Vector                                                       | Impact                                                                           | Mandatory v1 Control                                                                                                                                                                                                                        |
| ------------------------------------------------------------------- | -------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| **Cross-Tenant IDOR** (`spaceId` or child ID tampering)             | Member of Space A reads or mutates Space B data                                  | Derive identity only from verified Supabase JWT (`req.user`); verify `space_memberships` for `req.user` + target `spaceId`; scope every child query and mutation strictly by `space_id`.                                                    |
| **Former Member Replay** (valid un-expired JWT after leave/removal) | Removed user continues reading or writing space data                             | Query live `space_memberships` in PostgreSQL on every space-scoped request (`requireSpaceMembership`); never cache membership or read roles from JWT claims.                                                                                |
| **Suspended Member Write Bypass** (after tier downgrade)            | Suspended Member inserts transactions or mutates state                           | Enforce `requireActiveMemberForWrite` on all financial and space-admin write endpoints (plus live in-tx verification after `lockSpaceRow`); allow `GET` reads, `POST /api/v1/space/leave`, and notification read-state updates while `Suspended`. |
| **Member Category / `"Dana Sisa"` Escalation**                      | Non-owner Member spends from unpermitted category or `"Dana Sisa"`               | Check explicit `MemberCategoryPermission` inside the write transaction; verify Owner-only guard on Income, Transfers, Reconciliations, Rules, Recurring, `Borrow`/`Loan Repaid`, and Assets.                                                |
| **Direct Supabase PostgREST / RPC Bypass**                          | Client extracts public `SUPABASE_URL`/`ANON_KEY` and queries tables directly     | Enable PostgreSQL Row-Level Security (RLS) on every application table with a **deny-all default** for `anon` and `authenticated` roles ("Backend-Only Data Access").                                                                        |
| **Mass Assignment / Parameter Pollution**                           | Attacker sends `userId`, `spaceId`, `role`, `balance`, or `tier` in request body | Validate every `params`, `query`, and `body` with strict Zod schemas (strip/reject unknown fields); map allowed fields explicitly into Drizzle inserts/updates.                                                                             |
| **Invite Code Brute-Force or Replay**                               | Unauthorized user guesses 24-hour code or reuses redeemed code                   | Use high-entropy random Invite Codes, enforce single-use atomic claim (`UPDATE ... WHERE redeemed_at IS NULL` inside ACID transaction), check space member cap, and apply Postgres-backed attempt limits.                                   |
| **Unauthorized Internal Cron Trigger**                              | External caller triggers month-end reset or daily recurring jobs                 | Require `CRON_SECRET` header verified with constant-time `crypto.timingSafeEqual`; combine with strict per-space idempotency keys so extra valid calls remain safe no-ops.                                                                  |
| **LLM Prompt Injection or Scope Escape**                            | Crafted chat text attempts income, transfer, deletion, or arbitrary SQL/JSON     | Enforce strict Gemini `responseSchema` + deterministic Zod allowlist accepting only `expense` and `debt_event`; reject other intents with `422 AI_OPERATION_NOT_SUPPORTED`; verify space-owned IDs and live permissions in Service ACID tx. |
| **Personal API Key Compromise**                                     | Leaked Telegram/bot `X-Api-Key` grants broad account/space control               | Store only SHA-256 hash (`key_hash`) in `user_api_keys`; restrict key scope strictly to `POST /api/v1/ai/ingest`; inherit live `space_memberships`, `Suspended` write lock, and Member category grants; allow instant revocation.           |
| **Secret or PII Leakage in Errors / Logs**                          | Stack traces, SQL internals, tokens, or personal emails leak                     | Normalize unexpected failures in `errorMiddleware` without stack traces or raw DB messages in production; redact sensitive headers and fields before logging.                                                                               |

---

## 2. Financial Integrity and Concurrency Risks

Financial correctness is **Priority #1** in v1. The backend must prevent race conditions, rounding errors, and scheduling failures from corrupting wallet or budget balances.

| Risk Scenario                                 | Failure Mode If Unhandled                                                     | Mandatory v1 Control                                                                                                                                                                                    |
| --------------------------------------------- | ----------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| **Concurrent Negative Wallet or Budget Race** | Two simultaneous expenses both see sufficient balance and push balance `< 0`  | Wrap write in Drizzle `db.transaction` with `SELECT ... FOR UPDATE` on wallet and budget rows; back with PostgreSQL `CHECK (balance >= 0)` and `CHECK (remaining_amount >= 0)`.                         |
| **Deadlock on Opposing Concurrent Transfers** | `Transfer(A -> B)` and `Transfer(B -> A)` lock wallets in opposite orders     | Always acquire row locks in strict ascending canonical order: `shared_spaces` → `wallets (id ASC)` → `monthly_category_budgets (category_id ASC)` → `debt_loan_contracts / asset_holdings`.             |
| **Duplicate Mobile Receipt OCR Submissions**  | Mobile retries after network timeout create duplicate expenses                | Require a client-generated `ocrSubmissionKey` per scan backed by `UNIQUE (space_id, ocr_submission_key)`; reject or handle retries idempotently without charging wallet/budget twice.                   |
| **Floating-Point Rounding Drift**             | Binary floats corrupt IDR sums, percentages, or asset quantities              | Store all IDR values as integer `BIGINT`; use integer `Math.floor` budgeting splits sending remainder to `"Dana Sisa"`; store fractional asset quantities as exact PostgreSQL `NUMERIC`.                |
| **Debt Overpayment or Multi-Party Confusion** | Payment exceeds active principal or spills across parties                     | Lock all active `debt_loan_contracts` for `(space_id, party_id)` ordered `created_at ASC, id ASC`; validate `0 < amount <= sum(remaining)` before allocating FIFO.                                      |
| **Missed `23:59 WIB` Month-End Reset**        | `pg_cron` or Vercel fails at `23:59 WIB`; new month opens unreset             | Period locks reject new-month writes against old-month budgets; Day-1 `daily-wib` executes a **missed-reset safeguard** atomically before Day-1 recurring rule income runs.                             |
| **Duplicate Cron Job Execution**              | `pg_net` timeout triggers retry, crediting Day-1 income twice                 | Record `(space_id, job_type, period_or_date_wib)` idempotency row inside each space's ACID transaction; skip spaces already completed for that key.                                                     |
| **FCM Outage Rolling Back Committed Money**   | Push service latency/error aborts a valid wallet transaction                  | Persist in-app notification inside Postgres transaction first; send FCM multicast **post-commit** inside a `try/catch` with a `2–3 second` bounded timeout.                                             |
| **AI Ambiguity or Bot Webhook Retry Loops**   | Vague chat text guesses wrong wallet/category, or Telegram retry double-posts | Reject ambiguous/incomplete Gemini parses with `422 AI_AMBIGUOUS_INPUT` (never guess balances); isolate LLM call (`5s` timeout) before DB tx; enforce `UNIQUE (space_id, idempotency_key)` on `commit`. |

---

## 3. Rate Limiting and Abuse Protection (`NFR-02`)

Because v1 runs without Redis (`docs/03-architecture.md`), abuse protection combines platform defaults with stateless PostgreSQL controls:

1. **Authentication Endpoints:** Rely on **Supabase Auth built-in rate limits** for sign-up, login, password reset, and token refresh traffic.
2. **PostgreSQL-Backed Sensitive Endpoint Caps:** Enforce backend throttling backed by PostgreSQL timestamps/counters on high-risk endpoints:
   - **Invite Code Redemption (`POST /api/v1/space/join`):** Track failed attempts (invalid, expired, used, revoked) per authenticated `user_id` under a `users` row lock and temporarily lock redemption attempts after repeated failures (`429` with `Retry-After`).
   - **Invite Code Creation (`POST /api/v1/space/invites`):** Limit active unredeemed Invite Codes per Shared Space (`max 5`) and enforce a short creation cooldown (`10s`, `429` with `Retry-After`).
   - **AI Text Intake (`POST /api/v1/ai/ingest`):** Limit per authenticated `user_id` via PostgreSQL `ai_ingestion_logs` (`20 requests/minute` and `100 requests/day` in v1) and bound `text` input to `<= 1,000` characters to protect Gemini AI Studio quota.
3. **Payload Size & Content Bounds:** Cap JSON request bodies at `100 KB` via `express.json({ limit: '100kb' })` (no multipart uploads or receipt images are accepted in v1).
4. **Future SaaS Upgrade:** Introduce Upstash Redis sliding-window rate limiting and Vercel WAF IP rules before opening public multi-tenant registration.

---

## 4. Hosting Topology, Region Co-Location, and Free-Tier Limits (`NFR-01`)

### Current v1 Platform Tiers and Region Co-Location

- **Compute Tier:** **Vercel Hobby** (free tier).
- **Database & Auth Tier:** **Supabase Free** tier, provisioned in **`ap-southeast-2` (Sydney)**.
- **Critical Region Co-Location Rule:** Vercel Serverless Functions **must be pinned to region `syd1` (Sydney)** in Vercel configuration (`vercel.json` / project settings) so Express compute stays co-located with the `ap-southeast-2` PostgreSQL database.
  - Keeping App and DB in Sydney avoids `~90–100 ms` per-query cross-region hops inside multi-statement ACID transactions (e.g., 5–8 queries in a transfer or FIFO debt payment).
  - When upgrading to Supabase Pro for public Indonesian SaaS growth, both database (`ap-southeast-1`) and Vercel functions (`sin1`) can be co-migrated together to Singapore.

### Free-Tier Limits and Operational Mitigations

| Platform Constraint                                                       | Risk in v1                                                        | Mandatory Design Mitigation                                                                                                                                                   |
| ------------------------------------------------------------------------- | ----------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| **Vercel Hobby Serverless Timeout** (`~10s` default / short max duration) | Cron job iterating over many spaces times out mid-run             | Run each space in its own independent ACID transaction; process active spaces in **bounded batches (`<= 20 spaces` per invocation, target `< 8s`)** with cursor continuation. |
| **Supabase Free Connection Limits**                                       | Concurrent Vercel cold/warm lambdas exhaust direct DB slots       | App queries use **Supabase Transaction Pooler** (PgBouncer, port `6543`) with `prepare: false` and `max: 1–3` connections per instance; migrations use `DIRECT_URL`.          |
| **Supabase Free 7-Day Inactivity Pause**                                  | Unused dev/low-traffic database auto-pauses after 7 days          | Daily `pg_cron` (`00:05 WIB` + `23:59 WIB`) activity naturally prevents dormancy while active; monitor cron heartbeats in production.                                         |
| **Supabase Free No Automated Backups**                                    | Accidental data loss or bad migration cannot use Supabase restore | Run external scheduled `pg_dump` backups via `DIRECT_URL` (Section 6) until upgrading to Supabase Pro.                                                                        |
| **Supabase Free `500 MB` DB Storage**                                     | Database storage exhaustion                                       | Backend stores only lightweight ledger, snapshot, and inbox rows (zero receipt photos/blobs); sufficient for thousands of space-years of financial text.                      |

---

## 5. Observability, Structured Logging, and Error Tracking (`NFR-04`)

1. **Structured JSON Request Logs:** Write single-line JSON logs to `stdout` (captured automatically by Vercel Logs) containing:
   - `timestamp`, `level`, `requestId`, `method`, `path`, `statusCode`, `durationMs`, `userId` (if authenticated), `spaceId` (if space-scoped), and `errorCode` (on failures).
2. **Strict PII & Secret Redaction:** Never log:
   - `Authorization` headers, `X-Api-Key` headers, Supabase JWTs, refresh tokens, `CRON_SECRET`, `GEMINI_API_KEY`, raw Personal API Keys, or service-role/Firebase keys
   - Passwords, user emails, FCM device tokens, raw AI chat text, or Invite Code secrets
   - Full raw request bodies or unmasked PostgreSQL connection strings
3. **Scheduled Job Visibility (`job_execution_logs`):** Every run of `month-end-reset` and `daily-wib` records a summary row in PostgreSQL (`jobName`, `targetWibDate`, `startedAt`, `finishedAt`, `spacesProcessed`, `spacesSucceeded`, `spacesFailed`, `errorSummary`) for rapid debugging without external APM infrastructure.
4. **Error Tracking:** Unexpected 5xx exceptions include the `requestId` in logs (and client error metadata where safe); optional Sentry Free SDK can be attached later for real-time 5xx email alerts without adding heavy tracing overhead.

---

## 6. Data Retention, Audit Trail, Backup, and Disaster Recovery (`NFR-03`, `NFR-05`)

### Data Retention and Deletion Policy (`NFR-03`)

- **No Self-Service Account or Space Deletion in v1:** Users can leave a Shared Space or remove Members, which immediately revokes access while retaining historical ledger records and `created_by` attribution for remaining members. Full account or space deletion in v1 is handled manually by the system owner/admin upon verified request.
- **Financial Audit Trail:** Transactions, Wallet Transfers, Balance Reconciliations, `Historical` Budgeting Rules, closed `MonthlySummarySnapshot` rows, Debt/Loan contracts and payments, and Asset Trades remain retained for auditability as long as the Shared Space exists.

### Backup and Recovery Targets (`NFR-05`)

- **v1 Recovery Objectives:**
  - **RPO (Recovery Point Objective):** `<= 24 hours`
  - **RTO (Recovery Time Objective):** `<= 4 hours`
- **v1 Backup Mechanism:**
  - Because Supabase Free does not provide automated daily snapshots or Point-in-Time Recovery (PITR), run an automated external daily `pg_dump --format=custom` job (for example via a scheduled GitHub Actions workflow using `DIRECT_URL`), storing encrypted dumps in private artifact/bucket storage with rolling 14–30 day retention.
  - Perform periodic restore drills into a local/test PostgreSQL instance to verify dump integrity before trusting backups in production.
  - Closed-month `MonthlySummarySnapshot` corruption can be repaired deterministically using the recovery recalculation service without restoring the entire database.

---

## 7. Performance Targets (SLOs) and Capacity Assumptions (`NFR-06`)

### Latency SLOs (Warm Instances, Vercel `syd1` ↔ Supabase `ap-southeast-2`)

| Operation Class                                      | Warm `p95` Latency Target | Notes                                                                                  |
| ---------------------------------------------------- | ------------------------- | -------------------------------------------------------------------------------------- |
| `GET /api/health`                                    | `< 100 ms`                | Lightweight liveness response                                                          |
| Standard Space Reads (`wallets`, `categories`, list) | `< 250 ms`                | Includes live `space_memberships` check + indexed pagination                           |
| Closed-Month Summary Read                            | `< 150 ms`                | `O(1)` lookup on persisted `MonthlySummarySnapshot`                                    |
| Open-Month Summary Read                              | `< 400 ms`                | Indexed SQL aggregation across current WIB month rows                                  |
| ACID Write Operations (transaction, transfer, FIFO)  | `< 500 ms`                | Single `db.transaction` + row locks (post-commit FCM bounded separately within `2–3s`) |
| AI Text Intake (`POST /api/v1/ai/ingest`)            | `< 6,000 ms`              | Pre-transaction Gemini parse (strict `5s` timeout) + `< 500ms` ACID commit             |
| Internal Cron Batch (`<= 20 spaces`)                 | `< 8,000 ms`              | Safely below Vercel Hobby serverless timeout                                           |

> **Cold-Start Note:** Vercel Serverless cold starts add `~300–800 ms` on occasional idle requests; the SLO targets above apply to warm execution paths.

### Initial v1 Capacity Envelope

The v1 architecture (`Vercel Hobby + Supabase Free + Drizzle + indexed SQL`) is sized cleanly for:

- Up to **~100 active Shared Spaces**
- Up to **~10,000 transactions per Shared Space per year** (~1,000,000 ledger rows total)
- Zero schema or architectural changes needed within this envelope, provided core foreign keys and `(space_id, occurred_at)` indexes are maintained (defined in `docs/05-database-design.md`).

---

## 8. Upgrade Triggers (Solo v1 to Public SaaS)

When moving beyond the initial owner-first / early-adopter phase, upgrade each component based on observable triggers rather than premature optimization:

| Trigger Condition                                                     | Required Upgrade Action                                                                                |
| --------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------ |
| Onboarding paying external users or stricter `< 24h` RPO needed       | Upgrade Supabase to **Pro** (automated daily backups + **PITR** + remove 7-day pause risk)             |
| Indonesian user base demands lower client RTT + Supabase Pro active   | Co-migrate Supabase (`ap-southeast-1`) and Vercel (`sin1`) together to **Singapore**                   |
| Active spaces exceed single-batch cron capacity or frequent timeouts  | Upgrade to **Vercel Pro** (longer function timeout) or split cron execution via chained cursor batches |
| Abuse / scraping / credential stuffing beyond Postgres cap capability | Add **Upstash Redis** sliding-window rate limiter + **Vercel WAF**                                     |
| Public SaaS privacy / app-store policy requirements                   | Implement automated self-service **Delete Account / Delete Space** workflows                           |

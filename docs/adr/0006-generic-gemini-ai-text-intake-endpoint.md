# ADR-0006: Expose a Single Generic Gemini AI Text Intake Endpoint (`Expense` & `Debt/Loan` Only)

- **Status:** Accepted
- **Date:** 2026-11-30

## Context

Users want to record daily transactions quickly through chat interfaces such as a Telegram bot, iOS Shortcuts, or an in-app chat box powered by Gemini AI (Google AI Studio). Accepting raw Telegram webhooks inside the backend would couple the core API to Telegram's protocol, while letting an LLM execute arbitrary financial mutations (income splits, transfers, asset trades, rule edits, or deletes) or hold PostgreSQL row locks during slow HTTP LLM calls creates unacceptable financial integrity and availability risks.

## Decision Drivers

- **Channel Independence:** One generic REST endpoint usable by Telegram bots, other chat bots, and Web/Mobile apps.
- **Priority #1 Financial Integrity:** Zero guessing on ambiguous text, strict ACID transaction safety, and retry deduplication (`idempotencyKey`).
- **Priority #2 Security & Tenant Isolation:** Bot/integration tokens must inherit live `space_memberships`, `Suspended` write locks, and `MemberCategoryPermission`, without exposing full account privileges.
- **Serverless Timeout Safety:** External Gemini HTTP calls must stay isolated from DB transactions and fit within Vercel Hobby (`10s`) limits.

## Considered Options

### Option 1: Raw Telegram Webhook Handler Executing All Operations Automatically

- **Pros:** No thin bot adapter needed for Telegram.
- **Cons:** Couples core finance backend to Telegram payload formats; unsafe for other chat clients; broad LLM scope increases blast radius for misparsed transfers/asset trades/income rules.

### Option 2: Single Generic Endpoint `POST /api/v1/ai/ingest` (`Expense` & `Debt/Loan` Only, Pre-Tx `5s` Timeout) (Chosen)

- **Pros:** Thin bot adapters forward `{ text, sourceChannel, mode, idempotencyKey }` using revocable `X-Api-Key` (`ai:ingest` scope only) or normal JWT; Gemini parses **before** opening any DB transaction (`5s` timeout); deterministic Zod + Service ACID layer strictly limits operations to `Regular Expense` and `Debt/Loan Events`, enforcing exact balance/budget/FIFO/`"Dana Sisa"`/permission invariants.
- **Cons:** Requires a thin adapter (e.g., Telegram webhook worker) to translate platform messages and optionally show `preview` confirmations before `commit`.

## Decision

Expose **one generic AI intake endpoint (`POST /api/v1/ai/ingest`)** powered by `@google/genai` (`gemini-3.5-flash-lite` structured JSON output, `5s` pre-transaction timeout), authenticated by JWT or revocable Personal `X-Api-Key` (`user_api_keys`), protected by PostgreSQL rate caps (`20/min`, `100/day`) and commit `idempotencyKey`, and **strictly restricted in v1 to `Regular Expense` and `Debt/Loan Events`**.

## Consequences

### Positive

- Same intake pipeline works identically for Telegram bots, other chat channels, and Web/Mobile apps.
- Prompt injection or LLM misclassification cannot execute income allocations, wallet transfers, asset trades, budgeting rule changes, or deletes.
- PostgreSQL row locks are never held while waiting on Google AI Studio responses.

### Negative

- Income, Transfers, Reconciliations, Asset Trades, and admin tasks remain manual UI/API flows in v1.

## Related Decisions

- ADR-0001 (`docs/01-prd.md` Section 4, `docs/03-architecture.md` Section 8, `docs/05-database-design.md` Sections 4.1 & 4.8, `docs/07-api-contract.md` Section 14)

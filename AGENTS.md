# AGENTS.md — Fukuro Backend

> v1 Baseline — always-on rules for AI agents aligned with `docs/01-prd.md` through
> `docs/07-api-contract.md` and `docs/adr/`.

## Stack

Node.js `>= 24.22.3` (Node 24 LTS) · TypeScript (`strict`, `ES2024`) · Express 5 · Supabase PostgreSQL via Drizzle ORM + Transaction Pooler · Supabase Auth (`@supabase/supabase-js` Auth only) · Zod · `firebase-admin` (FCM) · `@google/genai` (Gemini AI) · Vitest + Supertest · deployed on Vercel (`api/index.ts`, region `syd1` co-located with Supabase `ap-southeast-2`) + Supabase `pg_cron`/`pg_net`.

## Precedence

1. The user's explicit instruction in the current prompt
2. This file and the active specifications in `docs/` (`01-prd.md`–`07-api-contract.md`, `docs/adr/`)
3. Skills in `.agents/skills/` (reference knowledge — adapt examples to this stack; if a third-party skill suggests Prisma, Joi, classes, or a different response envelope, this repo's conventions win)

## Non-Negotiables

- **Backend-Only Data Access & Live Isolation:** Clients never query Supabase DB directly (PostgreSQL RLS defaults to deny-all). Space-scoped routes derive `spaceId` implicitly from a **live `space_memberships` query** (`requireSpaceMembership`) — never from URL params or request body — and mutating Services re-verify live membership, role, `isActive`, and Owner `plan_tier` inside their ACID transaction after `lockSpaceRow`. Foreign-space or missing IDs always return `404 RESOURCE_NOT_FOUND`. `Suspended` members are read-only on financial & space-admin writes (`403`), while still allowed `GET` reads, `POST /api/v1/space/leave`, and notification read-state updates; removed/former members are revoked immediately.
- **Explicit Drizzle ACID Transactions (No Business-Logic DB Triggers):** Wallet balances, budgets, `"Dana Sisa"`, debt FIFO contracts, and asset holdings are maintained inside Drizzle `db.transaction` blocks in Services—never via PL/pgSQL business triggers (`ADR-0001`). Always lock rows with `SELECT ... FOR UPDATE` in canonical order: `shared_spaces` → `wallets (id ASC)` → `monthly_category_budgets (category_id ASC)` → `debt_loan_contracts (created_at ASC, id ASC)` / `asset_holdings`.
- **Validate at Boundary & No Mass Assignment:** Validate every `params`, `query`, and `body` with strict Zod schemas (`src/modules/*/schema.ts`); reject unknown fields and map allowlisted fields explicitly into Drizzle queries.
- **Feature-First Unidirectional Layering:** Keep `routes.ts → middlewares → controller.ts → service.ts → repository.ts` (`db | tx`). Keep business logic out of controllers and repositories; cross-module writes compose multiple repositories inside one Service ACID transaction.
- **Money, Decimals, & WIB Time:** IDR money is `BIGINT` safe integer (zero floats). Asset quantities are `NUMERIC(24, 8)` serialized as exact decimal **strings** in JSON. Calendar boundaries, period locks, resets, and summaries use fixed **`Asia/Jakarta` (`WIB`, `UTC+7`)** (`YYYY-MM-DD` / `YYYY-MM`); audit timestamps use `TIMESTAMPTZ` ISO-8601 UTC (`...Z`).
- **API Contract & Unified Envelope:** JSON keys and query params use `camelCase`. Every endpoint returns `{ success: true, data, meta? }` or `{ success: false, error: { code, message, details? } }` (no `PUT`, no empty `204`). Whenever specs change, run the `spec-sync` skill to keep `docs/`, `AGENTS.md`, Zod schemas, and `bruno/` synchronized, and flag breaking changes explicitly.
- **Post-Commit Bounded FCM & Pre-Tx AI Isolation:** Save in-app notifications inside Postgres transactions first, then send FCM multicast **after `COMMIT`** inside a `try/catch` with a `2–3s` timeout (`ADR-0005`). For `POST /api/v1/ai/ingest`, run Gemini AI (`5s` timeout) **before** opening any ACID transaction, allow `Regular Expense` & `Debt/Loan Events` only, and reject ambiguity (`422 AI_AMBIGUOUS_INPUT`) without guessing (`ADR-0006`).
- **Errors, Secrets, & Logging:** Forward errors to `next(error)` → `errorMiddleware` (`return` after sending a response; keep `try/catch → next(error)`). Mask stack traces and raw DB details in production. Never commit `.env`; write structured JSON logs with strict redaction of JWTs, `X-Api-Key`, `GEMINI_API_KEY`, secrets, passwords, emails, FCM tokens, Invite Codes, and raw AI chat text (`docs/04-concerns-and-nfr.md`).

## Which Skill When

| Situation                            | Skill                                                         |
| ------------------------------------ | ------------------------------------------------------------- |
| Changing requirements / schema / API | `spec-sync`                                                   |
| Multi-step feature / spec            | `writing-plans`                                               |
| Implementing a feature or bugfix     | `test-driven-development`                                     |
| Bug / unexpected behavior            | `systematic-debugging`                                        |
| Before claiming done                 | `verification-before-completion`                              |
| Endpoint design                      | `api-design-principles`                                       |
| Express patterns                     | `nodejs-backend-patterns`                                     |
| Error model                          | `error-handling-patterns`                                     |
| Auth / authorization                 | `auth-implementation-patterns`                                |
| Schema / Postgres                    | `postgresql-table-design`, `supabase-postgres-best-practices` |
| Slow queries                         | `sql-optimization-patterns`                                   |
| Tests                                | `javascript-testing-patterns`                                 |
| Reviewing code / diffs               | `code-review-excellence`, `differential-review`               |
| Handling review feedback             | `receiving-code-review`                                       |
| Significant decisions                | `architecture-decision-records`                               |

## Verification (required before reporting done)

```bash
npx tsc --noEmit
npm run lint
npm run format:check   # only files you touched must be clean
npm test               # Vitest unit + integration suites (once configured)
```

Then exercise the changed endpoints (`tests/integration/` via Supertest or `bruno/`): happy path (`200`/`201`), validation (`400`), unauthenticated (`401`), unauthorized/suspended (`403`), cross-tenant/not found (`404`), and domain invariant conflicts (`409`/`422`).

<!-- agent-ninja-START -->
## Agent Skills

> **IMPORTANT**: Prefer skill-led reasoning over pre-training-led reasoning.
> See [Agent Skills](.github/skills/README.md) before working on tasks covered by these skills.

<!-- agent-ninja-END -->

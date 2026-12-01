# ADR-0002: Deploy Express on Vercel (`syd1`) with Supabase `pg_cron` Scheduled Jobs

- **Status:** Accepted
- **Date:** 2026-11-27

## Context

Fukuro Backend hosts an Express 5 REST API on Vercel Hobby (Serverless Functions via `api/index.ts`), paired with a Supabase Free database provisioned in `ap-southeast-2` (Sydney). The legacy codebase used `node-cron` in process memory (`src/config/cronScheduler.ts`), which fails on stateless serverless functions that sleep between HTTP requests. Meanwhile, v1 requires reliable month-end budget resets at `23:59 WIB` and daily day-1 rule promotion, recurring execution, and debt alerts at `00:05 WIB`.

## Decision Drivers

- **Stateless Hosting:** Stay on Vercel Serverless (`Hobby`) in v1 with zero always-on worker cost.
- **Region Latency:** Avoid `~90–100 ms` per-query cross-region penalties inside multi-statement ACID transactions.
- **Reliability & Idempotency:** Guarantee exact WIB execution (`UTC+7`, no DST), safe retries, and missed month-end reset recovery.

## Considered Options

### Option 1: In-Process `node-cron` or Moving off Vercel to a Persistent VM

- **Pros:** Simple local timer syntax (`node-cron`) or no serverless timeout.
- **Cons:** `node-cron` does not execute reliably in Vercel Serverless; moving to an always-on VM adds infrastructure ops overhead contrary to owner preference.

### Option 2: Vercel Hobby Crons Only

- **Pros:** Native Vercel integration.
- **Cons:** Free Hobby tier restricts cron frequency/precision (`daily` only with coarse windows) and cannot guarantee exact `23:59 WIB` vs `00:05 WIB` ordering reliably.

### Option 3: Vercel Serverless (`syd1`) + Supabase `pg_cron` + `pg_net` Calling Internal Express Endpoints (Chosen)

- **Pros:** Exact UTC cron timing (`59 16 * * *` = `23:59 WIB`; `5 17 * * *` = `00:05 WIB`); zero business logic in SQL (endpoints invoke Drizzle Services); keeps Supabase Free DB active daily; `syd1` co-locates compute with `ap-southeast-2`.
- **Cons:** Requires secret protection (`X-Cron-Secret` via `crypto.timingSafeEqual`), per-space idempotency keys, and bounded batches (`<= 20 spaces`) to respect Vercel Hobby timeouts.

## Decision

Host the Express 5 API on **Vercel Serverless pinned to region `syd1`** (matching Supabase `ap-southeast-2`) and trigger scheduled jobs from **Supabase `pg_cron` + `pg_net`** calling secret-authenticated endpoints (`POST /api/internal/jobs/month-end-reset` and `POST /api/internal/jobs/daily-wib`), retiring `node-cron`.

## Consequences

### Positive

- Keeps one unified TypeScript codebase for both interactive requests and background automations.
- Co-locating `syd1` ↔ `ap-southeast-2` keeps App-to-DB RTT under `< 10 ms`.
- Built-in day-1 missed-reset safeguard protects budgets if `23:59 WIB` fails transiently.

### Negative

- Active spaces must be processed in bounded batches (`<= 20 spaces` per request) with cursor continuation so Vercel Hobby function duration limits are never exceeded.

## Related Decisions

- ADR-0001 (`docs/03-architecture.md` Section 7, `docs/04-concerns-and-nfr.md` Section 4, `docs/05-database-design.md` Section 8)

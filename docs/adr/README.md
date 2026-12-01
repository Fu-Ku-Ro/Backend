# Architecture Decision Records (ADRs)

This directory stores immutable Architecture Decision Records (ADRs) for **Fukuro Backend**. Each ADR captures the context, options considered, trade-offs, and consequences behind a significant technical decision.

## Index

| ADR                                                              | Title                                                                                 | Status   | Date       |
| ---------------------------------------------------------------- | ------------------------------------------------------------------------------------- | -------- | ---------- |
| [0001](0001-drizzle-acid-service-layer-no-db-triggers.md)        | Use Drizzle ORM with Explicit ACID Service Transactions (No DB Triggers)              | Accepted | 2026-11-27 |
| [0002](0002-vercel-serverless-with-supabase-pg-cron.md)          | Deploy Express on Vercel (`syd1`) with Supabase `pg_cron` Scheduled Jobs              | Accepted | 2026-11-27 |
| [0003](0003-backend-only-access-live-membership-rls-deny-all.md) | Enforce Backend-Only Access, Live Membership Checks, and RLS Deny-All                 | Accepted | 2026-11-27 |
| [0004](0004-hybrid-monthly-summaries-live-and-snapshot.md)       | Use Hybrid Monthly Summaries (Live SQL for Open Month, Snapshots for Closed)          | Accepted | 2026-11-27 |
| [0005](0005-post-commit-bounded-fcm-dispatch.md)                 | Use Post-Commit Bounded Best-Effort FCM Dispatch                                      | Accepted | 2026-11-27 |
| [0006](0006-generic-gemini-ai-text-intake-endpoint.md)           | Expose a Single Generic Gemini AI Text Intake Endpoint (`Expense` & `Debt/Loan` Only) | Accepted | 2026-11-30 |

## Creating or Superseding an ADR

1. Copy [template.md](template.md) to `NNNN-short-kebab-title.md`.
2. Fill in `Context`, `Decision Drivers`, `Considered Options`, `Decision`, and `Consequences`.
3. Never overwrite or delete an `Accepted` ADR when a decision changes later—create a new ADR and mark the old ADR `Superseded by ADR-NNNN`.
4. Update the index table above and align affected docs using `.agents/skills/spec-sync/SKILL.md`.

## Status Lifecycle

- **Proposed:** Under evaluation before commitment.
- **Accepted:** Active architectural decision for implementation.
- **Deprecated:** No longer relevant due to removed functionality.
- **Superseded:** Replaced by a newer ADR (link to the replacement).
- **Rejected:** Evaluated and explicitly declined.

# Fukuro Backend — Documentation Index (v1 Baseline)

- **Status:** Finalized (v1 Baseline)
- **Last Synced:** 2026-11-30
- **Audience:** Product Owner, Backend/Client Engineers, and AI Agents

---

## 1. Master Specification Suite

Read and follow these documents in order when designing, implementing, reviewing, or testing Fukuro Backend:

| #   | Document                                         | Status                       | Owns / Defines                                                                                                      |
| --- | ------------------------------------------------ | ---------------------------- | ------------------------------------------------------------------------------------------------------------------- |
| 1   | [01-prd.md](01-prd.md)                           | Finalized (v1 Baseline)      | Product vision, priorities, Shared Space & Plan Tiers, functional requirements, scope & deferred features           |
| 2   | [02-domain-model.md](02-domain-model.md)         | Finalized (v1 Baseline)      | Ubiquitous glossary, 20 entities, invariants (`INV-01`–`INV-15`), formulas, state machines, permission matrix       |
| 3   | [03-architecture.md](03-architecture.md)         | Finalized (v1 Baseline)      | Stack (`Node >= 24.22.3`, Express 5, Drizzle, Zod, Gemini), feature-first layout, ACID/lock order, `pg_cron`, FCM   |
| 4   | [04-concerns-and-nfr.md](04-concerns-and-nfr.md) | Finalized (v1 Baseline)      | Security threat model, concurrency risks, rate limits, Vercel `syd1` / Supabase `ap-southeast-2`, logging, RPO/RTO  |
| 5   | [05-database-design.md](05-database-design.md)   | Finalized (v1 Baseline)      | Legacy audit, ER diagram, 32 PostgreSQL tables, constraints, FK/FIFO/summary indexes, RLS deny-all, `pg_cron` setup |
| 6   | [06-api-standards.md](06-api-standards.md)       | Finalized (v1 Baseline)      | URL conventions, implicit tenant scoping, headers, JSON wire types, unified envelopes, HTTP codes, error catalog    |
| 7   | [07-api-contract.md](07-api-contract.md)         | Finalized (v1 Baseline)      | Complete v1 REST contract across 64 endpoints (auth/API keys, payloads, AI intake, examples, domain rules, errors)  |
| 8   | [adr/README.md](adr/README.md)                   | Active Index (`0001`–`0006`) | Accepted Architecture Decision Records explaining why major technical choices were made and rejected alternatives   |

---

## 2. Source-of-Truth Precedence

When a requirement or behavior is unclear, resolve conflicts strictly in this precedence order:

1. **Product & Domain Behavior:** `01-prd.md` → `02-domain-model.md`
2. **System Design & Constraints:** `03-architecture.md` → `04-concerns-and-nfr.md` → `adr/`
3. **Implementation Contracts:** `05-database-design.md` → `06-api-standards.md` → `07-api-contract.md`

---

## 3. Keeping Documentation Synchronized (`spec-sync`)

Whenever a user prompt, architectural change, or implementation discovery adds, modifies, or removes requirements, invariants, schema definitions, or API endpoints:

- Follow the `.agents/skills/spec-sync/SKILL.md` workflow to propagate changes across every impacted document in `docs/`, `AGENTS.md`, and `bruno/` in the same task.
- Never silently rewrite an accepted ADR in `docs/adr/`—create a new ADR that supersedes the earlier record.

---
name: spec-sync
description: Synchronize Fukuro Backend specifications in docs/, AGENTS.md, and bruno/ whenever requirements, domain invariants, architecture/NFR constraints, PostgreSQL schema, or REST endpoints change. Use whenever a prompt adds, alters, or deprecates features or rules, or when implementation discovers a contract gap.
---

# Spec Sync — Fukuro Backend Documentation Synchronization

Keep the entire `docs/` baseline, `AGENTS.md`, and API test collections aligned whenever product requirements, domain rules, architecture, database tables, or endpoints evolve.

## When to Use

- The user changes or adds any product rule, tier limit, calculation formula, or scope item.
- An implementation or bugfix reveals a missing validation rule, error code, index, or edge case.
- A new Architecture Decision Record (ADR) or breaking API change is introduced.

## Specification Ripple Map

Check every row matching the change and update **all** listed downstream files in the same task:

| Change Category                              | Upstream / Canonical File      | Downstream Files to Check & Update                                                                 |
| -------------------------------------------- | ------------------------------ | -------------------------------------------------------------------------------------------------- |
| Product scope, tier caps, user workflows     | `docs/01-prd.md`               | `docs/02-domain-model.md`, `docs/05-database-design.md`, `docs/07-api-contract.md`, `docs/README.md` |
| Domain invariants, formulas, state, roles    | `docs/02-domain-model.md`      | `docs/01-prd.md` (if PRD-level), `docs/05-database-design.md`, `docs/06-api-standards.md`, `docs/07-api-contract.md` |
| Runtime stack, locking, cron, integrations   | `docs/03-architecture.md`      | `docs/adr/`, `docs/04-concerns-and-nfr.md`, `docs/05-database-design.md`, `AGENTS.md`              |
| Security, rate limits, hosting, RPO/RTO, SLO | `docs/04-concerns-and-nfr.md`  | `docs/05-database-design.md`, `docs/06-api-standards.md`, `docs/07-api-contract.md`, `AGENTS.md`   |
| Tables, columns, constraints, indexes, RLS   | `docs/05-database-design.md`   | `src/db/schema/`, `src/db/migrations/`, `docs/07-api-contract.md` (if DTO fields change)           |
| Envelopes, error codes, data wire types      | `docs/06-api-standards.md`     | `docs/07-api-contract.md`, `src/shared/`, `AGENTS.md`, `bruno/`                                    |
| Endpoints, request/response JSON, filters    | `docs/07-api-contract.md`      | `src/modules/*/schema.ts`, `src/modules/*/routes.ts`, `bruno/`, `tests/integration/`               |

## Mandatory Rules

1. **Never silently rewrite `Accepted` ADRs:** If a major technical decision changes, create a new ADR (`docs/adr/NNNN-*.md`), link `Superseded by ADR-NNNN` in the older ADR, and update `docs/adr/README.md`.
2. **Never guess unresolved product decisions:** If a spec gap exposes an undecided product rule, flag it clearly as an `OPEN QUESTION` and ask the Product Owner before coding around assumptions.
3. **Preserve language and formatting standards:** Write all `docs/` files in simple, clear English and format with Prettier.
4. **Update `docs/README.md`:** Update `Last Synced` or index descriptions if file scopes or ADR entries change.

## Verification Checklist

After syncing specifications:

```bash
npx prettier --write docs/ AGENTS.md
npx prettier --check docs/ AGENTS.md
grep -En "OPEN QUESTION|TBD" docs/*.md || true
```

Report the exact list of updated documents and any newly added `OPEN QUESTION` items (if any) to the user.

# Agent Skills — Fukuro Backend

Skills in this folder are auto-discovered by the AI agent (Antigravity reads `.agents/skills/*/SKILL.md`; the same format works with Claude Code, Codex, Cursor, and Gemini CLI).
Only each skill's `name` + `description` sit in context; the full body loads when a task matches.

## Precedence

1. User's explicit instruction in the current prompt
2. Project rules (`AGENTS.md` at repo root — includes the "which skill when" table)
3. Third-party skills below (reference knowledge; adapt examples to this stack: Node.js `>= 24.22.3`, Express 5, TypeScript, Drizzle ORM, Zod, Supabase Postgres/Auth, Vercel)

If a third-party skill conflicts with project rules (e.g. suggests Prisma, Joi, classes, a different response envelope), **project rules win**.

## Installed Skills

### Engineering discipline — [obra/superpowers](https://github.com/obra/superpowers) @ `22f0b46` · MIT

| Skill | Purpose |
|---|---|
| `systematic-debugging` | Root-cause first, no guess-fixes |
| `test-driven-development` | RED → GREEN → REFACTOR for features/bugfixes |
| `verification-before-completion` | Evidence (command output) before claiming "done" |
| `writing-plans` | Bite-sized implementation plans for multi-step work (saved to `docs/plans/`) |
| `receiving-code-review` | Evaluate review feedback technically, not performatively |

### Backend knowledge — [wshobson/agents](https://github.com/wshobson/agents) @ `4220308` · MIT

| Skill | Purpose |
|---|---|
| `api-design-principles` | REST/GraphQL design, pagination, versioning, errors |
| `nodejs-backend-patterns` | Express/Fastify middleware, layering, auth, DB integration |
| `error-handling-patterns` | Error types, propagation, graceful degradation |
| `auth-implementation-patterns` | JWT, sessions, OAuth2, RBAC |
| `sql-optimization-patterns` | Indexing, EXPLAIN, query tuning |
| `postgresql-table-design` | Postgres data types, constraints, indexes |
| `javascript-testing-patterns` | Vitest/Jest unit + integration testing |
| `code-review-excellence` | How to perform thorough, constructive reviews |
| `architecture-decision-records` | Documenting significant technical decisions (ADRs) |

### Security — [trailofbits/skills](https://github.com/trailofbits/skills) @ `149d7b2` · CC BY-SA 4.0

| Skill | Purpose |
|---|---|
| `differential-review` | Security-focused review of diffs/PRs with blast-radius analysis |

### Code minimalism & audit — [DietrichGebert/ponytail](https://github.com/DietrichGebert/ponytail) @ `ebd8654` · MIT

| Skill | Purpose |
|---|---|
| `ponytail` | Minimal complete edits (`lite` / `full` / `ultra`) avoiding over-engineering |
| `ponytail-audit` | Whole-repo quality, security, scale, test, speed, and bloat audit report |
| `ponytail-review` | Diff-focused review checking connected callers and minimal fixes |
| `ponytail-debt` | Collects `shortcut:` / `ponytail:` comments into a tracked debt ledger |
| `ponytail-gain` | Displays published ponytail benchmark savings |
| `ponytail-help` | Quick reference for ponytail modes and commands |

### Project-specific skills — Fukuro Backend

| Skill | Purpose |
|---|---|
| `spec-sync` | Synchronize `docs/`, `AGENTS.md`, `docs/adr/`, and `bruno/` whenever specs change |

### Also available globally (not vendored here)

`supabase` and `supabase-postgres-best-practices` are installed via the Supabase plugin in the user's global config.

## Local Modifications to Upstream Skills

Upstream content is kept as-is except for portability fixes:

- `writing-plans`: removed dependencies on uninstalled superpowers skills (`using-git-worktrees`, `subagent-driven-development`, `executing-plans`); plan path changed to `docs/plans/`; simplified execution handoff.
- `systematic-debugging`, `test-driven-development`: removed `superpowers:` namespace prefix from skill references.
- `differential-review`: removed the Claude-plugin-only `adversarial-modeler` agent reference and `allowed-tools` field; report output location changed to the agent's scratch dir (not committed).
- Each vendored skill folder contains its upstream `LICENSE`.

## Updating Vendored Skills

```bash
git clone --depth 1 https://github.com/<owner>/<repo>.git /tmp/<repo>
# diff against the local copy, re-apply the "Local Modifications" above, update the commit hash in this file
```

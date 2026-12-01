# ADR-0003: Enforce Backend-Only Access, Live Membership Checks, and RLS Deny-All

- **Status:** Accepted
- **Date:** 2026-11-27

## Context

Fukuro uses Supabase Auth to issue client JWTs (`Bearer` tokens) that remain cryptographically valid until expiration. However, Priority #2 requires **instant access revocation** when a Member leaves or is removed from a Shared Space, **immediate write blocking** when a Member is `Suspended` during an Owner tier downgrade, and strict **per-expense-category permissions** (including blocking `"Dana Sisa"` by default). Additionally, public Supabase anon keys embedded in web/mobile clients create risk if clients can query PostgREST directly.

## Decision Drivers

- **Priority #2 Security & Tenant Isolation:** Zero cross-space data leaks (`404` on foreign IDs).
- **Immediate Revocation:** Leaving or removing a Member must take effect on the very next request, even before JWT expiry.
- **Defense-in-Depth:** Client apps must never bypass Express business rules via Supabase Data APIs.

## Considered Options

### Option 1: Client Direct Queries via Supabase RLS + Custom JWT Claims

- **Pros:** Fewer API endpoints to maintain.
- **Cons:** JWT claims go stale after member removal or downgrade suspension until token refresh; complex ACID logic (FIFO, floor rounding, `"Dana Sisa"` notes) cannot live cleanly in RLS policies alone.

### Option 2: Backend-Only Data Access + Live `space_memberships` Query + RLS Deny-All (Chosen)

- **Pros:** Express middleware resolves `spaceId`, `role`, and `status` live from `space_memberships` on every space-scoped request; URLs omit `:spaceId` (`INV-02`), stopping IDOR tampering; RLS deny-all neutralizes direct PostgREST access.
- **Cons:** Adds one fast indexed primary lookup on `space_memberships` per space-scoped request.

## Decision

Mandate **Backend-Only Data Access** via the Express 5 API: use `@supabase/supabase-js` strictly for Auth, resolve tenant context via a **live PostgreSQL `space_memberships` query** in middleware (`requireSpaceMembership`, `requireActiveMemberForWrite`), and enable **PostgreSQL RLS with deny-all default** for `anon` and `authenticated` across all 30 tables.

## Consequences

### Positive

- Instant revocation upon removal/leave and immediate write blocking upon downgrade suspension.
- Complete elimination of client-supplied `spaceId` tampering.
- Direct Supabase table reads from extracted client keys return empty/denied.

### Negative

- Supabase client libraries in Web/Android/iOS apps must be restricted solely to Auth login/refresh.

## Related Decisions

- `docs/03-architecture.md` (Section 5)
- `docs/04-concerns-and-nfr.md` (Section 1)
- `docs/05-database-design.md` (Section 6)

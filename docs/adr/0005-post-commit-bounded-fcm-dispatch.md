# ADR-0005: Use Post-Commit Bounded Best-Effort FCM Dispatch

- **Status:** Accepted
- **Date:** 2026-11-27

## Context

Shared Space members must receive both in-app inbox notifications and Firebase Cloud Messaging (FCM) push notifications for financial events (`RDN` transfers/reconciliations, `>= 80%` category budget warnings, failed recurring runs, due-date debt reminders, membership changes). In Vercel Serverless Functions, unawaited background promises (`fire-and-forget`) can be frozen or terminated as soon as the HTTP response is sent, whereas wrapping external HTTP calls inside a PostgreSQL transaction risks holding row locks during FCM outages or rolling back committed money operations if FCM fails.

## Decision Drivers

- **Financial Integrity (`INV-03`, `INV-04`):** External push provider errors must never roll back or delay database row locks.
- **Serverless Execution Reality:** Vercel can terminate work after the HTTP handler returns unless awaited within the request lifecycle.
- **Token Hygiene:** Stale/uninstalled device tokens must be cleaned up automatically.

## Considered Options

### Option 1: Unawaited Fire-and-Forget Push After Response

- **Pros:** Zero added response latency.
- **Cons:** Vercel Serverless routinely drops/freezes unawaited promises after sending HTTP responses.

### Option 2: External Message Queue (Redis / SQS / Worker Service)

- **Pros:** Full async retry guarantees.
- **Cons:** Over-engineered for solo-developer v1; violates "no Redis / no separate worker infrastructure" (`docs/03-architecture.md`).

### Option 3: In-DB Notification First + Post-Commit Awaited Bounded (`2–3s`) Best-Effort FCM (Chosen)

- **Pros:** In-app notification inbox rows commit atomically with the domain write; FCM multicast runs **after `COMMIT`** with a strict `2–3s` timeout inside `try/catch`, protecting DB locks, money commits, and serverless completion without extra infrastructure.
- **Cons:** Adds up to `2–3s` worst-case latency when FCM degrades, bounded strictly by timeout.

## Decision

Persist `notifications` and `notification_recipients` rows inside the primary ACID PostgreSQL transaction, then execute **post-commit FCM multicast (`firebase-admin` Messaging)** awaited inside a `try/catch` with a **bounded `2–3 second` timeout**, automatically pruning unregistered tokens.

## Consequences

### Positive

- Guaranteed reliable in-app inbox history even during FCM network hiccups.
- No PostgreSQL row locks held during external Firebase API calls.
- Works cleanly inside stateless Vercel Serverless functions with zero external queue infra.

### Negative

- If FCM experiences a hard outage, mobile push for that single event is dropped best-effort while the in-app inbox entry remains intact.

## Related Decisions

- `docs/03-architecture.md` (Section 8)
- `docs/04-concerns-and-nfr.md` (Section 2)

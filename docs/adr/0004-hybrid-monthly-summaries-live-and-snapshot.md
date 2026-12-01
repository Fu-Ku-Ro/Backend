# ADR-0004: Use Hybrid Monthly Summaries (Live SQL for Open Month, Snapshots for Closed)

- **Status:** Accepted
- **Date:** 2026-11-27

## Context

Priority #3 requires fast, reliable full-month financial summaries (`GET /api/v1/summaries/:yearMonth`). Meanwhile, current-month regular transactions can be edited or deleted (causing balances and `"Dana Sisa"` metrics to change in real time), whereas closed calendar months are immutable once the `23:59 WIB` month-end reset completes (`INV-14`). The legacy system stored a mutable cached `summaries` table updated manually, risking drift whenever edits or soft-deletes occurred.

## Decision Drivers

- **Priority #3 Summary Performance:** Fast dashboard loading (`p95 < 400ms` open month, `p95 < 150ms` closed month).
- **Zero Cache Drift:** Open-month totals must always match committed transactions, asset purchases, and debt events.
- **Period Immutability:** Closed months never change after `23:59 WIB` month-end close.

## Considered Options

### Option 1: Live Aggregation for All Months

- **Pros:** Zero snapshot logic needed.
- **Cons:** Scans growing historical partitions repeatedly for older months and recomputes historical `"Dana Sisa"` opening/rollover windows on every view.

### Option 2: Continuously Updated Mutable Cache Row for Current Month

- **Pros:** Fast reads.
- **Cons:** High risk of synchronization drift on transaction edits, deletes, FIFO debt settlements, and asset purchases.

### Option 3: Hybrid — Indexed On-Demand SQL for Open Month + Immutable Snapshot for Closed Months (Chosen)

- **Pros:** Current month uses partial covering index (`idx_tx_open_month_summary`) for exact live numbers; closed months read a sealed `monthly_summary_snapshots` row in `O(1)` time.
- **Cons:** Requires sealing the snapshot during the `23:59 WIB` month-end reset (plus a recovery recalculation helper).

## Decision

Serve open-month summaries via **indexed on-demand SQL aggregation** (`source: "live"`) and serve closed-month summaries from **immutable `monthly_summary_snapshots` rows** (`source: "snapshot"`) sealed atomically at `23:59 WIB` month-end close, backed by a deterministic recovery recalculation service.

## Consequences

### Positive

- Zero stale numbers during active open-month editing/deleting.
- Constant-time `O(1)` reads for all historical closed months.

### Negative

- Month-end reset failure would delay snapshot creation; mitigated by the Day-1 `daily-wib` missed-reset safeguard.

## Related Decisions

- ADR-0002 (`docs/03-architecture.md` Section 9, `docs/05-database-design.md` Section 4.8)

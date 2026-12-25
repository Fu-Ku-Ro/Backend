# Fukuro Backend — Domain Model

- **Status:** Finalized (v1 Baseline)
- **Scope:** Conceptual Domain Model, Business Invariants, State Machines, and Permission Rules (Tech-Agnostic)
- **Source of Truth:** `docs/01-prd.md`
- **Audience:** Product Owner and AI Agents

> **Context Notes:**
>
> - This document bridges `docs/01-prd.md` to `03-architecture.md`, `04-concerns-and-nfr.md`, `05-database-design.md`, `06-api-standards.md`, and `07-api-contract.md`.
> - No technology stack, database engine, storage schema, or protocol choices are made here.
> - All domain rules, calculations, state transitions, permissions, and edge cases are finalized and aligned with `docs/01-prd.md`.

---

## 1. Ubiquitous Language (Glossary)

All documents and code must use these exact canonical terms:

| Term                       | Canonical Domain Definition                                                                                                                              |
| -------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------- |
| **Shared Space**           | The sole financial workspace and isolation boundary containing wallets, categories, budgets, transactions, debts, assets, summaries, and alerts.         |
| **Owner**                  | The member who holds full financial and administrative control over a Shared Space and whose plan tier governs its limits.                               |
| **Member**                 | A non-owner user who joined a Shared Space via Invite Code; view-only by default unless granted per-expense-category spending rights by the Owner.       |
| **Suspended Member**       | A Member whose write access is temporarily blocked due to an Owner tier downgrade; read access to all space data remains intact.                         |
| **Former Member**          | A user who left or was removed from a Shared Space; access is revoked immediately while historical creator attribution stays preserved.                  |
| **Invite Code**            | A single-use, 24-hour invitation token created by an Owner so one no-space user can join that Shared Space.                                              |
| **Plan Tier**              | Account tier (`Free`, `Pro`, `Enterprise`) governing configurable maximum additional wallets and maximum members per Shared Space.                       |
| **Wallet**                 | A real-money IDR account (`Cash`, `Bank`, `E-Wallet`, or `RDN`) whose balance must never fall below zero.                                                |
| **Default Wallet**         | One of the 3 non-deletable wallets created automatically with every new Shared Space (`Cash`, `Bank`, `RDN`); excluded from additional-wallet quotas.    |
| **Additional Wallet**      | Any wallet created by the Owner beyond the 3 Default Wallets; counts toward the Owner's Plan Tier wallet quota.                                          |
| **RDN Wallet**             | A specialized investment cash wallet restricted exclusively to Wallet Balance Operations and Asset Trades (never regular income, expense, or debt).      |
| **Category**               | A classification label typed strictly as `Income` or `Expense` (with optional subcategories). Only `Expense` categories hold a Budget Balance.           |
| **`"Dana Sisa"`**          | The single built-in system `Expense` category that acts as a non-resetting leftover-fund tag and accumulates leftover monthly budgets and rounding sums. |
| **Budget Balance**         | The allowed IDR spending quota currently remaining in an `Expense` category; tracked completely independently from real wallet money.                    |
| **Budgeting Rule**         | An Owner-defined percentage split (exact 100% sum) bound to a day-1 recurring income, preserved as immutable history when replaced.                      |
| **Regular Transaction**    | An `Income` or `Expense` event on a non-RDN wallet with a note (mandatory minimum 3 non-whitespace characters for `"Dana Sisa"`, optional otherwise).    |
| **Wallet Transfer**        | An Owner-only direct IDR movement between two wallets in the same Shared Space; excluded from budgets and monthly income/expense totals.                 |
| **Balance Reconciliation** | An Owner-only opening balance entry or direct balance adjustment on any wallet (including `RDN`); excluded from budgets and income/expense summaries.    |
| **Recurring Schedule**     | An Owner-managed rule for automated monthly day-1 income (bound to a Budgeting Rule) or any-day fixed expenses.                                          |
| **Debt / Loan Party**      | A named counterparty grouping all Debt Contracts (owed by the space) and Loan Contracts (owed to the space) with that person or entity.                  |
| **Debt Contract**          | An obligation where the Shared Space borrowed IDR from a Party; repaid via single-party oldest-first (FIFO) allocation.                                  |
| **Loan Contract**          | A receivable (`piutang`) where the Shared Space lent IDR to a Party and expects repayment.                                                               |
| **Asset Holding**          | Owned investment position (`Stock`, `Crypto`, `Gold`, `SBN`, `RDPU`, or `Bond`) linked to an `RDN` wallet.                                               |
| **Asset Trade**            | An Owner-only buy (deducts `RDN` wallet + expense budget) or sell (credits `RDN` wallet only) event with manual total IDR cost/proceeds (fees inside).   |
| **Monthly Summary**        | A full calendar-month report in `Asia/Jakarta` (WIB) separating regular income, regular expenses, asset buys, debt/loan flows, and `"Dana Sisa"` usage.  |
| **Notification**           | An in-app alert and FCM mobile push broadcast to all members of a Shared Space for shared financial events.                                              |

---

## 2. Conceptual Entities and Relationships

Every financial entity lives inside exactly one `SharedSpace`. No financial data exists outside a `SharedSpace`.

| #   | Entity                                | Scope / Parent       | Purpose                                                                                                                        | Key Attributes                                                                                                                                                                                                                                                                                                                        | Relationships & Cardinality                                                                  |
| --- | ------------------------------------- | -------------------- | ------------------------------------------------------------------------------------------------------------------------------ | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------- |
| 1   | `UserAccount`                         | Global               | Authenticated person using the platform.                                                                                       | Identity, display name, notification preferences, current tier (`Free`/`Pro`/`Enterprise`).                                                                                                                                                                                                                                           | Has `0..1` active/suspended `SpaceMembership`; owns `0..N` `Notification` read states.       |
| 2   | `PlanTierConfig`                      | Global               | Configurable quota definition per tier (never hardcoded).                                                                      | `tierName`, `additionalWalletLimit` (1, 5, unlimited), `maxMembers` (1, 3, 10).                                                                                                                                                                                                                                                       | Referenced by `UserAccount` (when acting as space Owner).                                    |
| 3   | `SharedSpace`                         | Tenant Boundary      | Shared financial workspace for solo or multi-user tracking.                                                                    | Name, owner reference, `createdAt`.                                                                                                                                                                                                                                                                                                   | Owns all financial entities below; has `1..N` `SpaceMembership` (1 Owner, `0..N` Members).   |
| 4   | `SpaceMembership`                     | `SharedSpace`        | Binds a `UserAccount` to a `SharedSpace` with role and status.                                                                 | `role` (`Owner`/`Member`), `status` (`Active`/`Suspended`/`Removed`), `joinedAt`, `removedAt`.                                                                                                                                                                                                                                        | Belongs to `1` `SharedSpace` and `1` `UserAccount`.                                          |
| 5   | `MemberCategoryPermission`            | `SharedSpace`        | Explicit spending authorization for a `Member`.                                                                                | `membershipId`, `categoryId` (`Expense` category, optionally `"Dana Sisa"`), `grantedAt`.                                                                                                                                                                                                                                             | Links `SpaceMembership` (`Member`) to `0..N` `Expense` `Category` entities.                  |
| 6   | `InviteCode`                          | `SharedSpace`        | Single-use 24h invitation to join a `SharedSpace`.                                                                             | Code value, `status` (`Active`/`Used`/`Expired`/`Revoked`), `expiresAt` (`createdAt + 24h`), `createdBy`, `usedBy`.                                                                                                                                                                                                                   | Belongs to `1` `SharedSpace`; consumed by `0..1` joining `UserAccount`.                      |
| 7   | `Wallet`                              | `SharedSpace`        | Real-money IDR account with non-negative balance.                                                                              | `name`, `type` (`Cash`/`Bank`/`E-Wallet`/`RDN`), `isDefault`, `balance >= 0`, `status` (`Active`/`Blocked`/`Archived`; archiving non-default requires `balance == 0` and zero active asset holdings), `createdAt`.                                                                                                                    | Belongs to `1` `SharedSpace`; referenced by transactions, transfers, adjustments, assets.    |
| 8   | `Category`                            | `SharedSpace`        | Classification for income and expense flows.                                                                                   | `name`, `type` (`Income`/`Expense`), `parentCategoryId` (optional subcategory), `isSystem` (`"Dana Sisa"`), `status` (`Active`/`Archived`; archiving requires `budget == 0` and no active/scheduled rule or active recurring reference).                                                                                              | Belongs to `1` `SharedSpace`; self-references `0..1` parent `Category`.                      |
| 9   | `BudgetingRule` & `Line`              | `SharedSpace`        | Versioned percentage split bound to day-1 recurring income.                                                                    | `incomeCategoryId`, `status` (`Scheduled`/`Active`/`Historical`), `effectiveMonth`, lines `(expenseCategoryId, pct)` summing to `100%`.                                                                                                                                                                                               | Belongs to `1` `SharedSpace`; has `1..N` lines pointing to `Expense` categories.             |
| 10  | `MonthlyCategoryBudget`               | `SharedSpace`        | Current remaining budget balance per `Expense` category.                                                                       | `categoryId`, `yearMonth` (WIB; continuous balance for `"Dana Sisa"`), `allocatedAmount`, `spentAmount`, `remainingBalance >= 0`, `warningNotified` (boolean for once-per-month 80% warning).                                                                                                                                         | Belongs to `1` `SharedSpace` and `1` `Expense` `Category`.                                   |
| 11  | `Transaction`                         | `SharedSpace`        | Regular `Income` or `Expense` movement on a non-RDN wallet.                                                                    | `type` (`Income`/`Expense`), `walletId` (non-RDN), `categoryId`, `amount > 0`, `date` (WIB, current open month up to today), `note`, `allocations` (100% for manual income), `ocrSubmissionKey` (per-scan deduplication key), `createdBy`.                                                                                            | Belongs to `1` `SharedSpace`; affects `1` `Wallet` and `1..N` `MonthlyCategoryBudget`.       |
| 12  | `WalletTransfer`                      | `SharedSpace`        | Direct IDR move between two wallets in the same space (append-only).                                                           | `sourceWalletId`, `destWalletId`, `amount > 0`, `date` (WIB), `rdnConfirmed` (boolean), `note`, `createdBy`.                                                                                                                                                                                                                          | Links `2` distinct `Wallet` entities in the same `SharedSpace`.                              |
| 13  | `WalletBalanceAdjustment`             | `SharedSpace`        | Immutable opening balance or repeatable balance reconciliation log.                                                            | `walletId`, `targetBalance >= 0`, computed signed `delta`, `resultingBalance >= 0`, `date` (WIB), optional `note`, `createdBy`.                                                                                                                                                                                                       | Belongs to `1` `Wallet` inside `1` `SharedSpace`.                                            |
| 14  | `RecurringSchedule` & `Log`           | `SharedSpace`        | Automated day-1 income or any-day fixed expense + execution logs.                                                              | `purpose` (`RuleIncome`/`FixedExpense`), `frequency` (`monthly` day 1 for rule income; `daily`/`weekly`/`monthly`/`yearly` for fixed expenses), `walletId` (non-RDN), `categoryId`, `amount`, `dayOfMonth` (`1..31`), `status` (`Active`/`Paused`/`Deleted`); log `status` (`Succeeded`/`Failed`/`ManuallyRetried`), `failureReason`. | Links to `1` `Wallet`, `1` `Category`, optional `BudgetingRule`, and `0..N` logs.            |
| 15  | `Counterparty`, `Contract`, & `Event` | `SharedSpace`        | Party-grouped principal-only debts/loans and special wallet+budget cash events.                                                | Party `name`; Contract `direction` (`Debt`/`Loan`), `principal`, `remainingBalance`, optional `dueDate` (WIB), `status` (`Active`/`Completed`); append-only Event `kind` (`Borrow`/`DebtRepayment`/`Lend`/`LoanRepayment`), `walletId` (non-RDN), `categoryId` (`Expense`), `amount`, FIFO allocation details.                        | Party owns `1..N` Contracts; Events update `Wallet`, `MonthlyCategoryBudget`, and Contracts. |
| 16  | `AssetHolding` & `AssetTrade`         | `SharedSpace`        | Owned investment holdings (`Stock`, `Crypto`, `Gold`, `SBN`, `RDPU`, `Bond`) per `(RDN Wallet, Asset)` and append-only trades. | Holding `(rdnWalletId, assetType, symbol, name)`, decimal `quantity >= 0`, `totalCostBasis` (IDR); Trade `side` (`Buy`/`Sell`), `rdnWalletId`, `quantityDelta`, `totalAmount` (net IDR cost/proceeds, fees included), `expenseCategoryId` (`Buy` only), `date`, `createdBy`.                                                          | Linked to `1` `RDN` `Wallet`; `Buy` links to `1` `Expense` `Category`.                       |
| 17  | `MonthlySummary`                      | `SharedSpace`        | Full calendar-month (WIB) aggregated financial overview.                                                                       | `yearMonth` (`YYYY-MM`), `totalIncome`, `totalRegularExpense`, `totalAssetPurchases`, debt/loan totals, `danaSisaUsagePct`, category breakdowns.                                                                                                                                                                                      | Belongs to `1` `SharedSpace` per calendar month (`YYYY-MM` WIB).                             |
| 18  | `Notification`                        | `SharedSpace` / User | In-app alert and FCM mobile push broadcast to all space members.                                                               | `eventType`, `payload`, `createdAt`, per-member `isRead` status, delivery channel markers (in-app + FCM).                                                                                                                                                                                                                             | Belongs to `1` `SharedSpace`; delivered to all current space members.                        |
| 19  | `UserApiKey`                          | `UserAccount`        | Revocable Personal API Key scoped strictly to AI text intake.                                                                  | `name`, `keyHash` (hashed at rest), `keyPrefix`, `lastUsedAt`, `revokedAt`.                                                                                                                                                                                                                                                           | Belongs to `1` `UserAccount`; inherits live `SpaceMembership` on use.                        |
| 20  | `AiIngestionLog`                      | `SharedSpace`        | Audit and idempotency log for AI text parsing (`preview` / `commit`).                                                          | `sourceChannel`, `mode`, `idempotencyKey`, `status`, `detectedOperation`, `resultEntityType`, `resultEntityId`, `errorCode`.                                                                                                                                                                                                          | Belongs to `1` `SharedSpace` and `1` acting `UserAccount`.                                   |

### Space Initialization Rule (Atomic Creation)

When a `UserAccount` (with no existing active/suspended membership) creates a `SharedSpace`, the system atomically initializes **only** the following baseline entities:

1. One `Active` `SpaceMembership` assigning `role = Owner` to the creator.
2. Three `Active`, non-deletable Default Wallets (`isDefault = true`), each with `balance = 0`:
   - `Cash` (`type = Cash`)
   - `Bank` (`type = Bank`)
   - `RDN` (`type = RDN`)
3. One system `Expense` Category (`isSystem = true`): **`"Dana Sisa"`**, with initial budget balance `= 0`.

No other categories, no initial category budgets, and no initial budgeting rule are created automatically.

---

## 3. Core Domain Invariants (Must Always Hold)

Every operation must preserve all invariants below. Any operation that would violate an invariant must fail completely and leave all state unchanged.

| ID         | Invariant Name                                | Formal Rule                                                                                                                                                                                                                                                                                                                                                                                                          |
| ---------- | --------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| **INV-01** | **Currency and Timezone**                     | All monetary amounts are whole Indonesian Rupiah (`IDR`, integer values `>= 0`). All date boundaries, resets, schedules, and summaries use `Asia/Jakarta` (WIB).                                                                                                                                                                                                                                                     |
| **INV-02** | **Strict Space Isolation & Single Space**     | Every financial entity belongs to one `SharedSpace` and cannot link to entities in another space. A `UserAccount` has at most one `Active` or `Suspended` membership; users without a space hold zero financial data.                                                                                                                                                                                                |
| **INV-03** | **Non-Negative Wallet Balance**               | For every wallet, `wallet.balance >= 0` always. Expenses, transfers, debt payments, loans given, asset purchases, and reconciliations that would make `balance < 0` are rejected.                                                                                                                                                                                                                                    |
| **INV-04** | **Strict Budget Cap & No Budget Moves**       | Only `Expense` categories have budgets, and `budget.remainingBalance >= 0` always. Spending, debt payments, loans given, and asset buys exceeding remaining budget are rejected for everyone (including Owner). Moving budget directly between categories is forbidden.                                                                                                                                              |
| **INV-05** | **Wallet vs Budget Independence**             | `sum(wallet.balance)` is not constrained to equal `sum(categoryBudget.remainingBalance)`, because opening balances, reconciliations, and asset sales update wallets without changing budgets.                                                                                                                                                                                                                        |
| **INV-06** | **Default Wallet Protection**                 | Every space keeps its 3 default wallets (`Cash`, `Bank`, `RDN`). They cannot be deleted (rename only), do not consume tier additional-wallet quota, and always stay `Active`.                                                                                                                                                                                                                                        |
| **INV-07** | **`RDN` Wallet Restriction**                  | `RDN` wallets may only be used in `WalletTransfer`, `WalletBalanceAdjustment`, and `AssetTrade`. Regular `Transaction`, `RecurringSchedule`, and `DebtLoanEvent` on an `RDN` wallet are rejected.                                                                                                                                                                                                                    |
| **INV-08** | **Budgeting Rule Exactness & History**        | A `BudgetingRule`'s percentages must sum to **exact `100%`**. At most one rule is `Active` per space (plus at most one `Scheduled` replacement for next day 1). Prior rules remain immutable (`Historical`).                                                                                                                                                                                                         |
| **INV-09** | **Exact Floor-Rounding Conservation**         | When a `BudgetingRule` allocates income `A`, each line receives `floor(A * pct / 100)` and `"Dana Sisa"` receives `A - sum(floor(...))`, guaranteeing `totalAllocated == A`.                                                                                                                                                                                                                                         |
| **INV-10** | **100% Manual Income Allocation**             | Every non-rule income `A` must be allocated 100% across chosen `Expense` categories (optionally including `"Dana Sisa"`) at creation time: `sum(allocations) == A`.                                                                                                                                                                                                                                                  |
| **INV-11** | **`"Dana Sisa"` Tag & Mandatory Note**        | `"Dana Sisa"` never resets to zero at month-end. Spending from `"Dana Sisa"` remains tagged directly as `"Dana Sisa"` (no category overwrite or split) and requires a note with `>= 3` non-whitespace characters.                                                                                                                                                                                                    |
| **INV-12** | **Symmetric Party FIFO & No Overpayment**     | Each `DebtRepayment` or `LoanRepayment` targets strictly one `Counterparty`, satisfies `0 < amount <= sum(activeContract.remaining)`, and allocates oldest active contracts first (`FIFO`).                                                                                                                                                                                                                          |
| **INV-13** | **Tier Quotas & Non-Destructive Downgrade**   | Active additional wallets and active members follow the Owner's `PlanTierConfig` limits. On downgrade or cross-tier ownership transfer, the **current (or new) Owner always stays `Active` first**, followed by earliest-joined members up to `maxMembers - 1`; excess newer wallets become `Blocked`, excess newer members become `Suspended` (write-blocked, read intact), and no data or memberships are deleted. |
| **INV-14** | **Period & Reversal Integrity**               | Closed calendar months (after month-end 23:59 WIB reset) are immutable/locked; future-dated transactions are rejected. Current-month edits/deletes apply to regular transactions only and are rejected if they would make any wallet or budget negative; transfers, reconciliations, debt/loan events, and asset trades are append-only.                                                                             |
| **INV-15** | **Asset Holding Non-Negativity & Cost Basis** | Holdings are grouped per `(RDN Wallet, Asset)` with decimal `quantity >= 0`. Every sale must satisfy `0 < quantitySold <= holding.quantity` (overselling rejected) and reduces `totalCostBasis` proportionally via average-cost reduction.                                                                                                                                                                           |

---

## 4. Calculation and Accounting Rules

### 4.1 Master Balance and Summary Impact Matrix

| Operation                            | Wallet Balance                | Category Budget    | `"Dana Sisa"` Balance    | Summary Classification                   | Wallet Type Allowed  | Actor Allowed                                    |
| ------------------------------------ | ----------------------------- | ------------------ | ------------------------ | ---------------------------------------- | -------------------- | ------------------------------------------------ |
| **Rule Income (Day 1)**              | `+amount`                     | `+floor(pct)` each | `+rounding remainder`    | Regular Income                           | Non-RDN              | Owner / System Schedule                          |
| **Manual Income (100% Alloc)**       | `+amount`                     | `+allocatedAmount` | `+allocated (if chosen)` | Regular Income                           | Non-RDN              | Owner                                            |
| **Regular Expense**                  | `-amount`                     | `-amount`          | Unchanged                | Regular Expense                          | Non-RDN              | Owner, or Active Member with category permission |
| **`"Dana Sisa"` Expense**            | `-amount`                     | Unchanged          | `-amount`                | Regular Expense (tagged `"Dana Sisa"`)   | Non-RDN              | Owner, or Active Member with `"Dana Sisa"` grant |
| **Wallet Transfer**                  | `-amount` / `+amount`         | Unchanged          | Unchanged                | Excluded                                 | Any (RDN needs flag) | Owner                                            |
| **Opening Balance / Reconciliation** | `+/- delta` (`targetBalance`) | Unchanged          | Unchanged                | Excluded                                 | Any (incl. RDN)      | Owner (notifies all members if `RDN`)            |
| **Borrow (New Debt Received)**       | `+amount`                     | `+amount`          | Unchanged*               | Debt/Loan Flow (NOT regular income)      | Non-RDN              | Owner                                            |
| **Pay Debt (FIFO Repayment)**        | `-amount`                     | `-amount`          | `-amount` (if chosen)    | Debt/Loan Flow                           | Non-RDN              | Owner, or Active Member with category permission |
| **Lend (New Loan / Piutang Given)**  | `-amount`                     | `-amount`          | `-amount` (if chosen)    | Debt/Loan Flow                           | Non-RDN              | Owner, or Active Member with category permission |
| **Loan Repaid (Piutang Collected)**  | `+amount`                     | `+amount`          | `+amount` (if chosen)    | Debt/Loan Flow (NOT regular income)      | Non-RDN              | Owner (FIFO across party's active loans)         |
| **Buy Asset**                        | `-totalCost` (`RDN`)          | `-totalCost`       | `-totalCost` (if chosen) | Asset Purchases (separated from expense) | `RDN` only           | Owner                                            |
| **Sell Asset**                       | `+proceeds` (`RDN`)           | Unchanged          | Unchanged                | Asset Sale Flow (NOT regular income)     | `RDN` only           | Owner                                            |
| **Month-End Reset (Last Day 23:59)** | Unchanged                     | All regular `→ 0`  | `+sum(leftover)`         | Internal month rollover                  | N/A                  | System Schedule                                  |

_\*Note: Unless `"Dana Sisa"` itself is selected as the target expense category._

### 4.2 Budgeting Rule Floor-Rounding Algorithm

Given an integer income amount `A > 0` and rule lines `L_1 ... L_n` with integer or percentage weights `p_1 ... p_n` where `sum(p_i) == 100`:

1. For each line `i` (`1..n`), compute:
   `allocation_i = floor((A * p_i) / 100)`
2. Compute total allocated to regular lines:
   `regularSum = allocation_1 + allocation_2 + ... + allocation_n`
3. Compute rounding remainder:
   `remainder = A - regularSum`
4. Add `allocation_i` to each target expense category's budget for the current month.
5. If `remainder > 0`, add `remainder` to `"Dana Sisa"` (if `"Dana Sisa"` is also a rule line, its percentage share and `remainder` both add to `"Dana Sisa"`).
6. Guarantee: `regularSum + remainder == A` exactly.

**Worked Example:** Income `A = 10,000,001` IDR with rule lines Needs `50%`, Wants `33%`, and Saving `17%` (`50 + 33 + 17 = 100%`):

- Needs: `floor(10,000,001 * 50 / 100) = 5,000,000`
- Wants: `floor(10,000,001 * 33 / 100) = 3,300,000`
- Saving: `floor(10,000,001 * 17 / 100) = 1,700,000`
- `regularSum = 10,000,000`
- `remainder = 10,000,001 - 10,000,000 = 1` IDR → routed to `"Dana Sisa"`.
- Total allocated budget = `10,000,001` IDR (zero lost rupiah).

### 4.3 Monthly Cycle, Month-End Reset, and Day-1 Ordering (WIB)

All monthly transitions operate strictly in **`Asia/Jakarta` (WIB)** in this exact logical order:

1. **Month M Close (Last calendar day of Month M at 23:59 WIB):**
   - For all active regular `Expense` categories in the `SharedSpace`, sum every positive `remainingBalance`.
   - Add that summed amount to `"Dana Sisa"`.
   - Reset every regular `Expense` category's `remainingBalance` to `0`.
   - `"Dana Sisa"` does **not** reset; its balance carries forward into Month M+1.
   - If a new space has zero remaining category budgets, `0` is added to `"Dana Sisa"`.
2. **Month M+1 Start (Day 1 of Month M+1, starting 00:00 WIB):**
   - **Rule promotion:** If a `Scheduled` replacement `BudgetingRule` exists for Month M+1, mark the current `Active` rule as `Historical` and promote the `Scheduled` rule to `Active`.
   - **Day-1 recurring income execution:** Execute any active day-1 rule-bound `RecurringSchedule` using the now-`Active` `BudgetingRule`.
3. **Short-Month Date Normalization (Fixed Expenses):**
   - A recurring fixed expense configured for day `d` (`29 <= d <= 31`) executes on `min(d, lastDayOfMonth(year, month))` in WIB (for example, day `31` runs on February 28/29 or April 30).
4. **Known Behavior (Paydays Outside Day 1):**
   - Rule-bound recurring income still posts on day 1 of each month, raising the target wallet balance on day 1 even when real payroll clears earlier or later (e.g., day 25). This creates an expected temporary difference isolated to that payroll wallet until day 1, when recorded and real balances align.

### 4.4 `"Dana Sisa"` Usage Percentage

The application computes `"Dana Sisa"` usage percentage on a **monthly window basis** (WIB) and displays it alongside the current remaining `"Dana Sisa"` IDR balance and mandatory transaction notes (`>= 3` non-whitespace characters):

1. Compute monthly available funds:
   `availableInMonth = openingDanaSisaAtMonthStart + inflowsToDanaSisaInMonth`
   _(where `inflowsToDanaSisaInMonth` includes direct manual/rule income allocations, rule rounding remainders, and debt/loan inflows targeting `"Dana Sisa"` during the calendar month, excluding the month-end rollover added at 23:59 on the last day)._
2. Compute usage percentage:
   - If `availableInMonth == 0`, `danaSisaUsagePct = 0`.
   - Otherwise, `danaSisaUsagePct = (spentFromDanaSisaInMonth / availableInMonth) * 100`.

### 4.5 Party-Grouped FIFO Repayment Algorithm (Debts & Loans)

v1 tracks **principal only** (no separate interest accrual). Each `DebtContract` or `LoanContract` may carry an optional `dueDate` (WIB calendar date); a contract is derived as **overdue** when `status == Active && todayWIB > dueDate`, supporting due-date reminder notifications. Both `DebtRepayment` and `LoanRepayment` events follow the same deterministic single-party FIFO algorithm:

- **For `DebtRepayment`:** Actor may be `Owner`, or an active `Member` with permission on `expenseCategoryId`. Requires `wallet.balance >= amount` and `categoryBudget.remainingBalance >= amount`. Targets `Active` `DebtContracts` of `(sharedSpace, partyId)`.
- **For `LoanRepayment` (`piutang dibayar`):** Actor must be **`Owner` only** (because it increases category budget balance). Targets `Active` `LoanContracts` of `(sharedSpace, partyId)`.

**Steps (both directions):**

1. Validate actor authorization, `amount > 0`, `wallet.type != RDN`, `wallet.status == Active`, and for `DebtRepayment`, sufficient wallet and category budget balances.
2. Compute `totalRemaining = sum(contract.remainingBalance)` across all `Active` target contracts (`Debt` or `Loan`) for `(sharedSpace, partyId)`.
3. Reject if `totalRemaining == 0` or `amount > totalRemaining` (overpayment strictly forbidden).
4. Order matching `Active` contracts ascending by `createdAt` (oldest first, deterministic tie-breaker).
5. Initialize `left = amount`. For each contract in order while `left > 0`:
   - `applied = min(left, contract.remainingBalance)`
   - `contract.remainingBalance = contract.remainingBalance - applied`
   - `left = left - applied`
   - Record FIFO allocation entry `(contractId, applied)`.
   - If `contract.remainingBalance == 0`, set `contract.status = Completed` (terminal).
6. Atomically apply `-amount` (for `DebtRepayment`) or `+amount` (for `LoanRepayment`) to `wallet.balance` and `categoryBudget.remainingBalance`.

### 4.6 Monthly Summary Calculation Rules

Each `MonthlySummary` covers one complete calendar month (`YYYY-MM` in WIB, never truncated mid-month):

- **Total Regular Income:** Sum of all `Income` `Transaction` amounts in that month (`RuleIncome` + `ManualIncome`). Excludes transfers, opening balances/reconciliations, borrowing, loan repayments, and asset sales.
- **Total Regular Expense:** Sum of all `Expense` `Transaction` amounts in that month (including `"Dana Sisa"` expenses). Excludes transfers, reconciliations, asset purchases, debt repayments, and loans given.
- **Total Asset Purchases:** Sum of `Buy` `AssetTrade` amounts in that month (reported separately from Regular Expense).
- **Debt & Loan Flows:** Reported separately per event kind (`Borrowed`, `DebtRepaid`, `Lent`, `LoanCollected`) so cash movements stay transparent without inflating income or regular expenses.
- **Category Breakdowns:** Regular expense totals grouped by `Expense` category (including `"Dana Sisa"` with mandatory notes viewable for spending details).
- **`"Dana Sisa"` Usage Percentage:** Computed using the monthly window formula in Section 4.4 alongside current remaining `"Dana Sisa"` IDR balance.

### 4.7 Asset Holding & Partial Sale Cost-Basis Rule

Owned asset positions are grouped strictly per **`(RDN Wallet, AssetType, Symbol/Name)`** with decimal `quantity >= 0` (fractional units allowed) and integer IDR `totalCostBasis >= 0`.

- **Buy (`AssetTrade` side `Buy`):**
  1. Owner specifies `rdnWalletId` (`type == RDN`, `status == Active`), `expenseCategoryId`, `assetType`, `symbol/name`, `quantityBought > 0`, and manual `totalCost > 0` (fees included).
  2. Reject if `rdnWallet.balance < totalCost` or `categoryBudget.remainingBalance < totalCost`.
  3. Deduct `totalCost` from both `rdnWallet.balance` and `categoryBudget.remainingBalance`; add `quantityBought` to `holding.quantity` and `totalCost` to `holding.totalCostBasis`.
- **Sell (`AssetTrade` side `Sell`):**
  1. Owner specifies `holdingId` (tied to its owning `RDN` wallet), `quantitySold`, and manual net `proceedsIDR >= 0` (fees included).
  2. Reject if `quantitySold <= 0` or `quantitySold > holding.quantity` (overselling forbidden), or if the owning `RDN` wallet is `Blocked`/`Archived`.
  3. Compute cost-basis reduction via proportional average cost:
     - If `quantitySold == holding.quantity`, `costRemoved = holding.totalCostBasis` (both `holding.quantity` and `holding.totalCostBasis` become `0`).
     - Otherwise, `costRemoved = floor(holding.totalCostBasis * quantitySold / holding.quantity)`, and `holding.totalCostBasis = holding.totalCostBasis - costRemoved`, `holding.quantity = holding.quantity - quantitySold`.
  4. Add `proceedsIDR` to the owning `RDN` wallet balance **only** (never adds to any category budget).

### 4.8 Budget Warning Notification Rule

Although expenses exceeding remaining category budget are strictly rejected, the system provides early spend awareness:

- When a regular expense, debt repayment, loan given, or asset purchase brings a regular `Expense` category's monthly spent ratio (`spentAmount / allocatedAmountInMonth`) to **`>= 80%`** (with `allocatedAmountInMonth > 0`), and `warningNotified` for `(category, yearMonth)` is still `false`, set `warningNotified = true` and broadcast a **Budget Warning** notification (in-app + FCM push) to all members of the `SharedSpace`.
- Emits at most **once per expense category per calendar month** (unless later made configurable).

### 4.9 Mobile OCR Deduplication Rule

- Each confirmed on-device OCR receipt submission from a mobile client includes a unique per-scan client submission key (`ocrSubmissionKey`).
- If the backend receives the same `ocrSubmissionKey` again within the `SharedSpace` (for example, due to a mobile retry after timeout), the duplicate request is deduplicated/rejected without creating a second transaction.
- Two genuinely separate purchases on the same day with identical amount, wallet, and category carry distinct `ocrSubmissionKey` values (or no OCR key for manual entry) and both succeed normally.

---

## 5. State Machines and Lifecycles

### 5.1 User Space Membership Lifecycle

| State     | Description                                        | Allowed Actions                                                     | Valid Transitions                                                            |
| --------- | -------------------------------------------------- | ------------------------------------------------------------------- | ---------------------------------------------------------------------------- |
| `NoSpace` | User has no active or suspended `SpaceMembership`. | Manage own profile; create a `SharedSpace`; redeem an `InviteCode`. | `→ InSpace` (create space as `Owner`, or join via `InviteCode` as `Member`). |
| `InSpace` | User belongs to exactly one `SharedSpace`.         | Governed by `SpaceMembership.role` and `status`.                    | `→ NoSpace` (Member leaves/removed; self-service space deletion deferred from v1 per `NFR-03`). |

### 5.2 `SpaceMembership` Lifecycle

| State       | Who Holds It       | Access Rights                                                                        | Valid Transitions                                                                                        |
| ----------- | ------------------ | ------------------------------------------------------------------------------------ | -------------------------------------------------------------------------------------------------------- |
| `Active`    | Owner or Member    | Full role permissions (Owner actions, or Member category-scoped writes + full read). | `→ Suspended` (tier downgrade or cross-tier ownership transfer excess); `→ Removed` (leaves or removed). |
| `Suspended` | Excess Member only | View all space data only; creating/writing financial records is blocked.             | `→ Active` (Owner upgrades tier or removes another member); `→ Removed` (leaves/removed).                |
| `Removed`   | Former Member      | Zero access; active sessions revoked immediately; historical attribution kept.       | Terminal (returning requires a new valid `InviteCode` creating a fresh membership).                      |

**Cross-Tier Ownership Transfer Rule:** When the Owner transfers ownership to a Member on a lower tier (after explicit confirmation), standard non-destructive downgrade rules apply immediately under the new Owner's tier. The **new Owner always stays `Active` first**, followed by the earliest-joined non-owner members up to `newTier.maxMembers - 1`; any remaining members (including the former Owner if transferring to a `Free` Member) become `Suspended`.

### 5.3 `InviteCode` Lifecycle

| State     | Condition                                                                               | Valid Transitions                                                                       |
| --------- | --------------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------- |
| `Active`  | Newly generated by Owner while member count `< maxMembers`; current time `< expiresAt`. | `→ Used` (1 user joins); `→ Expired` (after 24h); `→ Revoked` (Owner revokes manually). |
| `Used`    | Redeemed once to add one `Member`.                                                      | Terminal.                                                                               |
| `Expired` | 24 hours elapsed without redemption.                                                    | Terminal.                                                                               |
| `Revoked` | Manually invalidated by the Owner before use.                                           | Terminal.                                                                               |

### 5.4 `Wallet` Lifecycle

| State      | Description                                                                   | Allowed Operations                                                             | Valid Transitions                                                                                                                                            |
| ---------- | ----------------------------------------------------------------------------- | ------------------------------------------------------------------------------ | ------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| `Active`   | Default wallets or earliest additional wallets within the Owner's tier quota. | Read and write enabled (subject to `RDN` rules).                               | `→ Blocked` (tier downgrade excess); `→ Archived` (non-default only, when `balance == 0` and zero active asset holdings with `quantity > 0`).                |
| `Blocked`  | Excess additional wallet created before a tier downgrade.                     | History visible; new transactions, transfers, adjustments, and trades blocked. | `→ Active` (Owner upgrades tier or archives another additional wallet); `→ Archived` (non-default only, when `balance == 0` and zero active asset holdings). |
| `Archived` | Non-default wallet retired by Owner (never hard-deleted if history exists).   | Read-only historical records. Cannot be used for new operations.               | Terminal (default wallets `Cash`, `Bank`, `RDN` can NEVER enter `Archived`).                                                                                 |

### 5.5 `BudgetingRule` Lifecycle

| State        | Description                                                                | Behavior                      | Valid Transitions                                                                                 |
| ------------ | -------------------------------------------------------------------------- | ----------------------------- | ------------------------------------------------------------------------------------------------- |
| `Scheduled`  | Newly created/updated replacement rule waiting for next day 1 (00:00 WIB). | Does not run mid-month.       | `→ Active` (on next month day 1); `→ Superseded/Canceled` (if Owner replaces again before day 1). |
| `Active`     | The single rule currently governing day-1 recurring income allocations.    | Runs on day 1 until replaced. | `→ Historical` (when a `Scheduled` replacement becomes `Active` on day 1).                        |
| `Historical` | Past rule preserved immutably for allocation auditability.                 | Read-only forever.            | Terminal.                                                                                         |

### 5.6 `RecurringSchedule` & `RecurringExecutionLog` Lifecycle

- **`RecurringSchedule`:**
  - Supported frequencies: `daily`, `weekly`, `monthly`, and `yearly` for `FixedExpense`; strictly `monthly` (locked to day 1) for `RuleIncome`.
  - Lifecycle: `Active` (runs on scheduled day WIB) ↔ `Paused` (skipped while paused) → `Deleted` (stopped permanently; past logs/transactions preserved).
- **`RecurringExecutionLog`:**
  - `Succeeded`: transaction (and rule budget split, if `RuleIncome`) created atomically.
  - `Failed`: insufficient wallet or budget balance, or target wallet became `Blocked` after a tier downgrade (applies to both `FixedExpense` and day-1 `RuleIncome`). Zero transaction created, no partial charge, no auto-retry, notification broadcast to all space members.
  - `Failed → ManuallyRetried`: Owner resolves the balance or blocked-wallet issue (e.g., updates target wallet or restores tier) and executes the failed run manually.

### 5.7 `DebtLoanContract` Lifecycle

| State       | Description                                                                                  | Valid Transitions                                                       |
| ----------- | -------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------- |
| `Active`    | Contract has `remainingBalance > 0`. Derived `Overdue` flag is true if `todayWIB > dueDate`. | `→ Completed` (when FIFO allocation reduces `remainingBalance` to `0`). |
| `Completed` | `remainingBalance == 0`.                                                                     | Terminal (append-only events; contracts never revert once completed).   |

### 5.8 `Category` Lifecycle

| State      | Description                                                                     | Allowed Operations                 | Valid Transitions                                                                                                                                                                     |
| ---------- | ------------------------------------------------------------------------------- | ---------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `Active`   | System `"Dana Sisa"` or custom `Income`/`Expense` category (and subcategories). | Available for budgeting & entries. | `→ Archived` (custom categories/subcategories only; blocked if `"Dana Sisa"`, current-month `budget > 0`, or referenced by `Active`/`Scheduled` rule or `Active` recurring schedule). |
| `Archived` | Custom category retired by Owner (never hard-deleted if history exists).        | Read-only historical attribution.  | Terminal (`"Dana Sisa"` can NEVER be archived or deleted).                                                                                                                            |

---

## 6. Role and Permission Matrix

| Domain Action                                         | No-Space User | Member (`Active`, No Grant) | Member (`Active`, With Category Grant)                     | Member (`Suspended`) | Owner                                                        |
| ----------------------------------------------------- | ------------- | --------------------------- | ---------------------------------------------------------- | -------------------- | ------------------------------------------------------------ |
| Manage own profile & notification preferences         | Yes           | Yes                         | Yes                                                        | Yes                  | Yes                                                          |
| Create a new `SharedSpace` / Redeem `InviteCode`      | Yes           | No (max 1 space)            | No (max 1 space)                                           | No (max 1 space)     | No (max 1 space)                                             |
| View all space data (wallets, budgets, tx, summaries) | No            | Yes                         | Yes                                                        | Yes                  | Yes                                                          |
| Record Regular Expense (non-RDN, allowed category)    | No            | No                          | Yes (allowed categories only)                              | No (write-suspended) | Yes                                                          |
| Spend from `"Dana Sisa"` (mandatory note >= 3 chars)  | No            | No (blocked by default)     | Only if `"Dana Sisa"` explicitly granted                   | No                   | Yes                                                          |
| Edit / delete current-month regular transactions      | No            | No                          | Own expenses only (allowed categories, non-negative guard) | No                   | Yes (current month only, non-negative guard)                 |
| Edit / delete closed-month or append-only records     | No            | No                          | No                                                         | No                   | No (transfers, reconciliations, debts, assets are immutable) |
| Record `Income` & 100% manual budget allocation       | No            | No                          | No                                                         | No                   | Yes                                                          |
| Create `WalletTransfer` (incl. `RDN` with confirm)    | No            | No                          | No                                                         | No                   | Yes                                                          |
| Set Opening Balance / Reconcile Wallet (incl. `RDN`)  | No            | No                          | No                                                         | No                   | Yes                                                          |
| Create / edit / pause / manually run Recurring        | No            | No                          | No                                                         | No                   | Yes                                                          |
| Create / replace `BudgetingRule`                      | No            | No                          | No                                                         | No                   | Yes                                                          |
| Record `Borrow` (new debt received)                   | No            | No                          | No                                                         | No                   | Yes                                                          |
| Record `DebtRepayment` (FIFO, single-party)           | No            | No                          | Yes (allowed categories only)                              | No                   | Yes                                                          |
| Record `Lend` (new loan / piutang given)              | No            | No                          | Yes (allowed categories only)                              | No                   | Yes                                                          |
| Record `LoanRepaid` (piutang collected, FIFO)         | No            | No                          | No                                                         | No                   | Yes                                                          |
| Record `AssetTrade` (buy or sell via `RDN`)           | No            | No                          | No                                                         | No                   | Yes                                                          |
| Manage Wallets (add, rename, archive non-default)     | No            | No                          | No                                                         | No                   | Yes                                                          |
| Manage Categories & Subcategories (incl. archive)     | No            | No                          | No                                                         | No                   | Yes                                                          |
| Grant / revoke Member expense-category permissions    | No            | No                          | No                                                         | No                   | Yes                                                          |
| Generate / revoke `InviteCode`                        | No            | No                          | No                                                         | No                   | Yes                                                          |
| Remove `Member` / Transfer `Ownership`                | No            | No                          | No                                                         | No                   | Yes (lower-tier recipient applies downgrade after confirm)   |
| Leave `SharedSpace`                                   | N/A           | Yes (immediate revocation)  | Yes (immediate revocation)                                 | Yes                  | Only after transferring ownership                            |
| Delete `SharedSpace`                                  | N/A           | No                          | No                                                         | No                   | Deferred from v1 (`NFR-03`)                                  |

---

## 7. Domain Policies (Edge Cases Finalized)

All critical domain edge cases are locked to protect **Priority 1 (Balance Accuracy and Data Integrity)** and **Priority 2 (Security and Data Isolation)**:

1. **Period Lock & Non-Negative Reversals:** Closed calendar months (after month-end 23:59 WIB reset) are immutable; future-dated entries are rejected. Current-month edits/deletes apply only to regular transactions (Owner: space-wide; active Member: own permitted expenses only) and are rejected if any wallet or category budget would become negative.
2. **Append-Only Financial Operations:** Wallet transfers, balance reconciliations, debt/loan events, and asset trades are never edited in place; mistakes are corrected by recording a new balancing operation.
3. **`"Dana Sisa"` Monthly Usage Window:** Usage percentage measures monthly spend against that month's opening `"Dana Sisa"` plus in-month `"Dana Sisa"` inflows, displayed alongside the current remaining `"Dana Sisa"` IDR balance and mandatory notes (`>= 3` non-whitespace characters).
4. **Asset Holdings & Average-Cost Reduction:** Holdings track symbol/name, decimal unit quantity, and IDR cost basis per `(RDN Wallet, Asset)`. Overselling is rejected, and partial sales reduce recorded cost basis proportionally while crediting proceeds only to the owning `RDN` wallet.
5. **Symmetric Debt/Loan FIFO & Principal-Only Scope:** Both `DebtRepayment` and `LoanRepayment` (Owner-only) use single-party oldest-first FIFO allocation with overpayment rejection. Contracts support optional WIB due dates for overdue visibility and reminders, and v1 tracks principal only.
6. **Target-Balance Reconciliations & RDN Alerts:** Reconciliations take a new non-negative target balance, store the computed delta in an immutable log with an optional note, and notify all members when adjusting an `RDN` wallet.
7. **Non-Destructive Archiving Guards:** Entities with history are never hard-deleted. Default wallets, `"Dana Sisa"`, non-zero-balance wallets, RDN wallets holding assets (`quantity > 0`), and categories with active budgets or active/scheduled rule/recurring references cannot be archived.
8. **Budget Warning, Cross-Tier Ownership, Recurring & OCR Keys:** Budget warnings fire once per category per month at `>= 80%` spend; cross-tier ownership transfers require confirmation and keep the new Owner active first under standard downgrade rules; fixed recurring expenses support `daily`/`weekly`/`monthly`/`yearly` while day-1 rule failures notify all members for manual Owner resolution; and mobile OCR submissions use unique per-scan keys to prevent duplicate retries without blocking separate identical purchases.
9. **AI Text Intake Guardrails:** AI natural-language parsing is strictly restricted to `Regular Expense` and `DebtLoanEvent` (`Borrow`, `DebtRepayment`, `Lend`, `LoanRepayment`) on non-RDN wallets and must enforce the exact same balance, budget, `"Dana Sisa"` note (`>= 3` non-whitespace chars on outflows), role, `Suspended`, and `MemberCategoryPermission` invariants. Ambiguous parses or unsupported operations are rejected explicitly without guessing, and committed requests enforce space-scoped idempotency keys.
10. **Clarified Operational Policies:**
    - **Subcategory Scope:** Budgets and `MemberCategoryPermission` grants apply strictly per exact `categoryId` (no automatic roll-up or inheritance from parent categories).
    - **Manual Income on Rule-Bound Categories:** Manual non-recurring income always requires 100% explicit allocation across chosen `Expense` categories at recording time.
    - **Debt/Loan Inflows & 80% Budget Warning:** `Borrow` and `Loan Repaid` events increase both `allocated_amount` and `remaining_balance` of the chosen `Expense` category (updating the denominator for the `>= 80%` monthly budget warning check).
    - **Sealed Period Lock (`23:59 WIB`):** Once `month-end-reset` records completion for a space and `yearMonth`, any write targeting that month (even during `23:59:00–23:59:59 WIB` on the last day of the month) is rejected with `PERIOD_LOCKED`.
    - **OCR Submission Key Retention:** An `ocrSubmissionKey` stays reserved within the `SharedSpace` even after a transaction is soft-deleted, preventing accidental duplicate mobile retries.
    - **Failed Recurring Retry:** Retrying a failed recurring execution log records the resulting transaction on `todayWIB` (the current open WIB month). If a `rule_income` schedule has no matching `Active` `BudgetingRule` (or any rule-line category is archived), execution fails explicitly rather than dumping funds silently into `"Dana Sisa"`. Regular transactions created by `recurring` remain editable/deletable in the current open month like other regular transactions.

---

## 8. Open Questions (Domain & PRD Gaps)

None. All domain and PRD alignment questions (`DM-01` through `DM-13`) have been resolved and incorporated into this document and synced with `docs/01-prd.md`. The domain model is finalized and ready for `03-architecture.md`.

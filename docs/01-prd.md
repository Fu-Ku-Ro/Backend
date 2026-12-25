# Fukuro Backend — Product Requirements Document (PRD)

- **Status:** Finalized (v1 Baseline)
- **Scope:** Product Requirements Only (Non-Technical)
- **Audience:** Product Owner and AI Agents

> **Context Notes:**
>
> - Fukuro is a brand-new (greenfield) product. There is no user migration and no data migration from the owner's previous personal application.
> - Domain rules, architecture, non-functional concerns, data design, and interface specifications live in `02-domain-model.md` through `07-api-contract.md`.

---

## 1. Vision and Problem Statement

### Vision

Fukuro is a personal and shared finance tracking application accessible from Web, Android, and iOS through one unified backend.

### Core Differentiator

Fukuro treats **shared financial data** as a first-class capability. Multiple people (such as spouses or family members) can access and manage one shared set of financial records together. A solo user can also use the app alone by creating a shared space with only one member (themselves as Owner) and inviting others later via invite code if desired.

### Problem Statement

Daily financial tracking across wallets, strict monthly budgets, debts, and investment assets is often scattered across disconnected apps or manual spreadsheets. Most personal finance applications are built strictly for one user, making it hard for couples or families to maintain one accurate, up-to-date shared financial picture across their phones and computers.

### Greenfield Baseline

- Fukuro starts fresh with no legacy users or legacy data to migrate.
- The backend is built first to establish reliable financial logic and shared data access.
- Web, Android, and iOS client applications follow after the backend core is ready.

---

## 2. Goals and Non-Goals

### Goals

1. **Fulfill the owner's needs first (v1):** Deliver a reliable daily finance tracking backend for personal and household use.
2. **Support solo and shared usage cleanly:** Allow a user to create a space for solo tracking or collaborate with household members in one shared space.
3. **Stay ready for future public SaaS growth:** Keep product structures clean so Fukuro can open to public users later, without premature complexity in v1.
4. **Stay maintainable for a solo developer with AI agents:** Keep product behavior clear, simple, and free from unnecessary scope, with no fixed release deadline.

### Non-Goals (v1)

- Supporting business, corporate, or SME (UMKM) accounting workflows.
- Monetization, subscription billing, invoicing, or payment gateway integration.
- Multi-currency support (v1 supports Indonesian Rupiah / IDR only) and custom user timezones (fixed to `Asia/Jakarta` / WIB).
- Offline mode (v1 is online-only; deferred to future phases).
- Moving budget balances between expense categories (budgets are funded only by income allocation or debt/loan inflows).
- Savings Goals feature (deferred to future phases; investment asset tracking covers long-term investment tracking in v1).
- Credit card wallets (deferred to future phases; credit cards represent debt rather than owned money).
- Investment dividends, profit/loss calculation, and live market price tracking (deferred to future phases).
- Data export and email notifications (deferred to future phases).
- Migrating users or financial history from any previous application.
- Building Web, Android, or iOS client interfaces before the backend core is complete.
- Premature enterprise operational complexity.

---

## 3. Target Users and Personas

### Target Segments

- **Included:** Individuals, couples, and families managing personal or household finances.
- **Excluded:** Businesses, merchants, and SMEs (UMKM).

### Personas

| Persona                     | Profile                                                 | Primary Needs                                                                                                             |
| --------------------------- | ------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------- |
| **Solo Tracker (Owner v1)** | An individual managing daily personal finances.         | Fast recording of IDR income and expenses across devices, accurate wallet balances, monthly category budgets, and assets. |
| **Household Co-Managers**   | Couples or family members sharing one space.            | One shared view of wallets, strict monthly budgets, debts, and investments updated accurately by authorized members.      |
| **Future SaaS User**        | An individual or household joining after public launch. | Clear account onboarding, predictable wallet and member limits per tier, and strict data isolation.                       |

---

## 4. Platforms and Clients

### Supported Clients

- **Web:** Browser-based application for full financial review and management.
- **Android:** Mobile application for quick on-the-go capture and tracking.
- **iOS:** Mobile application for quick on-the-go capture and tracking.
- **Delivery Order:** One unified backend serves all three clients. The backend is built first; clients are built afterward.

### Mobile Receipt OCR Capability (Finalized)

- **On-Device Processing Only:** Scanning a receipt photo and extracting receipt text (OCR) runs **strictly on the mobile device** (Android and iOS).
- **Backend Product Support Required:**
  - Receive, validate, and record structured transaction fields extracted and sent by the mobile client (such as amount, date, merchant or note, category, and wallet).
  - Apply the same validation, permission, non-negative wallet balance, budget cap, and balance update rules as manually entered transactions.
  - Prevent accidental duplicate transactions if the same receipt submission is sent more than once.
- **No Image Storage:** The backend **does NOT receive, process, or store receipt photos or receipt files**.

### AI Text Chat Intake Capability (Finalized)

- **Generic External & In-App Entry Point:** The backend provides a single text-intake endpoint powered by **Gemini AI (Google AI Studio)** so Telegram bots, external chat automations, and Web/Mobile chat interfaces can convert natural-language messages into structured financial entries.
- **Strict v1 Operation Scope:** Supported AI-parsed mutations are strictly limited to:
  1. **Regular Expenses** (non-RDN wallets only, including `"Dana Sisa"` with mandatory notes of at least 3 non-whitespace characters).
  2. **Debt and Loan Events** (`Borrow`, `Pay Debt`, `Lend`, `Loan Repaid` on non-RDN wallets, subject to party FIFO and overpayment rules).
- **Auth & Permission Inheritance:** Requests authenticate via normal user login **or** a revocable user-owned **Personal API Key** created inside the app. Every AI intake request inherits the caller's live Shared Space membership, role (`Owner`/`Member`), `Suspended` write lock, and per-expense-category permissions.
- **Safety Modes & Deduplication:** Supports `preview` (parse and match wallet/category/party candidates without writing balances) and `commit` (atomic write using an `idempotencyKey` to prevent duplicate bot retries). Ambiguous or incomplete text is rejected rather than guessed.

### Connectivity / Offline Mode (Finalized)

- **Online-Only in v1:** Fukuro v1 requires an active internet connection for recording and updating data. The backend remains the single source of truth for wallet balances, strict monthly budgets, and shared-space consistency.
- **Deferred to Future Phases:** Offline transaction recording and synchronization are excluded from v1 and placed in Section 10 (Out of Scope / Future Phases).

---

## 5. Feature Scope (v1)

### Scope Overview

| Feature                   | v1 Status | Notes                                                                                                            |
| ------------------------- | --------- | ---------------------------------------------------------------------------------------------------------------- |
| Auth                      | Included  | Sign-up, sign-in, sessions, profile; no auto-space; users without space cannot log data.                         |
| Plan Limits               | Included  | Configurable additional-wallet & member quotas; non-destructive wallet/member downgrades.                        |
| Wallets                   | Included  | Typed real-money wallets (`Cash`, `Bank`, `E-Wallet`, `RDN`); 3 non-deletable defaults.                          |
| Categories                | Included  | Space starts with `"Dana Sisa"` only (no default category set); Owner creates custom ones.                       |
| Transactions              | Included  | IDR income/expense (no RDN); closed months locked; current-month edits only; note >= 3 chars for `"Dana Sisa"`.  |
| Wallet Balance Operations | Included  | Owner-only append-only transfers (RDN confirm + alert) and target-balance reconciliations (all wallets).         |
| Recurring Transactions    | Included  | Owner-only; rule income locked to day 1 (known non-1st payday behavior); any-day expenses.                       |
| Budgets                   | Included  | One active rule with immutable history; month-end 23:59 WIB reset into `"Dana Sisa"`.                            |
| Debts / Loans             | Included  | Symmetric party FIFO; `Loan Repaid` Owner-only; optional due dates; principal-only; uses budget.                 |
| Asset Tracking            | Included  | Owner-only; per `(RDN Wallet, Asset)` holdings with decimal quantity & average-cost sales; oversell rejected.    |
| Summaries                 | Included  | Full calendar months (WIB); excludes transfers & reconciliations; separates asset buys & debt/loan flows.        |
| AI Text Intake            | Included  | Generic Gemini AI chat endpoint (`preview`/`commit`) for Telegram/bots; limited strictly to Expense & Debt/Loan. |
| Notifications             | Included  | In-app + FCM push to all members: 80% monthly budget warning, debt due dates, RDN balance ops, failed runs.      |
| Shared Data               | Included  | Opt-in; max 1 space/user; 24h invite code; cross-tier ownership transfer applies downgrade after confirm.        |

---

### Feature Details

#### 5.1 Auth

- **Purpose:** Verify user identity and protect access to shared financial records.
- **Primary User Story:** As a user, I want to register, sign in, and manage my profile securely, so that only authorized members can access our shared space.
- **v1 Boundaries:**
  - Includes account registration, sign-in, sign-out, and notification preferences.
  - System timezone is fixed to **`Asia/Jakarta` (WIB)** for all date calculations (not user-configurable in v1).
  - Registering an account does **NOT** automatically create a shared space.
  - **No-Space User Rule (Finalized):** A user who does not belong to any shared space can **only manage their profile and create or join a shared space**. No financial data exists outside a shared space.
  - Excludes social login providers or enterprise SSO unless added explicitly in a later decision.

#### 5.2 Plan Limits

- **Purpose:** Enforce configurable usage boundaries by account tier without hardcoding numbers into business logic.
- **Primary User Story:** As the product owner, I want tier boundaries stored as configurable rules, so that Free, Pro, and Enterprise limits can be adjusted later without redesigning the system.
- **v1 Boundaries:**
  - Supports three tiers from day one: Free, Pro, and Enterprise.
  - Enforces limits on **only two dimensions**: **additional wallet count** (the 3 default wallets do not count) and **member count** (including the Owner).
  - A shared space uses the **Owner's plan tier**.
  - Downgrades never delete data; excess additional wallets are blocked, earliest-joined members remain active up to the tier limit, and excess members are write-suspended while retaining read access (details in Section 7).
  - Excludes billing, payments, upgrades/downgrades via checkout, and invoicing.

#### 5.3 Wallets

- **Purpose:** Represent real-money accounts in IDR (`Cash`, `Bank`, `E-Wallet`, and `RDN`) and maintain accurate, non-negative balances.
- **Primary User Story:** As a user, I want typed real-money wallets inside my shared space with accurate balances after every transaction, transfer, or opening balance entry, so that everyone sees trustworthy totals.
- **v1 Boundaries:**
  - **Real-money principle:** Wallets represent actual owned cash or account balances.
  - **Non-negative balance rule (Finalized):** Wallet balances **must never become negative**. Expenses, transfers, debt repayments, new loans given, and asset purchases are **rejected** if the chosen wallet has insufficient balance.
  - **Supported v1 wallet types (Finalized):** `Cash`, `Bank` (replaces "Debit" — always use `Bank`), `E-Wallet`, and `RDN`. Credit cards (`Credit`) are excluded from v1 because they represent debt rather than owned money.
  - **3 Default Wallets per space:** Every shared space starts automatically with **`Cash`**, **`Bank`**, and **`RDN`**.
  - **Default Wallet Deletion Rule (Finalized):** The 3 default wallets **cannot be deleted**; only renaming is allowed.
  - **Additional wallets:** Can be any v1 wallet type, **including `RDN`**. One space can have **multiple `RDN` wallets** (for example, when using multiple brokerages or exchanges).
  - **RDN wallet restriction:** An `RDN` wallet **cannot** be used for regular income, regular expense, or debt/loan transactions. It is used **only** for **wallet balance operations** (transfers and opening balance / reconciliation) and **asset transactions**.
  - **Opening wallet balance & reconciliation:** Entering existing starting balances directly and performing repeatable balance reconciliations or adjustments are supported for all wallet types (including `RDN`) under Section 5.6.
  - **No private wallets in v1:** All wallets inside a shared space are visible to all members.

#### 5.4 Categories

- **Purpose:** Classify income and expenses cleanly so users can budget, assign member spending permissions, and review cash flow.
- **Primary User Story:** As a user, I want clear income and expense categories with optional subcategories, so that budgets and monthly summaries stay organized.
- **v1 Boundaries:**
  - **Initial Space State (Finalized):** A newly created shared space starts with **only** the system expense category **`"Dana Sisa"`** (alongside the 3 default wallets). **No default set of income or expense categories** is pre-created; the Owner creates all other income and expense categories themselves.
  - Strictly two category types: **income** and **expense** (with optional subcategories).
  - Budgets exist **only for expense categories**.
  - Members are blocked from spending from `"Dana Sisa"` by default, unless the Owner explicitly grants permission to it like any other expense category.

#### 5.5 Transactions

- **Purpose:** Record all regular IDR income and expense movements and keep wallet balances and monthly budgets synchronized.
- **Primary User Story:** As a user, I want to record, filter, edit, and delete IDR transactions accurately—including fields parsed by on-device mobile OCR—so that wallet balances and budgets stay completely accurate.
- **v1 Boundaries:**
  - **Single currency & timezone:** IDR only; fixed `Asia/Jakarta` (WIB).
  - **Cannot target an `RDN` wallet.**
  - **Transaction Note Rule (Finalized):**
    - Every transaction includes a **note** field.
    - For expenses funded from **`"Dana Sisa"`**, the note is **mandatory** and must contain at least **3 meaningful (non-whitespace) characters** to prevent meaningless placeholders such as `"-"`. (Because `"Dana Sisa"` acts as a category tag, per-category reports cannot explain why the money was spent; the note is the sole explanation of its purpose.)
    - For all other transactions, the note is **optional**.
  - **Income transactions (Owner-only in v1):** Increase a non-RDN wallet balance and fund expense category budgets.
    - **Rule-bound recurring income:** Allocates budget automatically on day 1 of every month.
    - **Non-rule income (Finalized):** Must be allocated **100% in full** at the time of recording across one or more chosen expense categories (including `"Dana Sisa"` if desired). **Partial allocation is NOT allowed.** Allocation is not stored as a separate record; the income transaction itself shows which income category produced it and which expense categories received budget from it.
  - **Expense transactions:** Deduct from **both** the chosen non-RDN wallet balance **and** the chosen expense category's budget balance.
    - **Strict rejection rules:** Rejected if either the chosen wallet balance OR the chosen category's remaining budget balance is insufficient (applies to all members, including the Owner). Categories with zero budget cannot be used.
    - **Spending from `"Dana Sisa"`:** Recorded directly under the `"Dana Sisa"` expense category (acting as a tag; no category overwrite and no category split) with a mandatory note.
  - Accepts structured transaction fields from on-device mobile OCR with validation and duplicate protection; stores **no** receipt photos or files.
  - **Period Lock & Edit/Delete Rules (Finalized):**
    - **Closed calendar months are locked (read-only):** Once month-end reset runs at 23:59 WIB on the last day of a month, transactions in closed months cannot be edited, deleted, or backdated into. Future-dated transactions are rejected.
    - **Current-month edits & deletions:** Only transactions in the current open calendar month (WIB) may be edited or deleted. Active Members may edit or delete **only their own** regular expenses within permitted categories; the **Owner** may edit or delete any current-month regular transaction in the space. Any edit or deletion that would make a wallet balance or category budget negative is **rejected**.
  - Excludes wallet balance operations (Section 5.6).

#### 5.6 Wallet Balance Operations (Transfers & Opening Balance / Reconciliation)

This group covers direct operations on real wallet balances outside regular income and expense flows.

- **Wallet Transfers:**
  - **Purpose:** Move real IDR balances between two wallets in the same shared space without distorting income, expenses, or budgets.
  - **Primary User Story:** As an Owner, I want to transfer IDR between wallets in my shared space (including to or from an RDN wallet), so that wallet balances stay accurate without affecting budgets or cash-flow summaries.
  - **v1 Boundaries:**
    - **Owner-only in v1.**
    - Recorded as a **separate transfer record**, NOT as a regular income or expense transaction.
    - Decreases the source wallet balance and increases the destination wallet balance; **rejected** if the source wallet balance is insufficient (non-negative rule).
    - **Excluded** from monthly income/expense summaries and **excluded** from budgets (including transfers between `Bank` and `RDN`).
    - Allowed **only between wallets belonging to the same shared space**.
    - **RDN Transfer Confirmation & Alert (Finalized):** Transfers from or to an `RDN` wallet are allowed. The backend **requires an explicit confirmation flag** from the initiator and **sends a notification to all members** of the shared space. Warning message text is handled by the client.

- **Opening Balance & Balance Reconciliation (Finalized):**
  - **Purpose:** Enter pre-existing real-money balances into wallets (including prior savings or funds already held in an `RDN` wallet), reconcile recorded balances with real accounts, and correct balance input mistakes.
  - **Primary User Story:** As an Owner, I want to enter or adjust any wallet's balance directly whenever needed (including on `RDN` wallets), so that recorded balances always match real money without distorting monthly income or budgets.
  - **v1 Boundaries:**
    - **Owner-only in v1** (same permission boundary as wallet transfers).
    - **Target balance input & immutable history:** Owner inputs the new target balance (`>= 0`); the system computes the delta and records an immutable history entry with an optional note. Both transfers and balance reconciliations are **append-only** (not edited in place; mistakes are corrected by adding a new balancing operation).
    - **Repeatable & applies to all wallet types, including `RDN`:** Allowed multiple times per wallet across `Cash`, `Bank`, `E-Wallet`, and `RDN` wallets.
    - **RDN notification:** Performing a balance reconciliation on an `RDN` wallet sends a notification to all shared-space members.
    - **Wallet-only impact:** Directly adjusts the wallet balance (must remain non-negative). It is **NOT counted as income or expense** in monthly summaries and **does NOT change any category budget balance**. As a normal result, total budget balance across categories may be lower than (or differ from) total wallet balance.

#### 5.7 Recurring Transactions

- **Purpose:** Automate regular IDR income and fixed bills so budgets replenish and recurring payments run on schedule.
- **Primary User Story:** As an Owner, I want automated recurring income (connected to budgeting rules) and recurring fixed expenses, so that monthly budgets distribute automatically and regular bills run on time.
- **v1 Boundaries:**
  - **Owner-only in v1 (Finalized).**
  - Serves **two distinct purposes** in v1:
    1. **Recurring income** (such as monthly salary) bound to a **budgeting rule** — **locked strictly to day 1 of every month**. (See **Known Behavior — Paydays Other Than Day 1** in Section 5.8.)
    2. **Recurring fixed expenses** (such as rent on the 10th or security fees on the 12th) — can be scheduled on **any day of the month**.
  - **Short-month rule:** Any schedule set on days **29, 30, or 31** executes on the **last day of shorter months** (in `Asia/Jakarta` WIB).
  - Cannot target an `RDN` wallet.
  - **Failed Recurring Expense Behavior (Finalized):**
    - If either the category budget balance OR the wallet balance is insufficient when a recurring expense runs, the transaction is **NOT created**, the run status is recorded as **failed**, and a notification is sent to **all members** of the shared space.
    - **No partial deduction** and **no automatic retries**.
    - The **Owner** can execute the failed recurring item manually later.

#### 5.8 Budgets (Core Application Model)

- **Purpose:** Enforce monthly spending quotas per expense category, completely separate from real wallet balances.
- **Primary User Story:** As a user, I want real wallet money and monthly expense budgets tracked separately with strict spending caps, automatic day-1 rule funding, and month-end rollovers into `"Dana Sisa"`, so that every rupiah is planned intentionally.
- **Core Model Rules:**
  - **Wallet vs Budget Separation:** A wallet holds real money (cash or account balance). A budget is a monthly spending allowance assigned to an expense category. Total budget across categories may legitimately differ from (for example, be lower than) total wallet balance when opening wallet balances or balance reconciliations exist.
  - **Expense Categories Only:** Budgets exist only on **expense** categories, never on income categories.
  - **Flow of Funds:** Income adds to a wallet's balance; spending deducts from **both** the chosen wallet balance **and** the chosen expense category's budget balance.
  - **Strict Rejection Rules:** An expense exceeding either the chosen wallet's balance OR the chosen category's remaining budget balance is **REJECTED** for **all users, including the Owner**. A category with zero budget balance cannot be spent from.
  - **No Moving Budget Between Categories (Finalized):** Moving budget balance from one expense category to another is **NOT allowed by anyone**, including the Owner. Budget balances increase only via income allocation (including direct allocation to `"Dana Sisa"`) or debt/loan inflows (Section 5.9). Wallet transfers never touch budgets.
  - **Debt & Asset Budget Usage:** Debt repayments, new loans given, and asset purchases consume budget from the chosen expense category (such as a dedicated `"Saving"` category or `"Dana Sisa"`).
- **New Spaces, Monthly Reset, Cycle, Timezone, and `"Dana Sisa"` (Finalized):**
  - **New Space Initial State:** A newly created shared space starts with **no budgets**, **no budgeting rule**, only the system expense category **`"Dana Sisa"`**, and the **3 default wallets** (`Cash`, `Bank`, `RDN`). To begin using the space, the Owner creates custom income/expense categories and allocates income manually (100%) into expense categories (or sets up a budgeting rule for the next day 1).
  - **First Accumulation:** Leftover budget balances only begin accumulating into `"Dana Sisa"` at a month-end reset after the space has remaining category budgets.
  - **Fixed Timezone:** All cycles, resets, and reports use **`Asia/Jakarta` (WIB)**.
  - **Month-End Reset:** At the **end of each calendar month (last day at 23:59 WIB)**, all regular expense category budget balances reset to **zero**, and all remaining balances are summed and placed into **`"Dana Sisa"`**.
  - **`"Dana Sisa"` Behavior:**
    - **Accumulates continuously:** `"Dana Sisa"` **never resets to zero** across months.
    - **Acts as a tagged expense category:** Spending from `"Dana Sisa"` can be used for any purpose (covering shortfalls, buying assets, etc.), is recorded directly under category **`"Dana Sisa"`** (no category overwrite, no category split), and carries a **mandatory note** (minimum 3 non-whitespace characters).
    - **Usage tracking:** The application must display **what percentage of `"Dana Sisa"` has been used**, with details viewable from the transaction notes.
    - **Member permission:** Members cannot spend from `"Dana Sisa"` by default; the Owner may grant access to it just like any other expense category.
- **Budgeting Rules (Automated Allocation — Finalized):**
  - **Owner-only:** Only the Owner can create, replace, or update budgeting rules.
  - **One Active Rule & Immutable History:** Each shared space has **only ONE active budgeting rule** at a time in v1. Inactive rules are **preserved as immutable history** (never overwritten) so allocations from previous months remain traceable.
  - **Rule Structure & Exact 100% Sum:** The Owner binds an income category to a rule and assigns percentages to expense categories. Total percentages across categories must equal **exactly 100%**; saving the rule is **rejected** otherwise.
  - **Rounding Rule:** Calculated budget amounts per category are **rounded down** to whole IDR. Any rounding remainder is added to **`"Dana Sisa"`**, ensuring total allocated budget equals the income amount exactly.
  - **Locked to Day 1:** A budgeting rule is bound to a recurring income scheduled strictly on **day 1 of each month**. When processed, the income splits automatically across expense budgets per the active rule.
  - **Next-Month Effective Rule Replacement:** Switching or updating the active budgeting rule takes effect on the **next day-1 execution**.
    - _Example:_ October uses Rule A. On November 1, Rule A still runs. If the Owner switches to Rule B on November 15, Rule A remains active until December 1, when Rule B executes for the first time.
  - **Known Behavior — Paydays Other Than Day 1:** Rule-bound recurring income executes on **day 1**, and the target wallet balance increases on day 1. If actual salary is received on another date (for example, the 25th), a temporary difference exists between the recorded wallet balance and the real bank balance until day 1, when both match again. **This is intentional known behavior, not a bug:** users normally use a dedicated payroll account separate from daily spending accounts, so any temporary discrepancy remains isolated to the payroll wallet.
- **Manual Income Allocation (Non-Rule Income — Finalized):**
  - Income from categories not bound to a budgeting rule must be allocated **100% in full** at recording time across one or more chosen expense categories (including `"Dana Sisa"`). Partial allocation is not permitted, and allocation is shown on the income transaction itself rather than stored as a separate record.

#### 5.9 Debts / Loans

- **Purpose:** Track IDR amounts owed to others (debts) and owed by others (loans), grouped by party with strict FIFO repayment allocation.
- **Primary User Story:** As a user, I want to record debts and loans per party and pay toward a chosen party using automatic oldest-first allocation, so that remaining balances stay accurate without manual matching.
- **v1 Boundaries:**
  - **Grouped by party:** Every debt or loan belongs to a named party (for example, Party A or Party B).
  - **Single-party repayment rule:** One payment always targets **one specific party** and **cannot cover multiple parties** at once.
  - **FIFO allocation:** If a party has multiple active debt records, a payment pays off the oldest debt first, and any remaining payment flows to the next oldest active debt of that same party.
  - **Partial payments allowed:** Installment payments reduce remaining balances accurately.
  - **Overpayment Rejected (Finalized):** Any repayment exceeding the party's total remaining debt is **REJECTED**.
  - **Special Transaction & Wallet/Budget Impact (Finalized):** Every debt/loan event is a special transaction requiring a chosen budget (expense) category and a **non-RDN** wallet (`RDN` wallets are disallowed):

    | Event                                 | Wallet Balance | Category Budget Balance |
    | ------------------------------------- | -------------- | ----------------------- |
    | Borrowing (new debt received)         | Increases      | Increases               |
    | Paying a debt (repayment)             | Decreases      | Decreases               |
    | Lending (new loan / receivable given) | Decreases      | Decreases               |
    | Loan repaid (receivable collected)    | Increases      | Increases               |

  - **Permissions (Finalized):**
    - **Borrowing (new debt received) & Loan Repaid (`piutang dibayar`):** **Owner-only** (because both increase category budget balance).
    - **Paying a debt & lending (new loan given):** Follow the Member's **Owner-permitted expense categories**.
  - **Symmetric Loan Repayment FIFO:** Collecting a loan repayment (`Loan Repaid`) follows the same single-party oldest-first (**FIFO**) allocation across active loans of that party and rejects overpayments exceeding total remaining loans.
  - **Due Dates & Principal-Only Scope (Finalized):** Each debt or loan contract supports an optional **due date** (WIB) for overdue awareness and reminder alerts. v1 tracks **principal only** (interest accrual is deferred to future phases).
  - **Append-Only Events:** Debt and loan transaction events are not edited in place; mistakes are corrected through new balancing operations.
  - **Strict rejections:** Rejected if wallet balance is insufficient (non-negative rule), category budget balance is insufficient, or repayment exceeds remaining debt/loan.
  - **Summary separation:** Received debts are **NOT counted as income** in monthly summaries; debt/loan flows are separated so reported income is never inflated.
  - **Worked Example (IDR):**
    - Active debts: Party A = 10,000, then Party A = 6,000; Party B = 20,000.
    - Pay Party A 15,000 → first Party A debt (10,000) is paid off; second Party A debt has 5,000 paid and 1,000 remaining.
    - Pay Party B 15,000 → Party B debt has 5,000 remaining.
    - Pay Party A 1,000 → all Party A debts are paid off.
    - Pay Party B 5,000 → Party B debt is paid off.

#### 5.10 Asset Tracking (Included in v1)

- **Purpose:** Track investment holdings owned by the shared space, funded via `RDN` wallets and kept cleanly separated from everyday cash-flow wallets.
- **Primary User Story:** As an Owner, I want to record investment purchases and sales (stocks, crypto, gold, SBN, RDPU, and bonds) using my RDN wallet, so that I always know exactly what assets we own.
- **v1 Boundaries:**
  - **Owner-only in v1 (Finalized).**
  - **Supported asset types in v1:** **stocks (saham)**, **crypto**, **gold (emas)**, **SBN**, **RDPU**, and **bonds (obligasi)**.
  - **Holdings Model (Finalized):** Owned holdings track asset type, symbol/name, decimal unit quantity (`>= 0`, supporting fractional crypto/gold/RDPU), and total cost basis in IDR, grouped **per `(RDN Wallet, Asset)`**.
  - **Buying assets:** Deducts manual total cost (already including fees and other charges; no separate fee field) from an **`RDN` wallet** AND consumes budget from the **chosen expense category** (for example, `"Saving"` or `"Dana Sisa"`). Rejected if either the `RDN` wallet balance OR the category budget balance is insufficient.
  - **Selling assets (Finalized):** Included in v1 so owned holdings can be reduced or corrected. Owner enters unit quantity sold (`0 < quantitySold <= ownedQuantity`; overselling is rejected) and manual net proceeds (IDR). Sale proceeds **increase the owning `RDN` wallet balance only** and **do NOT automatically add to any budget**. Partial sales reduce recorded total cost basis proportionally (average-cost reduction).
  - **Append-Only Trades:** Asset purchase and sale records are not edited in place; mistakes are corrected with new balancing trades.
  - **Summary reporting (Finalized):** Asset purchases appear in monthly summaries, reported **separately from regular expenses**.
  - **Primary v1 function:** Maintain an accurate inventory of owned assets.
  - **Deferred to future phases:** Dividends, profit/loss calculation, and live market price tracking from third-party market data providers.

#### 5.11 Summaries

- **Purpose:** Give users fast, accurate monthly IDR insights without forcing clients to download and calculate every raw transaction.
- **Primary User Story:** As a user, I want fast calendar-month summaries showing income, regular expenses, asset purchases, debt/loan flows, and `"Dana Sisa"` usage, so that I can review our financial health accurately.
- **v1 Boundaries:**
  - **Full Calendar Months (WIB):** Monthly reports always cover full calendar months in **`Asia/Jakarta` (WIB)** and are never cut mid-month.
  - **Clean Flow Separation (Finalized):**
    - Excludes wallet-to-wallet transfers from income and expense totals.
    - Excludes opening wallet balances and balance reconciliations from income and expense totals.
    - Separates **asset purchases** from regular expenses (both visible in the monthly report).
    - Separates **debt/loan flows** from regular income and expenses (received debts do not inflate income).
  - Displays **`"Dana Sisa"` usage percentage**, with spend details traceable via mandatory transaction notes.
  - Includes an explicit recalculation capability if needed; excludes custom multi-year analytical report builders or export file generation (deferred to future phases).

#### 5.12 Notifications

- **Purpose:** Keep all members of a shared space informed about important financial events without manually checking every screen.
- **Primary User Story:** As a space member, I want timely in-app and mobile push alerts for budget warnings, debt due dates, RDN transfers, recurring runs, and failed recurring expenses, so that everyone stays informed.
- **v1 Boundaries:**
  - **v1 delivery channels:** In-app notification inbox and **mobile push notifications via FCM**.
  - **Email notifications are excluded from v1** (deferred to future phases).
  - **Broadcast rule:** Every notification related to shared-space data—including **RDN wallet transfers and reconciliations**, **failed recurring expenses**, **80% monthly budget warnings** (sent once per expense category per calendar month when spending reaches `>= 80%` of that category's monthly budget), **debt due-date reminders** (when optional due dates exist), and successful recurring runs—is sent to **ALL members** of that shared space.
  - Tracks read/unread state per user and respects user notification preferences.

#### 5.13 Shared Data

- **Purpose:** Enable multiple people to access and manage one shared financial workspace cleanly using invite codes and category-scoped permissions.
- **Primary User Story:** As an Owner, I want to invite my partner with a single-use invite code and control which expense categories they can spend from, so that we share full visibility while dividing budget responsibilities safely.
- **v1 Boundaries:**
  - Detailed rules are defined in Section 6 below.

---

## 6. Shared Data Requirements

### Core Concept & Membership Rules (Finalized)

- A **Shared Space** is a shared collection of financial data (wallets, categories, transactions, wallet balance operations, recurring schedules, budgets, budgeting rule history, debts/loans, assets, and summaries) accessible by its members.
- **Initial Contents:** A newly created space starts with **only** the system expense category **`"Dana Sisa"`** and the **3 default wallets (`Cash`, `Bank`, `RDN`)** — no default income/expense category set, no initial budgets, and no initial budgeting rule.
- **No Auto-Creation:** A shared space is **NOT created automatically** when a user registers. A user has no shared space until they create one or join one using an invite code.
- **No-Space User Rule:** A user who does not belong to any shared space can **only manage their profile and create or join a shared space**. No financial data exists outside a shared space.
- **One Space per User:** A user can belong to **at most one shared space** at a time.
- **Solo Usage:** A solo user creates a shared space with only themselves in it (as Owner) and can invite others later if desired.
- **No Private Wallets in v1:** All wallets inside a shared space are visible to every member of that space.

### Invite Code Rules (Finalized)

- **Joining Mechanism:** Users join an existing shared space using an **Invite Code** (final decision).
- **Single-Use & Expiration:** Each invite code can be used **once** and expires after **24 hours**.
- **Quota Guard:** Generating new invite codes is **blocked** while the shared space's member count is at or above the Owner's tier member limit.
- **Management:** The Owner can **revoke** active invite codes and **generate new** codes at any time (subject to the member limit).

### Roles and Permissions (Finalized)

- **Two Roles Only:**
  - **Owner:** The creator of the shared space (or the member who received transferred ownership).
  - **Member:** Any other user who joined the shared space via invite code.
- **Shared Visibility (All Members):** Every member (Owner, Member, and downgraded/suspended Members) can **view all financial data** inside the shared space. Permission restrictions never hide data.
- **Default Member Access:** Newly joined members are **view-only** across all data until the Owner explicitly grants category permissions. Members are also blocked from using **`"Dana Sisa"`** by default unless explicitly permitted by the Owner.
- **Member Permitted Actions (within Owner-allowed expense categories):**
  - The Owner grants spending permission **per expense category** (for example: Member A only on `"Utility"`; Member B only on `"Kebutuhan"`).
  - Within their allowed expense categories, an active (non-suspended) Member may:
    1. Record regular **expense transactions**.
    2. Record **debt repayments**.
    3. Record **new loans given (piutang baru)**.
    4. Edit or delete **their own current-month regular expenses** within permitted categories (subject to non-negative wallet/budget guards; closed months remain locked).
- **Owner-Only Financial Actions:**
  1. Record **income transactions** and allocate 100% manual income to expense budgets.
  2. Edit or delete any **current-month regular transaction** in the space (subject to non-negative wallet/budget guards; closed months and append-only records remain locked).
  3. Create **wallet transfers** (including transfers to/from `RDN` wallets).
  4. Set **opening wallet balances** and perform **wallet balance reconciliations** (including on `RDN` wallets).
  5. Create, edit, pause, delete, and manually run **recurring transactions** (including failed recurring expenses).
  6. Create, update, and replace **budgeting rules** (preserving inactive rules as history).
  7. Record **new debts received** (borrowing money) and **loan repayments collected (`piutang dibayar`)**.
  8. Record **asset purchases and asset sales**.
  9. Assign or change **Member expense-category permissions** (including `"Dana Sisa"`).
- **Owner-Only Administrative Actions:**
  1. Creating and revoking invite codes.
  2. Removing members from the shared space.
  3. Transferring ownership to another member _(if transferring to a Member whose tier causes any active additional wallet to become blocked or any active member to become suspended, explicit confirmation is required and standard non-destructive downgrade rules apply immediately, keeping the new Owner active first)_.
  4. _(Deferred in v1)_ Deleting the shared space (self-service space and account deletion are deferred from v1 under `NFR-03`; Owner-only right is reserved for future public SaaS).
  5. Exporting data _(Owner-only permission is locked; the export feature itself is deferred to future phases)_.

### Member Departure and Removal (Finalized)

1. **Data Retention:** All historical financial records remain in the shared space and are never deleted when a member leaves or is removed.
2. **Creator Attribution:** Creator history on past records is preserved (displayed as "former member" if needed).
3. **Immediate Revocation:** Access is revoked immediately when a member leaves or is removed, including any active sessions or access credentials.
4. **No Copy & No Auto-Space:** Former members do not take a copy of the data. Because shared spaces are not created automatically, former members return to the **no shared space** state.
5. **Owner Exit Rule:** The Owner cannot leave while other members exist; the Owner must transfer ownership to another member first. If the Owner is the sole remaining member, the Owner may delete the shared space.
6. **Future Leave Options:** "Copy data to a new space" when leaving is deferred to a future phase.

---

## 7. Plan Tiers (Structure Only)

Fukuro defines three plan tiers from the start to keep future SaaS expansion clean:

| Tier           | Default Wallets           | Additional Wallet Limit | Max Members (incl. Owner) |
| -------------- | ------------------------- | ----------------------- | ------------------------- |
| **Free**       | 3 (`Cash`, `Bank`, `RDN`) | 1 additional (4 total)  | 1 (Owner only)            |
| **Pro**        | 3 (`Cash`, `Bank`, `RDN`) | 5 additional (8 total)  | 3                         |
| **Enterprise** | 3 (`Cash`, `Bank`, `RDN`) | Unlimited               | 10                        |

### Plan Tier Rules

- **Scope of Limits:** Plan limits restrict **only two things**: **additional wallet count** and **member count** (including the Owner).
- **Shared Space Tier Rule (Finalized):** A shared space's active limits are always determined by the **Owner's plan tier**.
- **Default Wallets Excluded from Quota:** Every shared space receives **3 default wallets** (`Cash`, `Bank`, `RDN`), which **do not count** toward the additional wallet limit and **cannot be deleted**.
- **Configurable Rules:** All numeric limits per tier must remain configurable (never hardcoded) so limits can be updated later without redesigning the system.
- **No Billing in v1:** Monetization, purchasing, upgrades/downgrades via payment, and invoicing are out of scope for v1.

### Tier Downgrade Behavior (Finalized)

When an Owner's tier downgrades (Enterprise → Pro, or Pro → Free):

#### Wallets

1. **No data is deleted.** All historical records and wallets remain intact.
2. **Default wallets stay active.** All 3 default wallets (`Cash`, `Bank`, `RDN`) always remain active and usable.
3. **Earliest additional wallets stay active up to the new limit:**
   - Example (Enterprise → Pro): the 3 default wallets plus the first 5 earliest-created additional wallets remain active.
   - Example (Pro → Free): the 3 default wallets plus the first 1 earliest-created additional wallet remain active.
4. **Remaining additional wallets are blocked:** They remain preserved in history but cannot be used for new operations until the tier is upgraded or active wallets are adjusted.

#### Members

1. **No members are removed automatically.** Excess members are not deleted.
2. **Owner & earliest-joined members stay active:** The current (or new, after ownership transfer) **Owner always remains active first**, followed by the earliest-joined non-owner members up to the new tier's member limit (for example, Pro → Free leaves only the Owner active).
3. **Write-only suspension:** Excess members are suspended — **creating transactions is blocked**, while they can **still view all shared data**.
4. **Until resolved:** Suspension persists until the Owner upgrades the tier again or removes excess members manually.
5. **Invites blocked:** Creating new invite codes is blocked while the member count is at or above the tier's member limit.

---

## 8. Main User Journeys

### Journey 1: User Onboarding & Creating a Shared Space

1. A new user registers an account and signs in. No shared space is created automatically; until joining or creating a space, the user can only manage their profile.
2. The user creates a shared space (becoming **Owner**) and immediately receives **only** the 3 non-deletable default wallets (`Cash`, `Bank`, `RDN`) and the system expense category `"Dana Sisa"` (no default categories, budgets, or rule).
3. The Owner creates custom income and expense categories, optionally adds additional wallets (within the Owner's tier limit) and enters opening wallet balances (including pre-existing funds in `RDN` wallets), and allocates initial income manually (100%) into expense budgets.

### Journey 2: Inviting Members & Assigning Budget Responsibilities

1. An Owner on Pro or Enterprise generates a **single-use, 24-hour** invite code inside the shared space.
2. The partner (not belonging to any space) signs in, enters the invite code, and joins as a **Member**.
3. The new Member can immediately **view** all shared data, but cannot create transactions yet (and cannot use `"Dana Sisa"` by default).
4. The Owner grants spending permission for specific expense categories (such as `"Utility"`), enabling the Member to record regular expenses, debt payments, and new loans given under those categories.

### Journey 3: Funding Budgets, Month-End Reset, and Recurring Runs

1. The Owner creates one active budgeting rule (percentages summing to **100%**) tied to a recurring income locked to **day 1 of every month**. Replacing a rule mid-month preserves the old rule in history and takes effect on the next day-1 execution.
2. On day 1 (WIB), rule-bound income adds to the payroll wallet and allocates across expense budgets (rounded down, with rounding remainder placed into `"Dana Sisa"`), even if actual salary clears on another date (known behavior).
3. For non-rule income, the Owner records the income on a non-RDN wallet and allocates **100% in full** to chosen expense categories (including `"Dana Sisa"`).
4. For recurring fixed expenses (scheduled on any day of the month; days 29–31 use the last day of shorter months), if budget or wallet balance is insufficient, the run is marked **failed** with no creation, no partial charge, and a notification sent to all members so the Owner can run it manually later.
5. At **month-end (last day at 23:59 WIB)**, regular expense category budgets reset to zero and remaining balances roll into the continuously accumulating **`"Dana Sisa"`** once leftover budgets exist.

### Journey 4: Recording Expenses (Manual or Mobile OCR) with Strict Budget & Wallet Caps

1. An authorized user enters an IDR expense manually or scans a receipt on Android/iOS using on-device OCR (no receipt photo is sent to or stored by the backend).
2. The backend validates that the target wallet is not `RDN`, prevents duplicates, checks the user's expense category permission, and verifies both wallet balance and category budget balance.
3. If the amount exceeds either the wallet balance or the category's remaining budget, the backend **rejects** the transaction (for everyone, including the Owner).
4. When spending from **`"Dana Sisa"`**, a **mandatory note** (minimum 3 non-whitespace characters) is required, the expense stays tagged as `"Dana Sisa"`, and the app updates the `"Dana Sisa"` usage percentage. (Notes on all other transactions are optional.) If spending pushes a category to `>= 80%` of its monthly budget for the first time that month, all members receive a budget warning alert.
5. Current-month regular transactions can be edited or deleted (Owner: any in space; Member: own permitted expenses only) as long as balances remain non-negative; closed calendar months remain locked.

### Journey 5: Wallet Balance Operations (Transfers & Opening Balance / Reconciliation)

1. For wallet transfers, the Owner selects a source wallet and destination wallet inside the same shared space and enters an IDR amount. If source balance is insufficient, it is rejected; if either wallet is `RDN`, the client displays a warning and sends an explicit confirmation flag, and the backend notifies all space members.
2. For opening wallet balances and balance reconciliations, the Owner inputs a new non-negative target balance directly on any wallet type (including `RDN`), recorded as an immutable log entry with an optional note (and broadcasting an alert when reconciling an `RDN` wallet) without inflating monthly income or changing category budgets.

### Journey 6: Party-Grouped FIFO Debt / Loan Flows

1. For borrowing (new debt received), the **Owner** chooses a non-RDN wallet and expense budget category; both wallet balance and category budget increase, while monthly income summaries exclude the borrowed amount. Contracts may carry an optional due date (principal-only in v1) for reminder notifications.
2. For paying a debt or giving a new loan (piutang), an authorized user chooses one party, a permitted expense category, and a non-RDN wallet; wallet and budget balances decrease (rejected if either is insufficient or if payment exceeds remaining debt), and debt repayments allocate **FIFO** across the party's active debts.
3. When a loan/receivable is repaid (`Loan Repaid`), the **Owner** chooses a non-RDN wallet and expense category; wallet and category budget balances increase, allocating **FIFO** across that party's active loans (rejecting overpayments), kept separated from regular income in summaries.

### Journey 7: Buying and Selling Investment Assets via RDN

1. The **Owner** records a purchase of stocks, crypto, gold, SBN, RDPU, or bonds with symbol/name, unit quantity, and manual total cost (fees included), grouped per `(RDN Wallet, Asset)`.
2. The backend checks sufficiency and deducts both the chosen **`RDN` wallet balance** and the chosen **expense category budget**, reporting the purchase separately from regular expenses in monthly summaries.
3. When selling an asset (`0 < quantitySold <= ownedQuantity`), proceeds **increase the owning `RDN` wallet balance only** without automatically adding to any budget, and recorded cost basis decreases proportionally (average-cost reduction).

---

## 9. Product-Level Quality Principles

When product or implementation trade-offs arise, decisions must follow this strict priority order:

1. **Priority 1 — Balance Accuracy and Data Integrity:** Money must always be right. Wallet balances must stay strictly non-negative, budgeting rules must allocate exactly 100% (with floor rounding remainders routed to `"Dana Sisa"` and immutable rule history preserved), month-end 23:59 WIB resets must roll leftovers accurately into `"Dana Sisa"`, and debt, asset, and summary totals must never drift. _(The temporary payroll-wallet gap when payday falls outside day 1 is documented known behavior, not balance drift.)_ Partial or inconsistent updates are unacceptable.
2. **Priority 2 — Security and Data Isolation:** Users must only read or act on data they are authorized for. Separate shared spaces must stay strictly isolated, and Owner-only actions, per-category Member permissions (including `"Dana Sisa"` default restriction), write-only downgrade suspension, and immediate departure revocation must always be enforced.
3. **Priority 3 — Summary and Report Performance:** Full calendar-month (WIB) summaries—with separated asset purchases, debt/loan flows, and `"Dana Sisa"` usage percentage—must remain fast and responsive as history grows.

### Supporting Operational Principles

- **Solo Developer + AI Maintainability:** Behavior, rules, and data ownership must remain simple, explicit, and well-documented so one developer working with AI agents can safely evolve the product over time.
- **Infrastructure Cost:** Keeping hosting and operating costs low is desirable, but cost optimization must never compromise financial accuracy, data isolation, or long-term maintainability.

_(Detailed technical controls, threat boundaries, and measurable non-functional targets are specified in `docs/04-concerns-and-nfr.md`.)_

---

## 10. Out of Scope / Future Phases

The following items are explicitly **excluded from v1** and reserved for future phases:

- **Moving Budget Balances Between Categories:** Transfers of budget allowances from one expense category to another (budgets change only through income allocation, debt/loan events, or month-end reset).
- **Retroactive Closed-Month Edits & Backdating:** Modifying, deleting, or backdating records in calendar months already closed by month-end reset.
- **Debt/Loan Interest Accrual:** Charging or compounding interest on debts or loans (v1 tracks principal only).
- **Savings Goals (`Goals`):** Excluded from v1 (covered by Investment Asset Tracking in v1).
- **Credit Card Wallets (`Credit`):** Excluded from v1 (credit cards represent debt rather than owned money).
- **Investment Dividends, Profit/Loss, and Live Market Prices:** Dividend tracking, gain/loss analytics, and third-party market price feeds.
- **Offline Mode & Sync:** Offline transaction capture and conflict resolution (v1 is online-only).
- **Multi-Currency Support & User Timezones:** Supporting currencies other than IDR or timezones outside `Asia/Jakarta` (WIB).
- **Receipt Photo / File Storage:** Uploading, processing, or storing receipt images on the backend (mobile clients run OCR on-device only).
- **Email Notifications:** Sending alerts via email (v1 uses in-app inbox and FCM mobile push only).
- **Private Wallets Inside a Shared Space:** Hiding personal wallets inside a shared space (all wallets are shared in v1).
- **Owner Data Export:** Exporting financial data (Owner-only right is defined, implementation deferred).
- **Copy Data on Departure:** Allowing a departing member to copy shared data into a new space.
- **Monetization and Billing:** Subscription payments, checkout flows, invoicing, and payment provider integrations.
- **Business / SME (UMKM) Features:** Business accounting, tax filings, payroll, inventory, or multi-branch reporting.
- **Legacy Migration:** Importing user accounts or financial data from the owner's previous personal application.
- **Client App Development:** Building Web, Android, and iOS interfaces (begins after backend core is complete).
- **Open Banking / Bank Auto-Sync:** Automatic live bank feed connections.
- **Advanced Analytics & Broader AI Automation:** Custom multi-year reporting builders, AI financial advice, and AI text-chat execution for Income, Wallet Transfers, Reconciliations, Asset Trades, Recurring Schedules, Budgeting Rules, or administrative actions (v1 AI text intake covers Expenses and Debt/Loan events only).

---

## 11. Success Metrics (v1 — Owner-First, Solo)

Because v1 is built first for the owner's personal and household use with no fixed deadline, success is measured by reliability and readiness rather than user growth numbers:

1. **Daily Owner Adoption:** The owner (and household partner, if sharing) uses Fukuro for 100% of daily finance tracking without returning to spreadsheets or the previous app.
2. **Zero Balance Drift:** 100% consistency between recorded transactions/balance operations and non-negative wallet balances, strict monthly budgets, `"Dana Sisa"` accumulation, debt balances, owned asset holdings, and monthly summaries.
3. **Zero Cross-Space / Unauthorized Access Leaks:** All authorization tests confirm strict isolation between separate shared spaces, immediate revocation on departure, Owner-only action protection, per-category Member rules, and write-only downgrade suspension.
4. **Full v1 Feature Readiness:** All included v1 features work reliably and are ready for Web, Android, and iOS clients to integrate cleanly.
5. **Smooth Solo + AI Evolution:** Requirement updates can be traced cleanly from this PRD into domain, architecture, and contract documents without breaking existing rules.

---

## 12. Open Questions

None. All product and domain alignment questions (`OQ-01` through `OQ-34`, plus PRD-level domain gaps `DM-01` through `DM-11`) have been resolved and incorporated into this document.

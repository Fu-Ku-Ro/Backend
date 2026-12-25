# Fukuro Backend — API Contract (v1)

- **Status:** Finalized (v1 Baseline)
- **Scope:** Complete Endpoint Catalog, Auth/Role Requirements, Request/Response Schemas, and Domain Error Mappings
- **Sources of Truth:** `docs/01-prd.md`, `docs/02-domain-model.md`, `docs/03-architecture.md`, `docs/04-concerns-and-nfr.md`, `docs/05-database-design.md`, `docs/06-api-standards.md`
- **Audience:** Product Owner, Client Developers (Web/Android/iOS), and AI Agents

> **Context Notes:**
>
> - Every endpoint below inherits the global rules in `docs/06-api-standards.md`: `camelCase` JSON keys, unified `{ success, data, meta? }` / `{ success: false, error }` envelopes, safe integer IDR amounts, exact decimal string asset quantities, fixed `Asia/Jakarta` (WIB) dates, and live `space_memberships` checks.
> - Space-scoped routes derive `spaceId` implicitly from the authenticated caller's active/suspended `SpaceMembership` (`INV-02`). Never pass `spaceId` in URLs or bodies.
> - Cross-tenant or missing IDs always return `404 RESOURCE_NOT_FOUND`. `Suspended` members can access `GET` endpoints, `POST /api/v1/space/leave`, `PATCH /api/v1/notifications/:notificationId/read`, and `POST /api/v1/notifications/read-all`; all financial and space-admin write endpoints return `403 MEMBER_SUSPENDED_READ_ONLY`.

---

## Quick-Reference Endpoint Index (64 Endpoints)

| Module        | Method   | Path                                              | Auth / Role                                   | Summary                                                               |
| ------------- | -------- | ------------------------------------------------- | --------------------------------------------- | --------------------------------------------------------------------- |
| Health        | `GET`    | `/api/health`                                     | Public                                        | Service liveness check                                                |
| Me / Auth     | `GET`    | `/api/v1/me`                                      | JWT (`NoSpace` or `InSpace`)                  | Get/bootstrap profile & current space membership                      |
| Me / Auth     | `PATCH`  | `/api/v1/me`                                      | JWT (`NoSpace` or `InSpace`)                  | Update display name, photo URL, notification preferences              |
| Me / Auth     | `POST`   | `/api/v1/me/fcm-tokens`                           | JWT (`NoSpace` or `InSpace`)                  | Register or update device FCM token                                   |
| Me / Auth     | `DELETE` | `/api/v1/me/fcm-tokens`                           | JWT (`NoSpace` or `InSpace`)                  | Unregister device FCM token                                           |
| Me / Auth     | `GET`    | `/api/v1/me/api-keys`                             | JWT (`NoSpace` or `InSpace`)                  | List active/revoked Personal API Keys (prefix & metadata only)        |
| Me / Auth     | `POST`   | `/api/v1/me/api-keys`                             | JWT (`NoSpace` or `InSpace`)                  | Create revocable Personal API Key for `ai:ingest` (shown once)        |
| Me / Auth     | `DELETE` | `/api/v1/me/api-keys/:keyId`                      | JWT (`NoSpace` or `InSpace`)                  | Revoke Personal API Key immediately                                   |
| Shared Space  | `POST`   | `/api/v1/space`                                   | JWT (`NoSpace` only)                          | Create Shared Space + defaults (`Cash`, `Bank`, `RDN`, `"Dana Sisa"`) |
| Shared Space  | `GET`    | `/api/v1/space`                                   | JWT + Space Member (incl. Suspended)          | Get space summary, Owner tier limits, caller role/status              |
| Shared Space  | `PATCH`  | `/api/v1/space`                                   | JWT + Active `Owner`                          | Rename Shared Space                                                   |
| Shared Space  | `POST`   | `/api/v1/space/join`                              | JWT (`NoSpace` only)                          | Redeem single-use 24h Invite Code                                     |
| Shared Space  | `POST`   | `/api/v1/space/leave`                             | JWT + Non-Owner Member                        | Leave Shared Space (immediate revocation)                             |
| Shared Space  | `GET`    | `/api/v1/space/members`                           | JWT + Space Member                            | List active/suspended members & permissions                           |
| Shared Space  | `DELETE` | `/api/v1/space/members/:membershipId`             | JWT + Active `Owner`                          | Remove a Member (immediate revocation)                                |
| Shared Space  | `POST`   | `/api/v1/space/transfer-ownership`                | JWT + Active `Owner`                          | Transfer Ownership to active/suspended Member                         |
| Shared Space  | `POST`   | `/api/v1/space/invites`                           | JWT + Active `Owner`                          | Generate single-use 24h Invite Code                                   |
| Shared Space  | `GET`    | `/api/v1/space/invites`                           | JWT + Active `Owner`                          | List invite history (prefix/status/expiry)                            |
| Shared Space  | `DELETE` | `/api/v1/space/invites/:inviteId`                 | JWT + Active `Owner`                          | Revoke an active Invite Code                                          |
| Permissions   | `GET`    | `/api/v1/space/members/:membershipId/permissions` | JWT + `Owner` or target Member                | List granted `Expense` categories for a Member                        |
| Permissions   | `PATCH`  | `/api/v1/space/members/:membershipId/permissions` | JWT + Active `Owner`                          | Replace Member's granted `Expense` category IDs                       |
| Wallets       | `GET`    | `/api/v1/wallets`                                 | JWT + Space Member                            | List space wallets (`Cash`, `Bank`, `E-Wallet`, `RDN`)                |
| Wallets       | `POST`   | `/api/v1/wallets`                                 | JWT + Active `Owner`                          | Create additional wallet (respects Owner tier cap)                    |
| Wallets       | `PATCH`  | `/api/v1/wallets/:walletId`                       | JWT + Active `Owner`                          | Rename wallet or update description                                   |
| Wallets       | `POST`   | `/api/v1/wallets/:walletId/archive`               | JWT + Active `Owner`                          | Archive non-default wallet (requires zero balance/assets)             |
| Transfers     | `GET`    | `/api/v1/wallet-transfers`                        | JWT + Space Member                            | List intra-space wallet transfers (paginated)                         |
| Transfers     | `POST`   | `/api/v1/wallet-transfers`                        | JWT + Active `Owner`                          | Create append-only transfer (`rdnConfirmed` if RDN)                   |
| Reconcile     | `GET`    | `/api/v1/wallet-balance-adjustments`              | JWT + Space Member                            | List opening balance & reconciliation logs (paginated)                |
| Reconcile     | `POST`   | `/api/v1/wallet-balance-adjustments`              | JWT + Active `Owner`                          | Record target balance reconciliation (incl. RDN)                      |
| Categories    | `GET`    | `/api/v1/categories`                              | JWT + Space Member                            | List space categories & subcategories (incl. `"Dana Sisa"`)           |
| Categories    | `POST`   | `/api/v1/categories`                              | JWT + Active `Owner`                          | Create category or 1-level subcategory                                |
| Categories    | `PATCH`  | `/api/v1/categories/:categoryId`                  | JWT + Active `Owner`                          | Update custom category (never `"Dana Sisa"`)                          |
| Categories    | `POST`   | `/api/v1/categories/:categoryId/archive`          | JWT + Active `Owner`                          | Archive unused custom category                                        |
| Budgets       | `GET`    | `/api/v1/budgets`                                 | JWT + Space Member                            | Get monthly expense budgets & `"Dana Sisa"` window %                  |
| Budgets       | `GET`    | `/api/v1/budgeting-rules`                         | JWT + Space Member                            | List `active`, `scheduled`, `historical` Budgeting Rules              |
| Budgets       | `POST`   | `/api/v1/budgeting-rules`                         | JWT + Active `Owner`                          | Create or schedule replacement Budgeting Rule (100% sum)              |
| Budgets       | `DELETE` | `/api/v1/budgeting-rules/scheduled`               | JWT + Active `Owner`                          | Cancel pending `scheduled` Budgeting Rule                             |
| Transactions  | `GET`    | `/api/v1/transactions`                            | JWT + Space Member                            | List regular transactions (paginated & filtered)                      |
| Transactions  | `GET`    | `/api/v1/transactions/:transactionId`             | JWT + Space Member                            | Get single transaction + income allocations                           |
| Transactions  | `POST`   | `/api/v1/transactions`                            | JWT + Active `Owner` or Permitted Member      | Create regular income (Owner) or expense (manual/OCR)                 |
| Transactions  | `PATCH`  | `/api/v1/transactions/:transactionId`             | JWT + Active `Owner` or Own Permitted Expense | Edit current open-month transaction (non-negative guard)              |
| Transactions  | `DELETE` | `/api/v1/transactions/:transactionId`             | JWT + Active `Owner` or Own Permitted Expense | Soft-delete current open-month transaction + reverse                  |
| Recurring     | `GET`    | `/api/v1/recurring-schedules`                     | JWT + Space Member                            | List recurring income & fixed expense schedules                       |
| Recurring     | `POST`   | `/api/v1/recurring-schedules`                     | JWT + Active `Owner`                          | Create day-1 rule income or fixed expense schedule                    |
| Recurring     | `PATCH`  | `/api/v1/recurring-schedules/:scheduleId`         | JWT + Active `Owner`                          | Update or pause/resume recurring schedule                             |
| Recurring     | `DELETE` | `/api/v1/recurring-schedules/:scheduleId`         | JWT + Active `Owner`                          | Stop recurring schedule (`deleted`)                                   |
| Recurring     | `GET`    | `/api/v1/recurring-schedules/logs`                | JWT + Space Member                            | List recurring execution logs (paginated)                             |
| Recurring     | `POST`   | `/api/v1/recurring-schedules/logs/:logId/retry`   | JWT + Active `Owner`                          | Manually execute a `failed` recurring run                             |
| Debts & Loans | `GET`    | `/api/v1/debt-parties`                            | JWT + Space Member                            | List counterparties with net debt/loan/overdue totals                 |
| Debts & Loans | `POST`   | `/api/v1/debt-parties`                            | JWT + Active `Owner` or Permitted Member      | Create counterparty                                                   |
| Debts & Loans | `PATCH`  | `/api/v1/debt-parties/:partyId`                   | JWT + Active `Owner`                          | Update counterparty info                                              |
| Debts & Loans | `GET`    | `/api/v1/debt-parties/:partyId/contracts`         | JWT + Space Member                            | List party contracts (`active`/`completed` + `isOverdue`)             |
| Debts & Loans | `GET`    | `/api/v1/debt-events`                             | JWT + Space Member                            | List debt/loan events & FIFO allocations (paginated)                  |
| Debts & Loans | `POST`   | `/api/v1/debt-events`                             | JWT + Active `Owner` or Permitted Member      | Record `borrow`, `debt_repayment`, `lend`, `loan_repayment`           |
| Assets        | `GET`    | `/api/v1/asset-holdings`                          | JWT + Space Member                            | List owned asset positions per RDN wallet                             |
| Assets        | `GET`    | `/api/v1/asset-trades`                            | JWT + Space Member                            | List append-only buy/sell asset trades (paginated)                    |
| Assets        | `POST`   | `/api/v1/asset-trades`                            | JWT + Active `Owner`                          | Record RDN `buy` (wallet + budget) or `sell` (RDN only)               |
| Summaries     | `GET`    | `/api/v1/summaries/:yearMonth`                    | JWT + Space Member                            | Get full WIB monthly summary (`live` or `snapshot`)                   |
| Notifications | `GET`    | `/api/v1/notifications`                           | JWT + Space Member                            | List member's space notifications + `unreadCount`                     |
| Notifications | `PATCH`  | `/api/v1/notifications/:notificationId/read`      | JWT + Space Member                            | Mark one notification read                                            |
| Notifications | `POST`   | `/api/v1/notifications/read-all`                  | JWT + Space Member                            | Mark all unread notifications read                                    |
| AI Intake     | `POST`   | `/api/v1/ai/ingest`                               | JWT or `X-Api-Key` + Active Member/Permitted  | Parse & preview/commit Expense or Debt/Loan via Gemini AI             |
| Internal Jobs | `POST`   | `/api/internal/jobs/month-end-reset`              | `X-Cron-Secret`                               | `23:59 WIB` month-end reset & snapshot sealing                        |
| Internal Jobs | `POST`   | `/api/internal/jobs/daily-wib`                    | `X-Cron-Secret`                               | `00:05 WIB` safeguard, rule income, fixed expenses, reminders         |

> _(Total: 64 routes listed above — Health (1), Me (7), Space (11), Permissions (2), Wallets/Transfers/Adjustments (8), Categories (4), Budgets/Rules (4), Transactions (5), Recurring (6), Debts/Loans (6), Assets (3), Summaries (1), Notifications (3), AI Intake (1), Internal Jobs (2).)_

---

## 1. Health Check

### `GET /api/health`

- **Auth:** Public (unauthenticated)
- **Response `200 OK`:**

```json
{
  "success": true,
  "data": {
    "status": "ok",
    "timezone": "Asia/Jakarta",
    "timestamp": "2026-11-27T15:05:00.000Z"
  }
}
```

---

## 2. Auth, Profile, and FCM Devices (`/api/v1/me*`)

### `GET /api/v1/me`

- **Auth:** Bearer JWT (`NoSpace` or `InSpace`, including `Suspended`). Auto-creates the `users` profile row from verified Supabase JWT metadata on first call.
- **Response `200 OK`:**

```json
{
  "success": true,
  "data": {
    "id": "11111111-1111-4111-8111-111111111111",
    "email": "riyan@example.com",
    "displayName": "Riyan",
    "photoUrl": null,
    "planTier": "pro",
    "notificationPreferences": {
      "budgetWarnings": true,
      "debtReminders": true,
      "push": true
    },
    "spaceMembership": {
      "membershipId": "22222222-2222-4222-8222-222222222222",
      "spaceId": "33333333-3333-4333-8333-333333333333",
      "spaceName": "Rumah Kita",
      "role": "owner",
      "status": "active",
      "ownerTier": "pro"
    }
  }
}
```

> When the user has no space, `spaceMembership` is `null`.

### `PATCH /api/v1/me`

- **Auth:** Bearer JWT (`NoSpace` or `InSpace`).
- **Request Body:** Any subset of:

```json
{
  "displayName": "Riyan F.",
  "photoUrl": "https://example.com/avatar.png",
  "notificationPreferences": {
    "budgetWarnings": true,
    "debtReminders": true,
    "push": false
  }
}
```

- **Response `200 OK`:** Updated profile DTO (same `data` shape as `GET /api/v1/me`).
- **Errors:** `400 VALIDATION_ERROR`.

### `POST /api/v1/me/fcm-tokens`

- **Auth:** Bearer JWT (`NoSpace` or `InSpace`).
- **Request Body:**

```json
{
  "token": "fcm-device-registration-token-string",
  "deviceType": "android"
}
```

- **Notes:** Upserts the token cleanly (re-assigning to the current user if the same physical device switched accounts).
- **Response `200 OK`:** `{ "success": true, "data": { "registered": true, "deviceType": "android" } }`.

### `DELETE /api/v1/me/fcm-tokens`

- **Auth:** Bearer JWT (`NoSpace` or `InSpace`).
- **Request Body:** `{ "token": "fcm-device-registration-token-string" }`.
- **Response `200 OK`:** `{ "success": true, "data": { "deleted": true } }`.

### `GET /api/v1/me/api-keys`

- **Auth:** Bearer JWT strictly (`X-Api-Key` cannot list or manage API keys).
- **Response `200 OK`:** Array of Personal API Keys (`id`, `name`, `keyPrefix`, `scopes`, `lastUsedAt`, `revokedAt`, `createdAt`). Raw keys are never stored or returned after creation.

### `POST /api/v1/me/api-keys`

- **Auth:** Bearer JWT strictly (`NoSpace` or `InSpace`).
- **Request Body:** `{ "name": "Telegram Bot" }`.
- **Response `201 Created`:**

```json
{
  "success": true,
  "data": {
    "id": "api-key-uuid",
    "name": "Telegram Bot",
    "apiKey": "fkr_live_9f8a7b6c5d4e3f2a1b0c9d8e",
    "keyPrefix": "fkr_live_9f8",
    "scopes": ["ai:ingest"],
    "createdAt": "2026-11-30T14:00:00.000Z"
  }
}
```

### `DELETE /api/v1/me/api-keys/:keyId`

- **Auth:** Bearer JWT strictly.
- **Response `200 OK`:** `{ "success": true, "data": { "deleted": true, "id": "api-key-uuid" } }` (sets `revokedAt = now()` immediately).

---

## 3. Shared Space, Members, and Invites (`/api/v1/space*`)

> **Retention Note (`NFR-03`):** Self-service `DELETE /api/v1/space` and `DELETE /api/v1/me` are not exposed in v1. Leaving a space or removing a member immediately revokes access while preserving financial history.

### `POST /api/v1/space`

- **Auth:** Bearer JWT (`NoSpace` only).
- **Request Body:** `{ "name": "Rumah Kita" }`.
- **Behavior:** Atomically initializes Owner membership, 3 Default Wallets (`Cash`, `Bank`, `RDN` with `balance = 0`), and the system `Expense` category `"Dana Sisa"`.
- **Response `201 Created`:**

```json
{
  "success": true,
  "data": {
    "id": "33333333-3333-4333-8333-333333333333",
    "name": "Rumah Kita",
    "ownerUserId": "11111111-1111-4111-8111-111111111111",
    "ownerTier": "pro",
    "limits": {
      "additionalWalletLimit": 5,
      "maxMembers": 3
    },
    "callerRole": "owner",
    "callerStatus": "active",
    "createdAt": "2026-11-27T15:05:00.000Z"
  }
}
```

- **Errors:** `400 VALIDATION_ERROR`, `409 USER_ALREADY_IN_SPACE`.

### `GET /api/v1/space`

- **Auth:** Bearer JWT + Space Member (including `Suspended`).
- **Response `200 OK`:** Returns space details, `ownerTier`, `limits`, `usage: { activeAdditionalWallets, blockedAdditionalWallets, activeMembers, suspendedMembers }`, `callerRole`, and `callerStatus`.

### `PATCH /api/v1/space`

- **Auth:** Bearer JWT + Active `Owner`.
- **Request Body:** `{ "name": "Keluarga Kita" }`.
- **Response `200 OK`:** Updated space DTO.

### `POST /api/v1/space/join`

- **Auth:** Bearer JWT (`NoSpace` only).
- **Request Body:** `{ "code": "FKR-8K9M-2P4Q" }`.
- **Behavior:** Checks PostgreSQL brute-force attempt limit (`invite_code_attempts`), verifies hash, ensures invite is `active` and not expired, atomically claims invite, enforces `maxMembers` of space Owner's tier, adds caller as `Active` `Member` (view-only by default), and notifies space members.
- **Response `200 OK`:** Space membership summary DTO.
- **Errors:** `404 INVITE_CODE_INVALID`, `409 USER_ALREADY_IN_SPACE`, `409 INVITE_CODE_EXPIRED`, `409 INVITE_CODE_USED`, `409 INVITE_CODE_REVOKED`, `422 TIER_LIMIT_EXCEEDED`, `429 RATE_LIMIT_EXCEEDED`.

### `POST /api/v1/space/leave`

- **Auth:** Bearer JWT + Non-Owner `Member` (`Active` or `Suspended`).
- **Behavior:** Immediately sets `status = 'removed'` and deletes member category permissions; notifies space members.
- **Response `200 OK`:** `{ "success": true, "data": { "left": true } }`.
- **Errors:** `422 OWNER_LEAVE_REQUIRES_TRANSFER` (if caller is `Owner`).

### `GET /api/v1/space/members`

- **Auth:** Bearer JWT + Space Member.
- **Response `200 OK`:** Array of active/suspended memberships (`membershipId`, `userId`, `displayName`, `email`, `role`, `status`, `joinedAt`, `grantedCategoryIds`).

### `DELETE /api/v1/space/members/:membershipId`

- **Auth:** Bearer JWT + Active `Owner`.
- **Behavior:** Removes target non-owner Member immediately (`status = 'removed'`); if space previously had excess `Suspended` members due to downgrade, re-activates the earliest-joined suspended member(s) up to `maxMembers`.
- **Response `200 OK`:** `{ "success": true, "data": { "deleted": true, "id": "..." } }`.
- **Errors:** `403 OWNER_ROLE_REQUIRED`, `404 RESOURCE_NOT_FOUND`, `403 FORBIDDEN` (cannot remove self as Owner).

### `POST /api/v1/space/transfer-ownership`

- **Auth:** Bearer JWT + Active `Owner`.
- **Request Body:**

```json
{
  "targetMembershipId": "44444444-4444-4444-8444-444444444444",
  "confirmDowngrade": true
}
```

- **Behavior:** Transfers ownership to target member (`Active` or `Suspended`). If the transfer would newly block any active additional wallet or newly suspend any active member under the target Owner's Plan Tier and `confirmDowngrade` is omitted/false, rejects with `400 DOWNGRADE_CONFIRMATION_REQUIRED` and `details: { currentTier, targetTier, walletsToBlock, membersToSuspend }`. Tier upgrades and same-tier transfers do not require `confirmDowngrade`. When confirmed, new Owner becomes `Active` first, then earliest members up to `newTier.maxMembers - 1`, blocking excess additional wallets and suspending excess members (`INV-13`).
- **Response `200 OK`:** `{ "success": true, "data": { "newOwnerMembershipId": "...", "walletsBlocked": 0, "membersSuspended": 1 } }`.

### `POST /api/v1/space/invites`

- **Auth:** Bearer JWT + Active `Owner`.
- **Behavior:** Rejects if active/suspended member count `>= ownerTier.maxMembers` (`INV-13`). Generates a single-use 24-hour code (returned plaintext once; stored as hash).
- **Response `201 Created`:**

```json
{
  "success": true,
  "data": {
    "id": "55555555-5555-4555-8555-555555555555",
    "code": "FKR-8K9M-2P4Q",
    "codePrefix": "FKR-8K9M",
    "status": "active",
    "expiresAt": "2026-11-28T15:05:00.000Z"
  }
}
```

- **Errors:** `403 OWNER_ROLE_REQUIRED`, `422 TIER_LIMIT_EXCEEDED`, `429 RATE_LIMIT_EXCEEDED`.

### `GET /api/v1/space/invites`

- **Auth:** Bearer JWT + Active `Owner`.
- **Response `200 OK`:** List of space invites (`id`, `codePrefix`, `status`, `expiresAt`, `createdAt`, `usedAt`, `usedBy`).

### `DELETE /api/v1/space/invites/:inviteId`

- **Auth:** Bearer JWT + Active `Owner`.
- **Response `200 OK`:** `{ "success": true, "data": { "deleted": true, "id": "..." } }` (marks invite `revoked`).

---

## 4. Member Category Permissions (`/api/v1/space/members/:membershipId/permissions`)

### `GET /api/v1/space/members/:membershipId/permissions`

- **Auth:** Bearer JWT + Active `Owner`, OR the target Member viewing their own permissions.
- **Response `200 OK`:** `{ "success": true, "data": { "membershipId": "...", "categoryIds": ["..."] } }`.

### `PATCH /api/v1/space/members/:membershipId/permissions`

- **Auth:** Bearer JWT + Active `Owner`.
- **Request Body:** `{ "categoryIds": ["cat-uuid-1", "cat-uuid-2"] }`.
- **Behavior:** Atomically replaces the Member's allowed `Expense` category grants. Every category ID must belong to the same space, have `type = "expense"`, and `status = "active"`. Including `"Dana Sisa"` grants permission to spend from `"Dana Sisa"`; omitting it keeps `"Dana Sisa"` blocked (`INV-11`).
- **Response `200 OK`:** `{ "success": true, "data": { "membershipId": "...", "categoryIds": ["cat-uuid-1", "cat-uuid-2"] } }`.
- **Errors:** `400 CATEGORY_TYPE_MISMATCH`, `404 RESOURCE_NOT_FOUND`, `422 CATEGORY_ARCHIVED`.

---

## 5. Wallets, Transfers, and Balance Reconciliations

### `GET /api/v1/wallets`

- **Auth:** Bearer JWT + Space Member.
- **Query Params:** `includeArchived` (`boolean`, default `false`).
- **Response `200 OK`:** Array of wallets (`id`, `name`, `type`, `isDefault`, `balance`, `status`, `description`, `createdAt`).

### `POST /api/v1/wallets`

- **Auth:** Bearer JWT + Active `Owner`.
- **Request Body:** `{ "name": "Bibit RDN", "type": "rdn", "description": "Mutual funds RDN" }`.
- **Allowed `type`:** `"cash"`, `"bank"`, `"ewallet"`, `"rdn"`. New wallets always initialize with `balance = 0`.
- **Response `201 Created`:** Created wallet DTO.
- **Errors:** `409 DUPLICATE_RESOURCE`, `422 TIER_LIMIT_EXCEEDED`.

### `PATCH /api/v1/wallets/:walletId`

- **Auth:** Bearer JWT + Active `Owner`.
- **Request Body:** `{ "name": "Bank Mandiri", "description": "Payroll account" }`.
- **Notes:** Works on default and additional active/blocked wallets; blocked if wallet is `Archived`.
- **Response `200 OK`:** Updated wallet DTO.

### `POST /api/v1/wallets/:walletId/archive`

- **Auth:** Bearer JWT + Active `Owner`.
- **Behavior:** Rejects default wallets (`422 DEFAULT_WALLET_PROTECTED`), wallets with `balance > 0`, or `RDN` wallets holding any asset with `quantity > 0` (`422 ARCHIVE_PRECONDITION_FAILED`). Re-activates earliest `Blocked` additional wallet if space usage now falls under tier limit.
- **Response `200 OK`:** `{ "success": true, "data": { "id": "...", "status": "archived" } }`.

### `GET /api/v1/wallet-transfers`

- **Auth:** Bearer JWT + Space Member.
- **Query Params:** `page`, `limit`, `walletId?`, `fromDate?`, `toDate?`.
- **Response `200 OK`:** Paginated list of append-only transfers (`id`, `sourceWalletId`, `destWalletId`, `amount`, `occurredDate`, `occurredAt`, `rdnConfirmed`, `note`, `createdBy`).

### `POST /api/v1/wallet-transfers`

- **Auth:** Bearer JWT + Active `Owner`.
- **Request Body:**

```json
{
  "sourceWalletId": "bank-uuid",
  "destWalletId": "rdn-uuid",
  "amount": 1000000,
  "occurredDate": "2026-11-27",
  "rdnConfirmed": true,
  "note": "Top up RDN"
}
```

- **Rules:** Excluded from budgets & income/expense summaries. Locks both wallets in ascending UUID order. Rejects `Blocked`/`Archived` wallets, `sourceWalletId == destWalletId`, insufficient source balance, or future dates. Requires `rdnConfirmed: true` and broadcasts notifications to all members if either wallet is `rdn`.
- **Response `201 Created`:** Created transfer DTO + updated source/dest wallet balances.
- **Errors:** `400 RDN_CONFIRMATION_REQUIRED`, `400 SAME_WALLET_TRANSFER_INVALID`, `404 RESOURCE_NOT_FOUND`, `422 WALLET_BLOCKED`, `422 WALLET_ARCHIVED`, `422 INSUFFICIENT_WALLET_BALANCE`, `422 PERIOD_LOCKED`, `422 FUTURE_DATE_NOT_ALLOWED`.

### `GET /api/v1/wallet-balance-adjustments`

- **Auth:** Bearer JWT + Space Member.
- **Query Params:** `page`, `limit`, `walletId?`, `fromDate?`, `toDate?`.
- **Response `200 OK`:** Paginated list of immutable reconciliations (`id`, `walletId`, `previousBalance`, `targetBalance`, `deltaAmount`, `occurredDate`, `occurredAt`, `note`, `createdBy`).

### `POST /api/v1/wallet-balance-adjustments`

- **Auth:** Bearer JWT + Active `Owner`.
- **Request Body:**

```json
{
  "walletId": "rdn-uuid",
  "targetBalance": 5000000,
  "occurredDate": "2026-11-27",
  "note": "Opening RDN balance"
}
```

- **Rules:** Repeatable on any active wallet (including `rdn`). Sets wallet balance to `targetBalance >= 0`, logs signed `deltaAmount`, leaves budgets & summaries untouched, and notifies all members if `wallet.type === "rdn"`.
- **Response `201 Created`:** Adjustment log DTO.

---

## 6. Categories and Subcategories (`/api/v1/categories*`)

### `GET /api/v1/categories`

- **Auth:** Bearer JWT + Space Member.
- **Query Params:** `type?` (`income` | `expense`), `includeArchived?` (`boolean`, default `false`).
- **Response `200 OK`:** List of categories (`id`, `parentCategoryId`, `name`, `type`, `icon`, `color`, `isSystem`, `status`).

### `POST /api/v1/categories`

- **Auth:** Bearer JWT + Active `Owner`.
- **Request Body:**

```json
{
  "name": "Coffee",
  "type": "expense",
  "parentCategoryId": "food-parent-uuid",
  "icon": "coffee",
  "color": "#8B5CF6"
}
```

- **Rules:** Optional `parentCategoryId` must belong to the same space, match `type`, be `active`, and itself have `parentCategoryId === null` (1-level nesting).
- **Response `201 Created`:** Created category DTO.
- **Errors:** `400 CATEGORY_TYPE_MISMATCH`, `409 DUPLICATE_RESOURCE`, `422 CATEGORY_ARCHIVED`.

### `PATCH /api/v1/categories/:categoryId`

- **Auth:** Bearer JWT + Active `Owner`.
- **Request Body:** Any subset of `{ name, icon, color }`.
- **Errors:** `409 DUPLICATE_RESOURCE`, `422 SYSTEM_CATEGORY_PROTECTED` (cannot edit `"Dana Sisa"`), `422 CATEGORY_ARCHIVED`.

### `POST /api/v1/categories/:categoryId/archive`

- **Auth:** Bearer JWT + Active `Owner`.
- **Rules:** Rejects `"Dana Sisa"` (`422 SYSTEM_CATEGORY_PROTECTED`), any `Expense` category with current-month `remainingBalance > 0`, or any category referenced by an `active`/`scheduled` Budgeting Rule or `active` Recurring Schedule (`422 ARCHIVE_PRECONDITION_FAILED`).
- **Response `200 OK`:** `{ "success": true, "data": { "id": "...", "status": "archived" } }`.

---

## 7. Monthly Budgets and Budgeting Rules

### `GET /api/v1/budgets`

- **Auth:** Bearer JWT + Space Member.
- **Query Params:** `yearMonth` (optional `YYYY-MM` WIB, defaults to current WIB month).
- **Response `200 OK`:**

```json
{
  "success": true,
  "data": {
    "yearMonth": "2026-11",
    "isClosedMonth": false,
    "danaSisa": {
      "categoryId": "dana-sisa-uuid",
      "openingBalance": 500000,
      "allocatedInMonth": 150001,
      "rolloverInAmount": 0,
      "spentInMonth": 200000,
      "remainingBalance": 450001,
      "usagePct": 30.77
    },
    "categories": [
      {
        "categoryId": "food-uuid",
        "categoryName": "Food",
        "allocatedAmount": 3000000,
        "spentAmount": 2500000,
        "remainingBalance": 500000,
        "warningNotified": true
      }
    ]
  }
}
```

### `GET /api/v1/budgeting-rules`

- **Auth:** Bearer JWT + Space Member.
- **Query Params:** `status?` (`active` | `scheduled` | `historical` | `canceled`).
- **Response `200 OK`:** List of rules with nested `lines: [{ expenseCategoryId, categoryName, percentage }]`.

### `POST /api/v1/budgeting-rules`

- **Auth:** Bearer JWT + Active `Owner`.
- **Request Body:**

```json
{
  "incomeCategoryId": "salary-income-cat-uuid",
  "lines": [
    { "expenseCategoryId": "needs-cat-uuid", "percentage": 50 },
    { "expenseCategoryId": "wants-cat-uuid", "percentage": 30 },
    { "expenseCategoryId": "invest-cat-uuid", "percentage": 20 }
  ]
}
```

- **Behavior:** `sum(percentage)` must equal exact `100` (`400 BUDGET_RULE_SUM_INVALID`). `"Dana Sisa"` may be included as a rule line (its share plus any floor-rounding remainder both add to `"Dana Sisa"`). If the space has no `active` rule, this rule becomes `active` immediately (`effectiveMonth = currentWibMonth`). If an `active` rule already exists, this creates/replaces a single `scheduled` rule (`effectiveMonth = nextWibMonth`) that promotes automatically on day 1 `00:05 WIB` (`INV-08`).
- **Response `201 Created`:** Created Budgeting Rule DTO.

### `DELETE /api/v1/budgeting-rules/scheduled`

- **Auth:** Bearer JWT + Active `Owner`.
- **Response `200 OK`:** `{ "success": true, "data": { "deleted": true, "id": "..." } }` (cancels pending `scheduled` rule).

---

## 8. Regular Transactions (`/api/v1/transactions*`)

### `GET /api/v1/transactions`

- **Auth:** Bearer JWT + Space Member.
- **Query Params:** `page`, `limit`, `yearMonth?`, `fromDate?`, `toDate?`, `type?` (`income` | `expense`), `walletId?`, `categoryId?`, `source?` (`manual` | `ocr` | `recurring` | `ai_chat`), `createdBy?`, `sortBy?` (`occurredDate` | `amount` | `createdAt`), `sortOrder?` (`asc` | `desc`).
- **Response `200 OK`:** Paginated list of non-deleted regular transactions.

### `GET /api/v1/transactions/:transactionId`

- **Auth:** Bearer JWT + Space Member.
- **Response `200 OK`:** Transaction DTO including `allocations` array for `income` transactions (`404` if not found or belongs to another space).

### `POST /api/v1/transactions`

- **Auth:**
  - `type = "income"`: Active `Owner` only.
  - `type = "expense"`: Active `Owner`, OR Active `Member` with explicit permission on `categoryId` (and on `"Dana Sisa"` if spending from `"Dana Sisa"`).
- **Request Body (Expense — Manual or On-Device OCR):**

```json
{
  "type": "expense",
  "walletId": "cash-wallet-uuid",
  "categoryId": "dana-sisa-uuid",
  "amount": 75000,
  "occurredDate": "2026-11-27",
  "note": "Beli obat demam anak",
  "source": "ocr",
  "ocrSubmissionKey": "scan-9b1deb4d-3b7d-4bad-9bdd-2b0d7b3dcb6d"
}
```

- **Request Body (Manual Income — 100% Allocation Required):**

```json
{
  "type": "income",
  "walletId": "bank-wallet-uuid",
  "categoryId": "bonus-income-cat-uuid",
  "amount": 1000000,
  "occurredDate": "2026-11-27",
  "note": "Project bonus",
  "source": "manual",
  "allocations": [
    { "categoryId": "food-cat-uuid", "amount": 600000 },
    { "categoryId": "dana-sisa-uuid", "amount": 400000 }
  ]
}
```

- **Rules:** Non-RDN `active` wallet only; current open WIB month up to `todayWIB`; `"Dana Sisa"` requires `note` with `>= 3` non-whitespace characters; `source === "ocr"` requires `ocrSubmissionKey`; if expense pushes category monthly spend `>= 80%`, sets `warningNotified = true` and notifies all space members.
- **Response `201 Created`:** Created transaction DTO with resulting wallet & category budget balances.
- **Errors:** `400 DANA_SISA_NOTE_REQUIRED`, `400 ALLOCATION_SUM_MISMATCH`, `403 OWNER_ROLE_REQUIRED`, `403 CATEGORY_PERMISSION_DENIED`, `409 DUPLICATE_OCR_SUBMISSION`, `422 WALLET_BLOCKED`, `422 RDN_WALLET_RESTRICTED`, `422 INSUFFICIENT_WALLET_BALANCE`, `422 INSUFFICIENT_CATEGORY_BUDGET`, `422 PERIOD_LOCKED`, `422 FUTURE_DATE_NOT_ALLOWED`.

### `PATCH /api/v1/transactions/:transactionId`

- **Auth:** Active `Owner` (any regular tx in current month), OR Active `Member` (own `expense` in current month on permitted category).
- **Request Body:** Allowlisted subset `{ amount?, walletId?, categoryId?, occurredDate?, note?, allocations? }` (`allocations` required when changing `income` amount).
- **Rules:** Only allowed for transactions in the current open WIB month (`422 PERIOD_LOCKED` otherwise). Atomically reverses old wallet/budget impacts and applies new ones; rejects if any wallet or budget would go `< 0` (`422 REVERSAL_NEGATIVE_BALANCE`).
- **Response `200 OK`:** Updated transaction DTO.

### `DELETE /api/v1/transactions/:transactionId`

- **Auth:** Same as `PATCH /api/v1/transactions/:transactionId`.
- **Rules:** Current open WIB month only; atomically reverses wallet and category budget impacts; rejects if reversal would make wallet or budget `< 0` (`422 REVERSAL_NEGATIVE_BALANCE`); sets `isDeleted = true`.
- **Response `200 OK`:** `{ "success": true, "data": { "deleted": true, "id": "..." } }`.

---

## 9. Recurring Schedules and Execution Logs (`/api/v1/recurring-schedules*`)

### `GET /api/v1/recurring-schedules`

- **Auth:** Bearer JWT + Space Member.
- **Query Params:** `status?` (`active` | `paused`), `purpose?` (`rule_income` | `fixed_expense`).
- **Response `200 OK`:** List of non-deleted recurring schedules (`nextRunDate`, `lastRunDate`, `dayOfMonth`, `status`, etc.).

### `POST /api/v1/recurring-schedules`

- **Auth:** Bearer JWT + Active `Owner`.
- **Request Body:**

```json
{
  "purpose": "fixed_expense",
  "frequency": "monthly",
  "walletId": "bank-wallet-uuid",
  "categoryId": "utilities-expense-cat-uuid",
  "amount": 350000,
  "dayOfMonth": 31,
  "startDate": "2026-12-01",
  "endDate": null,
  "note": "Internet bill"
}
```

- **Rules:** Non-RDN active wallet only. `rule_income` forces `frequency: "monthly"`, `dayOfMonth: 1`, and an `income` category (`400 RECURRING_INVALID_SCHEDULE` otherwise). `fixed_expense` allows `daily`, `weekly`, `monthly`, or `yearly` (`dayOfMonth 29..31` normalizes to short-month last day).
- **Response `201 Created`:** Created schedule DTO.

### `PATCH /api/v1/recurring-schedules/:scheduleId`

- **Auth:** Bearer JWT + Active `Owner`.
- **Request Body:** Allowlisted subset `{ amount?, walletId?, categoryId?, status? ("active" | "paused"), dayOfWeek?, dayOfMonth?, monthOfYear?, endDate?, note? }`.
- **Response `200 OK`:** Updated schedule DTO.

### `DELETE /api/v1/recurring-schedules/:scheduleId`

- **Auth:** Bearer JWT + Active `Owner`.
- **Response `200 OK`:** `{ "success": true, "data": { "deleted": true, "id": "..." } }` (sets `status = "deleted"`).

### `GET /api/v1/recurring-schedules/logs`

- **Auth:** Bearer JWT + Space Member.
- **Query Params:** `page`, `limit`, `scheduleId?`, `status?` (`succeeded` | `failed` | `manually_retried`).
- **Response `200 OK`:** Paginated list of execution logs (`scheduleId`, `scheduledDate`, `status`, `transactionId`, `failureReason`, `executedAt`, `retriedAt`).

### `POST /api/v1/recurring-schedules/logs/:logId/retry`

- **Auth:** Bearer JWT + Active `Owner`.
- **Behavior:** Retries a `failed` execution log using current wallet/budget state (and Budgeting Rule if `rule_income`) inside one ACID transaction; marks log `manually_retried` on success.
- **Response `200 OK`:** Updated execution log + created transaction DTO.
- **Errors:** `409 RECURRING_RETRY_NOT_FAILED`, `422 WALLET_BLOCKED`, `422 INSUFFICIENT_WALLET_BALANCE`, `422 INSUFFICIENT_CATEGORY_BUDGET`.

---

## 10. Party-Grouped Debts and Loans (`/api/v1/debt-parties*`, `/api/v1/debt-events`)

### `GET /api/v1/debt-parties`

- **Auth:** Bearer JWT + Space Member.
- **Response `200 OK`:** List of counterparties with `totalDebtRemaining`, `totalLoanRemaining`, `activeDebtCount`, `activeLoanCount`, and `overdueCount`.

### `POST /api/v1/debt-parties`

- **Auth:** Active `Owner`, OR Active `Member` with at least one granted `Expense` category.
- **Request Body:** `{ "name": "Budi", "contact": "0812...", "note": "Teman kantor" }`.
- **Response `201 Created`:** Created counterparty DTO (`409 DUPLICATE_RESOURCE` on case-insensitive name match).

### `PATCH /api/v1/debt-parties/:partyId`

- **Auth:** Bearer JWT + Active `Owner`.
- **Request Body:** `{ name?, contact?, note? }`.
- **Response `200 OK`:** Updated counterparty DTO.

### `GET /api/v1/debt-parties/:partyId/contracts`

- **Auth:** Bearer JWT + Space Member.
- **Query Params:** `direction?` (`debt` | `loan`), `status?` (`active` | `completed`).
- **Response `200 OK`:** List of party contracts (`id`, `direction`, `principalAmount`, `remainingBalance`, `dueDate`, `status`, derived `isOverdue`, `createdAt`, `completedAt`).

### `GET /api/v1/debt-events`

- **Auth:** Bearer JWT + Space Member.
- **Query Params:** `page`, `limit`, `partyId?`, `kind?`, `yearMonth?`.
- **Response `200 OK`:** Paginated list of append-only debt/loan events with FIFO `allocations: [{ contractId, appliedAmount }]`.

### `POST /api/v1/debt-events`

- **Auth:**
  - `kind` in `["borrow", "loan_repayment"]`: Active `Owner` only.
  - `kind` in `["debt_repayment", "lend"]`: Active `Owner`, OR Active `Member` with permission on `expenseCategoryId` (and `"Dana Sisa"` if chosen).
- **Request Body:**

```json
{
  "partyId": "party-a-uuid",
  "kind": "debt_repayment",
  "walletId": "bank-wallet-uuid",
  "expenseCategoryId": "debt-expense-cat-uuid",
  "amount": 15000,
  "occurredDate": "2026-11-27",
  "dueDate": null,
  "note": "Cicilan 1 & 2 ke A"
}
```

- **Behavior:** Append-only on non-RDN `active` wallet within open month up to `todayWIB`:
  - `borrow`: creates `Active` `debt` contract (`optional dueDate`), adds `amount` to wallet and `expenseCategoryId` budget.
  - `debt_repayment`: checks wallet & category budget (`>= amount`), validates `amount <= sum(active debt remaining)` (`422 DEBT_OVERPAYMENT_REJECTED`), allocates FIFO oldest-first (`created_at ASC, id ASC`), deducts wallet & category budget.
  - `lend`: checks wallet & category budget (`>= amount`), creates `Active` `loan` contract (`optional dueDate`), deducts wallet & category budget.
  - `loan_repayment`: validates `amount <= sum(active loan remaining)`, allocates FIFO oldest-first, adds `amount` to wallet and `expenseCategoryId` budget.
- **Response `201 Created`:** Event DTO + FIFO `allocations` breakdown.

---

## 11. Asset Holdings and Trades (`/api/v1/asset-holdings`, `/api/v1/asset-trades`)

### `GET /api/v1/asset-holdings`

- **Auth:** Bearer JWT + Space Member.
- **Query Params:** `rdnWalletId?`, `assetType?` (`stock` | `crypto` | `gold` | `sbn` | `rdpu` | `bond`), `includeZero?` (`boolean`, default `false`).
- **Response `200 OK`:**

```json
{
  "success": true,
  "data": [
    {
      "id": "holding-uuid",
      "rdnWalletId": "rdn-wallet-uuid",
      "assetType": "stock",
      "symbol": "BBCA",
      "name": "Bank Central Asia",
      "quantity": "100.00000000",
      "totalCostBasis": 1000000,
      "averageUnitCost": 10000
    }
  ]
}
```

### `GET /api/v1/asset-trades`

- **Auth:** Bearer JWT + Space Member.
- **Query Params:** `page`, `limit`, `holdingId?`, `rdnWalletId?`, `side?` (`buy` | `sell`), `yearMonth?`.
- **Response `200 OK`:** Paginated list of append-only asset trades.

### `POST /api/v1/asset-trades`

- **Auth:** Bearer JWT + Active `Owner`.
- **Request Body (`buy`):**

```json
{
  "side": "buy",
  "rdnWalletId": "rdn-wallet-uuid",
  "expenseCategoryId": "investment-cat-uuid",
  "assetType": "stock",
  "symbol": "BBCA",
  "name": "Bank Central Asia",
  "quantity": "100",
  "totalAmount": 1000000,
  "occurredDate": "2026-11-27",
  "note": "Buy 1 lot BBCA (fees included)"
}
```

- **Request Body (`sell`):**

```json
{
  "side": "sell",
  "holdingId": "holding-uuid",
  "quantity": "50",
  "totalAmount": 600000,
  "occurredDate": "2026-11-27",
  "note": "Take profit 50%"
}
```

- **Rules:** Wallet must have `type === "rdn"` and `status === "active"` (`422 RDN_WALLET_RESTRICTED` otherwise). `buy` deducts `totalAmount > 0` from both RDN wallet and `expenseCategoryId` budget (note `>= 3` chars if `"Dana Sisa"`); `sell` rejects `quantity > holding.quantity` (`422 ASSET_OVERSELL_REJECTED`), computes proportional average-cost reduction, and credits `totalAmount >= 0` strictly to owning RDN wallet.
- **Response `201 Created`:** Created trade DTO + updated holding DTO.

---

## 12. Monthly Summaries (`/api/v1/summaries/:yearMonth`)

### `GET /api/v1/summaries/:yearMonth`

- **Auth:** Bearer JWT + Space Member.
- **Path Params:** `yearMonth` (`YYYY-MM` in WIB).
- **Behavior:** Serves live indexed SQL aggregation (`source: "live"`) for the current open WIB month, or the sealed `MonthlySummarySnapshot` (`source: "snapshot"`) for closed prior months (`ARCH-08`).
- **Response `200 OK`:**

```json
{
  "success": true,
  "data": {
    "yearMonth": "2026-11",
    "source": "live",
    "totalRegularIncome": 10000000,
    "totalRegularExpense": 4200000,
    "netRegularCashflow": 5800000,
    "totalAssetPurchases": 1000000,
    "totalAssetSales": 0,
    "debtLoanFlows": {
      "totalBorrowed": 0,
      "totalDebtRepaid": 15000,
      "totalLent": 0,
      "totalLoanCollected": 0
    },
    "danaSisa": {
      "openingBalance": 500000,
      "inflows": 150001,
      "spent": 200000,
      "rolloverIn": 0,
      "closingBalance": 450001,
      "usagePct": 30.77
    },
    "categoryBreakdown": [
      {
        "categoryId": "food-uuid",
        "categoryName": "Food",
        "totalExpense": 2500000
      }
    ]
  }
}
```

---

## 13. Notifications Inbox (`/api/v1/notifications*`)

### `GET /api/v1/notifications`

- **Auth:** Bearer JWT + Space Member.
- **Query Params:** `page`, `limit`, `isRead?` (`boolean`).
- **Response `200 OK`:** Paginated notification items with `meta.unreadCount`.

### `PATCH /api/v1/notifications/:notificationId/read`

- **Auth:** Bearer JWT + Space Member.
- **Response `200 OK`:** `{ "success": true, "data": { "notificationId": "...", "isRead": true, "readAt": "2026-11-27T15:10:00.000Z" } }`.

### `POST /api/v1/notifications/read-all`

- **Auth:** Bearer JWT + Space Member.
- **Response `200 OK`:** `{ "success": true, "data": { "markedReadCount": 4 } }`.

---

## 14. AI Text Chat Intake (`/api/v1/ai/ingest`)

### `POST /api/v1/ai/ingest`

- **Auth:** `Authorization: Bearer <jwt>` **OR** `X-Api-Key: <personal_api_key>`, followed by live `space_memberships` check, `requireActiveMemberForWrite`, and target role / `MemberCategoryPermission` validation inside the Service ACID transaction.
- **Scope (`AI-03`):** Strictly limited to **`Regular Expense`** (including `"Dana Sisa"`) and **`Debt/Loan Events`** (`borrow`, `debt_repayment`, `lend`, `loan_repayment`) on active non-RDN wallets.
- **Request Body:**

```json
{
  "text": "Beli kopi 35rb pakai BCA kategori Jajan",
  "sourceChannel": "telegram",
  "mode": "commit",
  "idempotencyKey": "tg:102938:5512",
  "occurredDate": "2026-11-30"
}
```

- **Rules:**
  - `text`: required string, `3..1000` chars.
  - `sourceChannel`: `"telegram" | "web" | "android" | "ios" | "external"`.
  - `mode`: `"preview" | "commit"`. `idempotencyKey` (`8..128` chars) is **required** when `mode === "commit"`.
  - Rate limits: Postgres-backed cap of `20 requests/minute` and `100 requests/day` per `userId` (`429 RATE_LIMIT_EXCEEDED`).
  - Gemini AI (`gemini-3.5-flash-lite`) parses the text outside any DB transaction (`5s` timeout → `503 AI_PROVIDER_UNAVAILABLE`). Intents outside Expense/Debt (such as Income, Transfer, Assets, Rules, or Admin) return `422 AI_OPERATION_NOT_SUPPORTED`. Missing or ambiguous wallet, category, party, or amount returns `422 AI_AMBIGUOUS_INPUT` with `details.missingFields`.

- **Response `200 OK` (`mode: "preview"`):**

```json
{
  "success": true,
  "data": {
    "mode": "preview",
    "operation": "expense",
    "parsed": {
      "type": "expense",
      "walletId": "bank-bca-uuid",
      "walletName": "Bank BCA",
      "categoryId": "jajan-cat-uuid",
      "categoryName": "Jajan",
      "amount": 35000,
      "occurredDate": "2026-11-30",
      "note": "Beli kopi"
    },
    "warnings": []
  }
}
```

- **Response `201 Created` (`mode: "commit"`):**

```json
{
  "success": true,
  "data": {
    "mode": "commit",
    "operation": "expense",
    "resultEntityType": "transaction",
    "resultEntityId": "tx-uuid",
    "record": {
      "id": "tx-uuid",
      "walletId": "bank-bca-uuid",
      "categoryId": "jajan-cat-uuid",
      "amount": 35000,
      "source": "ai_chat"
    }
  }
}
```

- **Errors:** `400 VALIDATION_ERROR`, `400 DANA_SISA_NOTE_REQUIRED`, `401 INVALID_API_KEY`, `403 MEMBER_SUSPENDED_READ_ONLY`, `403 OWNER_ROLE_REQUIRED`, `403 CATEGORY_PERMISSION_DENIED`, `409 DUPLICATE_AI_SUBMISSION`, `422 AI_AMBIGUOUS_INPUT`, `422 AI_OPERATION_NOT_SUPPORTED`, `422 WALLET_BLOCKED`, `422 RDN_WALLET_RESTRICTED`, `422 INSUFFICIENT_WALLET_BALANCE`, `422 INSUFFICIENT_CATEGORY_BUDGET`, `422 DEBT_OVERPAYMENT_REJECTED`, `422 PERIOD_LOCKED`, `429 RATE_LIMIT_EXCEEDED`, `503 AI_PROVIDER_UNAVAILABLE`.

---

## 15. Internal Scheduled Jobs (`/api/internal/jobs/*`)

Both endpoints require `X-Cron-Secret` (`401 INVALID_CRON_SECRET` on mismatch), process spaces in bounded batches (`<= 20 spaces` per call, `NFR-01`), record `job_execution_logs`, and return `200 OK` idempotently.

### `POST /api/internal/jobs/month-end-reset`

- **Schedule:** Triggered daily at `59 16 * * *` UTC (`23:59 WIB`).
- **Request Body:** Optional `{ "cursorSpaceId": "uuid", "batchSize": 20 }`.
- **Behavior:** No-op with `{ "skipped": true, "reason": "NOT_LAST_DAY_OF_WIB_MONTH" }` on non-last WIB days. On the last day of a WIB month, resets active regular expense budgets to `0`, transfers leftovers to `"Dana Sisa"`, seals `MonthlySummarySnapshot`, and writes `space_job_idempotency`.
- **Response `200 OK`:** `{ "success": true, "data": { "targetWibDate": "2026-11-30", "skipped": false, "spacesProcessed": 12, "spacesSucceeded": 12, "spacesFailed": 0, "nextCursorSpaceId": null } }`.

### `POST /api/internal/jobs/daily-wib`

- **Schedule:** Triggered daily at `5 17 * * *` UTC (`00:05 WIB`).
- **Request Body:** Optional `{ "cursorSpaceId": "uuid", "batchSize": 20 }`.
- **Behavior:** Runs in strict per-space order: (1) on day 1, verifies prior month reset completed (runs missed-reset safeguard if needed), (2) on day 1, promotes any `Scheduled` Budgeting Rule to `Active`, (3) executes active due `rule_income` & `fixed_expense` schedules (logging failures + broadcasting alerts with zero auto-retry), and (4) broadcasts due-date debt/loan reminders.
- **Response `200 OK`:** `{ "success": true, "data": { "targetWibDate": "2026-12-01", "spacesProcessed": 12, "spacesSucceeded": 12, "spacesFailed": 0, "nextCursorSpaceId": null } }`.

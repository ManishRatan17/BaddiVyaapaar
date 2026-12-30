# PostgreSQL ledger API

Use Node 24 and PostgreSQL 16. Run commands from backend. Development startup
uses `npm run dev`. Production uses `npm run build` and `npm start` with
environment variables supplied by the host. Startup never migrates the database.

## Database setup

For a new empty database, apply `src/db/schema.sql` then
`src/db/migrations/005_change_feed.sql` with a migration owner.
For a populated v1 database, back up first, check for missing account references,
duplicate rate dates and broken reversal links, then apply migrations 002, 003,
004 and 005 in order. Existing v2 databases need 003 through 005. Migration 002 now
guards the one-time backfill. Check any stored migration checksums before use.

Use a separate application login without table ownership, superuser or BYPASSRLS.
Grant schema usage and the permissions below, replacing ledger_app with that login.

```sql
GRANT USAGE ON SCHEMA public TO ledger_app;
GRANT SELECT (id,deleted_at_utc) ON users TO ledger_app;
GRANT SELECT ON v_active_transactions,v_account_balances,ledger_changes TO ledger_app;
GRANT SELECT,INSERT ON people,accounts,loans,loan_rate_periods,transactions,
  transaction_allocations,audit_events TO ledger_app;
GRANT UPDATE(version) ON people,accounts TO ledger_app;
GRANT UPDATE(version,status,updated_at_utc) ON loans TO ledger_app;
```

Set DATABASE_URL to this login. The existing development bearer token
SYNC_API_TOKEN maps to one DEFAULT_OWNER_ID (default owner-local-1). Provision
that user in users with a unique email before using the API. Never expose
this single-owner development credential as a public authentication service.
The owner is set locally for each transaction. The old in-memory sync routes
are disconnected. Mobile clients must switch to the online endpoints.

### Development identities

Provision two distinct local test users. Set NODE_ENV=development and
ENABLE_DEV_IDENTITIES=true in the backend environment. DEV_IDENTITIES is a JSON
array of objects with ownerId and token. Generate a separate random token per
user with `node -e "console.log(require('node:crypto').randomBytes(32).toString('hex'))"`.
Use only URL-safe letters, digits, underscores and hyphens (32–256 characters).
Keep tokens out of source control. Send each token as a standard bearer token.
No owner header is trusted. The default SYNC_API_TOKEN is disabled in this mode.
The server refuses to start with this flag outside development.
Unset both development variables and restart to disable. Remove the developmentIdentity
factory and its server wiring when replacing authentication.

## Requests under /api/v1

Send Authorization Bearer and JSON. Every POST needs an Idempotency-Key,
unique per owner across routes. Retain the key and body across retries.
Success returns 201 with the persisted receipt. Reusing a key with different
content returns 409. A failed commit settles nothing. Errors include
error.code and error.requestId. Refresh state before retrying VERSION_CONFLICT.

| POST route | Required body | Optional |
|---|---|---|
| /people | name | phone, address, notes |
| /accounts | name, accountType (CASH, BANK, UPI) | openingBalancePaise |
| /loans | personId, accountId, direction (LENT or BORROWED), amountPaise, monthlyRatePpm, effectiveDate | maturityDate, referenceNo, note |
| /loans/:id/repayments | accountId, amountPaise, effectiveDate, paymentId, expectedVersion | referenceNo, note |

Use one stable paymentId per payment across devices and retries. Repeated IDs
and reused account references are rejected on distinct requests. Two payments
with different identifiers and no common reference cannot be distinguished
from legitimate equal payments. Loan creation posts the initial disbursement.
All amounts are integer paise strings. "1100000" means ₹11,000.
A monthly rate of "100000" means 10%. Versions are decimal strings.
Dates are YYYY-MM-DD in Asia/Kolkata. Future postings and repayments before
the latest active movement are rejected. Maturity is advisory.

GET /people, /accounts, /loans and /transactions accept /:id for detail.
Lists and GET /reports accept limit (1–100, default 50) and offset (default 0).
Each response has items, total, limit and offset. Reads use a consistent
snapshot per request. Use the snapshot protocol below for multiple pages.

- People and accounts support search by name.
- Loans and reports support personId, loanId, direction and asOf. The date
  applies to balances. Status and version describe the current record.
  Reports sum all filtered positions separately for LENT and BORROWED.
- Transactions support inclusive from and to, loanId and accountId.
  Historical reversals stay visible. Active balances exclude reversed entries.
- Account balances include the opening balance and recorded cash movements.
  Negative balances are allowed. No transfers or bank reconciliation are implied.

### Freshness and recovery

Migration 005 briefly locks writes while seeding existing rows. Schedule a
maintenance window for large ledgers. The log retains prior snapshots, including
previous personal data. Restrict access and backups accordingly. Do not truncate
the log while clients hold cursors. The migration owner must own the tables
and trigger functions. The runtime role only reads the change log through RLS.

1. GET /freshness returns an owner-specific cursor (null for an empty ledger),
   revision, businessDate and snapshot. Cache these per authenticated account.
   The business date changes even without writes because daily interest accrues.
2. For a full refresh, send the same snapshot as the snapshot query parameter on
   every resource page, including reports. A concurrent change or date rollover
   returns 409 SNAPSHOT_CHANGED. Discard staged pages and restart. Without this
   parameter legacy offset pagination has no cross-request consistency guarantee.
3. GET /changes?limit=100 starts at the beginning. Supply cursor=nextCursor to
   resume strictly after the last applied change. Limits range from 1 to 200.
   Omit null cursors. A foreign or unknown UUID returns 400 INVALID_CURSOR.
   Follow hasMore, then keep the last cursor for the next poll. Empty pages
   preserve the cursor. An invalid checkpoint requires a fresh owner snapshot.
4. Each item has a decimal string revision, resource, entityId, operation,
   payload and batchEnd. The six resource names and payload keys use SQL names.
   Money, rates and versions are strings. An upsert carries a row image.
   A delete carries null. Revision identifies a change, so a later update to
   the same entity has a different revision. Cache by resource and entityId.
   Stage pages through batchEnd, then atomically apply the batch and persist
   the corresponding checkpoint. If a page ends mid-batch, persist pending rows
   alongside the cursor or replay from the preceding complete page and deduplicate
   by owner and revision. Never expose partial batches. Refresh computed balances
   and reports after ledger changes or a business date rollover.

GET /reports/accounts reconciles all recorded accounts, including archived
ones, against active transaction allocations. It reports opening, received,
paid, interest received and paid, current balance and per-account difference
in paise. Interest is already included in cash movements. The totals cover
assigned accounts only. Missing source accounts appear under unassigned.
Any unassigned movement, transaction total mismatch or nonzero difference
sets reconciled to false. Opening loan balances and reversed entries have
no cash movement. This is internal reconciliation, not a bank statement.

Database pool acquisition times out after 5 seconds, lock waits after 2 seconds,
and statements after 10 seconds. On transport loss or 503, keep the original
payment ID, expected version, request body and Idempotency-Key. Honor Retry-After
and retry with bounded backoff. A timeout may follow a successful commit.
An identical retry returns the saved receipt before checking the current
version. Never replace the key on an uncertain write. A 409 needs review.

## Calculation and verification

New loans accrue simple interest on principal outstanding. Each calendar day
earns the monthly rate divided by that month's day count. The start date is
included and the valuation date excluded. Payments first clear accrued interest,
then reduce principal for that day's accrual. Effective rate changes apply on
their date. Round cumulative accrued interest half up to paise once per valuation,
then subtract interest already paid. Reject excess payments. Historical day-count
settings remain separate. Unsupported historical allocations such as fees or
unallocated credit, or a missing initial rate, fail explicitly for review.

For disposable tests, use a local admin DATABASE_URL without query parameters
and a checkout with the historical v1 Git object. These tests create and remove
isolated databases and restricted roles. Never use admin credentials for the API.

```powershell
$env:TEST_MIGRATIONS='1'
node --env-file=.env --test src/__tests__/*.test.ts
npm run build
```

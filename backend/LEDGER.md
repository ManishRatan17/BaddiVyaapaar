# PostgreSQL ledger API

Use Node 24 and PostgreSQL 16. Run commands from backend. Development startup
uses `npm run dev`. Production uses `npm run build` and `npm start` with
environment variables supplied by the host. Startup never migrates the database.

## Local setup and deployment

Install with npm ci. Provision a separate PostgreSQL login without table
ownership, superuser or BYPASSRLS. DATABASE_URL uses that restricted login.
Use a different database owner as MIGRATION_DATABASE_URL only during migrations
and local backup. Both URLs must refer to the same server and database.
Generate JWT_SECRET once per environment using 32 random bytes encoded as 64
lowercase hex digits. Keep it stable across replicas. Never put secrets in an
Expo public variable or in source control.

1. Back up before upgrading. For an existing v1 database, resolve duplicate
   rates, broken references and missing accounts before applying 002. Existing
   v2 installations need 003 and 004. Check previously applied checksums because
   migration 002 now guards its backfill.
2. Run npm run migrate with both URLs in the environment. Run from the source
   checkout. This bootstraps a new database or adopts a schema through 004,
   adds 005 and 006 and applies the grants in src/db/runtime.sql. It uses a
   transaction, advisory lock and recorded checksums. Duplicate canonical emails
   must be reviewed manually. Never merge or delete users automatically.
3. Remove the migration credential from the service environment. Build and
   start with npm run build and npm start. Use a TLS proxy before exposing
   the service. HOST defaults to all interfaces. Restrict direct access to the
   internal port. Development HTTP is for local test accounts only.
4. Monitor GET /health for liveness, /health/db for connectivity, request
   latency and 5xx rates in structured logs, failed logins, disk usage and
   pool saturation. Keep credentials, personal data and request bodies out
   of logs. Configure a trusted ingress rate limit before multi-instance use.
5. If validation fails, stop writes, preserve the current database and restore
   the verified backup to a separate target. Compare counts, allocations,
   active balances and changes before switching. Reconcile post-backup writes.
   Never roll back by deleting ledger entries or reusing payment IDs.

For local Docker baddi-postgres, npm run backup:local requires the local admin
URL in MIGRATION_DATABASE_URL. It writes an unencrypted, Git-ignored custom
dump under .local, restores into a disposable database and compares totals.
Protect this directory and do not publish its contents. Before hosting, schedule
encrypted off-host backups with retention and test point-in-time recovery.
No remote services or scheduled jobs are created by startup.

## Authentication

POST /api/v1/auth/register and /login (under the same prefix) accept email and
password (12?256 characters). Registration returns 201, login 200. Both return
user with id and email, accessToken, refreshToken and expiresAtUtc. Access JWTs
last 15 minutes. Sessions expire after 30 days. POST /api/v1/auth/refresh
accepts refreshToken and replaces both tokens. Serialize refresh requests per
session. Replaying a consumed token revokes that session. POST /api/v1/auth/logout
accepts refreshToken and returns 204. Login again if a rotation response is lost.
The app checks its stored account on startup and names its cache by user ID.
Old development identities and unassigned offline records are never linked to a
new registration. The runtime accepts no static test tokens.

## Requests under /api/v1

Send Authorization Bearer and JSON. Every ledger POST needs an Idempotency-Key,
unique per owner across routes. Retain the key and body across retries.
Success returns 201 with the persisted receipt. Reusing a key with different
content returns 409. A failed commit settles nothing. Errors include
error.code and error.requestId. Refresh state before retrying VERSION_CONFLICT.

| POST route | Required body | Optional |
|---|---|---|
| /people | name | phone, address, notes |
| /loans | personId, paymentMethod, direction (LENT or BORROWED), amountPaise, monthlyRatePpm, effectiveDate | maturityDate, referenceNo, note |
| /loans/:id/repayments | paymentMethod, amountPaise, effectiveDate, paymentId, expectedVersion | referenceNo, note |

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
- Transactions support inclusive from and to, loanId, accountId and paymentMethod.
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

Migration 007 provisions CASH, BANK and UPI per owner. Use paymentMethod
(CASH, BANK, UPI or CHEQUE) for new loans and repayments. CHEQUE posts to
BANK and retains its own history filter. Legacy accountId requests remain
supported. POST /accounts returns 410 for new requests. Historical BANK
entries cannot reliably be identified as cheques without a recorded method.

GET /reports/accounts returns balances grouped by type including opening
balances and all legacy accounts of that type. It reconciles all recorded accounts, including archived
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

For disposable tests only, use a separate local admin DATABASE_URL without query parameters
and a checkout with the historical v1 Git object. These tests create and remove
isolated databases and restricted roles. Never use admin credentials for the API.

```powershell
$env:TEST_MIGRATIONS='1'
node --env-file=.env --test src/__tests__/*.test.ts
npm run build
```

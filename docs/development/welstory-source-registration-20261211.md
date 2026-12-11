# Welstory source registration timing

The logged-in Doremi receiving screen uses
`https://doremi.welstory.com/welstory/adj/findStockInList.do` and returns
`mainList` and `summaryList`. A successful browser request is evidence of
browser access only; server authentication and unattended daily collection
remain unverified. No cookies, request authentication, opaque request payload,
customer response bodies, or credentials are stored in this repository.

TimeFit preview succeeded, but saving a new source failed with PostgreSQL
`42501: permission denied for function proc_register_source`. The deferred
source-line trigger ran after the existing administrator RPC's privileged
function context had returned. Claim-only tests running as `postgres` and
rolling back before a constraint flush did not cover that boundary.

The migration replaces that deferred constraint trigger with a normal
`AFTER INSERT FOR EACH ROW` trigger. Registration now executes within the
existing mutation RPC. Registration uses the inserted line's validated,
document-level metadata; additional lines retain the same source head, and
the surrounding transaction remains atomic. Existing row contents, helper
ACLs, function security modes, administrator checks, and raw table grants
are unchanged.

The authenticated-role rollback regression stages a two-line document,
flushes constraints after the RPC returns, checks request/content replay,
denies an unrelated authenticated user and private helper/raw writes, and
verifies one complete head with no stock, price or purchase posting.

Run with Node 22:

```sh
node scripts/validate-daily-procurement-db.mjs
```

The fixture exercises PostgreSQL role behavior, not a real JWT verification
flow. The browser save and the production PostgreSQL rollback run are
separate release checks.

PostgreSQL references:
- https://www.postgresql.org/docs/17/sql-createtrigger.html
- https://www.postgresql.org/docs/17/sql-set-constraints.html

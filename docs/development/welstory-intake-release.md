# Welstory response intake

Administrators can open **원가·재고 → 매입·입고 → 웰스토리 입고 자료** and preview daily receiving response JSON. Company and receiving-site identifiers are kept separate from the seller identifier. The preview validates every line and the net/VAT totals using exact decimal arithmetic.

The production code supports a missing database RPC: it returns `WELSTORY_SETUP_REQUIRED` for source persistence, keeps preview available, and disables saving. This is a response-file workflow; it does not authenticate to Welstory, collect browser credentials, or claim an automatic API connection.

## Applied database change

The user approved the reviewed SQL on 2026-12-10. It was applied to the selected production database as migration `20261210015908_costing_welstory_intake.sql`, now recorded under `supabase/migrations/`. Its bytes are unchanged from the reviewed pending file (SHA-256 `17d7582cf248149a5f9558ac90fe55f63beeb53a60904e7cb51d99584a5ad497`). All 46 food tables had identical row counts and existing-row digests immediately before and after application. Application deployment itself does not apply database migrations.

It adds a nullable procurement-source reference to existing purchase documents, two indexes, one provenance trigger, and five functions. Existing rows are not rewritten. Public invoker RPCs delegate to a private definer function that checks the current authenticated administrator and organization. Raw table write privileges stay revoked. It does not enable supplier sync, automatic confirmations, POS deduction, confirmed prices, or stock writes.

After application, intake stores reviewed source snapshots and lines, deduplicates identical snapshots, requires explicit ingredient/pack/tax review, and creates draft purchases atomically. A changed daily snapshot is preserved but cannot create another purchase for the same source family. Imported purchase provenance stays pinned. Cost and stock changes require the existing separate confirmation actions.

## Validation

- Focused Node tests: parser, exact math, input rejection, authentication, scope, preview/read boundaries, pending setup, and response projection.
- `npm run check:welstory-db`: runs only isolated in-memory PGlite, never Supabase or another network database. Applies the repository schema and pending SQL to minimal disposable legacy fixtures, then executes 12 rollback assertion groups. The fixture changes only the fixed local database-name check and required legacy/storage columns.
- PGlite uses PostgreSQL 19 in the pinned package. These tests establish local SQL behavior; they do not establish production Supabase compatibility, real JWT behavior, or a live vendor API integration.
- Production schema application and persistent source/draft writes remain separate from code deployment.

The rollback evidence is in `welstory-intake-local-db-validation.json`; all synthetic fixture counts return to zero. No customer receiving data, credentials, or financial screenshots are included in this repository.

## Pack quantity read regression

Live administrator testing exposed a read failure after the first pack-based purchase draft. PostgreSQL multiplies two scale-8 quantities into scale-16 text (for example `12000.0000000000000000`). The administrator response validator now removes only insignificant trailing zeroes from database quantity output before applying the existing precision and range checks. It does not round nonzero digits, accept exponent notation, or change input validation. API regression cases cover a saved draft, the maximum exact eight-place quantity, meaningful excess precision, overflow, malformed strings and numeric JSON values.

The administrator scenario catalogue is `costing-admin-test-scenarios-20261210.md`. Its fixed calculation expectations are independent of displayed results. Live business evidence and execution status are kept out of this repository.

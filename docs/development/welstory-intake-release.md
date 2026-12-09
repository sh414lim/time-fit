# Welstory response intake

Administrators can open **원가·재고 → 매입·입고 → 웰스토리 입고 자료** and preview daily receiving response JSON. Company and receiving-site identifiers are kept separate from the seller identifier. The preview validates every line and the net/VAT totals using exact decimal arithmetic.

The production code supports a missing database RPC: it returns `WELSTORY_SETUP_REQUIRED` for source persistence, keeps preview available, and disables saving. This is a response-file workflow; it does not authenticate to Welstory, collect browser credentials, or claim an automatic API connection.

## Separately applied database change

The reviewed SQL is staged under `supabase/design/costing_inventory/pending_migrations/20261209080749_costing_welstory_intake.sql`, outside the active migration directory. Application deployment does not apply it. A database operator must separately approve and apply the change before saving sources or creating purchase drafts.

It adds a nullable procurement-source reference to existing purchase documents, two indexes, one provenance trigger, and five functions. Existing rows are not rewritten. Public invoker RPCs delegate to a private definer function that checks the current authenticated administrator and organization. Raw table write privileges stay revoked. It does not enable supplier sync, automatic confirmations, POS deduction, confirmed prices, or stock writes.

After application, intake stores reviewed source snapshots and lines, deduplicates identical snapshots, requires explicit ingredient/pack/tax review, and creates draft purchases atomically. A changed daily snapshot is preserved but cannot create another purchase for the same source family. Imported purchase provenance stays pinned. Cost and stock changes require the existing separate confirmation actions.

## Validation

- Focused Node tests: parser, exact math, input rejection, authentication, scope, preview/read boundaries, pending setup, and response projection.
- `npm run check:welstory-db`: runs only isolated in-memory PGlite, never Supabase or another network database. Applies the repository schema and pending SQL to minimal disposable legacy fixtures, then executes 12 rollback assertion groups. The fixture changes only the fixed local database-name check and required legacy/storage columns.
- PGlite uses PostgreSQL 19 in the pinned package. These tests establish local SQL behavior; they do not establish production Supabase compatibility, real JWT behavior, or a live vendor API integration.
- Production schema application and persistent source/draft writes remain separate from code deployment.

The rollback evidence is in `welstory-intake-local-db-validation.json`; all synthetic fixture counts return to zero. No customer receiving data, credentials, or financial screenshots are included in this repository.

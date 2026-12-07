-- READ ONLY, for a future explicitly selected review/staging project.
-- Does not inspect customer records, receipts, secrets, or change any schema.
select current_setting('server_version') as server_version;
select table_name,column_name,data_type,is_nullable
from information_schema.columns where table_schema='public' and table_name in (
  'timefit_user_organizations','timefit_user_memberships','timefit_user_management_accounts',
  'timefit_user_management_permissions','timefit_user_management_cost_center_scopes',
  'timefit_user_cost_centers','timefit_user_finance_documents','timefit_user_expenses',
  'timefit_user_receipt_extractions','timefit_user_receipt_line_items'
) order by table_name,ordinal_position;
select conrelid::regclass as parent,conname,pg_get_constraintdef(oid) as definition
from pg_constraint where conrelid in (
  to_regclass('public.timefit_user_management_permissions'),
  to_regclass('public.timefit_user_finance_documents'),to_regclass('public.timefit_user_expenses'),
  to_regclass('public.timefit_user_receipt_extractions'),to_regclass('public.timefit_user_receipt_line_items'),
  to_regclass('public.timefit_user_management_accounts'),to_regclass('public.timefit_user_cost_centers')
) order by parent,conname;
select n.nspname,p.proname,pg_get_function_identity_arguments(p.oid) as arguments,p.prosecdef
from pg_proc p join pg_namespace n on n.oid=p.pronamespace
where (n.nspname='auth' and p.proname='uid') or (n.nspname='public' and p.proname in
  ('timefit_user_is_organization_owner','timefit_user_has_management_permission'));
select rolname,rolbypassrls from pg_roles where rolname in ('anon','authenticated','service_role');
select schemaname,tablename from pg_tables where schemaname='public' and left(tablename,18)='timefit_user_food_';

// Isolated WASM PostgreSQL only. This script has no Supabase URL, key, socket,
// HTTP client, or production execution path. It never connects to a server.
import { readFile,writeFile } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import path from 'node:path';
import { createHash } from 'node:crypto';

const root=fileURLToPath(new URL('../',import.meta.url));
const {PGlite}=await import(process.env.TIMEFIT_WELSTORY_PGLITE_MODULE||'@electric-sql/pglite');
const db=new PGlite();let phase='initialization';
const files=[
  'supabase/migrations/20261208030514_costing_inventory_foundation.sql',
  'supabase/migrations/20261208031405_costing_test_estimates_read.sql',
  'supabase/migrations/20261208040916_costing_stock_safety_read.sql',
  'supabase/migrations/20261209024621_costing_admin_management.sql',
  'supabase/migrations/20261209025554_costing_retire_sample_access.sql',
  'supabase/migrations/20261209025821_costing_admin_revision_guards.sql',
  'supabase/migrations/20261209031641_costing_preserve_menu_price_origin.sql',
  'supabase/migrations/20261209032728_costing_media_and_sales_usage.sql',
  'supabase/migrations/20261210015908_costing_welstory_intake.sql',
  'supabase/migrations/20261210041106_daily_procurement_workflow.sql',
  'supabase/migrations/20261210041619_costing_daily_schedule_runtime.sql',
  'supabase/migrations/20261211082412_costing_source_registration_timing.sql',
];
const sha256={};
try{
  const version=(await db.query('select version() as version,current_database() as database')).rows[0];
  if(version.database!=='postgres'||!(version.version.includes('PGlite')))throw Error('ISOLATED_PGLITE_REQUIRED');
  phase='disposable legacy fixture';
  // PGlite's in-memory database has a fixed name. Keep the fixture's empty-table
  // guard, changing only that name check for this local, non-networked instance.
  const fixture=(await readFile(path.join(root,'test/sql/costing-inventory/000_disposable_fixture.sql'),'utf8')).replace("current_database() not like 'timefit_food_review_%'","current_database() <> 'postgres'");
  await db.exec(fixture);
  await db.exec(`alter table public.timefit_user_finance_documents add column duplicate_of_document_id uuid;
    alter table public.timefit_user_finance_documents add column title text,add column file_name text,add column storage_path text,add column document_date date,add column processing_status text,add column created_at timestamptz;
    alter table public.timefit_user_receipt_line_items add column item_name_normalized text,add column item_name_raw text,add column quantity numeric,add column unit text,add column line_amount numeric,add column line_number integer;
    create schema storage;
    create table storage.buckets(id text primary key,name text,public boolean,file_size_limit bigint,allowed_mime_types text[]);
    create table storage.objects(id uuid primary key default gen_random_uuid(),bucket_id text,name text);`);
  for(const file of files){phase=file;const sql=await readFile(path.join(root,file),'utf8');sha256[file]=createHash('sha256').update(sql).digest('hex');await db.exec(sql);}
  await db.exec("create function auth.role() returns text language sql stable as $$ select coalesce(nullif(current_setting('request.jwt.claim.role',true),''),'authenticated') $$;");
  phase='local administrator fixture';
  const org='00000000-0000-4000-8000-000000000001',actor='00000000-0000-4000-8000-000000000009';
  await db.exec(`insert into auth.users(id) values('${actor}');
    insert into public.timefit_user_organizations(id,name,owner_id) values('${org}','Isolated local SQL fixture','${actor}');
    select set_config('request.jwt.claim.sub','${actor}',false);
    select public.timefit_food_admin_command('${org}','settings.activate','{}',gen_random_uuid());`);
  const before=(await db.query(`select (select count(*) from public.timefit_user_food_procurement_sources) as sources,(select count(*) from public.timefit_user_food_items) as items,(select count(*) from public.timefit_user_food_purchase_documents) as purchases`)).rows[0];
  phase='daily procurement rollback assertions';
  let testSql=await readFile(path.join(root,'test/sql/costing-inventory/060_daily_procurement_rollback.sql'),'utf8');
  testSql=testSql.replace('begin;\n',`begin;\nselect set_config('timefit_food.uat_org','${org}',true);\n`);
  const results=await db.exec(testSql);const assertion=results.flatMap(r=>r.rows||[]).find(r=>r.result)?.result;
  if(!assertion||assertion.passed<10)throw Error('ASSERTION_RESULT_MISSING');
  phase='authenticated source registration rollback assertions';
  const authenticatedSql=(await readFile(path.join(root,'test/sql/costing-inventory/061_source_registration_authenticated.sql'),'utf8'))
    .replace('begin;\n',`begin;\nselect set_config('timefit_food.uat_org','${org}',true);\n`);
  const authenticatedResults=await db.exec(authenticatedSql);
  const authenticatedTriggerRegression=authenticatedResults.flatMap(r=>r.rows||[]).find(r=>r.result)?.result;
  if(!authenticatedTriggerRegression||authenticatedTriggerRegression.passed!==5)throw Error('AUTHENTICATED_TRIGGER_ASSERTION_MISSING');
  const after=(await db.query(`select (select count(*) from public.timefit_user_food_procurement_sources) as sources,(select count(*) from public.timefit_user_food_items) as items,(select count(*) from public.timefit_user_food_purchase_documents) as purchases`)).rows[0];
  if(JSON.stringify(before)!==JSON.stringify(after))throw Error('ROLLBACK_COUNTS_CHANGED');
  const report={testedOn:new Date().toISOString(),environment:'isolated in-memory PGlite',postgres:version.version,productionDatabaseTouched:false,realJwtTest:false,fixtureAdaptations:['fixed local database name check','minimal legacy finance-document, receipt-line and storage columns'],...assertion,authenticatedTriggerRegression,before,after,migrationSha256:sha256};
  const target=process.argv[2]||'/tmp/daily-procurement-local-db-validation.json';await writeFile(target,JSON.stringify(report,null,2)+'\n');
  console.log(JSON.stringify(report,null,2));
}catch(error){console.error(JSON.stringify({phase,code:error.code,message:error.message,detail:error.detail,where:error.where}));process.exitCode=1;}
finally{await db.close();}

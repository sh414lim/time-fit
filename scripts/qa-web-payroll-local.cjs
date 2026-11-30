// Local integration only. Creates synthetic users and rows; use a disposable stack.
const assert=require('node:assert/strict')
const {randomUUID,randomBytes}=require('node:crypto')
const {createClient}=require('@supabase/supabase-js')
const endpoint=process.env.API_URL
assert.equal(endpoint,'http://127.0.0.1:55321')
const opts={auth:{autoRefreshToken:false,persistSession:false}}
const admin=createClient(endpoint,process.env.SERVICE_ROLE_KEY,opts)
const anon=()=>createClient(endpoint,process.env.ANON_KEY,opts)
const ok=async p=>{const {data,error}=await p;if(error) throw Error(error.message);return data}
const ids={}
const password=randomBytes(18).toString('hex')
const tag=randomUUID()
async function main(){
  for(const role of ['owner','delegate','employee']){
    const email=role+'-'+tag+'@qa.example.com'
    const {user}=await ok(admin.auth.admin.createUser({email,password,email_confirm:true,user_metadata:{role:role==='employee'?'employee':'manager',display_name:role}}))
    ids[role]=user.id
    const client=anon()
    await ok(client.auth.signInWithPassword({email,password}))
    ids[role+'Client']=client
  }
  const org = await ok(ids.ownerClient.rpc('timefit_user_bootstrap_organization',{p_name:'TimeFit Web QA synthetic'}))
  for(const role of ['delegate','employee']){
    await ok(admin.from('timefit_user_memberships').insert({organization_id:org,user_id:ids[role],role:role==='delegate'?'manager':'employee'}))
  }
  const staff=await ok(admin.from('timefit_user_staff').insert({organization_id:org,user_id:ids.employee,display_name:'급여 검증 직원'}).select('id').single())
  const manager=await ok(admin.from('timefit_user_management_accounts').insert({organization_id:org,user_id:ids.delegate,login_id:'qa-'+tag,role_code:'manager',force_password_change:false,created_by:ids.owner}).select('id').single())
  await ok(admin.from('timefit_user_management_permissions').insert({management_account_id:manager.id,permission_code:'payroll.view'}))
  const date=new Date(Date.now()-86400000+9*3600000).toISOString().slice(0,10)
  const month=date.slice(0,7)+'-01'
  const attendance={p_organization_id:org,p_staff_id:staff.id,p_work_date:date,p_checked_in_at:date+'T09:00:00+09:00',p_checked_out_at:date+'T17:30:00+09:00',p_reason:'근태 통합 검증',p_expected_updated_at:null}
  const corrected=await ok(ids.ownerClient.rpc('timefit_user_correct_attendance',attendance))
  assert.equal(corrected.staff_id,staff.id)
  const recorded=await ok(ids.ownerClient.from('timefit_user_attendance_records').select('id,updated_at').eq('id',corrected.id).single())
  assert.equal(recorded.updated_at.replace(/Z$/, '+00:00'), corrected.updated_at.replace(/Z$/, '+00:00'))
  console.log('PASS Auth owner: correction persisted with the same ID and timestamp')
  const request={p_organization_id:org,p_month:month,p_expected_updated_at:null,p_request_id:randomUUID(),p_lines:[{staff_id:staff.id,pay_type:'hourly',applied_rate:12000,worked_minutes:510,base_pay:102000,estimated_total:102000}]}
  const rpc=(client,args=request)=>client.rpc('timefit_user_save_payroll_draft_atomic',args)
  const draft=await ok(rpc(ids.ownerClient))
  const retry=await ok(rpc(ids.ownerClient))
  assert.equal(draft.updated_at,retry.updated_at)
  const stale=await rpc(ids.ownerClient,{...request,p_request_id:randomUUID()})
  assert.match(stale.error?.message||'',/payroll_draft_changed/)
  const ownerLines=await ok(ids.ownerClient.from('timefit_user_payroll_draft_lines').select('worked_minutes,estimated_total').eq('payroll_draft_id',draft.id))
  assert.deepEqual(ownerLines,[{worked_minutes:510,estimated_total:102000}])
  console.log('PASS Auth owner: save, same-request retry, stale revision rejected, line reread')
  for(const [role,expected] of [['delegate',1],['employee',0]]){
    const client=ids[role+'Client']
    const rows=await ok(client.from('timefit_user_payroll_drafts').select('id').eq('id',draft.id))
    const lines=await ok(client.from('timefit_user_payroll_draft_lines').select('id').eq('payroll_draft_id',draft.id))
    assert.equal(rows.length,expected);assert.equal(lines.length,expected)
    // A fresh request carrying the current revision must still be forbidden.
    const denied=await rpc(client,{...request,p_request_id:randomUUID(),p_expected_updated_at:draft.updated_at})
    assert.match(denied.error?.message||'',/payroll_draft_forbidden/)
    console.log('PASS Auth '+role+': expected RLS visibility, atomic writer denied')
  }
  await ok(admin.from('timefit_user_memberships').update({role:'employee'}).eq('organization_id',org).eq('user_id',ids.delegate))
  const normalDelegate=await rpc(ids.delegateClient,{...request,p_request_id:randomUUID(),p_expected_updated_at:draft.updated_at})
  assert.match(normalDelegate.error?.message||'',/payroll_draft_forbidden/)
  const normalDelegateRows=await ok(ids.delegateClient.from('timefit_user_payroll_drafts').select('id').eq('id',draft.id))
  assert.equal(normalDelegateRows.length,1)
  console.log('PASS Auth delegated employee membership: payroll remains read-only')
  const ctx=await ok(ids.ownerClient.functions.invoke('get-user-context'))
  assert.equal(ctx.membership.organization_id,org);assert.equal(ctx.isOrganizationOwner,true)
  console.log('PASS Edge Function: real owner context')
}
main().catch(error=>{console.error(error.message);process.exitCode=1})

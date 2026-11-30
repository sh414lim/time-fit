// Local-only browser and cross-client fixture; never point to an operating environment.
const {execFileSync}=require('node:child_process')
const {randomUUID,randomBytes}=require('node:crypto')
const assert=require('node:assert/strict')
const {pathToFileURL}=require('node:url')
const {join}=require('node:path')
const {createClient}=require('@supabase/supabase-js')
const mobileCheckout=process.argv[2]
assert.ok(mobileCheckout, 'Pass the detached mobile QA checkout')
assert.equal(execFileSync('git',['-C',mobileCheckout,'rev-parse','HEAD'],{encoding:'utf8'}).trim(),'828495b33435b173273cfb7b4d21b3c11748f595')
const endpoint=process.env.API_URL
assert.equal(endpoint,'http://127.0.0.1:55321')
const web='http://127.0.0.1:3311'
const opts={auth:{autoRefreshToken:false,persistSession:false}}
const admin=createClient(endpoint,process.env.SERVICE_ROLE_KEY,opts)
const client=createClient(endpoint,process.env.ANON_KEY,opts)
const ok=async p=>{const {data,error}=await p;if(error) throw Error(error.message);return data}
async function browser(){
 const pages=await (await fetch('http://127.0.0.1:9331/json/list')).json()
 const socket=new WebSocket(pages.find(x=>x.type==='page').webSocketDebuggerUrl)
 await new Promise((resolve,reject)=>{socket.addEventListener('open',resolve);socket.addEventListener('error',reject)})
 let id=0; const pending=new Map()
 socket.addEventListener('message',e=>{const m=JSON.parse(e.data);const cb=pending.get(m.id);if(cb){pending.delete(m.id);m.error ? cb.reject(Error(m.error.message)) : cb.resolve(m.result)}})
 const cmd=(method,params={})=>new Promise((resolve,reject)=>{pending.set(++id,{resolve,reject});socket.send(JSON.stringify({id,method,params}))})
 const run=async expression=>{const r=await cmd('Runtime.evaluate',{expression,returnByValue:true});if(r.exceptionDetails) throw Error(r.exceptionDetails.exception?.description||r.exceptionDetails.text);return r.result.value}
 const wait=async (expression,label)=>{for(let i=0;i<100;i++){if(await run(expression))return;await new Promise(r=>setTimeout(r,300))}throw Error(label+': '+(await run('document.body.innerText.slice(0,750)')))}
 return {socket,cmd,run,wait}
}
async function main(){
 const email='web-owner-'+randomUUID()+'@qa.example.com',password=randomBytes(24).toString('hex')
 const {user}=await ok(admin.auth.admin.createUser({email,password,email_confirm:true,user_metadata:{role:'manager',display_name:'합성 소유자'}}))
 await ok(client.auth.signInWithPassword({email,password}))
 const org=await ok(client.rpc('timefit_user_bootstrap_organization',{p_name:'TimeFit Cross Client Synthetic'}))
 const date=new Date(Date.now()-86400000+9*3600000).toISOString().slice(0,10)
 const month=date.slice(0,7)
 const staff=await ok(admin.from('timefit_user_staff').insert({organization_id:org,display_name:'호환성 검증 직원',pay_type:'hourly',hourly_wage:12000,joined_on:month+'-01'}).select('id').single())
 await ok(admin.from('timefit_user_payroll_contracts').insert({organization_id:org,staff_id:staff.id,pay_type:'hourly',hourly_wage:12000,effective_from:month+'-01',created_by:user.id}))
 await ok(client.rpc('timefit_user_correct_attendance',{p_organization_id:org,p_staff_id:staff.id,p_work_date:date,p_checked_in_at:date+'T09:00:00+09:00',p_checked_out_at:date+'T17:30:00+09:00',p_reason:'웹과 모바일 교차 검증',p_expected_updated_at:null}))
 const b=await browser()
 try {
  await b.cmd('Page.navigate',{url:web})
  await b.wait('!!document.querySelector("input[name=email]")','login form')
  await b.run(`(()=>{for(const [name,v] of [['email',${JSON.stringify(email)}],['password',${JSON.stringify(password)}]]){const el=document.querySelector('input[name='+name+']');el.value=v;el.dispatchEvent(new Event('input',{bubbles:true}))}document.querySelector('button.submit').click()})()`)
  const navPayroll=`document.querySelector('button[aria-label="급여 관리"]')`
  await b.wait(`!document.querySelector("input[name=password]") && !!${navPayroll}`,'owner session')
  await b.run(navPayroll + ".click()")
  await b.wait(`[...document.querySelectorAll('button')].some(e=>e.textContent.trim()==='이 달 급여 초안 저장'&&!e.disabled)`,'payroll ready')
  if(await b.run('document.querySelector("input[type=month]").value')!==month) throw Error('unexpected month')
  await b.run(`[...document.querySelectorAll('button')].find(e=>e.textContent.trim()==='이 달 급여 초안 저장').click()`)
  await b.wait(`document.body.innerText.includes('급여 초안을 저장했어요') && document.body.innerText.includes('초안 저장됨')`,'atomic UI saved')
  await b.cmd('Page.reload')
  await b.wait('!!'+navPayroll,'reload navigation')
  await b.run(navPayroll + ".click()")
  await b.wait(`document.body.innerText.includes('초안 저장됨') && document.body.innerText.includes('호환성 검증 직원')`,'web reload')
  const webDraft=await ok(client.from('timefit_user_payroll_drafts').select('id,status,atomic_request_id,updated_at').eq('organization_id',org).eq('settlement_month',month+'-01').single())
  assert.ok(webDraft.atomic_request_id)
  const webLines=await ok(client.from('timefit_user_payroll_draft_lines').select('staff_id,estimated_total').eq('payroll_draft_id',webDraft.id))
  assert.ok(webLines.some(row=>row.staff_id===staff.id && row.estimated_total>0))
  console.log('PASS authenticated web browser: atomic save and reload, expected draft and positive line')
  const direct=await client.from('timefit_user_payroll_drafts').update({status:'draft'}).eq('id',webDraft.id)
  assert.equal(direct.error?.code,'42501')
  const oldLineDelete=await client.from('timefit_user_payroll_draft_lines').delete().eq('payroll_draft_id',webDraft.id)
  assert.equal(oldLineDelete.error?.code,'42501')
  console.log('PASS local cutover rehearsal: previous direct writer denied, new browser writer still saves')
  const mobile=await import(pathToFileURL(join(mobileCheckout,'src/admin/mobile-payroll.ts')).href)
  const m=await mobile.loadMobilePayroll(client,org,month)
  const snapshot = rows => rows.map(r=>[r.staff_id,r.estimated_total]).sort((a,b)=>a[0].localeCompare(b[0]))
  assert.deepEqual([m.draft.id,m.draft.status,m.draft.updated_at],[webDraft.id,webDraft.status,webDraft.updated_at])
  assert.deepEqual(snapshot(m.lines),snapshot(webLines))
  console.log('PASS pinned mobile 828495b: same month, draft status, timestamp, line count and total')
  const saved=await mobile.saveMobilePayrollContract(client,org,{staffId:staff.id,payType:'hourly',rate:13000,effectiveFrom:date,memo:'합성 호환성 테스트'})
  const refreshed=await mobile.loadMobilePayroll(client,org,month)
  assert.ok(refreshed.contracts.some(c=>c.id===saved.id&&c.hourly_wage===13000))
  assert.deepEqual(snapshot(refreshed.lines),snapshot(webLines))
  console.log('PASS pinned mobile 828495b: contract save+reread, saved draft remains unchanged')
 } finally{b.socket.close()}
}
main().catch(error=>{console.error(error.message);process.exitCode=1})

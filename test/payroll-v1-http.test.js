import {test} from 'node:test';
import assert from 'node:assert/strict';
import {createHash} from 'node:crypto';
import {transitionHandler} from '../server/payroll/transition.js';
import {ownPayslipsHandler} from '../server/payroll/ownPayslips.js';
import {calculateFromTimeFit} from '../server/payroll/source.js';
const id='10000000-0000-0000-0000-000000000001',org='20000000-0000-0000-0000-000000000001',doc='30000000-0000-0000-0000-000000000001';
const res=()=>({headers:{},setHeader(k,v){this.headers[k]=v;},status(code){this.code=code;return this;},json(value){this.body=value;return this;},send(value){this.body=value;return this;}});
const auth=async()=>({user:{id}});
test('transition is default-off and derives actor from verified session',async()=>{
 const req={method:'POST',headers:{'idempotency-key':id,authorization:'Bearer test'},body:{organizationId:org,runId:doc,expectedVersion:1,action:'FINALIZE',p_actor:org}};
 let calls=0;
 const off=transitionHandler({enabled:()=>false,auth:()=>{calls++;}});
 let out=res(); await off(req,out); assert.equal(out.code,404); assert.equal(calls,0);
 const on=transitionHandler({enabled:()=>true,configured:()=>true,auth,rest:async(path,o)=>{
   assert.equal(path,'rpc/timefit_payroll_v1_transition');
   const body=JSON.parse(o.body); assert.equal(body.p_actor,id); assert.equal(body.p_org,org);
   throw Object.assign(Error('source'),{detail:'VERSION_CONFLICT'});
 }});
 out=res(); await on(req,out);assert.equal(out.code,409);
 out=res();await on({...req,headers:{'idempotency-key':id}},out);assert.equal(out.code,401);
});
test('personal PDF download uses only session identity and verifies the stored checksum',async()=>{
 const bytes=Buffer.from('%PDF-synthetic'); const sha256=createHash('sha256').update(bytes).digest('hex');
 const handler=ownPayslipsHandler({enabled:()=>true,pilotId:()=>org,configured:()=>true,auth,rest:async(_path,o)=>{
  assert.deepEqual(JSON.parse(o.body),{p_actor:id,p_org:org,p_doc:doc});return {pdf:bytes.toString('base64'),sha256};
 }});
 const out=res();await handler({method:'GET',query:{documentId:doc,actorId:org},headers:{authorization:'Bearer test'}},out);
 assert.equal(out.code,200);assert.equal(out.headers['Cache-Control'],'private, no-store');assert.deepEqual(out.body,bytes);
});
test('attendance source rejects stale or omitted reviews before calculating amounts',async()=>{
 const review={id:doc,sourceVersion:'r0'};
 const request={organizationId:org,employee:{id},periodStart:'2026-11-01',periodEnd:'2026-11-30',reviewedAttendance:[review]};
 const rest=async path=>{
   assert.ok(path.includes('organization_id=eq.'+org));
   return path.startsWith('timefit_user_staff')?[{id}]:[{id:doc,updated_at:'r1'}];
 };
 await assert.rejects(calculateFromTimeFit(request,{rest}),/STALE_ATTENDANCE_REVIEW/);
 await assert.rejects(calculateFromTimeFit({...request,reviewedAttendance:[]},{rest}),/ATTENDANCE_REVIEW_REQUIRED/);
});

test('finalized payroll read is owner scoped, default-off, and does not expose backend evidence',async()=>{
 const {finalizedPayrollHandler}=await import('../server/payroll/finalizedRead.js');
 const {goldenPayroll}=await import('./fixtures/payroll-v1.js');
 const query={organizationId:org,runId:doc,staffId:id,actorId:org};
 const req={method:'GET',query,headers:{authorization:'Bearer test'}};
 let opt={enabled:()=>false,configured:()=>true,auth:()=>{throw Error('must not authenticate');}};
 let out=res();await finalizedPayrollHandler(opt)(req,out);assert.equal(out.code,404);
 let failure, wrongScope=false;
 opt={...opt,enabled:()=>true,auth,rest:async(path,options)=>{
   assert.equal(path,'rpc/timefit_payroll_v1_document_source');
   assert.deepEqual(JSON.parse(options.body),{p_org:org,p_run:doc,p_actor:id,p_staff:id});
   if(failure)throw Object.assign(Error('private internal error'),{detail:failure});
   const run=goldenPayroll();
   const [first]=run.employees;
   return {...run,id:wrongScope?org:doc,organizationId:org,employees:[
     {...first,organizationId:org,employee:{...first.employee,id,organizationId:org}}
   ]};
 }};
 const handler=finalizedPayrollHandler(opt);
 out=res();await handler({...req,headers:{}},out);assert.equal(out.code,401);
 out=res();await handler({...req,query:{...query,staffId:[id,id]}},out);assert.equal(out.code,400);
 out=res();await handler({...req,method:'POST'},out);assert.equal(out.code,405);
 for(const [code,status] of [['FORBIDDEN',403],['DOCUMENT_SOURCE_NOT_FOUND',404]]){
   failure=code;
   out=res();await handler(req,out);assert.equal(out.code,status);assert.deepEqual(out.body,{ok:false,error:code});
 }
 failure=null;
 out=res();await handler(req,out);
 assert.equal(out.code,200);assert.equal(out.headers['Cache-Control'],'private, no-store');
 assert.equal(out.body.data.employees[0].net,2283000);
 wrongScope=true;
 out=res();await handler(req,out);assert.equal(out.code,502);
});

test('latest finalized month derives its identity from the authenticated session',async()=>{
 const {finalizedPayrollHandler}=await import('../server/payroll/finalizedRead.js');
 const {goldenPayroll}=await import('./fixtures/payroll-v1.js');
 const req={method:'GET',query:{organizationId:org,month:'2026-11',actorId:doc},headers:{authorization:'Bearer test'}};
 let calls=0;
 const handler=finalizedPayrollHandler({enabled:()=>true,inPilot:o=>o===org,configured:()=>true,auth,rest:async(path,o)=>{
   calls++;
   assert.equal(path,'rpc/timefit_payroll_v1_finalized_month');
   assert.deepEqual(JSON.parse(o.body),{p_org:org,p_month:'2026-11-01',p_actor:id});
   const fixture=goldenPayroll();
   return {...fixture,organizationId:org,employees:fixture.employees.map(e=>({...e,organizationId:org}))};
 }});
 let out=res();await handler({...req,query:{...req.query,runId:doc}},out);assert.equal(out.code,400);
 out=res();await handler({...req,query:{...req.query,month:'2026-13'}},out);assert.equal(out.code,400);
 out=res();await handler({...req,query:{...req.query,organizationId:doc}},out);assert.equal(out.code,404);
 assert.equal(calls,0);
 out=res();await handler(req,out);assert.equal(out.code,200);assert.equal(calls,1);
});

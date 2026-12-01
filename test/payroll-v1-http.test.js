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
 const handler=ownPayslipsHandler({enabled:()=>true,configured:()=>true,auth,rest:async(_path,o)=>{
  assert.deepEqual(JSON.parse(o.body),{p_actor:id,p_doc:doc});return {pdf:bytes.toString('base64'),sha256};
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

import test from 'node:test';
import assert from 'node:assert/strict';
import { saveAtomicDraft } from '../src/features/attendance/payrollAtomicDraft.js';
const input = {organizationId:'org',month:'2026-11',expectedUpdatedAt:'rev0',requestId:'request',lines:[{staff_id:'staff',pay_type:'hourly',worked_minutes:510.1,estimated_total:102000}]};
test('atomic draft uses one RPC with expected revision, request ID and normalized lines', async () => {
 let calls=0;
 const data=await saveAtomicDraft({rpc:async (name,args)=>{
   calls++;assert.equal(name,'timefit_user_save_payroll_draft_atomic');
   assert.equal(args.p_expected_updated_at,'rev0');assert.equal(args.p_request_id,'request');
   assert.equal(args.p_lines[0].worked_minutes,510);
   return {data:{id:'draft',organization_id:'org',settlement_month:'2026-11-01'}};
 }},input);
 assert.equal(calls,1);assert.equal(data.id,'draft');
});
test('missing migration or empty input never falls back to legacy delete-insert', async () => {
 const unavailable={message:'function missing'};
 await assert.rejects(saveAtomicDraft({rpc:async()=>({error:unavailable})},input),e=>e===unavailable);
 await assert.rejects(saveAtomicDraft({rpc:async()=>assert.fail()},{...input,lines:[]}));
});

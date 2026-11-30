import test from 'node:test';
import assert from 'node:assert/strict';
import { prepareAtomicDraftRequest, saveAtomicDraft } from '../src/features/attendance/payrollAtomicDraft.js';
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

test('lost response reuses the same request only for the same organization, month, revision and lines', () => {
 const lines = [input.lines[0], {...input.lines[0], staff_id:'second'}];
 const payload = {...input, lines};
 let cursor = 0;
 const next = () => 'id' + (++cursor);
 const original = prepareAtomicDraftRequest(null, payload, next);
 assert.equal(original.input.requestId, 'id1');
 assert.equal(prepareAtomicDraftRequest(original, {...payload, lines:[...lines].reverse()}, next), original);
 for (const change of [
   {month:'2026-10'}, {organizationId:'elsewhere'}, {expectedUpdatedAt:'rev1'},
   {lines:[{...lines[0], worked_minutes:511}]},
 ]) assert.notEqual(prepareAtomicDraftRequest(original, {...payload,...change}, next).input.requestId, 'id1');
});

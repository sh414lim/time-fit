import test from 'node:test';
import assert from 'node:assert/strict';
import { preparePayrollDraftRequest, saveAtomicPayrollDraft, payrollDraftSaveMessage } from '../src/payrollDraftSave.js';

const input = {
  organizationId: 'org-one', settlementMonth: '2026-12',
  expectedUpdatedAt: '2026-12-09T02:00:00.123456+00:00',
  lines: [{staff_id:'b',pay_type:'hourly',worked_minutes:32.6,estimated_total:10000},
          {staff_id:'a',pay_type:'daily',worked_minutes:90,estimated_total:20000}],
};
const saved = {id:'one',organization_id:'org-one',settlement_month:'2026-12-01',status:'draft',
  updated_at:'2026-12-09T02:02:00.123456+00:00'};

test('update uses only the existing atomic RPC and preserves the DB revision exactly', async () => {
  const request = preparePayrollDraftRequest(null,input,()=> 'request-one');
  let calls=0;
  const result=await saveAtomicPayrollDraft({rpc(name,args){
    calls++;
    assert.equal(name,'timefit_user_save_payroll_draft_atomic');
    assert.deepEqual(args,{
      p_organization_id:input.organizationId,p_month:'2026-12-01',
      p_expected_updated_at:input.expectedUpdatedAt,p_request_id:'request-one',p_lines:request.input.lines,
    });
    assert.deepEqual(args.p_lines.map(x=>[x.staff_id,x.worked_minutes]),[['a',90],['b',33]]);
    return {data:[saved],error:null};
  }},request.input);
  assert.equal(result,saved);
  assert.equal(calls,1);
});

test('new month sends a null revision and supports a single object response',async()=>{
  const request=preparePayrollDraftRequest(null,{...input,expectedUpdatedAt:undefined},()=> 'new');
  const data=await saveAtomicPayrollDraft({rpc(_,args){
    assert.equal(args.p_expected_updated_at,null);
    return {data:saved,error:null};
  }},request.input);
  assert.equal(data,saved);
});

test('identical retry reuses ID, edited revision or scope and data create a new ID',()=>{
  let counter=0;
  const generate=()=> String(++counter);
  const first=preparePayrollDraftRequest(null,input,generate);
  assert.equal(preparePayrollDraftRequest(first,{...input,lines:[...input.lines].reverse()},generate),first);
  for(const change of [
    {organizationId:'other'}, {settlementMonth:'2027-01'}, {expectedUpdatedAt:'2026-12-09T02:11:12.000000Z'},
    {lines:[{...input.lines[0],estimated_total:9000},input.lines[1]]},
  ]) assert.notEqual(preparePayrollDraftRequest(first,{...input,...change},generate).input.requestId,first.input.requestId);
});

test('a rejected save does not fall back to tables or show a technical permission error',async()=>{
  const request=preparePayrollDraftRequest(null,input,()=> 'request-one');
  const denied={code:'42501',message:'payroll_draft_forbidden'};
  await assert.rejects(()=>saveAtomicPayrollDraft({rpc(){return {data:null,error:denied}}},request.input), e=>e===denied);
  assert.match(payrollDraftSaveMessage(denied), /사업장 소유자/);
  assert.doesNotMatch(payrollDraftSaveMessage({message:'permission denied for table timefit_user_payroll_drafts'}), /permission denied|timefit_user/);
  assert.match(payrollDraftSaveMessage({message:'payroll_draft_changed'}), /변경됐어요/);
});

test('missing, cross-organization, wrong month and unconfirmed replies never count as success',async()=>{
  const request=preparePayrollDraftRequest(null,input,()=> 'request-one');
  for(const data of [null,[],[saved,saved],{...saved,organization_id:'other'},{...saved,settlement_month:'2026-11-01'},{...saved,status:'closed'},{...saved,updated_at:null}])
    await assert.rejects(()=>saveAtomicPayrollDraft({rpc(){return {data,error:null}}},request.input), /payroll_draft_unconfirmed/);
});

test('an invalid selection is rejected without an RPC',async()=>{
  const client={rpc(){assert.fail('RPC must not be called');}};
  const request=preparePayrollDraftRequest(null,input,()=> 'request-one');
  for(const params of [{lines:[]},{settlementMonth:'2026-00'},{requestId:null}])
    await assert.rejects(()=>saveAtomicPayrollDraft(client,{...request.input,...params}), /invalid_payroll_draft/);
});

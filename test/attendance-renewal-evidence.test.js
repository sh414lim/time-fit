import test from 'node:test';
import assert from 'node:assert/strict';
import { correctionRef, minutesEvidence, reviewPresentation } from '../src/features/attendance/reviewEvidence.js';

const record={id:'r2',organization_id:'o1',staff_id:'s2',work_date:'2026-11-29',checked_in_at:'2026-11-29T09:00:00+09:00',checked_out_at:'2026-11-29T18:20:00+09:00',updated_at:'2026-11-30T00:00:00Z'};
const issue={employee:{id:'s2',name:'동명이인'},date:record.work_date,record:{id:'r2'}};
const schedules=[{staff_id:'s2',work_date:record.work_date,starts_at:'09:00:00',ends_at:'18:00:00',break_minutes:60}];
const policy={payroll_include_after_scheduled_end:true,attendance_rounding_minutes:30,attendance_rounding_mode:'nearest',payroll_rounding_enabled:true,payroll_deduct_break_enabled:true};
const contracts=[{staff_id:'s1',effective_from:'2026-01-01',pay_type:'hourly',hourly_wage:50000},{staff_id:'s2',effective_from:'2026-01-01',effective_to:'2026-11-28',pay_type:'hourly',hourly_wage:11000},{staff_id:'s2',effective_from:'2026-11-29',pay_type:'hourly',hourly_wage:12000}];
test('correction save preserves organization, date, staff identity and existing attendance ID',()=>{
 assert.deepEqual(correctionRef('o1',issue,record),{organizationId:'o1',attendanceId:'r2',staffId:'s2',workDate:'2026-11-29'});
 for(const override of [{id:'r-other'},{staff_id:'s1'},{work_date:'2026-11-30'},{organization_id:'o2'}])assert.equal(correctionRef('o1',issue,{...record,...override}),null);
 assert.equal(correctionRef('o1',{...issue,record:undefined},record)?.attendanceId,'r2');
});
test('projected minutes use existing actual checkout policy and report missing as held, not zero',()=>{
 assert.equal(minutesEvidence(record,schedules,policy).payableMinutes,510);
 assert.equal(minutesEvidence(record,schedules,{...policy,payroll_include_after_scheduled_end:false}).payableMinutes,480);
 assert.equal(minutesEvidence({...record,checked_out_at:null},schedules,policy),null);
 assert.equal(minutesEvidence(record,schedules,null),null);
});
test('read-only evidence uses a single date-effective hourly contract and fails closed when ambiguous',()=>{
 const ref=correctionRef('o1',issue,record);
 const input={ref,record,staff:{id:'s2'},contracts,payrollDraft:{updated_at:'2026-11-29T00:00:00Z'},schedules,policy};
 assert.equal(reviewPresentation(input).estimatedWon,102000);
 assert.equal(reviewPresentation(input).reviewPending,true);
 assert.equal(reviewPresentation({...input,record:{...record,id:'other'}}),null);
 assert.equal(reviewPresentation({...input,contracts:[...contracts,{...contracts[2],hourly_wage:13000}]}).estimatedWon,null);
 assert.equal(reviewPresentation({...input,contracts:contracts.slice(0,2)}).estimatedWon,null);
});

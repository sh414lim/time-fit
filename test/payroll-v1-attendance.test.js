import {test} from 'node:test';
import assert from 'node:assert/strict';
import {reconcileAttendance} from '../server/payroll/attendance.js';
const scope={organizationId:'butter-fixture',staffId:'staff',periodStart:'2026-11-01',periodEnd:'2026-11-30'};
const row={organizationId:scope.organizationId,staffId:scope.staffId,id:'p1',sourceVersion:'2026-11-11T00:00:00Z',
 workDate:'2026-11-10',from:'2026-11-10T22:00:00+09:00',to:'2026-11-11T04:00:00+09:00', approved:true,
 unpaidBreaks:[{from:'2026-11-10T23:30:00+09:00',to:'2026-11-11T00:30:00+09:00'},{from:'2026-11-11T00:15:00+09:00',to:'2026-11-11T00:45:00+09:00'}],
 regularMinutes:225,overtimeMinutes:60,nightMinutes:285,holidayMinutes:80,classificationEvidence:'signed-proof'};
test('overnight work keeps actual clock, unions breaks, and retains overlapping premium classifications',()=>{
 const r=reconcileAttendance([row],scope);
 assert.equal(r.actualMinutes,285); assert.equal(r.lines[0].unpaidMinutes,75);
 assert.equal(r.nightMinutes,285); assert.equal(r.holidayMinutes,80); assert.equal(r.payableMinutes,285);
 assert.throws(()=>reconcileAttendance([{...row,payableMinutes:270}],scope),/WAGE_REDUCTION_RISK/);
 assert.throws(()=>reconcileAttendance([{...row,organizationId:'other'}],scope),/SCOPE_MISMATCH/);
 assert.throws(()=>reconcileAttendance([{...row,to:null}],scope),/ATTENDANCE_MISSING/);
 assert.throws(()=>reconcileAttendance([row,{...row,id:'p2'}],scope),/OVERLAPPING_ATTENDANCE/);
 assert.throws(()=>reconcileAttendance([row],{...scope,periodEnd:'2026-11-10'}),/PERIOD_BOUNDARY_REVIEW_REQUIRED/);
});
test('legacy daily comparison is scoped and never reduces actual time',()=>{
 const legacyComparison={kind:'BUTTERVILLA_DAILY_HALF_HOUR',organizationId:scope.organizationId};
 for(const [actual,expected] of [[14,0],[15,30],[29,30],[30,30]]) {
  const r={...row,from:'2026-11-10T09:00:00+09:00',to:`2026-11-10T09:${actual}:00+09:00`,unpaidBreaks:[],regularMinutes:actual,overtimeMinutes:0,nightMinutes:0,holidayMinutes:0};
  const result=reconcileAttendance([r],{...scope,legacyComparison});
  assert.equal(result.lines[0].dailyComparison.comparisonMinutes,expected);
  assert.equal(result.payableMinutes,actual);
  assert.throws(()=>reconcileAttendance([r],{...scope,legacyComparison:{...legacyComparison,organizationId:'other'}}),/POLICY_SCOPE_MISMATCH/);
 }
});

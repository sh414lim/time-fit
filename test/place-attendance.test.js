import test from 'node:test';
import assert from 'node:assert/strict';
import { attendanceIssues, homeAttendanceReviewRange, payrollAttendanceRange } from '../shared/operations.js';
import { filterAttendanceLedger } from '../src/features/attendance/ledgerModel.js';

test('Seoul month rollover retains the previous work date without changing overnight or payroll rules', () => {
  const shift = (id, start, end) => ({
    id, name:'김타임',
    attendanceHistory:[{ work_date:'2026-11-30', checked_in_at:`2026-11-30T${start}+09:00` }],
    scheduleHistory:[{work_date:'2026-11-30',starts_at:start,ends_at:end,approval_status:'approved'}],
  });
  const day = shift('hall', '09:00:00', '18:00:00');
  const night = shift('kitchen', '22:00:00', '06:00:00');
  const range = homeAttendanceReviewRange('2026-12-01');
  assert.deepEqual(range, {from:'2026-11-01',to:'2026-11-30'});
  assert.deepEqual(homeAttendanceReviewRange('2027-01-01'),{from:'2026-12-01',to:'2026-12-31'});
  const check = iso => attendanceIssues([day, night], {...range, now:new Date(iso)}).map(row=>row.key);
  assert.deepEqual(check('2026-12-01T00:05:00+09:00'),['hall:2026-11-30']);
  assert.deepEqual(check('2026-12-01T06:15:00+09:00'),['hall:2026-11-30','kitchen:2026-11-30']);
  assert.deepEqual(payrollAttendanceRange('2026-11','2026-12-01'),{from:'2026-11-01',to:'2026-11-30'});
});

test('attendance ledger combines normalized name, team and status without conflating two staff with the same name', () => {
  const rows = [
    {employee:{id:'hall',name:'김타임',team:'홀'},status:'근무 중'},
    {employee:{id:'kitchen',name:'김타임',team:'주방'},status:'퇴근 완료'},
  ];
  assert.deepEqual(filterAttendanceLedger(rows,{ query:'  김타임  '.normalize('NFD') }), rows);
  assert.deepEqual(filterAttendanceLedger(rows,{ query:'김타임', team:'주방', status:'퇴근 완료' }), [rows[1]]);
  assert.deepEqual(filterAttendanceLedger(rows,{ query:'김타임', team:'홀', status:'퇴근 완료' }), []);
});

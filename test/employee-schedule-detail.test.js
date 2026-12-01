import test from 'node:test';
import assert from 'node:assert/strict';
import { employeeScheduleRows, employeeScheduleEdit, employeeScheduleTimeError } from '../src/employeeSchedule.js';

const shift = (staffId, id, time = '09:00 – 18:00', status = 'published') =>
  ['동명이인', time, '일반 근무', id, staffId, null, null, 60, 'approved', 0, false, '12:00', '13:00', '2026-12-01T00:00:00Z', status];

test('staff detail scopes same-name and split shifts by employee and discards cancelled shifts', () => {
  const entries = [shift('b','other'), shift('a','first'), shift('a','second','19:00 – 22:00'), shift('a','cancelled','18:00 – 19:00','cancelled')];
  const mine = employeeScheduleRows(entries, 'a');
  assert.deepEqual(mine.map(row => row[3]), ['first','second']);
  assert.equal(employeeScheduleEdit(entries[0], 'a', '2026-12-01'), null);
  assert.equal(employeeScheduleEdit(entries[3], 'a', '2026-12-01'), null);
  assert.equal(employeeScheduleEdit(shift('a',null), 'a', '2026-12-01'), null);
  assert.equal(employeeScheduleEdit(shift('a','off','휴무'), 'a', '2026-12-01'), null);
  const selected = employeeScheduleEdit(mine[1], 'a', '2026-12-01');
  assert.deepEqual([selected.id,selected.staffId,selected.date,selected.startsAt,selected.endsAt,selected.updatedAt],
    ['second','a','2026-12-01','19:00','22:00','2026-12-01T00:00:00Z']);
});

test('validates time and retains an existing break window', () => {
  assert.equal(employeeScheduleTimeError('09:15','18:30','12:00','13:00'),'');
  assert.match(employeeScheduleTimeError('13:00','18:30','12:00','13:00'),/휴게/);
  assert.match(employeeScheduleTimeError('09:00','08:00'),/종료/);
  assert.match(employeeScheduleTimeError('23:00','24:30'),/종료/);
});

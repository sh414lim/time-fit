// Live employee schedules must match the staff ID, never a display name.
export function employeeScheduleRows(entries, staffId) {
  if (!staffId) return [];
  return (entries || []).filter(row => row[4] === staffId && row[14] !== 'cancelled');
}

export function employeeScheduleEdit(row, staffId, date) {
  if (!row?.[3] || !staffId || row[4] !== staffId || row[14] === 'cancelled') return null;
  const time = String(row[1] || '').match(/^(\d{2}:\d{2})\s*[–~-]\s*(\d{2}:\d{2})$/);
  if (!time) return null;
  return {
    id: row[3], staffId, date, name: row[0], time: row[1],
    startsAt: time[1], endsAt: time[2],
    breakStartsAt: row[11], breakEndsAt: row[12], updatedAt: row[13],
  };
}

export function employeeScheduleTimeError(start, end, breakStart, breakEnd) {
  const clock = /^(?:[01]\d|2[0-3]):[0-5]\d$/;
  if (!clock.test(start) || !clock.test(end) || start >= end) {
    return '종료 시간은 시작 시간보다 늦어야 해요.';
  }
  if (breakStart && breakEnd && (start > breakStart || end < breakEnd)) {
    return '등록된 휴게 구간이 근무 시간 안에 있어야 해요. 휴게 변경은 스케줄 화면에서 해 주세요.';
  }
  return '';
}

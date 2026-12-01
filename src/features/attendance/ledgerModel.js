export function filterAttendanceLedger(rows, { status = '전체', team = '', query = '' } = {}) {
  const search = query.trim().normalize('NFC').toLowerCase();
  return rows.filter(({ employee, status: rowStatus }) =>
    (status === '전체' || rowStatus === status)
    && (!team || employee.team === team)
    && (!search || employee.name.normalize('NFC').toLowerCase().includes(search))
  );
}

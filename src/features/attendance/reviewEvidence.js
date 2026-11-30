import { payableAttendanceMinutes } from '../../payrollAttendance.js';

export function correctionRef(organizationId, issue, saved) {
  if (!organizationId || !saved?.id ||
      saved.organization_id !== organizationId ||
      saved.staff_id !== issue.employee.id || saved.work_date !== issue.date ||
      (issue.record?.id && saved.id !== issue.record.id)) return null;
  return { organizationId, attendanceId: saved.id, staffId: saved.staff_id, workDate: saved.work_date };
}
export function minutesEvidence(record, schedules, policy) {
  if (!record?.checked_in_at || !record.checked_out_at ||
      !(Date.parse(record.checked_out_at) > Date.parse(record.checked_in_at)) ||
      !policy || !Array.isArray(schedules)) return null;
  return payableAttendanceMinutes(record, schedules, policy);
}
export function reviewPresentation({ref, record, staff, contracts, payrollDraft, policy, schedules}) {
  if (!ref || !record || record.id !== ref.attendanceId || record.staff_id !== ref.staffId ||
      record.work_date !== ref.workDate || staff?.id !== ref.staffId) return null;
  const minutes = minutesEvidence(record, schedules, policy);
  const effective = contracts.filter(c => c.staff_id === ref.staffId &&
    c.effective_from && c.effective_from <= ref.workDate && (!c.effective_to || ref.workDate <= c.effective_to));
  const rate = effective.length === 1 && effective[0].pay_type === 'hourly' &&
    Number(effective[0].hourly_wage) > 0 ? Number(effective[0].hourly_wage) : null;
  return {
    ref, minutes, hourlyRate: rate, effectiveFrom: rate !== null ? effective[0].effective_from : null,
    estimatedWon: minutes && rate !== null ? Math.round(rate * minutes.payableMinutes / 60) : null,
    reviewPending: Boolean(payrollDraft && Date.parse(record.updated_at) > Date.parse(payrollDraft.updated_at)),
  };
}

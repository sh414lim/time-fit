import { day, ensure, hasText, int, sum } from './domain.js';
const minute = 60_000;
const stamp = (s, code) => {
  ensure(typeof s === 'string' && /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d{1,3})?(?:Z|[+-]\d{2}:\d{2})$/.test(s), code);
  day(s.slice(0,10)); const value = Date.parse(s);
  ensure(Number.isSafeInteger(value), code);
  return value;
};
function interval(item, code) {
  const from = stamp(item?.from, code), to = stamp(item?.to, code);
  ensure(from < to, code); return [from, to];
}
function union(items) {
  const out = [];
  for (const [from,to] of items.sort((a,b)=>a[0]-b[0])) {
    const last = out.at(-1);
    if (last && last[1]>=from) last[1]=Math.max(last[1],to);
    else out.push([from,to]);
  }
  return out;
}
const minutes = millis => {
  ensure(millis % minute === 0, 'PARTIAL_MINUTE_REVIEW_REQUIRED');
  return int(millis / minute);
};
export function reconcileAttendance(records, { organizationId, staffId, periodStart, periodEnd, legacyComparison = null }) {
  const lower = stamp(day(periodStart) + 'T00:00:00+09:00', 'INVALID_PERIOD');
  const upper = stamp(day(periodEnd) + 'T00:00:00+09:00', 'INVALID_PERIOD')+86_400_000;
  ensure(lower < upper, 'INVALID_PERIOD');
  ensure(Array.isArray(records), 'ATTENDANCE_MISSING');
  const ids = new Set();
  const rows = records.map(record => {
    ensure(record?.organizationId === organizationId && record.staffId === staffId, 'SCOPE_MISMATCH');
    ensure(hasText(record.id) && !ids.has(record.id) && hasText(record.sourceVersion), 'INVALID_ATTENDANCE_REF');
    ids.add(record.id);
    const [from,to] = interval(record,'ATTENDANCE_MISSING');
    ensure(from >= lower && to <= upper, 'PERIOD_BOUNDARY_REVIEW_REQUIRED');
    ensure(record.approved === true && Array.isArray(record.unpaidBreaks), 'ATTENDANCE_REVIEW_REQUIRED');
    const breaks = union(record.unpaidBreaks.map(b => {
      const pair=interval(b,'INVALID_BREAK');
      ensure(pair[0]>=from && pair[1]<=to,'INVALID_BREAK'); return pair;
    }));
    const unpaidMinutes = sum(breaks.map(([a,b])=>minutes(b-a)));
    const actual = minutes(to-from)-unpaidMinutes;
    const regular = int(record.regularMinutes,'CLASSIFICATION_REVIEW_REQUIRED');
    const overtime = int(record.overtimeMinutes,'CLASSIFICATION_REVIEW_REQUIRED');
    const night = int(record.nightMinutes,'CLASSIFICATION_REVIEW_REQUIRED');
    const holiday = int(record.holidayMinutes,'CLASSIFICATION_REVIEW_REQUIRED');
    // Night and holiday may overlap regular or overtime. Do not sum as time worked.
    ensure(regular+overtime===actual && night<=actual && holiday<=actual, 'CLASSIFICATION_MISMATCH');
    ensure(hasText(record.classificationEvidence), 'CLASSIFICATION_REVIEW_REQUIRED');
    const workDate=day(record.workDate);
    const seoulStart = new Date(from+32_400_000).toISOString().slice(0,10);
    ensure(workDate===seoulStart,'WORK_DATE_MISMATCH');
    ensure(record.payableMinutes == null || record.payableMinutes === actual,
      record.payableMinutes < actual ? 'WAGE_REDUCTION_RISK' : 'PAYABLE_OVERRIDE_REVIEW_REQUIRED');
    if (legacyComparison != null) ensure(legacyComparison.kind==='BUTTERVILLA_DAILY_HALF_HOUR' &&
      legacyComparison.organizationId===organizationId,'POLICY_SCOPE_MISMATCH');
    return { attendanceId:record.id,sourceVersion:record.sourceVersion,workDate,from:record.from,to:record.to,fromMillis:from,toMillis:to,
      scheduleId:record.scheduleId ?? null, classificationEvidence:record.classificationEvidence,
      unpaidBreaks:breaks.map(([a,b])=>({from:new Date(a).toISOString(),to:new Date(b).toISOString()})),
      unpaidMinutes,actualMinutes:actual,payableMinutes:actual,regularMinutes:regular,overtimeMinutes:overtime,nightMinutes:night,holidayMinutes:holiday };
  }).sort((a,b)=>a.fromMillis-b.fromMillis);
  for(let i=1;i<rows.length;i++) ensure(rows[i-1].toMillis<=rows[i].fromMillis,'OVERLAPPING_ATTENDANCE');
  if (legacyComparison) {
    const groups = Map.groupBy(rows,r=>r.workDate);
    for(const group of groups.values()) {
      const actual=sum(group.map(r=>r.actualMinutes));
      const comparison=Math.floor((actual+15)/30)*30;
      group[0].dailyComparison={actualMinutes:actual,comparisonMinutes:comparison,deltaMinutes:comparison-actual,
        warning:comparison<actual?'WAGE_REDUCTION_RISK':null};
    }
  }
  return {workDays:new Set(rows.filter(r=>r.actualMinutes>0).map(r=>r.workDate)).size,
    lines:rows.map(({fromMillis,toMillis,...r})=>r),
    ...Object.fromEntries(['actual','payable','regular','overtime','night','holiday'].map(k=>[k+'Minutes',sum(rows.map(r=>r[k+'Minutes']))]))};
}

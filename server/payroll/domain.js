export class PayrollError extends Error {
  constructor(code) { super(code); this.name = 'PayrollError'; this.code = code; }
}
export function ensure(condition, code) { if (!condition) throw new PayrollError(code); }
export const hasText = value => typeof value === 'string' && value.trim().length > 0 && value.length <= 4000;
export const int = (value, code = 'INVALID_NUMBER') => {
  ensure(Number.isSafeInteger(value) && value >= 0, code);
  return value;
};
export const sum = values => int(values.reduce((a, b) => a + int(b), 0));
export function day(s) {
  ensure(typeof s === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(s), 'INVALID_DATE');
  const date = new Date(s + 'T00:00:00Z');
  ensure(Number.isFinite(+date) && date.toISOString().slice(0, 10) === s, 'INVALID_DATE');
  return s;
}
export function versionOn(versions, on, missing = 'VERSION_MISSING') {
  day(on);
  const matches = versions.filter(v => v.effectiveFrom <= on && (v.effectiveTo == null || v.effectiveTo >= on));
  ensure(matches.length <= 1, 'OVERLAPPING_VERSIONS');
  ensure(matches.length === 1 && matches[0].approved === true, missing);
  return matches[0];
}
export function validateVersions(versions) {
  const sorted = [...versions].sort((a, b) => a.effectiveFrom.localeCompare(b.effectiveFrom));
  const ids = new Set();
  sorted.forEach((v, i) => {
    ensure(hasText(v.id) && !ids.has(v.id), 'INVALID_VERSION_ID');
    ids.add(v.id);
    day(v.effectiveFrom);
    if (v.effectiveTo != null) ensure(day(v.effectiveTo) >= v.effectiveFrom, 'INVALID_EFFECTIVE_PERIOD');
    if (i) ensure(sorted[i-1].effectiveTo != null && sorted[i-1].effectiveTo < v.effectiveFrom, 'OVERLAPPING_VERSIONS');
  });
  return sorted;
}

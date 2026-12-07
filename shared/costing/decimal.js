// Exact decimal primitives for database/API values. No binary-float arithmetic.
export class CostingError extends Error {
  constructor(code, message, details) {
    super(message); this.name = 'CostingError'; this.code = code;
    if (details !== undefined) this.details = details;
  }
}

export const DECIMAL_TYPES = Object.freeze({
  quantity: Object.freeze({ precision: 20, scale: 8 }),
  unitCost: Object.freeze({ precision: 24, scale: 10 }),
  amount: Object.freeze({ precision: 20, scale: 4 }),
  ratio: Object.freeze({ precision: 12, scale: 8 }),
  calculation: Object.freeze({ precision: 30, scale: 10 }),
});

const power = scale => 10n ** BigInt(scale);

export function parseDecimal(value, { precision = 20, scale = 8, nonnegative = false, positive = false } = {}) {
  if (!Number.isInteger(scale) || !Number.isInteger(precision) || scale < 0 || precision < scale || precision > 40) throw new TypeError('Invalid decimal type');
  if (typeof value !== 'string' || value.length > 64) throw new CostingError('DECIMAL_INVALID', '정밀 숫자는 문자열로 입력해 주세요.');
  const match = /^(-?)(\d+)(?:\.(\d+))?$/.exec(value.trim());
  if (!match || (match[3] || '').length > scale) throw new CostingError('DECIMAL_INVALID', '숫자 형식과 허용 소수 자릿수를 확인해 주세요.');
  const digits = match[2].replace(/^0+/, '') || '0';
  const integer = BigInt(digits) * power(scale) + BigInt((match[3] || '').padEnd(scale, '0') || '0');
  const result = match[1] ? -integer : integer;
  if (integer >= power(precision)) throw new CostingError('DECIMAL_OVERFLOW', '저장할 수 있는 숫자 범위를 초과했습니다.');
  if ((positive && result <= 0n) || (nonnegative && result < 0n)) throw new CostingError('DECIMAL_RANGE', '숫자의 허용 범위를 확인해 주세요.');
  return result;
}

export function formatDecimal(value, scale, { fixed = false } = {}) {
  if (typeof value !== 'bigint' || !Number.isInteger(scale) || scale < 0 || scale > 40) throw new TypeError('Invalid decimal value');
  const sign = value < 0n ? '-' : ''; const absolute = value < 0n ? -value : value;
  if (scale === 0) return sign + absolute.toString();
  const fraction = (absolute % power(scale)).toString().padStart(scale, '0');
  const shown = fixed ? fraction : fraction.replace(/0+$/, '');
  return sign + (absolute / power(scale)).toString() + (shown ? '.' + shown : '');
}

export function normalizeDecimal(value, type = 'quantity', options = {}) {
  const spec = DECIMAL_TYPES[type];
  if (!spec) throw new TypeError('Unknown decimal type');
  return formatDecimal(parseDecimal(value, { ...spec, ...options }), spec.scale);
}

export function parseRevision(value) {
  if (typeof value !== 'string' || !/^(0|[1-9][0-9]{0,18})$/.test(value) || BigInt(value) > 9223372036854775807n) {
    throw new CostingError('REVISION_INVALID', '기준 버전을 확인해 주세요.');
  }
  return value;
}

export function divideHalfUp(numerator, denominator) {
  if (typeof numerator !== 'bigint' || typeof denominator !== 'bigint' || denominator === 0n) throw new CostingError('DIVISOR_INVALID', '나눗셈 기준값을 확인해 주세요.');
  const negative = (numerator < 0n) !== (denominator < 0n);
  const n = numerator < 0n ? -numerator : numerator; const d = denominator < 0n ? -denominator : denominator;
  const quotient = n / d + (n % d * 2n >= d ? 1n : 0n);
  return negative ? -quotient : quotient;
}

// Keep exact fractions during unit/yield/cost calculation; round only at an
// explicit persistence/display boundary. Values are immutable and JSON-free.
function gcd(a, b) { a = a < 0n ? -a : a; b = b < 0n ? -b : b; while (b) [a, b] = [b, a % b]; return a || 1n; }
export function fraction(n, d = 1n) {
  if (d === 0n) throw new CostingError('DIVISOR_INVALID', '나눗셈 기준값을 확인해 주세요.');
  if (d < 0n) { n = -n; d = -d; }
  const divisor = gcd(n, d);
  return Object.freeze({ n: n / divisor, d: d / divisor });
}
export const fromDecimal = (value, type = 'quantity', options = {}) => fraction(parseDecimal(value, { ...DECIMAL_TYPES[type], ...options }), power(DECIMAL_TYPES[type].scale));
export const multiply = (a, b) => fraction(a.n * b.n, a.d * b.d);
export const divide = (a, b) => fraction(a.n * b.d, a.d * b.n);
export const add = (a, b) => fraction(a.n * b.d + b.n * a.d, a.d * b.d);
export function serializeFraction(value, type = 'quantity', { rounding = 'exact' } = {}) {
  const spec = DECIMAL_TYPES[type];
  if (!spec || !['exact','half_up'].includes(rounding)) throw new TypeError('Invalid decimal serialization');
  const numerator = value.n * power(spec.scale);
  if (rounding === 'exact' && numerator % value.d !== 0n) throw new CostingError('PRECISION_EXCEEDED', '허용 정밀도로 정확히 표현할 수 없는 수량입니다.');
  const result = rounding === 'exact' ? numerator / value.d : divideHalfUp(numerator, value.d);
  const text = formatDecimal(result, spec.scale);
  parseDecimal(text, spec);
  return text;
}
export const displayKrw = value => formatDecimal(divideHalfUp(value.n, value.d), 0);

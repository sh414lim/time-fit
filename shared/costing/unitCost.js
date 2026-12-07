import { CostingError, fraction, fromDecimal, multiply, divide, serializeFraction, displayKrw } from './decimal.js';

export const BASE_UNITS = Object.freeze(['g','mL','ea','portion','set']);
const aliases = new Map([
  ['g','g'],['그램','g'],['kg','kg'],['㎏','kg'],['킬로그램','kg'],
  ['ml','mL'],['㎖','mL'],['밀리리터','mL'],['l','L'],['ℓ','L'],['리터','L'],
  ['ea','ea'],['개','ea'],['portion','portion'],['인분','portion'],['set','set'],['세트','set'],
]);
export function normalizeUnit(value) {
  return typeof value === 'string' ? aliases.get(value.trim().toLowerCase()) || null : null;
}

function conversion(value, unit, baseUnit, itemVersion = {}) {
  itemVersion ??= {};
  unit = normalizeUnit(unit); baseUnit = normalizeUnit(baseUnit);
  if (!unit || !BASE_UNITS.includes(baseUnit)) throw new CostingError('UNIT_INVALID', '단위를 확인해 주세요.');
  if (unit === 'kg') { value = multiply(value, fraction(1000n)); unit = 'g'; }
  if (unit === 'L') { value = multiply(value, fraction(1000n)); unit = 'mL'; }
  if (unit === baseUnit) return value;
  const density = () => {
    if (itemVersion.densityGPerMl == null) throw new CostingError('UNIT_CONVERSION_MISSING', '중량과 부피를 변환할 밀도가 필요합니다.');
    return fromDecimal(itemVersion.densityGPerMl, 'quantity', { positive: true });
  };
  const mass = () => {
    if (itemVersion.gramsPerEach == null) throw new CostingError('UNIT_CONVERSION_MISSING', '개당 중량 근거가 필요합니다.');
    return fromDecimal(itemVersion.gramsPerEach, 'quantity', { positive: true });
  };
  if (unit === 'mL' && baseUnit === 'g') return multiply(value, density());
  if (unit === 'g' && baseUnit === 'mL') return divide(value, density());
  if (unit === 'ea' && baseUnit === 'g') return multiply(value, mass());
  if (unit === 'g' && baseUnit === 'ea') return divide(value, mass());
  if (unit === 'ea' && baseUnit === 'mL') return divide(multiply(value, mass()), density());
  if (unit === 'mL' && baseUnit === 'ea') return divide(multiply(value, density()), mass());
  throw new CostingError('UNIT_CONVERSION_MISSING', '이 단위 조합의 환산 근거가 없습니다.');
}

export function toBaseQuantity(quantity, unit, baseUnit, itemVersion = {}) {
  return serializeFraction(conversion(fromDecimal(quantity), unit, baseUnit, itemVersion));
}

export function packBaseQuantity({ packCount, contentQuantity, contentUnit, unitsPerOuter = '1', baseUnit, itemVersion }) {
  const contents = multiply(fromDecimal(contentQuantity, 'quantity', { positive: true }),
    multiply(fromDecimal(packCount, 'quantity', { positive: true }), fromDecimal(unitsPerOuter, 'quantity', { positive: true })));
  return serializeFraction(conversion(contents, contentUnit, baseUnit, itemVersion));
}

export function requiredApFraction({ quantity, unit, baseUnit, quantityBasis, edibleYield, itemVersion }) {
  let value = conversion(fromDecimal(quantity, 'quantity', { positive: true }), unit, baseUnit, itemVersion);
  if (!['AP','EP'].includes(quantityBasis)) throw new CostingError('QUANTITY_BASIS_INVALID', 'AP/EP 수량 기준이 필요합니다.');
  if (quantityBasis === 'EP') {
    if (edibleYield == null) throw new CostingError('YIELD_MISSING', '손질 수율을 확인해 주세요.');
    const yieldRatio = fromDecimal(edibleYield, 'ratio', { positive: true });
    if (yieldRatio.n > yieldRatio.d) throw new CostingError('YIELD_INVALID', '손질 수율은 0 초과 1 이하여야 합니다.');
    value = divide(value, yieldRatio);
  }
  return value;
}

export function unitPriceAp(pricedCostAmount, pricedBaseQuantity) {
  if (pricedCostAmount == null || pricedBaseQuantity == null) return null;
  return serializeFraction(divide(fromDecimal(pricedCostAmount, 'amount', { nonnegative: true }),
    fromDecimal(pricedBaseQuantity, 'quantity', { positive: true })), 'unitCost', { rounding: 'half_up' });
}

export function quoteIngredient(input) {
  try {
    if (!input || typeof input !== 'object' || Array.isArray(input)) throw new CostingError('INVALID_INPUT', '원가 입력 형식을 확인해 주세요.');
    const required = requiredApFraction(input);
    if (input.unitCostAp == null) return { status: 'incomplete', cost: null, displayKrw: null, issues: ['PRICE_MISSING'] };
    const cost = multiply(required, fromDecimal(input.unitCostAp, 'unitCost', { nonnegative: true }));
    return { status: 'complete', cost: serializeFraction(cost, 'calculation', { rounding: 'half_up' }), displayKrw: displayKrw(cost), issues: [] };
  } catch (error) {
    if (!(error instanceof CostingError)) throw error;
    return { status: 'blocked', cost: null, displayKrw: null, issues: [error.code] };
  }
}

// For a stock posting, require an exactly representable AP quantity; a costing
// quote retains the fraction instead and never rounds every leaf prematurely.
export function requiredApQuantity(input) { return serializeFraction(requiredApFraction(input)); }

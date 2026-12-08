import { CostingError, add, divide, divideHalfUp, displayKrw, formatDecimal, fraction, fromDecimal, multiply, serializeFraction } from './decimal.js';
import { requiredApFraction } from './unitCost.js';

const missing = value => value == null || value === '';
const output = value => serializeFraction(value, 'calculation', { rounding: 'half_up' });

/** A manual estimate only. No database, stored price lookup, or stock posting. */
export function quoteManualMenu({ lines, portions = '1', sellingPrice = '', taxBasis = 'unknown' } = {}) {
  if (!Array.isArray(lines) || !lines.length || lines.length > 100) throw new CostingError('QUOTE_LINES_INVALID', '재료는 1~100개로 입력해 주세요.');
  let total = fraction(0n);
  const results = lines.map((line, index) => {
    const id = typeof line?.id === 'string' ? line.id : String(index);
    const name = typeof line?.name === 'string' ? line.name.trim() : '';
    const issues = [];
    if (!name || name.length > 120) issues.push('NAME_REQUIRED');
    for (const field of ['purchaseAmount','purchaseQuantity','quantity']) if (missing(line?.[field])) issues.push(field + '_REQUIRED');
    if (line?.quantityBasis === 'EP' && missing(line?.yieldPercent)) issues.push('YIELD_MISSING');
    if (issues.length) return { id, name, status: 'incomplete', cost: null, displayKrw: null, issues };
    try {
      let edibleYield;
      if (line.quantityBasis === 'EP') {
        const percent = fromDecimal(line.yieldPercent, 'quantity', { positive: true });
        edibleYield = serializeFraction(divide(percent, fraction(100n)), 'ratio');
      }
      const itemVersion = { densityGPerMl: line.densityGPerMl || null, gramsPerEach: line.gramsPerEach || null };
      const purchased = requiredApFraction({ quantity: line.purchaseQuantity, unit: line.purchaseUnit, baseUnit: line.baseUnit, quantityBasis: 'AP', itemVersion });
      const used = requiredApFraction({ quantity: line.quantity, unit: line.unit, baseUnit: line.baseUnit, quantityBasis: line.quantityBasis, edibleYield, itemVersion });
      const cost = multiply(divide(fromDecimal(line.purchaseAmount, 'amount', { nonnegative: true }), purchased), used);
      total = add(total, cost);
      return { id, name, status: 'complete', cost: output(cost), displayKrw: displayKrw(cost), requiredAp: output(used), baseUnit: line.baseUnit, issues: [] };
    } catch (error) {
      if (!(error instanceof CostingError)) throw error;
      return { id, name, status: 'blocked', cost: null, displayKrw: null, issues: [error.code] };
    }
  });
  const complete = results.every(line => line.status === 'complete');
  let portionCost = null; let portionIssue = null;
  try { portionCost = divide(total, fromDecimal(portions, 'quantity', { positive: true })); }
  catch (error) { if (!(error instanceof CostingError)) throw error; portionIssue = error.code; }
  let price = null; let priceIssue = null;
  if (!missing(sellingPrice)) {
    try { price = fromDecimal(sellingPrice, 'amount', { nonnegative: true }); }
    catch (error) { if (!(error instanceof CostingError)) throw error; priceIssue = error.code; }
  }
  const canShow = complete && portionCost !== null;
  const rate = canShow && price && price.n > 0n && ['net','gross'].includes(taxBasis)
    ? formatDecimal(divideHalfUp(portionCost.n * price.d * 10000n, portionCost.d * price.n), 2) : null;
  return {
    status: results.some(line => line.status === 'blocked') || portionIssue || priceIssue ? 'blocked' : canShow ? 'complete' : 'incomplete',
    lines: results, completedLines: results.filter(line => line.status === 'complete').length, totalLines: lines.length,
    batchCost: complete ? output(total) : null, batchDisplayKrw: complete ? displayKrw(total) : null,
    portionCost: canShow ? output(portionCost) : null, portionDisplayKrw: canShow ? displayKrw(portionCost) : null,
    costRatePercent: rate, portionIssue, priceIssue,
    rateIssue: priceIssue ? 'SELLING_PRICE_INVALID' : !price ? 'SELLING_PRICE_MISSING' : price.n === 0n ? 'FREE_MENU' : !['net','gross'].includes(taxBasis) ? 'TAX_BASIS_UNKNOWN' : null,
    estimateOnly: true, writesStock: false,
  };
}

import { fromDecimal, normalizeDecimal, serializeFraction, divide, fraction } from '../../../shared/costing/decimal.js';

// Presentation-only adapter. Keep the domain/API decimal contract strict.
export function normalizeManualMoneyInput(value) {
  if (typeof value !== 'string' || value.length > 64) return value;
  const text = value.trim();
  // Never strip arbitrary punctuation or use Number: malformed grouping must fail.
  return /^-?[1-9]\d{0,2}(?:,\d{3})+(?:\.\d+)?$/.test(text) ? text.replace(/,/g, '') : value;
}

// Per-field errors use the same decimal primitives as the calculator. Missing
// values remain incomplete; a supplied invalid value is linked to its control.
export function manualLineFieldIssues(line) {
  const issues={};
  for (const [field,type,options] of [
    ['purchaseAmount','amount',{ nonnegative:true }],['purchaseQuantity','quantity',{ positive:true }],
    ['quantity','quantity',{ positive:true }],['densityGPerMl','quantity',{ positive:true }],['gramsPerEach','quantity',{ positive:true }],
  ]) {
    if (line[field]==null || line[field]==='') continue;
    try { normalizeDecimal(field==='purchaseAmount'?normalizeManualMoneyInput(line[field]):line[field],type,options); }
    catch(error) { issues[field]=error.code || 'DECIMAL_INVALID'; }
  }
  if (line.quantityBasis==='EP' && line.yieldPercent!=null && line.yieldPercent!=='') {
    try { const percent=fromDecimal(line.yieldPercent,'quantity',{ positive:true });if(percent.n>100n*percent.d)issues.yieldPercent='YIELD_INVALID';else serializeFraction(divide(percent,fraction(100n)),'ratio'); }
    catch(error) { issues.yieldPercent=error.code || 'DECIMAL_INVALID'; }
  }
  return issues;
}

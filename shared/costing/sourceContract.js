import { CostingError, normalizeDecimal } from './decimal.js';
import { normalizeUnit } from './unitCost.js';

export const SOURCE_CONTRACT_VERSION = 'timefit.procurement.v1';
export const SOURCE_KINDS = Object.freeze(['receipt','delivery_note','invoice','supplier_order','supplier_delivery','csv','manual']);
export const QUANTITY_ROLES = Object.freeze(['ordered','shipped','invoiced','received','unknown']);

function text(value, max, required = false) {
  if (value == null || (typeof value === 'string' && !value.trim())) {
    if (required) throw new CostingError('SOURCE_IDENTITY_MISSING', '원천 식별자를 확인해 주세요.');
    return null;
  }
  if (typeof value !== 'string' || value.length > max || !value.trim()) throw new CostingError('SOURCE_TEXT_INVALID', '원문 필드의 형식과 길이를 확인해 주세요.');
  return value.trim();
}

function candidateDecimal(value, type, field, issues, { positive = false } = {}) {
  if (value == null || value === '') return null;
  // Safe whole numbers from a documented adapter are losslessly stringified.
  // Decimal JS numbers are NOT accepted as a trustworthy financial quantity.
  if (typeof value === 'number' && Number.isSafeInteger(value)) value = String(value);
  try { return normalizeDecimal(value, type, { nonnegative: true, positive }); }
  catch { issues.push(field + '_INVALID'); return null; }
}

export function normalizeProcurementSource(input) {
  if (!input || typeof input !== 'object' || Array.isArray(input) || !SOURCE_KINDS.includes(input.sourceKind)) {
    throw new CostingError('SOURCE_INVALID', '매입 원천 유형을 확인해 주세요.');
  }
  if (!Array.isArray(input.lines) || input.lines.length > 200) throw new CostingError('SOURCE_LINES_INVALID', '원천 품목은 200행 이내로 제공해 주세요.');
  const seen = new Set();
  const lines = input.lines.map(line => {
    if (!line || typeof line !== 'object' || Array.isArray(line)) throw new CostingError('SOURCE_LINE_INVALID', '원천 품목 형식을 확인해 주세요.');
    const lineKey = text(line.lineKey, 128, true);
    if (seen.has(lineKey)) throw new CostingError('SOURCE_LINE_DUPLICATE', '원천 행 식별자가 중복되었습니다.');
    seen.add(lineKey);
    const issues = []; const unitRaw = text(line.unitRaw, 40); const unit = normalizeUnit(unitRaw);
    const quantityRole = QUANTITY_ROLES.includes(line.quantityRole) ? line.quantityRole : 'unknown';
    const quantity = candidateDecimal(line.quantity, 'quantity', 'QUANTITY', issues, { positive: true });
    const unitPrice = candidateDecimal(line.unitPrice, 'unitCost', 'UNIT_PRICE', issues);
    const netGoodsAmount = candidateDecimal(line.netGoodsAmount, 'amount', 'NET_GOODS_AMOUNT', issues);
    const lineAmount = candidateDecimal(line.lineAmount, 'amount', 'LINE_AMOUNT', issues);
    const lineAmountBasis = ['net','gross','unknown'].includes(line.lineAmountBasis) ? line.lineAmountBasis : 'unknown';
    const vatAmount = candidateDecimal(line.vatAmount, 'amount', 'VAT_AMOUNT', issues);
    const discountAmount = candidateDecimal(line.discountAmount, 'amount', 'DISCOUNT_AMOUNT', issues);
    const freightAmount = candidateDecimal(line.freightAmount, 'amount', 'FREIGHT_AMOUNT', issues);
    const taxType = ['taxable','tax_free','unknown'].includes(line.taxType) ? line.taxType : 'unknown';
    if (quantity == null) issues.push('QUANTITY_MISSING');
    if (!unit) issues.push('UNIT_UNCONFIRMED');
    if (quantityRole === 'unknown') issues.push('QUANTITY_ROLE_UNKNOWN');
    if (unitPrice == null && netGoodsAmount == null && lineAmount == null) issues.push('PRICE_MISSING');
    if (lineAmount != null && lineAmountBasis === 'unknown') issues.push('LINE_AMOUNT_BASIS_UNKNOWN');
    if (taxType === 'unknown') issues.push('TAX_UNKNOWN');
    if (discountAmount == null) issues.push('DISCOUNT_UNKNOWN');
    const confidence = typeof line.confidence === 'number' && Number.isFinite(line.confidence) && line.confidence >= 0 && line.confidence <= 1 ? line.confidence : null;
    return Object.freeze({
      lineKey, rawText: text(line.rawText, 10000), itemNameRaw: text(line.itemNameRaw, 500),
      externalSku: text(line.externalSku, 128), unitRaw, unit, quantityRole, quantity,
      unitPrice, netGoodsAmount, lineAmount, lineAmountBasis, vatAmount, discountAmount, freightAmount, taxType, confidence,
      quantityRaw: text(line.quantityRaw, 100),
      packSpecRaw: text(line.packSpecRaw, 500),
      reviewCodes: Object.freeze([...new Set(issues)]),
    });
  });
  const currency = typeof input.currency === 'string' && /^[A-Z]{3}$/.test(input.currency) ? input.currency : null;
  const headerIssues = [];
  const header = Object.freeze({
    totalAmount: candidateDecimal(input.totalAmount, 'amount', 'TOTAL_AMOUNT', headerIssues),
    supplyAmount: candidateDecimal(input.supplyAmount, 'amount', 'SUPPLY_AMOUNT', headerIssues),
    vatAmount: candidateDecimal(input.vatAmount, 'amount', 'VAT_AMOUNT', headerIssues),
    discountAmount: candidateDecimal(input.discountAmount, 'amount', 'DISCOUNT_AMOUNT', headerIssues),
    freightAmount: candidateDecimal(input.freightAmount, 'amount', 'FREIGHT_AMOUNT', headerIssues),
    reviewCodes: Object.freeze(headerIssues),
  });
  return Object.freeze({
    contractVersion: SOURCE_CONTRACT_VERSION, sourceKind: input.sourceKind,
    provider: text(input.provider, 80, true), accountScope: text(input.accountScope, 128, true),
    externalKey: text(input.externalKey, 200, true), externalRevision: text(input.externalRevision, 128, true),
    currency, currencyConfirmed: currency != null, header,
    documentId: text(input.documentId, 128), extractionId: text(input.extractionId, 128),
    rawPayloadRef: text(input.rawPayloadRef, 1000),
    status: 'candidate', postsStock: false, confirmsPrice: false,
    lines: Object.freeze(lines),
  });
}

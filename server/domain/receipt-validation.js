import { MAX_SINGLE_EXPENSE_AMOUNT } from './expense-amount-validation.js';

const amount = value => value === null || value === undefined || value === '' ? null : Number.isFinite(Number(value)) ? Math.round(Number(value)) : null;
const TOTAL_FIELDS = new Set(['totalAmount', 'supplyAmount', 'vatAmount', 'amount', 'quantity', 'unitPrice']);
const AMOUNT_ISSUES = new Set(['total_missing', 'total_amount_outlier', 'tax_total_mismatch', 'line_item_total_mismatch', 'line_item_tax_mismatch', 'line_item_arithmetic_mismatch', 'line_item_incomplete']);

export function receiptValidation(extracted = {}) {
  const issues = [];
  const totalAmount = amount(extracted.totalAmount);
  const supplyAmount = amount(extracted.supplyAmount);
  const vatAmount = amount(extracted.vatAmount);
  const taxFreeAmount = amount(extracted.taxFreeAmount) || 0;
  const adjustment = amount(extracted.totalAdjustmentAmount) || 0;
  const lineItemTotal = (extracted.lineItems || []).reduce((sum, item) => sum + (amount(item.lineAmount) || 0), 0);
  if (extracted.documentType === 'invoice' && !extracted.lineItems?.length) issues.push({code:'invoice_items_missing',field:'lineItems',severity:'required'});
  if (Number.isInteger(extracted.printedItemCount) && extracted.printedItemCount !== (extracted.lineItems?.length || 0)) {
    issues.push({ code: 'line_item_count_mismatch', field: 'lineItems', severity: 'required', expected: extracted.printedItemCount, actual: extracted.lineItems?.length || 0 });
  }
  for (const issue of extracted.fieldIssues || []) {
    const documentIssue = ['missing_page', 'multiple_documents'].includes(issue.reason);
    issues.push({ ...issue, sourceField: issue.field, field: documentIssue ? 'document' : issue.lineNumber ? 'lineItems' : issue.field,
      code: 'receipt_field_confirmation', severity: documentIssue ? 'required' : 'review' });
  }

  if (!extracted.merchantName) issues.push({ code: 'merchant_missing', field: 'merchantName', severity: 'required' });
  if (!/^20\d{2}-\d{2}-\d{2}$/.test(extracted.transactionDate || '')) issues.push({ code: 'date_missing', field: 'transactionDate', severity: 'required' });
  if (totalAmount === null || totalAmount <= 0) issues.push({ code: 'total_missing', field: 'totalAmount', severity: 'required' });
  if (totalAmount !== null && totalAmount > MAX_SINGLE_EXPENSE_AMOUNT) issues.push({ code: 'total_amount_outlier', field: 'totalAmount', severity: 'required', maximum: MAX_SINGLE_EXPENSE_AMOUNT });
  if (totalAmount !== null && supplyAmount !== null && vatAmount !== null) {
    const expected = supplyAmount + vatAmount + taxFreeAmount;
    if (expected !== totalAmount && expected + adjustment !== totalAmount) {
      issues.push({ code: 'tax_total_mismatch', field: 'totalAmount', severity: 'review', expected: expected + adjustment, actual: totalAmount });
    }
  }
  const lineItemDifference = totalAmount === null || lineItemTotal === 0 ? null : totalAmount - (lineItemTotal + adjustment);
  if (lineItemTotal > 0 && lineItemDifference !== 0) issues.push({ code: 'line_item_total_mismatch', field: 'lineItems', severity: 'review', difference: lineItemDifference });
  for (const [index, item] of (extracted.lineItems || []).entries()) {
    const quantity = item.quantity == null ? NaN : Number(item.quantity);
    const unitPrice = amount(item.unitPrice);
    const lineAmount = amount(item.lineAmount);
    const lineSupply = amount(item.supplyAmount);
    const lineVat = amount(item.vatAmount);
    const lineNumber = item.lineNumber || index + 1;
    if (extracted.extractionProvider?.startsWith('timefit_ax_') && !item.itemNameRaw) {
      issues.push({ code: 'line_item_name_missing', field: 'lineItems', sourceField: 'name', severity: 'required', lineNumber });
    }
    if (lineAmount === null || (Number.isFinite(quantity) !== (unitPrice !== null)) || (extracted.documentType === 'invoice' && (!Number.isFinite(quantity) || unitPrice === null))) issues.push({code:'line_item_incomplete',field:'lineItems',severity:'required',lineNumber});
    if (lineAmount === null) continue;

    const knownAmounts = (lineSupply ?? 0) + (lineVat ?? 0);
    if (knownAmounts > lineAmount || (lineSupply !== null && lineVat !== null && knownAmounts !== lineAmount)) {
      issues.push({ code: 'line_item_tax_mismatch', field: 'lineItems', severity: 'review', lineNumber, expected: knownAmounts, actual: lineAmount });
    }

    if (Number.isFinite(quantity) && unitPrice !== null) {
      const unitTotal = quantity * unitPrice;
      const pretaxAmount = lineSupply ?? lineAmount - (lineVat ?? 0);
      const matchesTaxInclusivePrice = lineVat !== null && Math.abs(unitTotal - lineAmount) < 1;
      if (Math.abs(unitTotal - pretaxAmount) >= 1 && !matchesTaxInclusivePrice) {
        issues.push({ code: 'line_item_arithmetic_mismatch', field: 'lineItems', severity: 'review', lineNumber, expected: Math.round(unitTotal), actual: pretaxAmount });
      }
    }
  }
  for (const [field, confidence] of Object.entries(extracted.fieldConfidence || {})) {
    if (Number(confidence) < 0.7) issues.push({ code: 'low_confidence', field, severity: 'review', confidence: Number(confidence) || 0 });
  }
  const amountNeedsReview = issues.some(issue => AMOUNT_ISSUES.has(issue.code) || (issue.sourceField && TOTAL_FIELDS.has(issue.sourceField)));
  const hasAmountCheck = totalAmount !== null && (lineItemTotal > 0 || (supplyAmount !== null && vatAmount !== null));
  return {
    validForManagerReview: !issues.some(issue => issue.severity === 'required' || issue.field === 'lineItems'),
    requiresSubmitterReview: issues.some(issue => issue.severity === 'required' || ['merchantName','recipientName','transactionDate','supplyAmount','vatAmount','totalAmount','lineItems'].includes(issue.field)),
    lineItemTotal,
    lineItemDifference,
    amountStatus: amountNeedsReview ? 'review' : hasAmountCheck ? 'matched' : 'unavailable',
    issues,
  };
}

export function receiptPriority({ reviewStatus, processingStatus, createdAt, totalAmount, validationResult = {} }, now = Date.now()) {
  const ageDays = Math.max(0, Math.floor((now - new Date(createdAt).getTime()) / 86400000));
  let score = 0;
  if (processingStatus === 'failed') score += 1000;
  if (reviewStatus === 'change_requested') score += 900;
  if ((validationResult.issues || []).some(issue => issue.severity === 'required')) score += 700;
  score += Math.min(ageDays, 30) * 20;
  score += Math.min(Math.round((Number(totalAmount) || 0) / 100000), 100);
  return { score, ageDays };
}

export function canTransitionReceiptReview(from, to) {
  const allowed = {
    draft: ['submitted','withdrawn'],
    submitted: ['submitter_review','manager_review','withdrawn'],
    submitter_review: ['resubmitted','withdrawn'],
    manager_review: ['change_requested','approved','rejected'],
    change_requested: ['resubmitted','withdrawn'],
    resubmitted: ['submitter_review','manager_review'],
    approved: [], rejected: [], withdrawn: [],
  };
  return Boolean(allowed[from]?.includes(to));
}

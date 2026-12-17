import { normalizeReceiptItemName } from '../api/_receipt-llm.js';

const text = value => typeof value === 'string' ? value.trim() || null : null;
const number = value => value == null || (typeof value === 'string' && !value.trim()) ? null
  : typeof value === 'number' || typeof value === 'string' ? Number(value) : NaN;
const nonnegative = value => Number.isFinite(value) && value >= 0;

const headerReaders = {
  merchantName: text, recipientName: text, transactionDate: text,
  totalAmount: number, supplyAmount: number, vatAmount: number,
};
const lineReaders = { itemNameRaw: text, quantity: number, unit: text, unitPrice: number, supplyAmount: number, vatAmount: number, lineAmount: number };

function changedFields(current, patch, readers) {
  const changed = {};
  for (const [key, read] of Object.entries(readers)) {
    if (!Object.hasOwn(patch, key)) continue;
    const value = read(patch[key]);
    if (typeof value === 'number' && (!nonnegative(value) || (key !== 'quantity' && !Number.isSafeInteger(value)))) {
      throw Object.assign(new Error('수량과 금액을 확인해 주세요.'), { status: 400 });
    }
    if (value !== (current[key] ?? null)) changed[key] = value;
  }
  return changed;
}

function applyConfirmation(extracted, confirmation) {
  const lines = extracted.lineItems || [];
  const matchingCount = lines.length === confirmation.lineCount;
  const lineChanges = new Map((matchingCount ? confirmation.lines : []).map(change => [change.lineNumber, change.values]));
  const fieldIssues = (extracted.fieldIssues || []).filter(issue => {
    const key = issue.field === 'name' ? 'itemNameRaw' : issue.field === 'amount' ? 'lineAmount' : issue.field;
    return issue.lineNumber ? !Object.hasOwn(lineChanges.get(issue.lineNumber) || {}, key) : !Object.hasOwn(confirmation.header, key);
  });
  if (!matchingCount && confirmation.lines.length) fieldIssues.push({ field: 'lineItems', reason: 'ambiguous', pageNumber: 1, region: 'items', lineNumber: null });
  return {
    ...extracted,
    ...confirmation.header,
    fieldIssues,
    fieldConfidence: { ...extracted.fieldConfidence, ...Object.fromEntries(Object.keys(confirmation.header).map(key => [key, 1])) },
    manualConfirmation: confirmation,
    lineItems: lines.map(line => {
      const values = lineChanges.get(line.lineNumber);
      if (!values) return line;
      const next = { ...line, ...values };
      if (Object.hasOwn(values, 'itemNameRaw')) {
        next.itemNameNormalized = normalizeReceiptItemName(next.itemNameRaw);
      }
      return next;
    }),
  };
}

export function restoreReceiptConfirmation(extracted, previous) {
  const confirmation = previous?.manualConfirmation;
  return confirmation?.sourceHash && confirmation.sourceHash === extracted.imageContentSha256
    ? applyConfirmation(extracted, confirmation) : extracted;
}

export function confirmReceiptFields(current, input = {}) {
  const lines = current.lineItems || [];
  const previous = current.manualConfirmation;
  const sameImage = previous && previous.sourceHash === current.imageContentSha256;
  const header = { ...(sameImage ? previous.header : {}), ...changedFields(current, input, headerReaders) };
  const lineChanges = new Map((sameImage && previous.lineCount === lines.length ? previous.lines : []).map(change => [change.lineNumber, change.values]));
  for (const patch of (Array.isArray(input.lineItems) ? input.lineItems : []).slice(0, 200)) {
    const line = lines.find(item => item.lineNumber === patch?.lineNumber);
    if (!line) continue;
    const values = changedFields(line, patch, lineReaders);
    if (Object.keys(values).length) lineChanges.set(line.lineNumber, { ...lineChanges.get(line.lineNumber), ...values });
  }
  return applyConfirmation(current, {
    sourceHash: current.imageContentSha256,
    lineCount: lines.length,
    header,
    lines: [...lineChanges].map(([lineNumber, values]) => ({ lineNumber, values })),
  });
}

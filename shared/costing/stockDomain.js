// Quantity primitives and a reference stock transition model.
// The preview uses this in memory. Production posting still requires the
// authenticated, atomic PostgreSQL command service described in docs/159.
const SCALE = 100000000n;
const DECIMAL = /^(-?)(\d{1,12})(?:\.(\d{1,8}))?$/;

export class StockError extends Error {
  constructor(code, message) { super(message); this.name = 'StockError'; this.code = code; }
}

export function quantityToInteger(value) {
  const match = DECIMAL.exec(String(value ?? '').trim());
  if (!match) throw new StockError('QUANTITY_INVALID', '수량은 소수점 8자리 이내의 숫자로 입력해 주세요.');
  const result = BigInt(match[2]) * SCALE + BigInt((match[3] || '').padEnd(8, '0'));
  return match[1] ? -result : result;
}

export function integerToQuantity(value) {
  const negative = value < 0n; const absolute = negative ? -value : value;
  const decimal = (absolute % SCALE).toString().padStart(8, '0').replace(/0+$/, '');
  return (negative ? '-' : '') + (absolute / SCALE).toString() + (decimal ? '.' + decimal : '');
}

export const addQuantities = (...values) => integerToQuantity(values.reduce((sum, value) => sum + quantityToInteger(value), 0n));
export const subtractQuantities = (left, right) => integerToQuantity(quantityToInteger(left) - quantityToInteger(right));
export const multiplyQuantities = (left, right) => integerToQuantity(quantityToInteger(left) * quantityToInteger(right) / SCALE);

export function toBaseQuantity(value, inputUnit, baseUnit) {
  const factors = { 'g:g': 1n, 'kg:g': 1000n, 'mL:mL': 1n, 'L:mL': 1000n, 'ea:ea': 1n };
  const factor = factors[inputUnit + ':' + baseUnit];
  if (!factor) throw new StockError('UNIT_MISMATCH', '중량·부피·개수 사이의 임의 환산은 할 수 없습니다.');
  return integerToQuantity(quantityToInteger(value) * factor);
}

export function deriveStock(item) {
  if (item.bookQuantity == null) return { ...item, usableQuantity: null, low: false, review: true, status: 'opening_missing' };
  const book = quantityToInteger(item.bookQuantity);
  // unavailableQuantity is the union of held/expired buckets, never their
  // potentially overlapping sum. The backend must supply that union.
  const usable = book - quantityToInteger(item.unavailableQuantity || '0');
  const review = book < 0n || usable < 0n || (item.qualityFlags || []).length > 0;
  return { ...item, usableQuantity: integerToQuantity(usable), low: usable < quantityToInteger(item.minimumQuantity), review, status: review ? 'review' : usable < quantityToInteger(item.minimumQuantity) ? 'low' : 'estimated' };
}

export function summarizeStock(items) {
  const rows = items.map(deriveStock);
  const value = rows.filter(item => item.bookQuantity != null && item.unitCost != null).reduce((total, item) => total + quantityToInteger(multiplyQuantities(item.bookQuantity, item.unitCost)), 0n);
  return { items: rows.length, low: rows.filter(item => item.low).length, review: rows.filter(item => item.review).length, estimatedValue: integerToQuantity(value), omittedValueItems: rows.filter(item => item.bookQuantity == null || item.unitCost == null).length };
}

function stable(value) {
  if (Array.isArray(value)) return value.map(stable);
  if (value && typeof value === 'object') return Object.fromEntries(Object.keys(value).sort().map(key => [key, stable(value[key])]));
  return value;
}

function positive(value) {
  const amount = quantityToInteger(value);
  if (amount <= 0n) throw new StockError('QUANTITY_POSITIVE_REQUIRED', '수량은 0보다 커야 합니다.');
  return amount;
}

function findItem(state, id) {
  const item = state.items.find(row => row.id === id);
  if (!item) throw new StockError('ITEM_NOT_FOUND', '재료를 찾을 수 없습니다.');
  return item;
}

function assertAvailable(item, amount) {
  const row = deriveStock(item);
  if (row.usableQuantity == null) throw new StockError('OPENING_REQUIRED', '먼저 기초 재고를 실사해 주세요.');
  if (quantityToInteger(row.usableQuantity) < amount) throw new StockError('STOCK_INSUFFICIENT', item.name + '의 사용 가능량이 부족합니다.');
}

/**
 * A pure reference transition, with all writes committed to one new object.
 * Supported design-preview commands: receive, produce, waste, count.
 * It does not claim to replace database locks, RLS, source watermarks or lots.
 */
export function applyStockCommand(state, command) {
  if (!command.idempotencyKey) throw new StockError('IDEMPOTENCY_REQUIRED', '요청 식별자가 필요합니다.');
  const signature = JSON.stringify(stable(command));
  const previous = state.operations.find(operation => operation.key === command.idempotencyKey);
  if (previous) {
    if (previous.signature !== signature) throw new StockError('IDEMPOTENCY_CONFLICT', '같은 요청에 다른 입력이 있습니다.');
    return { state, operation: previous, duplicate: true };
  }
  const next = JSON.parse(JSON.stringify(state));
  const lines = []; let label = ''; const version = state.version + 1;
  const postedAt = new Date(Date.parse(state.demoTime) + version * 60000).toISOString();
  const change = (item, amount, note) => {
    if (item.bookQuantity != null) item.bookQuantity = integerToQuantity(quantityToInteger(item.bookQuantity) + amount);
    else item.knownMovementQuantity = addQuantities(item.knownMovementQuantity || '0', integerToQuantity(amount));
    lines.push({ itemId: item.id, quantity: integerToQuantity(amount), note });
  };

  if (command.kind === 'receive') {
    const receipt = next.receipts.find(row => row.id === command.receiptId);
    if (!receipt) throw new StockError('RECEIPT_NOT_FOUND', '입고 자료를 찾을 수 없습니다.');
    if (receipt.status === 'received') throw new StockError('RECEIPT_ALREADY_APPLIED', '이미 재고에 반영된 입고입니다.');
    const amount = positive(command.quantity);
    if (amount > quantityToInteger(receipt.expectedQuantity)) throw new StockError('RECEIPT_QUANTITY_EXCEEDED', '시안에서는 예정 수량 이내로 수령량을 입력해 주세요.');
    const item = findItem(next, receipt.itemId);
    change(item, amount, '실제 수령 확인');
    receipt.receivedQuantity = integerToQuantity(amount); receipt.status = 'received';
    receipt.remainderQuantity = subtractQuantities(receipt.expectedQuantity, receipt.receivedQuantity);
    label = item.name + ' 입고';
  } else if (command.kind === 'produce') {
    const recipe = next.prepRecipes.find(row => row.id === command.recipeId);
    if (!recipe || recipe.mode !== 'stocked') throw new StockError('PRODUCTION_MODE_INVALID', '재고형 프렙만 생산할 수 있습니다.');
    const output = positive(command.outputQuantity);
    const batchOutput = positive(recipe.outputQuantity);
    const totals = new Map();
    recipe.inputs.forEach(input => {
      if (input.itemId === recipe.outputItemId) throw new StockError('RECIPE_CYCLE', '완성 프렙을 자기 자신의 투입 재료로 사용할 수 없습니다.');
      const numerator = positive(input.quantity) * output;
      if (numerator % batchOutput) throw new StockError('PRECISION_EXCEEDED', '계량 가능한 완성량을 입력해 주세요.');
      const amount = numerator / batchOutput;
      totals.set(input.itemId, (totals.get(input.itemId) || 0n) + amount);
    });
    const consumptions = [...totals].map(([itemId, amount]) => {
      const item = findItem(next, itemId); assertAvailable(item, amount);
      return { item, amount };
    });
    const outputItem = findItem(next, recipe.outputItemId);
    if (outputItem.bookQuantity == null) throw new StockError('OPENING_REQUIRED', '프렙의 기초 재고를 먼저 확인해 주세요.');
    consumptions.forEach(({ item, amount }) => change(item, -amount, '프렙 생산 투입'));
    change(outputItem, output, '프렙 실제 완성');
    label = recipe.name + ' 생산';
  } else if (command.kind === 'waste') {
    const item = findItem(next, command.itemId); const amount = positive(command.quantity);
    if (command.condition === 'unavailable') {
      if (quantityToInteger(item.unavailableQuantity || '0') < amount) throw new StockError('UNAVAILABLE_QUANTITY_EXCEEDED', '사용 제외 수량을 확인해 주세요.');
      item.unavailableQuantity = subtractQuantities(item.unavailableQuantity || '0', command.quantity);
    } else assertAvailable(item, amount);
    if (!String(command.reason || '').trim()) throw new StockError('REASON_REQUIRED', '폐기 사유를 입력해 주세요.');
    change(item, -amount, command.reason.trim()); label = item.name + ' 폐기';
  } else if (command.kind === 'count') {
    const item = findItem(next, command.itemId); const actual = quantityToInteger(command.physicalQuantity);
    if (actual < 0n) throw new StockError('COUNT_NEGATIVE', '실측 수량은 음수일 수 없습니다.');
    if (actual < quantityToInteger(item.unavailableQuantity || '0')) throw new StockError('COUNT_CONDITION_REVIEW', '실사 수량과 사용 제외 수량을 함께 확인해 주세요.');
    if (command.expectedAtCount == null) {
      if (item.bookQuantity != null) throw new StockError('COUNT_BASELINE_REQUIRED', '실사 기준 수량을 확인해 주세요.');
      const openingAdjustment = actual - quantityToInteger(item.knownMovementQuantity || '0');
      item.bookQuantity = integerToQuantity(actual);
      lines.push({ itemId: item.id, quantity: integerToQuantity(openingAdjustment), note: '기초 실사 · 이전 미확인 변동 포함' });
    } else {
      if (item.bookQuantity == null) throw new StockError('OPENING_REQUIRED', '기초 실사가 필요합니다.');
      const delta = actual - quantityToInteger(command.expectedAtCount);
      const projected = quantityToInteger(item.bookQuantity) + delta;
      if (projected < quantityToInteger(item.unavailableQuantity || '0')) throw new StockError('COUNT_CONDITION_REVIEW', '실사 수량과 사용 제외 수량을 함께 확인해 주세요.');
      change(item, delta, '실사 차이 조정');
    }
    item.lastCountQuantity = integerToQuantity(actual); item.lastCountAt = command.countedAt || postedAt;
    item.qualityFlags = (item.qualityFlags || []).filter(flag => flag !== 'opening_missing' && flag !== 'count_due');
    label = item.name + ' 실사';
  } else throw new StockError('COMMAND_UNSUPPORTED', '지원하지 않는 재고 작업입니다.');

  const operation = { id: 'demo-operation-' + version, key: command.idempotencyKey, signature, kind: command.kind, label, postedAt, lines };
  next.version = version; next.operations.unshift(operation);
  return { state: next, operation, duplicate: false };
}

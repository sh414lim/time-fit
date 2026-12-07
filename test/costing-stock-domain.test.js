import test from 'node:test';
import assert from 'node:assert/strict';
import { addQuantities, toBaseQuantity, deriveStock, summarizeStock, applyStockCommand } from '../shared/costing/stockDomain.js';
import { createDemoState } from '../src/features/costing/preview/demoData.js';

test('decimal quantities are exact and incompatible units are rejected', () => {
  assert.equal(addQuantities('0.1', '0.2'), '0.3');
  assert.equal(addQuantities('0.00000001', '0.00000002'), '0.00000003');
  assert.equal(toBaseQuantity('1.25', 'kg', 'g'), '1250');
  assert.throws(() => toBaseQuantity('1', 'mL', 'g'), { code: 'UNIT_MISMATCH' });
});

test('unconfirmed opening quantity remains distinct from confirmed zero', () => {
  assert.equal(deriveStock({ bookQuantity: null }).usableQuantity, null);
  const zero = deriveStock({ bookQuantity: '0', minimumQuantity: '1', qualityFlags: [] });
  assert.equal(zero.usableQuantity, '0'); assert.equal(zero.low, true);
});

test('summary omits unknown stock value instead of silently pricing it at zero', () => {
  const summary = summarizeStock(createDemoState().items);
  assert.equal(summary.items, 10); assert.equal(summary.low, 3);
  assert.equal(summary.review, 1); assert.equal(summary.omittedValueItems, 1);
  assert.equal(summary.estimatedValue, '325700');
});

test('confirmed receipt posts once and preserves a partial-delivery remainder', () => {
  const state = createDemoState();
  const command = { kind: 'receive', receiptId: 'delivery-a-1207-01', quantity: '4000', idempotencyKey: 'delivery-a:received:1' };
  const first = applyStockCommand(state, command);
  assert.equal(first.state.items.find(item => item.id === 'cheese').bookQuantity, '16500');
  assert.equal(first.state.receipts[0].remainderQuantity, '2000');
  assert.equal(applyStockCommand(first.state, command).duplicate, true);
  assert.throws(() => applyStockCommand(first.state, { ...command, quantity: '6000' }), { code: 'IDEMPOTENCY_CONFLICT' });
  assert.equal(state.items[0].bookQuantity, '12500');
});

test('receiving an uncounted item records the movement without inventing opening stock', () => {
  const result = applyStockCommand(createDemoState(), { kind: 'receive', receiptId: 'delivery-c-1207-03', quantity: '2000', idempotencyKey: 'cream-receive' });
  const cream = result.state.items.find(item => item.id === 'cream');
  assert.equal(cream.bookQuantity, null); assert.equal(cream.knownMovementQuantity, '2000');
  assert.equal(deriveStock(cream).status, 'opening_missing');
});

test('production consumes inputs and receives actual output in one transition', () => {
  const result = applyStockCommand(createDemoState(), { kind: 'produce', recipeId: 'tomato-sauce-v1', outputQuantity: '4000', idempotencyKey: 'batch-1' });
  const quantities = Object.fromEntries(result.state.items.map(item => [item.id, item.bookQuantity]));
  assert.equal(quantities.tomato, '3000'); assert.equal(quantities.oil, '1800'); assert.equal(quantities.sauce, '6500');
  assert.equal(result.operation.lines.length, 3);
});

test('a failed production leaves every source and output unchanged', () => {
  const state = createDemoState(); const before = JSON.stringify(state);
  assert.throws(() => applyStockCommand(state, { kind: 'produce', recipeId: 'tomato-sauce-v1', outputQuantity: '10000', idempotencyKey: 'too-large' }), { code: 'STOCK_INSUFFICIENT' });
  assert.equal(JSON.stringify(state), before);
});

test('count adjustment preserves movements after the count baseline', () => {
  const state = createDemoState(); state.items[0].bookQuantity = '6000'; state.items[0].unavailableQuantity = '0';
  const result = applyStockCommand(state, { kind: 'count', itemId: 'cheese', expectedAtCount: '10000', physicalQuantity: '9000', countedAt: '2026-12-07T11:00:00+09:00', idempotencyKey: 'count-1' });
  assert.equal(result.state.items[0].bookQuantity, '5000');
  assert.equal(result.state.items[0].lastCountQuantity, '9000');
  assert.equal(result.operation.lines[0].quantity, '-1000');
});

test('blank or negative count is not accepted as a confirmed zero', () => {
  const state = createDemoState();
  assert.throws(() => applyStockCommand(state, { kind: 'count', itemId: 'cheese', expectedAtCount: '12500', physicalQuantity: '', idempotencyKey: 'empty' }), { code: 'QUANTITY_INVALID' });
  assert.throws(() => applyStockCommand(state, { kind: 'count', itemId: 'cheese', expectedAtCount: '12500', physicalQuantity: '-1', idempotencyKey: 'negative' }), { code: 'COUNT_NEGATIVE' });
});

test('discarding held stock reduces total and held quantities together', () => {
  const result = applyStockCommand(createDemoState(), { kind: 'waste', itemId: 'cheese', quantity: '500', condition: 'unavailable', reason: '보류품 실제 폐기', idempotencyKey: 'held-waste' });
  const cheese = result.state.items[0];
  assert.equal(cheese.bookQuantity, '12000'); assert.equal(cheese.unavailableQuantity, '0');
  assert.equal(deriveStock(cheese).usableQuantity, '12000');
});

test('negative stock is visible and never clamped to zero', () => {
  const stock = deriveStock({ bookQuantity: '-200', unavailableQuantity: '0', minimumQuantity: '100', qualityFlags: [] });
  assert.equal(stock.usableQuantity, '-200'); assert.equal(stock.review, true);
});

test('repeated ingredients are aggregated before checking production availability', () => {
  const state = createDemoState();
  state.prepRecipes[0].inputs = [{ itemId: 'tomato', quantity: '5000' }, { itemId: 'tomato', quantity: '5000' }];
  const before = JSON.stringify(state);
  assert.throws(() => applyStockCommand(state, { kind: 'produce', recipeId: 'tomato-sauce-v1', outputQuantity: '4000', idempotencyKey: 'duplicate-input' }), { code: 'STOCK_INSUFFICIENT' });
  assert.equal(JSON.stringify(state), before);
});

test('initial count includes already recorded receipts without adding them twice', () => {
  const received = applyStockCommand(createDemoState(), { kind: 'receive', receiptId: 'delivery-c-1207-03', quantity: '2000', idempotencyKey: 'received-before-count' }).state;
  const counted = applyStockCommand(received, { kind: 'count', itemId: 'cream', physicalQuantity: '3000', expectedAtCount: null, idempotencyKey: 'cream-opening' });
  assert.equal(counted.state.items.find(item => item.id === 'cream').bookQuantity, '3000');
  assert.equal(counted.operation.lines[0].quantity, '1000');
  assert.equal(addQuantities('2000', counted.operation.lines[0].quantity), '3000');
});

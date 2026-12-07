import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { normalizeDecimal, parseRevision, divideHalfUp, fraction, add, serializeFraction } from '../shared/costing/decimal.js';
import { toBaseQuantity, packBaseQuantity, requiredApQuantity, quoteIngredient, unitPriceAp } from '../shared/costing/unitCost.js';
import { normalizeProcurementSource } from '../shared/costing/sourceContract.js';
import { canonicalStringify, commandHash, normalizeCommandEnvelope } from '../server/domain/costing/contracts.js';
import { bearerToken, organizationAccess, hasPermission } from '../server/domain/costing/auth.js';

const id = n => '00000000-0000-4000-8000-' + String(n).padStart(12, '0');
const golden = JSON.parse(readFileSync(new URL('./fixtures/costing/golden-v1.json', import.meta.url)));
for (const entry of golden.cases) test('golden contract: ' + entry.id, () => {
  const methods = { packBaseQuantity, unitPriceAp, quoteIngredient };
  const result = Array.isArray(entry.input) ? methods[entry.operation](...entry.input) : methods[entry.operation](entry.input);
  assert.deepEqual(result, entry.expected);
});
const source = (line = {}) => ({ sourceKind: 'receipt', provider: 'review', accountScope: 'org-1', externalKey: 'receipt-1', externalRevision: '1',
  lines: [{ lineKey: 'line-1', rawText: '치즈 2kg 3봉', itemNameRaw: '치즈', quantity: '3', unitRaw: '봉', packSpecRaw: '2kg/봉', ...line }] });
const leaf = (values = {}) => ({ quantity: '120', unit: 'g', baseUnit: 'g', quantityBasis: 'EP', edibleYield: '0.8', unitCostAp: '15', ...values });

test('database decimal limits preserve values beyond JS safe integer without rounding input', () => {
  assert.equal(normalizeDecimal('9007199254740993.1234', 'amount'), '9007199254740993.1234');
  assert.equal(normalizeDecimal('00012.34000000'), '12.34');
  assert.equal(normalizeDecimal('-0.00000000'), '0');
  assert.throws(() => normalizeDecimal('1000000000000'), { code: 'DECIMAL_OVERFLOW' });
  for (const input of [1.2, 0, null, '', '1e3', '+1', 'NaN', 'Infinity', '0.000000001', '1,000']) assert.throws(() => normalizeDecimal(input));
});

test('bigint revisions cover the PostgreSQL range and half-up is symmetric', () => {
  assert.equal(parseRevision('9223372036854775807'), '9223372036854775807');
  for (const input of [0,'-1','01','9223372036854775808']) assert.throws(() => parseRevision(input));
  assert.equal(divideHalfUp(3n, 2n), 2n); assert.equal(divideHalfUp(-3n, 2n), -2n);
  assert.equal(divideHalfUp(3n, -2n), -2n); assert.equal(divideHalfUp(1n, 3n), 0n);
});

test('nested purchasing packs normalize to AP base quantity', () => {
  assert.equal(packBaseQuantity({ packCount: '3', contentQuantity: '2', contentUnit: 'kg', unitsPerOuter: '6', baseUnit: 'g' }), '36000');
  assert.equal(packBaseQuantity({ packCount: '3', contentQuantity: '2', contentUnit: 'kg', baseUnit: 'g' }), '6000');
  assert.throws(() => packBaseQuantity({ packCount: '3', contentQuantity: '2', contentUnit: 'kg', unitsPerOuter: null, baseUnit: 'g' }));
});

test('mass, volume and each conversions require actual item-specific evidence', () => {
  assert.equal(toBaseQuantity('2', 'L', 'g', { densityGPerMl: '1.2' }), '2400');
  assert.equal(toBaseQuantity('2400', 'g', 'mL', { densityGPerMl: '1.2' }), '2000');
  assert.equal(toBaseQuantity('3', '개', 'g', { gramsPerEach: '50' }), '150');
  assert.equal(toBaseQuantity('3', 'ea', 'mL', { gramsPerEach: '60', densityGPerMl: '1.5' }), '120');
  assert.throws(() => toBaseQuantity('2', 'L', 'g'), { code: 'UNIT_CONVERSION_MISSING' });
  assert.throws(() => toBaseQuantity('2', 'L', 'g', null), { code: 'UNIT_CONVERSION_MISSING' });
  assert.throws(() => toBaseQuantity('1', 'portion', 'g'), { code: 'UNIT_CONVERSION_MISSING' });
});

test('30000 KRW per 2kg at 80% yield costs 2250 KRW for EP 120g', () => {
  assert.equal(unitPriceAp('30000', '2000'), '15');
  assert.equal(requiredApQuantity(leaf()), '150');
  assert.deepEqual(quoteIngredient(leaf()), { status: 'complete', cost: '2250', displayKrw: '2250', issues: [] });
  assert.equal(quoteIngredient(leaf({ quantityBasis: 'AP' })).cost, '1800');
});

test('costing retains rational intermediate quantities while stock posting rejects unrepresentable amounts', () => {
  const input = leaf({ quantity: '1', edibleYield: '0.3', unitCostAp: '3' });
  assert.equal(quoteIngredient(input).cost, '10');
  assert.throws(() => requiredApQuantity(input), { code: 'PRECISION_EXCEEDED' });
  assert.equal(serializeFraction(add(add(fraction(1n, 3n), fraction(1n, 3n)), fraction(1n, 3n)), 'amount'), '1');
});

test('missing price, free price, bad yield and precision errors remain distinct', () => {
  assert.equal(quoteIngredient(leaf({ unitCostAp: '0' })).cost, '0');
  assert.equal(quoteIngredient(leaf({ unitCostAp: null })).status, 'incomplete');
  assert.equal(quoteIngredient(leaf({ unitCostAp: null })).cost, null);
  assert.equal(quoteIngredient(leaf({ edibleYield: '0' })).status, 'blocked');
  assert.equal(quoteIngredient(leaf({ edibleYield: '1.1' })).status, 'blocked');
  assert.equal(unitPriceAp(null, '2000'), null);
  assert.throws(() => unitPriceAp('30000', '0'));
  assert.equal(quoteIngredient(null).status, 'blocked');
});

test('source contract preserves raw packs and absent discounts/tax without confirming stock', () => {
  const input = { ...source(), status: 'confirmed', postsStock: true };
  const before = JSON.stringify(input); const result = normalizeProcurementSource(input);
  assert.equal(result.status, 'candidate'); assert.equal(result.postsStock, false); assert.equal(result.confirmsPrice, false);
  assert.equal(result.lines[0].packSpecRaw, '2kg/봉'); assert.equal(result.lines[0].unitRaw, '봉'); assert.equal(result.lines[0].unit, null);
  assert.equal(result.lines[0].discountAmount, null); assert.equal(result.lines[0].taxType, 'unknown');
  assert.equal(result.currency, null); assert.equal(result.lines[0].quantityRole, 'unknown');
  assert.equal(JSON.stringify(input), before); assert.ok(Object.isFrozen(result.lines[0]));
});

test('source contract keeps explicit zero and semantic quantity roles', () => {
  const result = normalizeProcurementSource(source({ unitRaw: 'kg', quantityRole: 'invoiced', quantity: 3, discountAmount: 0, unitPrice: 0, confidence: 0, taxType: 'tax_free' }));
  assert.equal(result.lines[0].discountAmount, '0'); assert.equal(result.lines[0].unitPrice, '0'); assert.equal(result.lines[0].confidence, 0);
  assert.equal(result.lines[0].quantityRole, 'invoiced'); assert.equal(result.postsStock, false);
  assert.equal(normalizeProcurementSource(source({ quantityRole: 'received' })).postsStock, false);
});

test('unverified numeric decimals remain review candidates and raw text is retained', () => {
  const result = normalizeProcurementSource(source({ quantity: 1.25, quantityRaw: '1,25', unitPrice: Number.MAX_SAFE_INTEGER + 1, unitRaw: 'kg' }));
  assert.equal(result.lines[0].quantity, null); assert.equal(result.lines[0].quantityRaw, '1,25');
  assert.equal(result.lines[0].unitPrice, null); assert.ok(result.lines[0].reviewCodes.includes('QUANTITY_INVALID'));
  assert.ok(result.lines[0].reviewCodes.includes('UNIT_PRICE_INVALID'));
});

test('source duplicate line identity and oversized documents are rejected', () => {
  const input = source(); input.lines.push({ ...input.lines[0] });
  assert.throws(() => normalizeProcurementSource(input), { code: 'SOURCE_LINE_DUPLICATE' });
  assert.throws(() => normalizeProcurementSource({ ...source(), lines: Array(201).fill({}) }), { code: 'SOURCE_LINES_INVALID' });
});

test('source header and ambiguous gross/net line totals survive without a guessed tax basis', () => {
  const result = normalizeProcurementSource({ ...source({ lineAmount: '33000', vatAmount: '3000' }), totalAmount: '33000', supplyAmount: '30000', vatAmount: '3000', discountAmount: '0' });
  assert.equal(result.header.totalAmount, '33000'); assert.equal(result.header.supplyAmount, '30000');
  assert.equal(result.header.discountAmount, '0'); assert.equal(result.header.freightAmount, null);
  assert.equal(result.lines[0].lineAmount, '33000'); assert.equal(result.lines[0].netGoodsAmount, null);
  assert.equal(result.lines[0].lineAmountBasis, 'unknown');
  assert.ok(result.lines[0].reviewCodes.includes('LINE_AMOUNT_BASIS_UNKNOWN'));
});

test('blank optional source fields remain unknown and malformed header amounts require review', () => {
  const result = normalizeProcurementSource({ ...source({ itemNameRaw: '  ' }), totalAmount: '1,000' });
  assert.equal(result.lines[0].itemNameRaw, null); assert.equal(result.header.totalAmount, null);
  assert.ok(result.header.reviewCodes.includes('TOTAL_AMOUNT_INVALID'));
});

test('canonical hashing is order independent and rejects ambiguous or unsafe structures', () => {
  const context = { organizationId: id(1), actorId: id(2), kind: 'stock.receive' };
  assert.equal(commandHash({ ...context, payload: { amount: '1', unit: 'g' } }), commandHash({ ...context, payload: { unit: 'g', amount: '1' } }));
  assert.notEqual(commandHash({ ...context, payload: { amount: '1' } }), commandHash({ ...context, actorId: id(3), payload: { amount: '1' } }));
  for (const input of [1.1, NaN, undefined, new Date(), JSON.parse('{"__proto__":{}}'), [, 1]]) assert.throws(() => canonicalStringify(input));
  const cyclic = {}; cyclic.self = cyclic; assert.throws(() => canonicalStringify(cyclic));
});

test('command envelope preserves bigint and validates identity, numeric strings and keys', () => {
  const result = normalizeCommandEnvelope({ organizationId: id(1), expectedRevision: '9007199254740993', idempotencyKey: 'once', commandId: id(4), actorId: 'untrusted-body-actor' });
  assert.equal(result.expectedRevision, '9007199254740993'); assert.equal('actorId' in result, false);
  assert.throws(() => normalizeCommandEnvelope({ organizationId: id(1), expectedRevision: '0', idempotencyKey: 'bad\nkey' }));
});

const access = (values = {}) => ({ userId: id(1), organizationId: id(10), organization: { id: id(10), owner_id: id(2) },
  membership: { organization_id: id(10), user_id: id(1), role: 'manager' }, ...values });
const account = status => ({ id: id(100), organization_id: id(10), user_id: id(1), status });

test('owner and unlinked legacy manager remain administrators', () => {
  assert.equal(organizationAccess(access()).role, 'legacy_manager');
  assert.equal(organizationAccess(access({ organization: { id: id(10), owner_id: id(1) }, managementAccount: account('suspended') })).role, 'owner');
});

test('linked manager is delegated and suspended is not treated as absent', () => {
  const result = organizationAccess(access({ managementAccount: account('active'), permissions: [
    { management_account_id: id(100), permission_code: 'stock.view', allowed: true },
    { management_account_id: id(999), permission_code: 'stock.adjust', allowed: true },
    { management_account_id: id(100), permission_code: 'cost.view', allowed: false },
  ] }));
  assert.equal(result.isOrganizationAdmin, false); assert.equal(hasPermission(result, 'stock.view'), true);
  assert.equal(hasPermission(result, 'stock.adjust'), false); assert.equal(hasPermission(result, 'cost.view'), false);
  assert.throws(() => organizationAccess(access({ managementAccount: account('suspended') })), { code: 'SCOPE_FORBIDDEN' });
});

test('ordinary membership does not imply cost access and mixed-tenant records fail closed', () => {
  const result = organizationAccess(access({ membership: { organization_id: id(10), user_id: id(1), role: 'employee' } }));
  assert.equal(result.role, 'employee'); assert.equal(hasPermission(result, 'cost.view'), false);
  assert.throws(() => organizationAccess(access({ membership: null })), { code: 'SCOPE_FORBIDDEN' });
  assert.throws(() => organizationAccess(access({ managementAccount: { ...account('active'), organization_id: id(11) } })), { code: 'SCOPE_FORBIDDEN' });
});

test('bearer authorization rejects arrays, embedded whitespace and missing values', () => {
  assert.equal(bearerToken({ headers: { authorization: 'Bearer test-token' } }), 'test-token');
  for (const authorization of [null, ['Bearer test-token'], 'Bearer a b', 'Basic a', 'Bearer test\ntoken']) {
    assert.throws(() => bearerToken({ headers: { authorization } }), { code: 'SESSION_REQUIRED' });
  }
});

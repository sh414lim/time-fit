import test from 'node:test';
import assert from 'node:assert/strict';
import analyticsHandler, {
  assembleGranterFinanceAnalytics,
  collectGranterFinanceSource,
  createGranterAnalyticsRequest,
  failedGranterSource,
  groupGranterFinanceRows,
  granterAttemptsForScope,
  granterBudgetForScope,
  normalizeGranterFinanceTicket,
  settleGranterRequests,
  summarizeGranterFinanceRows,
  summarizeGranterSource,
  todayInSeoul,
} from '../server/api/granter-finance-analytics.js';
import { granterRequest } from '../server/api/_granter.js';
import { filterGranterRows, formatBusinessNumber, preservesGranterSources, summarizeFilteredGranterRows } from '../src/features/finance/granterAnalyticsModel.js';

const assets = new Map([['21750', { id: 21750, assetType: 'BANK_ACCOUNT', name: '국민은행 3843' }]]);
const contacts = new Map([['11', { id: 11, companyName: '식자재상사', registrationNumber: '123-45-67890' }]]);

test('Granter finance tickets retain account, tag, asset, contact, and business identity', () => {
  const row = normalizeGranterFinanceTicket({
    id: 1,
    amount: 41600,
    transactionType: 'OUT',
    transactAt: '2026-10-31T18:17:17',
    content: '식자재 구매',
    assetId: 21750,
    contactId: 11,
    expenseCategory: { id: 374, name: '상품매출원가', subInfo: '매출원가' },
    ticketTags: [{ id: 9303, name: 'BOH' }],
    isIncluded: true,
  }, 'BANK_TRANSACTION_TICKET', assets, contacts);
  assert.equal(row.category, '상품매출원가');
  assert.equal(row.categorySeries, '매출원가');
  assert.equal(row.tags[0].name, 'BOH');
  assert.equal(row.asset, '국민은행 3843');
  assert.equal(row.contact, '식자재상사');
  assert.equal(row.businessNumber, '1234567890');
});

test('tax invoices preserve supplier and contractor registration numbers', () => {
  const row = normalizeGranterFinanceTicket({
    id: 2,
    amount: 110000,
    transactionType: 'OUT',
    transactAt: '2026-10-01T00:00:00',
    content: '식자재 세금계산서',
    taxInvoice: {
      supplier: { registrationNumber: '111-22-33333' },
      contractor: { registrationNumber: '810-86-03669' },
    },
  }, 'TAX_INVOICE_TICKET');
  assert.equal(row.supplierBusinessNumber, '1112233333');
  assert.equal(row.contractorBusinessNumber, '8108603669');
});

test('analytics groups included rows without losing excluded source counts', () => {
  const rows = [
    { id: '1', amount: 100, direction: 'out', isIncluded: true, isClassified: true, categoryId: 1, category: '소모품비', tags: [{ id: 9, name: 'BOH' }], referenceCount: 1, attachmentCount: 1 },
    { id: '2', amount: 40, direction: 'in', isIncluded: true, isClassified: false, category: '미분류', tags: [{ id: 9, name: 'BOH' }], referenceCount: 0, attachmentCount: 0 },
    { id: '3', amount: 20, direction: 'out', isIncluded: false, isClassified: false, category: '미분류', tags: [], referenceCount: 0, attachmentCount: 0 },
  ];
  const summary = summarizeGranterFinanceRows(rows);
  assert.deepEqual({ source: summary.sourceCount, included: summary.includedCount, excluded: summary.excludedCount }, { source: 3, included: 2, excluded: 1 });
  assert.equal(summary.netAmount, -60);
  const tags = groupGranterFinanceRows(rows, 'tag');
  assert.equal(tags[0].label, 'BOH');
  assert.equal(tags[0].count, 2);
});

test('client filters search business numbers and summarize the visible rows', () => {
  const rows = [
    { id: '1', content: '구매', businessNumber: '1234567890', category: '소모품비', tags: [], asset: '통장', contact: '식자재상사', ticketTypeLabel: '통장', isIncluded: true, direction: 'out', amount: 5000 },
    { id: '2', content: '매출', businessNumber: '9999999999', category: '상품매출', tags: [], asset: '통장', contact: '고객', ticketTypeLabel: '통장', isIncluded: true, direction: 'in', amount: 9000 },
  ];
  const filtered = filterGranterRows(rows, { query: '123-45'.replace(/\D/g, '') });
  assert.equal(filtered.length, 1);
  assert.equal(summarizeFilteredGranterRows(filtered).outAmount, 5000);
  assert.equal(formatBusinessNumber('8108603669'), '810-86-03669');
});

test('all-period analytics ends on the current Seoul business date', () => {
  assert.equal(todayInSeoul(new Date('2026-11-18T16:30:00.000Z')), '2026-11-19');
});

test('Granter reference requests run serially to avoid authentication rate limits', async () => {
  const order = [];
  let active = 0;
  let maxActive = 0;
  const tasks = ['workspace', 'categories', 'assets'].map(name => async () => {
    active += 1;
    maxActive = Math.max(maxActive, active);
    order.push(name);
    await Promise.resolve();
    active -= 1;
    return name;
  });
  const results = await settleGranterRequests(tasks, { gapMs: 0 });
  assert.equal(maxActive, 1);
  assert.deepEqual(order, ['workspace', 'categories', 'assets']);
  assert.deepEqual(results.map(result => result.status), ['fulfilled', 'fulfilled', 'fulfilled']);
});

test('inline requests have a shorter budget than background syncs', () => {
  assert.equal(granterAttemptsForScope('period'), 1);
  assert.equal(granterAttemptsForScope('all'), 2);
  assert.deepEqual(granterBudgetForScope('period'), { budgetMs: 26000, timeoutMs: 8000 });
  assert.deepEqual(granterBudgetForScope('period', { background: true }), { budgetMs: 110000, timeoutMs: 15000 });
  assert.deepEqual(granterBudgetForScope('all'), { budgetMs: 110000, timeoutMs: 30000 });
});

test('an oversized ticket interval is split into inclusive, non-overlapping intervals', async () => {
  const calls = [];
  const type = 'MERCHANT_CARD_TRANSACTION_TICKET';
  const range = { from: '2026-11-03', to: '2026-11-04', trendFrom: '2026-11-01' };
  const source = await collectGranterFinanceSource({
    ticketType: type,
    range,
    references: { assets: [], contacts: [] },
    request: async (_path, { body }) => {
      calls.push([body.startDate, body.endDate]);
      if (calls.length === 1) throw new Error('granter_response_too_large');
      const id = calls.length;
      const ticket = { id, transactAt: body.endDate, amount: id === 2 ? 400 : 0, transactionType: 'IN' };
      return { payload: [ticket, ticket], revision: 'current' };
    },
  });
  assert.deepEqual(calls, [
    ['2026-11-01', '2026-11-04'], ['2026-11-01', '2026-11-02'], ['2026-11-03', '2026-11-04'],
  ]);
  const result = summarizeGranterSource(source, range);
  assert.equal(result.sourceStatus.count, 1);
  assert.equal(result.transactions[0].amount, 0);
  assert.deepEqual(result.groups.months.map(group => [group.count, group.inAmount]), [[2, 400]]);
});

test('an empty ticket array is loaded while a malformed response is a source error', async () => {
  const query = {
    ticketType: 'PG_TRANSACTION_TICKET',
    range: { from: '2026-11-01', to: '2026-11-30', trendFrom: '2026-11-01' },
    references: { assets: [], contacts: [] },
  };
  const empty = await collectGranterFinanceSource({ ...query, request: async () => ({ payload: [] }) });
  const source = summarizeGranterSource(empty, query.range);
  const failure = failedGranterSource('SOCIAL_INSURANCE_PREMIUM_TICKET', { status: 429 });
  const result = assembleGranterFinanceAnalytics({
    scope: 'period', range: query.range,
    references: { assets: [], contacts: [], categories: [], tags: [], warnings: [] },
    sourceStatus: [source.sourceStatus, failure], sources: [source],
  });
  assert.deepEqual(result.sourceStatus.map(({ status, count }) => [status, count]), [['loaded', 0], ['failed', 0]]);
  assert.deepEqual(result.retryableSourceTypes, [failure.ticketType]);
  await assert.rejects(
    collectGranterFinanceSource({ ...query, request: async () => ({ payload: { error: 'provider unavailable' } }) }),
    /granter_tickets_invalid/,
  );
});

test('a 429 stops outbound calls for Retry-After, including when the inline budget runs out', async () => {
  const urls = [];
  let now = 0;
  const limited = Object.assign(new Error('rate limited'), { status: 429, retryAfterMs: 60000 });
  const config = {
    attempts: 2,
    timeoutMs: 8000,
    now: () => now,
    wait: async ms => { now += ms; },
    request: async path => {
      urls.push([path, now]);
      if (urls.length === 1) throw limited;
      return { payload: [] };
    },
  };
  const inline = createGranterAnalyticsRequest({ ...config, budgetMs: 26000 });
  await assert.rejects(inline('/tickets'), limited);
  await assert.rejects(inline('/assets'), limited);
  assert.deepEqual(urls, [['/tickets', 0]]);
  urls.length = 0;
  const background = createGranterAnalyticsRequest({ ...config, budgetMs: 110000 });
  await background('/tickets');
  assert.deepEqual(urls, [['/tickets', 0], ['/tickets', 60000]]);
});

test('the HTTP client preserves Retry-After even when the gateway body is not JSON', async t => {
  const key = process.env.GRANTER_READ_API_KEY;
  process.env.GRANTER_READ_API_KEY = 'fixture-read-api-key';
  t.after(() => {
    if (key === undefined) delete process.env.GRANTER_READ_API_KEY;
    else process.env.GRANTER_READ_API_KEY = key;
  });
  await assert.rejects(
    granterRequest('/api/public-docs/tickets', {
      method: 'POST',
      fetchImpl: async () => new Response('too many requests', { status: 429, headers: { 'Retry-After': '12' } }),
    }),
    { status: 429, retryAfterMs: 12000 },
  );
});

test('reopening the same month reads the latest completed sync from storage', async t => {
  const environment = {
    SUPABASE_URL: 'https://example.supabase.co',
    GRANTER_READ_API_KEY: 'fixture-granter-key',
  };
  const previous = Object.fromEntries(Object.keys(environment).map(key => [key, process.env[key]]));
  Object.assign(process.env, environment);
  t.after(() => {
    for (const [key, value] of Object.entries(previous)) {
      if (value === undefined) delete process.env[key];
      else process.env[key] = value;
    }
  });
  let persistedRun = 'first-run';
  t.mock.method(globalThis, 'fetch', async input => {
    const url = new URL(input);
    assert.equal(url.origin, environment.SUPABASE_URL);
    if (url.pathname === '/auth/v1/user') return Response.json({ id: 'manager-1' });
    if (url.pathname.endsWith('/timefit_user_organizations')) return Response.json([{ owner_id: 'manager-1' }]);
    assert.ok(url.pathname.endsWith('/timefit_user_granter_sync_runs'));
    return Response.json([{
      id: persistedRun,
      status: 'partial',
      result_payload: { configured: true, transactions: [{ id: persistedRun }] },
    }]);
  });
  const request = {
    method: 'GET',
    headers: { authorization: 'Bearer session' },
    query: { organizationId: 'organization-1', from: '2026-11-01', to: '2026-11-30' },
  };
  const response = () => ({
    headers: new Map(),
    setHeader(name, value) { this.headers.set(name, value); },
    status(code) { assert.equal(code, 200); return this; },
    json(payload) { this.payload = payload; return this; },
  });
  const initial = await analyticsHandler(request, response());
  assert.equal(initial.payload.syncRun.id, 'first-run');
  persistedRun = 'latest-run';
  const reopened = await analyticsHandler(request, response());
  assert.equal(reopened.headers.get('Cache-Control'), 'private, no-store');
  assert.equal(reopened.payload.syncRun.id, 'latest-run');
  assert.equal(reopened.payload.transactions[0].id, 'latest-run');
});

test('a partial refresh cannot remove a previously loaded transaction source', () => {
  const bank = { ticketType: 'BANK_TRANSACTION_TICKET', status: 'loaded', count: 296 };
  const previous = { sourceStatus: [bank] };
  assert.equal(preservesGranterSources(previous, {
    partial: true, sourceStatus: [{ ...bank, status: 'failed', count: 0 }],
  }), false);
  assert.equal(preservesGranterSources(previous, {
    partial: true, sourceStatus: [bank, { ticketType: 'TAX_INVOICE_TICKET', status: 'failed', count: 0 }],
  }), true);
});

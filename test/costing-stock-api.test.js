import test from 'node:test';
import assert from 'node:assert/strict';
import { createStockApi } from '../src/features/costing/stockApi.js';

test('missing session prevents any stock request', async () => {
  let calls = 0;
  const api = createStockApi({ getAccessToken: async () => null, fetchImpl: async () => { calls += 1; } });
  await assert.rejects(api.getSummary('organization-a'), { code: 'SESSION_REQUIRED', status: 401 });
  assert.equal(calls, 0);
});

test('command organization comes from selected scope and zero is a valid revision', async () => {
  let actual;
  const api = createStockApi({ getAccessToken: async () => 'fake-test-session', fetchImpl: async (url, input) => {
    actual = { url, ...input }; return { ok: true, status: 200, json: async () => ({ ok: true, data: { revision: 1 } }) };
  } });
  await api.postCommand('organization-a', { kind: 'receive', organizationId: 'organization-b', expectedRevision: 0, idempotencyKey: 'once', quantity: '2000' });
  assert.equal(actual.url, '/api/costing/stock-receive');
  assert.equal(actual.method, 'POST');
  assert.equal(actual.headers.Authorization, 'Bearer fake-test-session');
  assert.equal(JSON.parse(actual.body).organizationId, 'organization-a');
  assert.equal(JSON.parse(actual.body).expectedRevision, '0');
});

test('scope query values are encoded rather than injected into the URL', async () => {
  let actualUrl;
  const api = createStockApi({ getAccessToken: async () => 'fake-test-session', fetchImpl: async url => { actualUrl = url; return { ok: true, json: async () => ({ ok: true, data: {} }) }; } });
  await api.getSummary('organization&a=b');
  assert.equal(actualUrl, '/api/costing/stock-summary?organizationId=organization%26a%3Db');
});

test('module settings and scoped quantity filters use the implemented read paths', async () => {
  const calls = [];
  const api = createStockApi({ getAccessToken: async () => 'fake-test-session', fetchImpl: async url => {
    calls.push(url); return { ok: true, json: async () => ({ ok: true, data: {} }) };
  } });
  await api.getModuleSettings('organization-a');
  await api.getSummary('organization-a', { locationId: 'location&a=b', itemId: 'item-a' });
  assert.equal(calls[0], '/api/costing/module-settings?organizationId=organization-a');
  assert.equal(calls[1], '/api/costing/stock-summary?organizationId=organization-a&locationId=location%26a%3Db&itemId=item-a');
  await assert.rejects(api.getSummary('organization-a', { organizationId: 'other' }), { code: 'INVALID_INPUT' });
  assert.equal(calls.length, 2);
});

test('PostgreSQL bigint revision strings retain precision and unsafe inputs are rejected', async () => {
  let actual;
  const api = createStockApi({ getAccessToken: async () => 'fake-test-session', fetchImpl: async (url, input) => {
    actual = JSON.parse(input.body); return { ok: true, json: async () => ({ ok: true }) };
  } });
  await api.postCommand('a', { kind: 'count', idempotencyKey: 'once', expectedRevision: '9007199254740993' });
  assert.equal(actual.expectedRevision, '9007199254740993');
  for (const expectedRevision of [9007199254740992, '9223372036854775808', '-1', '01', '', '1.0']) {
    assert.throws(() => api.postCommand('a', { kind: 'count', idempotencyKey: 'once', expectedRevision }), { code: 'COMMAND_CONTRACT_INVALID' });
  }
});

test('unsupported commands and incomplete posting contracts are rejected locally', () => {
  const api = createStockApi({ getAccessToken: async () => 'fake-test-session' });
  assert.throws(() => api.postCommand('a', { kind: 'delete-everything' }), { code: 'COMMAND_UNSUPPORTED' });
  assert.throws(() => api.postCommand('a', { kind: 'count', idempotencyKey: 'once' }), { code: 'COMMAND_CONTRACT_INVALID' });
  assert.throws(() => api.postCommand('a', { kind: 'count', idempotencyKey: 'once', expectedRevision: -1 }), { code: 'COMMAND_CONTRACT_INVALID' });
});

test('server conflict retains its stable business error code', async () => {
  const api = createStockApi({ getAccessToken: async () => 'fake-test-session', fetchImpl: async () => ({ ok: false, status: 409, json: async () => ({ ok: false, code: 'STOCK_VERSION_CONFLICT', error: '재고가 변경되었습니다.' }) }) });
  await assert.rejects(api.postCommand('a', { kind: 'count', idempotencyKey: 'once', expectedRevision: 3 }), { code: 'STOCK_VERSION_CONFLICT', status: 409 });
});

test('a stalled token lookup times out and never sends a late request',async()=>{
  let release;let calls=0;
  const api=createStockApi({ timeoutMs:5,getAccessToken:()=>new Promise(resolve=>{release=resolve;}),fetchImpl:async()=>{calls++;} });
  await assert.rejects(api.getSummary('a'),{ code:'REQUEST_TIMEOUT' });release('late-token');await Promise.resolve();await Promise.resolve();assert.equal(calls,0);
});
test('a stalled response body times out and aborts the request',async()=>{
  let signal;const api=createStockApi({ timeoutMs:5,getAccessToken:async()=>'test',fetchImpl:async(_url,options)=>{signal=options.signal;return { ok:true,json:()=>new Promise(()=>{}) };} });
  await assert.rejects(api.getSummary('a'),{ code:'REQUEST_TIMEOUT' });assert.equal(signal.aborted,true);
});
test('network failures never expose upstream diagnostics',async()=>{
  const api=createStockApi({ getAccessToken:async()=>'test',fetchImpl:async()=>{throw new Error('sensitive-upstream-details');} });
  await assert.rejects(api.getSummary('a'),error=>error.code==='NETWORK_UNAVAILABLE' && !error.message.includes('sensitive'));
});

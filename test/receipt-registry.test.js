import assert from 'node:assert/strict';
import { once } from 'node:events';
import test from 'node:test';
import { checkSavedReceipt, checkTimefitAx } from '../scripts/check-timefit-ax.mjs';
import { resolveReceiptRegistry, registryConfigured } from '../server/api/_receipt-registry.js';
import { extractReceiptWithTimefitAx, resolveTimefitAxUrl } from '../server/api/_timefit-ax.js';
import { createTimefitAxServer } from '../services/timefit-ax/server.mjs';

const env = {
  TIMEFIT_AX_ROUTE_MODE: 'registry', TIMEFIT_AX_REGISTRY_ENVIRONMENT: 'production',
  TIMEFIT_AX_TRANSPORT_KEY: 'offline-transport-fixture-for-tests-only',
  TIMEFIT_AX_URL: 'https://old.example.com', TIMEFIT_AX_ALLOWED_HOSTS: 'old.example.com',
  SUPABASE_URL: 'https://abcdefghijklmnopqrst.supabase.co',
  SUPABASE_SERVICE_ROLE_KEY: 'test-service-role',
  VERCEL_ENV: 'production',
};
const endpoint = env.SUPABASE_URL + '/rest/v1/rpc/timefit_ax_endpoint?p_environment=production';
const first = 'https://first.ngrok-free.app';
const second = 'https://second.ngrok.app';
const record = (baseUrl, generation = '1', at = Date.now() - 1000) => ({
  serviceKey: 'timefit-ax', environment: 'production', available: true, baseUrl, websocketPath: '/v1/chat/ws',
  releaseId: 'ax-123', sourceCommit: 'a'.repeat(40), generation, verifiedAt: new Date(at).toISOString(),
  validUntil: new Date(at + 180_000).toISOString(), ttlSeconds: 30,
});

test('wrong environments and incomplete credentials disable the dynamic route', async () => {
  for (const patch of [
    { TIMEFIT_AX_ROUTE_MODE: 'Registry' }, { TIMEFIT_AX_REGISTRY_ENVIRONMENT: '' },
    { TIMEFIT_AX_REGISTRY_ENVIRONMENT: 'staging' }, { VERCEL_ENV: 'preview' },
    { SUPABASE_URL: env.SUPABASE_URL + '@evil.example' }, { SUPABASE_SERVICE_ROLE_KEY: '' },
    { TIMEFIT_AX_TRANSPORT_KEY: 'short' },
  ]) {
    const config = { ...env, ...patch };
    assert.equal(registryConfigured(config), false);
    let count = 0;
    await assert.rejects(resolveReceiptRegistry(config, () => count++), /registry_unavailable/);
    assert.equal(count, 0);
  }
});

test('unavailable, malformed, stale and off-contract routes fail closed before any worker request', async () => {
  const invalid = [null, {}, { available: false }, { serviceKey: 'other' }, { environment: 'staging' },
    { generation: '0' }, { generation: '9223372036854775808' }, { sourceCommit: '' }, { releaseId: '' },
    { ttlSeconds: 180 }, { verifiedAt: null }, { validUntil: new Date(Date.now() + 1000000).toISOString() },
    record(first, '1', Date.now() - 190_000), record(first, '1', Date.now() + 50000),
    ...['http://first.ngrok-free.app', first + '/', first + ':443', first + '?token=x',
      first + '@example.com', first + '.example.com', 'https://*.ngrok.app',
      'https://127.0.0.1', 'https://second-.ngrok.app', 'https://ngrok.app', 'https://a.b.ngrok.app',
      'https://fourth.ngrok.app/#', 'https://unapproved.example.com'].map(baseUrl => ({ baseUrl })),
  ];
  for (const patch of invalid) {
    const calls = [];
    await assert.rejects(resolveReceiptRegistry(env, async (url, options) => {
      calls.push(url);
      assert.equal(options.redirect, 'error');
      return Response.json(patch && Object.keys(patch).length ? { ...record(first), ...patch } : patch);
    }), /registry_unavailable/);
    assert.deepEqual(calls, [endpoint]);
  }
  const err = await checkTimefitAx({ env, fetchImpl: () => { throw new Error(env.TIMEFIT_AX_TRANSPORT_KEY); } });
  assert.equal(err.code, 'REGISTRY_UNAVAILABLE');
  assert.ok(!JSON.stringify(err).includes(env.TIMEFIT_AX_TRANSPORT_KEY));
});

test('receipt dispatch follows fresh RPC results, never forwards raw keys or signed URLs or falls back', async t => {
  for (const [name, value] of Object.entries(env)) {
    const previous = process.env[name];
    process.env[name] = value;
    t.after(() => { if (previous === undefined) delete process.env[name]; else process.env[name] = previous; });
  }
  assert.throws(resolveTimefitAxUrl, /static_route_disabled/);
  let analyzed = 0;
  const worker = createTimefitAxServer({
    transportKey: env.TIMEFIT_AX_TRANSPORT_KEY,
    analyzeImages: async urls => {
      assert.deepEqual(urls, [env.SUPABASE_URL + '/storage/v1/object/sign/test.png?token=private-token']);
      analyzed++;
      return { extraction: { merchantName: 'test', totalAmount: 3000, rawText: 'fixture' }, provider: 'openai_image', model: 'fixture' };
    },
  });
  worker.listen(0, '127.0.0.1');
  await once(worker, 'listening');
  t.after(() => { worker.close(); worker.closeAllConnections(); });
  const httpFetch = globalThis.fetch;
  let current = record(first);
  const routes = [];
  let registryReads = 0;
  let compromised = false;
  const network = [];
  t.mock.method(globalThis, 'fetch', async (url, options) => {
    if (url === endpoint) {
      registryReads++;
      assert.equal(options.redirect, 'error');
      assert.equal(options.method, 'GET');
      assert.equal(options.cache, 'no-store');
      assert.equal(options.headers.apikey, env.SUPABASE_SERVICE_ROLE_KEY);
      assert.equal(options.body, undefined);
      return Response.json(current);
    }
    if (url.startsWith(env.SUPABASE_URL + '/storage/v1/')) return Response.json({ signedURL: '/object/sign/test.png?token=private-token' });
    const { origin, pathname } = new URL(url);
    network.push({ url, options });
    if (options.method === 'POST') routes.push(origin);
    if (compromised) return Response.json({ errorCode: 'not_found', state: 'FAILED' }, { status: options.headers['X-Timefit-Ax-Envelope'] ? 404 : 401 });
    return httpFetch('http://127.0.0.1:' + worker.address().port + pathname, options);
  });
  const submit = runId => extractReceiptWithTimefitAx({ organizationId: 'private-org', documentId: 'private-doc', runId, storagePaths: ['test.png'] });
  assert.equal((await checkTimefitAx({ env })).code, 'TRANSPORT_OK');
  assert.equal(analyzed, 0);
  assert.equal((await submit('first')).extracted.totalAmount, 3000);
  current = record(second, '2');
  assert.equal((await submit('second')).model, 'fixture');
  assert.equal(registryReads, 3);
  assert.deepEqual(await checkSavedReceipt('receipt:private-doc:first'), { ok: true, code: 'SAVED_RECEIPT_FOUND' });
  assert.deepEqual(await checkSavedReceipt('receipt:private-doc:old'), { ok: false, code: 'SAVED_RECEIPT_MISSING' });
  assert.equal(registryReads, 5);
  compromised = true;
  await assert.rejects(submit('compromised'), /registry_unavailable/);
  current = null;
  await assert.rejects(submit('unavailable'), /registry_unavailable/);
  assert.deepEqual(routes, [first, second]);
  assert.equal(analyzed, 2);
  for (const item of network) {
    assert.equal(item.options.redirect, 'error');
    assert.ok([first, second].includes(new URL(item.url).origin));
    for (const secret of [env.SUPABASE_SERVICE_ROLE_KEY, env.TIMEFIT_AX_TRANSPORT_KEY, 'private-org', 'private-doc', 'private-token']) {
      assert.ok(!JSON.stringify(item).includes(secret));
    }
  }
});

test('historical request checks use only GET and never submit missing or unconfirmed IDs', async () => {
  const ids = Array.from({ length: 7 }, (_, i) => 'receipt:document-' + (i % 6) + ':run-' + i);
  const { createReceiptReceiver } = await import('../services/timefit-ax/receipt-envelope.mjs');
  const accept = createReceiptReceiver(env.TIMEFIT_AX_TRANSPORT_KEY);
  const lookups = [];
  const methods = new Set();
  const fetchImpl = async (url, options) => {
    methods.add(options.method);
    assert.equal(options.body, undefined);
    if (url === endpoint) return Response.json(record(first));
    if (!options.headers['X-Timefit-Ax-Envelope']) return new Response(null, { status: 401 });
    const { payload, reply } = accept({
      method: options.method, url: new URL(url).pathname, headers: Object.fromEntries(new Headers(options.headers)),
    });
    if (!payload.requestId.startsWith('probe-')) {
      lookups.push(payload.requestId);
      if (payload.requestId === ids[6]) return Response.json(reply(503, { state: 'FAILED' }), { status: 503 });
      if (payload.requestId !== ids[5]) return Response.json(reply(200, { requestId: payload.requestId, state: 'SUCCEEDED', extraction: {} }));
    }
    return Response.json(reply(404, { state: 'FAILED', errorCode: 'not_found' }), { status: 404 });
  };
  const results = await Promise.all(ids.map(id => checkSavedReceipt(id, { env, fetchImpl })));
  assert.deepEqual([...methods], ['GET']);
  assert.deepEqual(lookups.sort(), [...ids].sort());
  assert.equal(results.filter(row => row.ok).length, 5);
  assert.equal(results[5].code, 'SAVED_RECEIPT_MISSING');
  assert.equal(results[6].code, 'SAVED_RECEIPT_UNCONFIRMED');
  assert.ok(!JSON.stringify(results).includes('receipt:document'));
});

test('a dedicated fixed connection keeps dispatch and saved-result lookup on its own worker', async t => {
  const fixed = { origin: 'https://receipts.example.com', transportKey: 'fixed-fixture-key-'.repeat(3) };
  const options = { ...env, TIMEFIT_AX_RECEIPT_CONNECTION: JSON.stringify(fixed) };
  for (const [name, value] of Object.entries(options)) {
    const previous = process.env[name];
    process.env[name] = value;
    t.after(() => { if (previous === undefined) delete process.env[name]; else process.env[name] = previous; });
  }
  const requestId = 'receipt:fixture-doc:fixture-run';
  const calls = [];
  const stored = { requestId, state: 'SUCCEEDED', extraction: { merchantName: 'fixture', totalAmount: 3000 }, provider: 'openai_image', model: 'fixture' };
  const fetchImpl = async (url, init) => {
    if (url.startsWith(`${env.SUPABASE_URL}/storage/v1/`)) return Response.json({ signedURL: '/object/sign/fixture.png?token=fixture' });
    assert.equal(new URL(url).origin, fixed.origin);
    assert.equal(init.redirect, 'error');
    assert.equal(init.headers['X-Timefit-Ax-Envelope'], undefined);
    calls.push(init.method);
    if (url.includes('/healthcheck-')) return new Response(null, { status: init.headers['X-Timefit-Ax-Key'] ? 404 : 401 });
    assert.equal(init.headers['X-Timefit-Ax-Key'], fixed.transportKey);
    if (init.method === 'POST') assert.equal(JSON.parse(init.body).requestId, requestId);
    else assert.ok(url.endsWith(`/${encodeURIComponent(requestId)}`));
    return Response.json(stored);
  };
  t.mock.method(globalThis, 'fetch', fetchImpl);
  assert.equal(resolveTimefitAxUrl(), fixed.origin);
  assert.equal((await checkTimefitAx({ env: options })).code, 'TRANSPORT_OK');
  const result = await extractReceiptWithTimefitAx({ organizationId: 'fixture-org', documentId: 'fixture-doc', requestId, storagePaths: ['fixture.png'] });
  assert.equal(result.requestId, requestId);
  assert.deepEqual(await checkSavedReceipt(requestId, { env: options }), { ok: true, code: 'SAVED_RECEIPT_FOUND' });
  assert.deepEqual(calls, ['GET', 'GET', 'POST', 'GET']);
});

test('the receipt-only registry follows a rotated staging URL with the dedicated key', async () => {
  const { createReceiptReceiver } = await import('../services/timefit-ax/receipt-envelope.mjs');
  const key = 'dedicated-fixture-key-'.repeat(3);
  const qa = {
    ...env, VERCEL_ENV: 'preview', TIMEFIT_AX_REGISTRY_ENVIRONMENT: 'staging',
    TIMEFIT_AX_RECEIPT_ROUTE_MODE: 'registry', TIMEFIT_AX_RECEIPT_REGISTRY_SUFFIX: 'trycloudflare.com',
    TIMEFIT_AX_RECEIPT_CONNECTION: JSON.stringify({ origin: 'https://old.tailfixture.ts.net', transportKey: key }),
  };
  const accept = createReceiptReceiver(key);
  const requestId = 'receipt:qa-doc:existing-run';
  const visits = [];
  let host = 'first.trycloudflare.com';
  const fetchImpl = async (url, options) => {
    assert.equal(options.method, 'GET');
    if (url === env.SUPABASE_URL + '/rest/v1/timefit_receipt_endpoints?environment=eq.staging&select=environment,base_url') {
      return Response.json([{ environment: 'staging', base_url: 'https://' + host }]);
    }
    visits.push(new URL(url).hostname);
    assert.equal(options.headers['X-TimeFit-Ax-Key'], undefined);
    if (!options.headers['X-Timefit-Ax-Envelope']) return new Response(null, { status: 401 });
    const { payload, reply } = accept({
      method: options.method, url: new URL(url).pathname, headers: Object.fromEntries(new Headers(options.headers)),
    });
    if (payload.requestId === requestId) return Response.json(reply(200, { requestId, state: 'SUCCEEDED', extraction: {} }));
    return Response.json(reply(404, { state: 'FAILED', errorCode: 'not_found' }), { status: 404 });
  };
  assert.deepEqual(await checkSavedReceipt(requestId, { env: qa, fetchImpl }), { ok: true, code: 'SAVED_RECEIPT_FOUND' });
  host = 'second.trycloudflare.com';
  assert.deepEqual(await checkSavedReceipt(requestId, { env: qa, fetchImpl }), { ok: true, code: 'SAVED_RECEIPT_FOUND' });
  assert.deepEqual(visits, [...Array(3).fill('first.trycloudflare.com'), ...Array(3).fill(host)]);

  const prod = { ...qa, VERCEL_ENV: 'production', TIMEFIT_AX_REGISTRY_ENVIRONMENT: 'production' };
  assert.equal(registryConfigured(prod), false);
  assert.equal(registryConfigured({ ...prod, TIMEFIT_AX_RECEIPT_REGISTRY_SUFFIX: 'tailfixture.ts.net' }), true);
  assert.equal(registryConfigured({ ...qa, TIMEFIT_AX_RECEIPT_CONNECTION: undefined }), false);
  host = 'unapproved.other-tailnet.ts.net';
  await assert.rejects(resolveReceiptRegistry(qa, fetchImpl), /registry_unavailable/);
  assert.equal(visits.length, 6);
});

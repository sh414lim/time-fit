import assert from 'node:assert/strict';
import { once } from 'node:events';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import { createFirestoreIdempotencyStore, createTimefitAxServer, parseReceiptText, validateReceiptRequest } from './server.mjs';
import { createSqliteIdempotencyStore } from './sqlite-idempotency.mjs';

const key = 'test-key-with-at-least-thirty-two-characters';

async function withServer(analyzeImages, callback) {
  return withConfiguredServer({ analyzeImages }, callback);
}

async function withConfiguredServer(options, callback) {
  const server = createTimefitAxServer({ transportKey: key, prepareFrames: async frames => ({ frames, pages: [] }), ...options });
  server.listen(0, '127.0.0.1');
  await once(server, 'listening');
  try { await callback(`http://127.0.0.1:${server.address().port}`); }
  finally { server.close(); await once(server, 'close'); }
}

async function temporaryReceiptDatabase(t) {
  const dir = await mkdtemp(join(tmpdir(), 'timefit-receipt-idempotency-'));
  t.after(() => rm(dir, { recursive: true, force: true }));
  return join(dir, 'requests.sqlite');
}

const validBody = { requestId: 'receipt:document-1:run-1', organizationId: 'org-1', documentId: 'doc-1', imageUrls: ['https://example.com/receipt.jpg'] };
const lookupUrl = (base, requestId) => `${base}/api/timefit/v1/receipt-sessions/${encodeURIComponent(requestId)}`;
const lookupReceipt = (base, requestId, transportKey = key) => (
  fetch(lookupUrl(base, requestId), { headers: { 'X-Timefit-Ax-Key': transportKey } })
);

test('receipt text is normalized to the AX response contract', () => {
  const result = parseReceiptText('버터빌라\n2026-10-12 15:30\n사업자번호 123-45-67890\n승인번호 991122\n합계 12,300원');
  assert.equal(result.merchantName, '버터빌라');
  assert.equal(result.transactionDate, '2026-10-12');
  assert.equal(result.transactionTime, '15:30');
  assert.equal(result.totalAmount, 12300);
  assert.equal(result.merchantBusinessNumber, '123-45-67890');
  assert.equal(parseReceiptText('BUTTER VILLA\n2026-10-12\nTOTAL KRW 12,300').totalAmount, 12300);
});

test('English receipt metadata and line items are extracted', () => {
  const result = parseReceiptText([
    'TIMEFIT AX PROD QA 2',
    'TEST RECEIPT - NOT A REAL PURCHASE',
    'Business No. 123-45-67890',
    'Date 2026-10-13',
    'Time 09:15',
    'QA COFFEE',
    'QA BREAD',
    'TOTAL',
    'Approval No. PRODQA1013',
    '5,000',
    '7,346',
    '12,346 KRW',
  ].join('\n'));
  assert.equal(result.merchantName, 'TIMEFIT AX PROD QA 2');
  assert.equal(result.merchantBusinessNumber, '123-45-67890');
  assert.equal(result.approvalNumber, 'PRODQA1013');
  assert.equal(result.totalAmount, 12346);
  assert.deepEqual(result.lineItems.map(item => [item.name, item.amount]), [['QA COFFEE', 5000], ['QA BREAD', 7346]]);
});

test('only public HTTPS receipt URLs are accepted', () => {
  assert.throws(() => validateReceiptRequest({ ...validBody, imageUrls: ['http://127.0.0.1/a.jpg'] }), /invalid_image_url/);
  assert.throws(() => validateReceiptRequest({ ...validBody, imageUrls: [] }), /invalid_images/);
  assert.equal(validateReceiptRequest(validBody).imageUrls.length, 1);
});

test('health endpoint is public and analysis requires the shared key', async () => withServer(async () => ({}), async base => {
  const health = await fetch(`${base}/health`);
  assert.equal(health.status, 200);
  assert.equal((await health.json()).service, 'timefit-ax');
  const rejected = await fetch(`${base}/api/timefit/v1/receipt-sessions`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(validBody) });
  assert.equal(rejected.status, 401);
}));

test('receipt lookup authenticates before returning the status of a request', async () => withServer(
  async () => assert.fail('GET must not analyze a receipt'),
  async base => {
    const url = lookupUrl(base, 'healthcheck-new-id');
    for (const headers of [{}, { 'X-Timefit-Ax-Key': 'incorrect' }]) {
      const rejected = await fetch(url, { headers });
      assert.equal(rejected.status, 401);
      assert.deepEqual(await rejected.json(), { state: 'FAILED', errorCode: 'unauthorized' });
    }
    const missing = await lookupReceipt(base, 'healthcheck-new-id');
    assert.equal(missing.status, 404);
    assert.deepEqual(await missing.json(), { state: 'FAILED', errorCode: 'not_found' });
    const invalid = await lookupReceipt(base, 'receipt:invalid/path');
    assert.equal(invalid.status, 400);
    assert.equal((await invalid.json()).errorCode, 'invalid_request_id');
  },
));

test('analysis succeeds and identical request IDs are idempotent', async () => {
  let calls = 0;
  await withServer(async () => {
    calls += 1;
    return { extraction: { merchantName: '버터빌라', transactionDate: '2026-10-12', totalAmount: 12300 }, imageContentSha256: 'abc', model: 'test' };
  }, async base => {
    const request = () => fetch(`${base}/api/timefit/v1/receipt-sessions`, { method: 'POST', headers: { 'Content-Type': 'application/json', 'X-Timefit-Ax-Key': key }, body: JSON.stringify(validBody) });
    const first = await request(); const second = await request();
    assert.equal(first.status, 200); assert.equal(second.status, 200);
    const saved = await first.json();
    assert.equal(saved.state, 'SUCCEEDED');
    assert.deepEqual(await (await lookupReceipt(base, validBody.requestId)).json(), saved);
    assert.equal(calls, 1);
  });
});

test('a reused request ID with different input is rejected', async () => withServer(async () => ({ extraction: {}, imageContentSha256: 'abc', model: 'test' }), async base => {
  const send = body => fetch(`${base}/api/timefit/v1/receipt-sessions`, { method: 'POST', headers: { 'Content-Type': 'application/json', 'X-Timefit-Ax-Key': key }, body: JSON.stringify(body) });
  assert.equal((await send(validBody)).status, 200);
  assert.equal((await send({ ...validBody, documentId: 'doc-2' })).status, 409);
}));

function fakeFirestore() {
  let document = null;
  let version = 0;
  const response = (status, body = {}) => new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } });
  return async (url, options = {}) => {
    const method = options.method || 'GET';
    if (method === 'POST') {
      if (document) return response(409, { error: { status: 'ALREADY_EXISTS' } });
      version += 1;
      document = { ...JSON.parse(options.body), updateTime: `2026-10-12T00:00:0${version}Z` };
      return response(200, document);
    }
    if (method === 'GET') return document ? response(200, document) : response(404, {});
    const expected = new URL(url).searchParams.get('currentDocument.updateTime');
    if (!document || expected !== document.updateTime) return response(409, {});
    if (method === 'DELETE') { document = null; return response(200, {}); }
    if (method === 'PATCH') {
      version += 1;
      document = { fields: { ...document.fields, ...JSON.parse(options.body).fields }, updateTime: `2026-10-12T00:00:0${version}Z` };
      return response(200, document);
    }
    return response(405, {});
  };
}

test('Firestore idempotency is shared, caches success, and rejects conflicts', async () => {
  const store = createFirestoreIdempotencyStore({ tokenProvider: async () => 'token', fetchImpl: fakeFirestore(), now: () => Date.parse('2026-10-12T00:00:00Z') });
  const input = { requestId: 'receipt:firestore:shared', fingerprint: 'fingerprint-a' };
  const first = await store.claim(input);
  assert.equal(first.state, 'claimed');
  assert.equal((await store.claim(input)).state, 'pending');
  const payload = { requestId: input.requestId, state: 'SUCCEEDED', extraction: { totalAmount: 12300 } };
  await store.complete({ ...input, ...first, payload });
  assert.deepEqual(await store.claim(input), { state: 'cached', payload });
  assert.equal((await store.claim({ ...input, fingerprint: 'fingerprint-b' })).state, 'conflict');
});

test('Firestore idempotency recovers an expired pending lease', async () => {
  let clock = Date.parse('2026-10-12T00:00:00Z');
  const store = createFirestoreIdempotencyStore({ tokenProvider: async () => 'token', fetchImpl: fakeFirestore(), now: () => clock });
  const input = { requestId: 'receipt:firestore:stale', fingerprint: 'fingerprint-a' };
  assert.equal((await store.claim(input)).state, 'claimed');
  clock += 3 * 60 * 1000;
  assert.equal((await store.claim(input)).state, 'claimed');
});

test('Firestore lookup reports outcome without changing claims', async () => {
  const methods = [];
  const firestore = fakeFirestore();
  let clock = Date.parse('2026-10-12T00:00:00Z');
  const store = createFirestoreIdempotencyStore({
    tokenProvider: async () => 'token',
    fetchImpl: (url, options) => {
      methods.push(options.method || 'GET');
      return firestore(url, options);
    },
    now: () => clock,
  });
  const input = { requestId: 'receipt:firestore:lookup', fingerprint: 'fingerprint-a' };
  assert.equal((await store.lookup(input.requestId)).state, 'missing');
  const claim = await store.claim(input);
  assert.equal((await store.lookup(input.requestId)).state, 'pending');
  clock += 3 * 60 * 1000;
  assert.equal((await store.lookup(input.requestId)).state, 'unknown');
  const payload = { requestId: input.requestId, state: 'SUCCEEDED', extraction: { totalAmount: 12300 } };
  await store.complete({ ...input, ...claim, payload });
  assert.deepEqual(await store.lookup(input.requestId), { state: 'cached', payload });
  assert.deepEqual(methods, ['GET', 'POST', 'GET', 'GET', 'PATCH', 'GET']);
});

const signedImage = 'https://images.example.com/storage/v1/object/sign/timefit-finance-documents/org/receipt.jpg';
const requiresSqlite = { skip: !process.getBuiltinModule?.('node:sqlite') };
const sendReceipt = (base, body) => fetch(`${base}/api/timefit/v1/receipt-sessions`, {
  method: 'POST', headers: { 'Content-Type': 'application/json', 'X-Timefit-Ax-Key': key }, body: JSON.stringify(body),
});

test('SQLite returns the original result after restart and rejects a different receipt or organization', requiresSqlite, async t => {
  const database = await temporaryReceiptDatabase(t);
  let calls = 0;
  let imageReads = 0;
  const options = () => ({
    idempotencyStore: createSqliteIdempotencyStore(database),
    imageOrigin: 'https://images.example.com',
    prepareImages: async urls => {
      imageReads += 1;
      return urls.map(url => ({ content: Buffer.from(new URL(url).pathname), contentType: 'image/jpeg' }));
    },
    analyzePrepared: async () => {
      calls += 1;
      return { extraction: { totalAmount: 12300 }, provider: 'openai_image', model: 'test-image' };
    },
  });
  let original;
  await withConfiguredServer(options(), async base => {
    const first = await sendReceipt(base, { ...validBody, imageUrls: [`${signedImage}?token=first`] });
    assert.equal(first.status, 200);
    original = await first.json();
  });
  await withConfiguredServer(options(), async base => {
    const lookup = await lookupReceipt(base, validBody.requestId);
    assert.equal(lookup.status, 200);
    assert.deepEqual(await lookup.json(), original);
    assert.equal(imageReads, 1);
    const same = { ...validBody, imageUrls: [`${signedImage}?token=renewed`] };
    const replay = await sendReceipt(base, same);
    assert.equal(replay.status, 200);
    assert.deepEqual(await replay.json(), original);
    assert.equal((await sendReceipt(base, { ...same, organizationId: 'org-2' })).status, 409);
    assert.equal((await sendReceipt(base, { ...same, imageUrls: [`${signedImage}-different?token=renewed`] })).status, 409);
    assert.equal((await sendReceipt(base, validBody)).status, 400);
  });
  assert.equal(calls, 1);
});

test('SQLite only recovers expired claims that had not dispatched a model request', requiresSqlite, async t => {
  const path = await temporaryReceiptDatabase(t);
  let time = 0;
  const now = () => time;
  const pending = { requestId: 'pending-receipt', fingerprint: 'receipt-page' };
  const dispatched = { requestId: 'dispatched-receipt', fingerprint: 'receipt-page' };
  const before = createSqliteIdempotencyStore(path, { now });
  const firstClaim = before.claim(pending);
  before.beginDispatch({ ...dispatched, ...before.claim(dispatched) });
  before.close();

  const after = createSqliteIdempotencyStore(path, { now });
  try {
    assert.equal(after.lookup(dispatched.requestId).state, 'pending');
    time = 61_000;
    assert.equal(after.lookup(pending.requestId).state, 'missing');
    assert.equal(after.lookup(dispatched.requestId).state, 'unknown');
    assert.equal(after.lookup(dispatched.requestId).state, 'unknown');
    const newClaim = after.claim(pending);
    assert.equal(newClaim.state, 'claimed');
    assert.notEqual(newClaim.owner, firstClaim.owner);
    assert.throws(() => after.beginDispatch({ ...pending, ...firstClaim }), /idempotency_claim_lost/);
    assert.equal(after.claim(dispatched).state, 'unknown');
    assert.equal(after.claim(dispatched).state, 'unknown');
  } finally { after.close(); }
});

test('SQLite bounds simultaneous analysis and preserves an uncertain model response', requiresSqlite, async t => {
  const path = await temporaryReceiptDatabase(t);
  let calls = 0;
  const started = Promise.withResolvers();
  const result = Promise.withResolvers();
  const body = { ...validBody, imageUrls: [signedImage] };
  await withConfiguredServer({
    idempotencyStore: createSqliteIdempotencyStore(path),
    prepareImages: async () => [{ content: Buffer.from('image'), contentType: 'image/jpeg' }],
    analyzePrepared: async () => {
      calls += 1;
      started.resolve();
      return result.promise;
    },
  }, async base => {
    const first = sendReceipt(base, body);
    await started.promise;
    try {
      const busy = await sendReceipt(base, { ...body, requestId: 'different-run' });
      assert.equal(busy.status, 503);
      assert.equal((await busy.json()).errorCode, 'receipt_worker_busy');
      const pending = await lookupReceipt(base, body.requestId);
      assert.equal(pending.status, 409);
      assert.equal((await pending.json()).errorCode, 'request_in_progress');
      assert.equal((await fetch(`${base}/health`)).status, 200);
    } finally { result.reject(new Error('model_connection_closed')); }
    assert.equal((await (await first).json()).errorCode, 'receipt_outcome_unknown');
    const unknown = await lookupReceipt(base, body.requestId);
    assert.equal(unknown.status, 503);
    assert.equal((await unknown.json()).errorCode, 'receipt_outcome_unknown');
    assert.equal((await (await sendReceipt(base, body)).json()).errorCode, 'receipt_outcome_unknown');
    assert.equal(calls, 1);
  });
});

test('rotating origin proof is read-only, encrypted and requires a real receipt worker', async () => {
  const { fetchRegistryReceipt, probeRegistryReceipt } = await import('./receipt-envelope.mjs');
  const origin = 'https://receipt-1.ngrok-free.app';
  let analyzed = 0;
  await withServer(async () => {
    analyzed++;
    return { extraction: { merchantName: 'private receipt' }, provider: 'openai_image', model: 'fixture' };
  }, async base => {
    const calls = [];
    const send = async (url, options) => {
      assert.equal(options.redirect, 'error');
      const path = new URL(url).pathname;
      const response = await fetch(base + path, options);
      const wire = await response.clone().text();
      const logged = JSON.stringify([options, path, wire]);
      for (const privateText of [key, validBody.requestId, validBody.imageUrls[0], 'private receipt']) {
        assert.equal(logged.includes(privateText), false);
      }
      calls.push({ path, options, wire, status: response.status });
      return response;
    };
    assert.equal(await probeRegistryReceipt(origin, key, send), true);
    assert.deepEqual(calls.map(c => c.status), [401, 404]);
    assert.equal(await probeRegistryReceipt(origin, key + 'wrong', send), false);
    assert.equal(analyzed, 0);
    const post = await fetchRegistryReceipt(origin, key, { payload: validBody, fetchImpl: send });
    assert.equal((await post.json()).extraction.merchantName, 'private receipt');
    const submitted = calls.at(-1);
    const lookup = await fetchRegistryReceipt(origin, key, { lookup: true, payload: { requestId: validBody.requestId }, fetchImpl: send });
    assert.equal((await lookup.json()).requestId, validBody.requestId);
    // Repeating a captured envelope is not a legitimate authenticated retry.
    assert.equal((await fetch(base + submitted.path, submitted.options)).status, 401);
    assert.equal(analyzed, 1);
    for (const patch of [{ 'X-Timefit-Ax-Origin': 'https://changed.ngrok.app' }, { 'X-Timefit-Ax-Key': key }]) {
      const res = await fetch(base + submitted.path, { ...submitted.options, headers: { ...submitted.options.headers, ...patch } });
      assert.equal(res.status, 401);
    }
    // A different request cannot accept a prior valid response.
    await assert.rejects(fetchRegistryReceipt(origin, key, {
      payload: validBody, fetchImpl: async () => new Response(submitted.wire, { status: submitted.status }),
    }));
    assert.equal(analyzed, 1);
  });
});

test('an untrusted gateway cannot spoof the proof, response status or an expired submission', async t => {
  const { createReceiptReceiver, fetchRegistryReceipt, probeRegistryReceipt } = await import('./receipt-envelope.mjs');
  const origin = 'https://receipt-2.ngrok.app';
  let requested = 0;
  assert.equal(await probeRegistryReceipt(origin, key, async () =>
    Response.json({ state: 'FAILED', errorCode: 'not_found' }, { status: ++requested === 1 ? 401 : 404 })), false);
  const now = Date.now();
  const clock = t.mock.method(Date, 'now', () => now);
  const receive = createReceiptReceiver(key);
  await assert.rejects(fetchRegistryReceipt(origin, key, { payload: validBody, fetchImpl: async (url, options) => {
    const headers = Object.fromEntries(new Headers(options.headers));
    const req = { method: 'POST', url: new URL(url).pathname, headers };
    const encrypted = JSON.parse(options.body);
    const open = () => receive(req, encrypted);
    clock.mock.mockImplementation(() => now + 31000);
    assert.throws(open);
    clock.mock.mockImplementation(() => now - 6000);
    assert.throws(open);
    clock.mock.mockImplementation(() => now);
    assert.throws(() => receive({ ...req, url: req.url + '/' }, encrypted));
    assert.throws(() => receive({ ...req, headers: { ...headers, 'x-timefit-ax-origin': 'https://other.ngrok.app' } }, encrypted));
    assert.throws(() => receive(req, { sealed: encrypted.sealed + '!' }));
    const request = open();
    assert.deepEqual(request.payload, validBody);
    return Response.json(request.reply(503, { state: 'FAILED' }), { status: 200 });
  } }));
});

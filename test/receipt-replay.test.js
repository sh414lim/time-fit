import test from 'node:test';
import assert from 'node:assert/strict';
import analyzeReceipt from '../server/api/receipt-ax.js';
import handleReceipt from '../server/api/receipt-process.js';
import { receiptRetryNotice } from '../src/lib/receipt-processing-status.js';

function json(body) {
  return new Response(JSON.stringify(body));
}

function response() {
  return { statusCode: 200, body: null, status(code) { this.statusCode = code; return this; }, json(body) { this.body = body; return this; } };
}

function receiptFixture(t, { run, document, onClaim, upstream } = {}) {
  process.env.SUPABASE_URL = 'https://supabase.test';
  process.env.SUPABASE_SERVICE_ROLE_KEY = 'service-role-test';
  const writes = { analysis: 0, saves: 0, audits: 0, runs: 0 };
  const runs = new Map(run ? [[run.id, run]] : []);
  const storedDocument = { id: 'doc', organization_id: 'org', uploaded_by: 'submitter', ...document };
  t.mock.method(globalThis, 'fetch', async (value, { method = 'GET', body, headers } = {}) => {
    const url = new URL(value);
    if (url.pathname.endsWith('/auth/v1/user')) return json({ id: 'submitter' });
    if (url.pathname.endsWith('/timefit_user_memberships')) return json([{ organization_id: 'org' }]);
    if (url.pathname.endsWith('/timefit_user_finance_documents')) {
      if (method === 'GET') return json([storedDocument]);
      writes.saves++;
      Object.assign(storedDocument, JSON.parse(body));
      return json(headers.Prefer === 'return=representation' ? [{ id: 'doc' }] : []);
    }
    if (url.pathname.endsWith('/timefit_user_expense_processing_runs')) {
      if (method === 'POST') {
        const [job] = JSON.parse(body);
        assert.equal(url.searchParams.get('on_conflict'), 'id');
        assert.match(headers.Prefer, /resolution=ignore-duplicates/);
        if (runs.has(job.id)) return json([]);
        writes.runs++;
        runs.set(job.id, job);
        return json([job]);
      }
      if (url.searchParams.has('id')) {
        const job = runs.get(url.searchParams.get('id').slice(3));
        if (method === 'PATCH') {
          assert.ok(job);
          writes.saves++;
          Object.assign(job, JSON.parse(body));
        }
        return json([job].filter(Boolean));
      }
      if (url.searchParams.has('status')) return json([...runs.values()].filter(job => ['queued', 'processing'].includes(job.status)));
      return json([...runs.values()]);
    }
    if (url.pathname.endsWith('/rpc/timefit_user_claim_receipt_processing_run') && onClaim) {
      onClaim();
      return new Response(JSON.stringify({ message: 'receipt_run_not_claimable' }), { status: 400 });
    }
    if (upstream) {
      if (url.pathname.endsWith('/rpc/timefit_user_claim_receipt_processing_run')) {
        const job = runs.get(JSON.parse(body).p_run_id);
        assert.equal(job.status, 'queued');
        Object.assign(job, { status: 'processing', attempt_count: 1 });
        return json(job);
      }
      if (url.pathname.endsWith('/timefit_user_finance_document_pages')) return json([]);
      if (url.pathname.includes('/storage/v1/object/sign/')) return json({ signedURL: 'https://storage.example.com/receipt.jpg' });
      if (url.pathname.endsWith('/receipt-sessions')) {
        writes.analysis++;
        return upstream(JSON.parse(body));
      }
    }
    if (/(?:receipt_extractions|receipt_line_items|expenses|expense_sources)$/.test(url.pathname) && method !== 'GET') writes.saves++;
    if (url.pathname.endsWith('/timefit_user_expense_audit_logs')) writes.audits++;
    throw new Error(`Unexpected fixture request: ${method} ${url.pathname}`);
  });
  return writes;
}

const request = { method: 'POST', headers: { authorization: 'Bearer local-test' }, body: { organizationId: 'org', documentId: 'doc', action: 'enqueue' } };
const none = { analysis: 0, saves: 0, audits: 0, runs: 0 };

test('완료 문서를 다시 접수하면 기존 실행 ID를 반환하고 추가 분석·저장·감사 기록은 0건이다', async t => {
  const writes = receiptFixture(t, { run: { id: 'previous-run', status: 'succeeded' }, document: { processing_status: 'ready' } });
  for (const count of [1, 2]) {
    const res = response();
    await handleReceipt(request, res);
    assert.deepEqual(res.body, { ok: true, documentId: 'doc', runId: 'previous-run', status: 'succeeded', duplicateRequest: true, outcomeUnknown: false }, `replay ${count}`);
    assert.match(receiptRetryNotice(res.body), /기존 결과/);
  }
  assert.deepEqual(writes, none);
});

test('결과 불명 재요청은 같은 ID를 유지하고 실제 웹에서 새 요청이라고 안내하지 않는다', async t => {
  const writes = receiptFixture(t, { run: { id: 'unknown-run', status: 'failed', error_code: 'receipt_outcome_unknown' }, document: { processing_status: 'failed' } });
  const res = response();
  await handleReceipt(request, res);
  assert.equal(res.statusCode, 202);
  assert.equal(res.body.runId, 'unknown-run');
  assert.equal(res.body.duplicateRequest, true);
  assert.equal(res.body.outcomeUnknown, true);
  assert.match(receiptRetryNotice(res.body), /관리자/);
  assert.doesNotMatch(receiptRetryNotice(res.body), /다시 요청했습니다/);
  assert.deepEqual(writes, none);
});

test('이전 웹에서 HTML 응답으로 실패한 문서는 기존 실행을 유지한다', async t => {
  const writes = receiptFixture(t, {
    run: { id: 'previous-run', status: 'failed', error_code: 'timefit_ax_response_invalid' },
    document: { processing_status: 'failed', processing_error: 'timefit_ax_response_invalid' },
  });
  const res = response();
  await handleReceipt(request, res);
  assert.equal(res.statusCode, 202);
  assert.deepEqual(res.body, { ok: true, documentId: 'doc', runId: 'previous-run', status: 'failed', duplicateRequest: true, outcomeUnknown: true });
  assert.deepEqual(writes, none);
});

test('문서에만 결과 불명이 저장됐어도 중단된 실행을 다시 열지 않는다', async t => {
  const writes = receiptFixture(t, {
    run: { id: 'interrupted-run', status: 'processing', attempt_count: 1, claimed_at: new Date(0).toISOString() },
    document: { processing_status: 'failed', processing_error: 'receipt_outcome_unknown' },
  });
  const res = response();
  await handleReceipt(request, res);
  assert.equal(res.statusCode, 202);
  assert.deepEqual(res.body, { ok: true, documentId: 'doc', runId: 'interrupted-run', status: 'failed', duplicateRequest: true, outcomeUnknown: true });
  assert.deepEqual(writes, none);
});

for (const [durable, status] of [['0', 503], ['1', 500]]) {
  test(`AX ${status} HTML 응답은 추가 분석·저장·감사 없이 같은 실행에 남는다`, async t => {
    const environment = {
      VERCEL: '1', TIMEFIT_AX_DURABLE_RECEIPTS: durable, TIMEFIT_AX_URL: 'https://ax.example.com',
      TIMEFIT_AX_ALLOWED_HOSTS: 'ax.example.com', TIMEFIT_AX_TRANSPORT_KEY: 'a'.repeat(32),
    };
    const previous = Object.entries(environment).map(([key]) => [key, process.env[key]]);
    Object.assign(process.env, environment);
    t.after(() => {
      for (const [key, value] of previous) {
        if (value === undefined) delete process.env[key];
        else process.env[key] = value;
      }
    });
    const axRequests = [];
    const writes = receiptFixture(t, {
      document: { processing_status: 'uploaded', storage_path: 'receipt.jpg', mime_type: 'image/jpeg' },
      upstream({ requestId }) {
        axRequests.push(requestId);
        return new Response('<html>Gateway error</html>', { status, headers: { 'Content-Type': 'text/html' } });
      },
    });
    const submitted = response();
    await handleReceipt(request, submitted);
    assert.equal(submitted.statusCode, 202);
    assert.equal(submitted.body.status, 'failed');
    assert.equal(submitted.body.outcomeUnknown, true);
    assert.equal(submitted.body.duplicateRequest, false);
    assert.deepEqual(axRequests, [`receipt:doc:${submitted.body.runId}`]);
    assert.deepEqual(writes, { analysis: 1, saves: 3, audits: 0, runs: 1 });

    const afterFailure = { ...writes };
    for (let count = 0; count < 2; count++) {
      const retried = response();
      await handleReceipt(request, retried);
      assert.deepEqual(retried.body, { ...submitted.body, duplicateRequest: true });
    }
    const direct = response();
    await analyzeReceipt(request, direct);
    assert.equal(direct.statusCode, 409);
    assert.equal(direct.body.code, 'receipt_outcome_unknown');
    assert.deepEqual(writes, afterFailure);
  });
}

test('동시에 접수한 요청 두 건은 같은 실행 ID에 등록된다', async t => {
  let claims = 0;
  const old = process.env.VERCEL;
  process.env.VERCEL = '1';
  t.after(() => { if (old === undefined) delete process.env.VERCEL; else process.env.VERCEL = old; });
  const writes = receiptFixture(t, { onClaim() { claims++; } });
  const first = response(), second = response();
  await Promise.all([handleReceipt(request, first), handleReceipt(request, second)]);
  assert.equal(first.statusCode, 202);
  assert.equal(second.statusCode, 202);
  assert.equal(first.body.runId, second.body.runId);
  assert.equal([first.body, second.body].filter(r => r.duplicateRequest).length, 1);
  assert.deepEqual(writes, { ...none, saves: 1, runs: 1 });
  assert.equal(claims, 1);
});

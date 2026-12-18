import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { loadLatestGranterAnalytics, publicGranterSyncRun } from '../server/api/_granter-sync-store.js';

test('월말 화면에서도 일일 배치로 저장된 최신 장부를 표시한다', async () => {
  const originalFetch = globalThis.fetch;
  const originalUrl = process.env.SUPABASE_URL;
  process.env.SUPABASE_URL = 'https://example.supabase.co';
  globalThis.fetch = async input => {
    const url = new URL(input);
    assert.equal(url.searchParams.get('organization_id'), 'eq.org-1');
    assert.equal(url.searchParams.get('range_from'), 'eq.2026-12-01');
    assert.deepEqual(url.searchParams.getAll('range_to'), ['gte.2026-12-01', 'lte.2026-12-31']);
    return new Response(JSON.stringify([{
      id: 'daily-sync', status: 'partial', finished_at: '2026-12-07T13:20:00Z',
      result_payload: { range: { from: '2026-12-01', to: '2026-12-07' }, transactions: [{ id: 'saved-ticket' }] },
    }]), { headers: { 'Content-Type': 'application/json' } });
  };
  try {
    const data = await loadLatestGranterAnalytics({ organizationId: 'org-1', scope: 'period', from: '2026-12-01', to: '2026-12-31' });
    assert.equal(data.persisted, true);
    assert.equal(data.range.to, '2026-12-07');
    assert.equal(data.transactions[0].id, 'saved-ticket');
  } finally {
    globalThis.fetch = originalFetch;
    if (originalUrl === undefined) delete process.env.SUPABASE_URL;
    else process.env.SUPABASE_URL = originalUrl;
  }
});

test('Granter sync status never exposes the persisted analytics payload', () => {
  const run = publicGranterSyncRun({ id: 'run-1', status: 'running', result_payload: { transactions: [{ id: 'secret-row' }] } });
  assert.equal(run.id, 'run-1');
  assert.equal(run.hasSnapshot, true);
  assert.equal('result_payload' in run, false);
});

test('Granter sync tables are server-only and protected by RLS', async () => {
  const sql = await readFile(new URL('../supabase/migrations/20261119072229_granter_progressive_sync.sql', import.meta.url), 'utf8');
  assert.match(sql, /enable row level security/i);
  assert.match(sql, /revoke all on table public\.timefit_user_granter_sync_runs from anon, authenticated/i);
  assert.match(sql, /to service_role/i);
});

test('Granter long-running collection is registered as a durable workflow', async () => {
  const source = await readFile(new URL('../workflows/granter-finance-sync.js', import.meta.url), 'utf8');
  assert.match(source, /['"]use workflow['"]/);
  assert.match(source, /['"]use step['"]/);
  assert.match(source, /await collectGranterSyncSource\(input, range, references, ticketType, attempt, statuses\)/);
  assert.match(source, /await sleep\(retryAfterMs\)/);
});

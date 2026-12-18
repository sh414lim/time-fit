import { sleep } from 'workflow';
import {
  assembleGranterFinanceAnalytics,
  collectGranterFinanceSource,
  createGranterAnalyticsRequest,
  failedGranterSource,
  granterAnalyticsRange,
  granterBudgetForScope,
  granterRetryDelay,
  GRANTER_FINANCE_TICKET_TYPES,
  loadGranterFinanceReferences,
  summarizeGranterSource,
} from '../server/api/granter-finance-analytics.js';
import { financeRest } from '../server/api/_finance-server.js';
import { persistGranterFinanceFacts } from '../server/api/_profit-store.js';
import { rebuildProfitSnapshot } from '../server/api/_profit-overview.js';

const encode = value => encodeURIComponent(String(value));
const MAX_SOURCE_ATTEMPTS = 2;

function updateRun(runId, fields) {
  return financeRest('timefit_user_granter_sync_runs?id=eq.' + encode(runId), {
    method: 'PATCH',
    headers: { Prefer: 'return=minimal' },
    body: JSON.stringify({ ...fields, updated_at: new Date().toISOString() }),
  });
}

function sourceProgress(sourceStatus) {
  return {
    completed_sources: sourceStatus.filter(item => item.status === 'loaded').length,
    failed_sources: sourceStatus.filter(item => item.status === 'failed').length,
    source_status: sourceStatus,
  };
}

function backgroundRequest(scope) {
  return createGranterAnalyticsRequest({ ...granterBudgetForScope(scope, { background: true }), attempts: 3 });
}

async function prepareGranterSync(input) {
  'use step';
  await updateRun(input.runId, { status: 'running', started_at: new Date().toISOString() });
  const references = await loadGranterFinanceReferences(backgroundRequest(input.scope));
  return { references, range: granterAnalyticsRange(input, references), ticketTypes: GRANTER_FINANCE_TICKET_TYPES };
}

async function collectGranterSyncSource(input, range, references, ticketType, attempt, previousStatuses) {
  'use step';
  let collected;
  let source;
  let sourceStatus;
  let retryAfterMs = 0;
  let errorMessage = null;
  try {
    collected = await collectGranterFinanceSource({ ticketType, range, references, request: backgroundRequest(input.scope) });
    source = summarizeGranterSource(collected, range);
    sourceStatus = source.sourceStatus;
  } catch (error) {
    if ([401, 403].includes(Number(error?.status))) throw error;
    retryAfterMs = granterRetryDelay(error, attempt);
    if (retryAfterMs && attempt < MAX_SOURCE_ATTEMPTS) return { retryAfterMs };
    sourceStatus = failedGranterSource(ticketType, error);
    errorMessage = String(error?.message || 'granter_source_failed').slice(0, 500);
    if (error?.status !== 429) retryAfterMs = 0;
  }

  if (collected) {
    await persistGranterFinanceFacts({
      organizationId: input.organizationId,
      runId: input.runId,
      revision: collected.revision,
      sourceType: ticketType,
      rows: collected.rows,
      rangeFrom: input.from,
      rangeTo: input.to,
    });
  }
  await financeRest('timefit_user_granter_source_snapshots?on_conflict=sync_run_id,source_type', {
    method: 'POST',
    headers: { Prefer: 'resolution=merge-duplicates,return=minimal' },
    body: JSON.stringify([{
      organization_id: input.organizationId,
      sync_run_id: input.runId,
      requested_scope: input.scope,
      range_from: range.from,
      range_to: range.to,
      source_type: ticketType,
      status: sourceStatus.status,
      api_revision: collected?.revision || null,
      row_count: sourceStatus.count,
      rows_truncated: Boolean(source && source.summary.sourceCount > source.transactions.length),
      payload: source || [],
      error_code: sourceStatus.statusCode ? String(sourceStatus.statusCode) : null,
      error_message: errorMessage,
      collected_at: new Date().toISOString(),
      updated_at: new Date().toISOString(),
    }]),
  });
  await updateRun(input.runId, sourceProgress([...previousStatuses, sourceStatus]));
  return { sourceStatus, retryAfterMs };
}

async function finishGranterSync(input, range, references, sourceStatus) {
  'use step';
  const snapshots = await financeRest(
    'timefit_user_granter_source_snapshots?sync_run_id=eq.' + encode(input.runId)
    + '&organization_id=eq.' + encode(input.organizationId)
    + '&status=eq.loaded&select=source_type,payload,api_revision',
  );
  const snapshotsByType = new Map(snapshots.map(snapshot => [snapshot.source_type, snapshot]));
  const collected = sourceStatus.filter(item => item.status === 'loaded').map(item => snapshotsByType.get(item.ticketType));
  if (collected.some(snapshot => !snapshot?.payload?.summary)) throw new Error('granter_source_snapshot_missing');
  const payload = assembleGranterFinanceAnalytics({
    scope: input.scope,
    range,
    references,
    sourceStatus,
    sources: collected.map(snapshot => snapshot.payload),
    revision: collected.find(snapshot => snapshot.api_revision)?.api_revision,
  });
  const status = payload.partial ? 'partial' : 'succeeded';
  await updateRun(input.runId, {
    status,
    range_from: range.from,
    range_to: range.to,
    ...sourceProgress(sourceStatus),
    result_payload: payload,
    finished_at: new Date().toISOString(),
  });
  return { runId: input.runId, status };
}

async function updateGranterProfit(input) {
  'use step';
  await rebuildProfitSnapshot({ organizationId: input.organizationId, from: input.from, to: input.to });
}

async function failGranterSync(runId, error) {
  'use step';
  await updateRun(runId, {
    status: 'failed',
    error_code: String(error?.code || error?.status || 'sync_failed').slice(0, 120),
    error_message: String(error?.message || 'Granter sync failed').slice(0, 500),
    finished_at: new Date().toISOString(),
  });
}

export async function runGranterFinanceSync(input) {
  'use workflow';
  const statuses = [];
  let result;
  try {
    const { references, range, ticketTypes } = await prepareGranterSync(input);
    if (references.retryAfterMs) await sleep(references.retryAfterMs);
    for (const ticketType of ticketTypes) {
      for (let attempt = 1; attempt <= MAX_SOURCE_ATTEMPTS; attempt += 1) {
        const { sourceStatus, retryAfterMs } = await collectGranterSyncSource(input, range, references, ticketType, attempt, statuses);
        if (retryAfterMs) await sleep(retryAfterMs);
        if (sourceStatus) {
          statuses.push(sourceStatus);
          break;
        }
      }
    }
    result = await finishGranterSync(input, range, references, statuses);
  } catch (error) {
    await failGranterSync(input.runId, error);
    throw error;
  }

  try {
    await updateGranterProfit(input);
  } catch (error) {
    console.error('Granter profit snapshot refresh failed', { runId: input.runId, message: error?.message });
  }
  return result;
}

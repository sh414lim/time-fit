import { normalizeAdminCommand } from '../../../shared/costing/adminContracts.js';
/** User-session requests; administrator commands have an independent boundary. */
export class StockApiError extends Error {
  constructor(code, message, status) { super(message); this.name = 'StockApiError'; this.code = code; this.status = status; }
}

const COMMAND_PATHS = Object.freeze({
  opening: 'stock-opening', receive: 'stock-receive', produce: 'stock-production',
  consume: 'stock-consume', waste: 'stock-waste', transfer: 'stock-transfer',
  count: 'stock-count-apply', correction: 'stock-correction',
});

// PostgreSQL bigint revisions arrive as strings; retain every digit in JSON.
// Existing callers may still supply a non-negative safe integer.
function validRevision(value) {
  if (Number.isSafeInteger(value)) return value >= 0;
  return typeof value === 'string' && value.length <= 19 && /^(0|[1-9][0-9]*)$/.test(value)
    && BigInt(value) <= 9223372036854775807n;
}

export function createStockApi({ getAccessToken, fetchImpl = globalThis.fetch, timeoutMs = 15000 }) {
  if (typeof getAccessToken !== 'function') throw new TypeError('getAccessToken is required');
  if (!Number.isSafeInteger(timeoutMs) || timeoutMs < 1 || timeoutMs > 60000) throw new TypeError('Invalid request timeout');
  const request = async (path, organizationId, body, filters = {}) => {
    if (!organizationId) throw new StockApiError('ORGANIZATION_REQUIRED', '사업장을 선택해 주세요.', 400);
    const query = new URLSearchParams({ organizationId });
    if (!filters || typeof filters !== 'object' || Array.isArray(filters) || Object.entries(filters).some(([key, value]) => !['locationId','itemId','supplierId','dateFrom','dateTo','documentId','runId','limit','offset','path','from','to'].includes(key) || typeof value !== 'string' || !value)) throw new StockApiError('INVALID_INPUT', '조회 조건을 확인해 주세요.', 400);
    for (const [key, value] of Object.entries(filters)) query.set(key, value);
    const controller = new AbortController(); let timer;
    const perform = async () => {
      const token = await getAccessToken();
      if (controller.signal.aborted) throw new StockApiError('REQUEST_TIMEOUT','조회 시간이 초과됐습니다. 다시 시도해 주세요.',408);
      if (!token) throw new StockApiError('SESSION_REQUIRED', '로그인이 필요합니다.', 401);
      const response = await fetchImpl('/api/costing/' + path + (body ? '' : '?' + query), {
        method: body ? 'POST' : 'GET', cache: 'no-store', signal: controller.signal,
        headers: { Authorization: 'Bearer ' + token, ...(body ? { 'Content-Type': 'application/json' } : {}) },
        ...(body ? { body: JSON.stringify({ ...body, organizationId }) } : {}),
      });
      const result = await response.json().catch(() => null);
      if (!response.ok || result?.ok !== true) throw new StockApiError(result?.code || 'STOCK_REQUEST_FAILED', result?.error || '재고 작업을 완료하지 못했습니다.', response.status);
      return result;
    };
    try {
      return await Promise.race([perform(),new Promise((_,reject) => { timer = setTimeout(() => {
        controller.abort(); reject(new StockApiError('REQUEST_TIMEOUT','조회 시간이 초과됐습니다. 다시 시도해 주세요.',408));
      },timeoutMs); })]);
    } catch (error) {
      if (error instanceof StockApiError) throw error;
      throw new StockApiError('NETWORK_UNAVAILABLE','연결을 확인한 뒤 다시 시도해 주세요.',503);
    } finally { clearTimeout(timer); }
  };
  return {
    getModuleSettings: organizationId => request('module-settings', organizationId),
    getTestMenuEstimates: organizationId => request('test-menu-estimates', organizationId),
    getSummary: (organizationId, filters) => request('stock-summary', organizationId, undefined, filters),
    uploadImage: (organizationId,file) => request('image',organizationId,{file}),
    signImage: (organizationId,path) => request('image',organizationId,undefined,{path}),
    getSalesUsage: (organizationId,from,to) => request('sales-usage',organizationId,undefined,{from,to}),
    getAdminWorkspace: (organizationId,locationId) => request('admin',organizationId,undefined,locationId?{locationId}:{}),
    procurementRead: (organizationId,path,filters) => request(path,organizationId,undefined,filters),
    procurementCommand: (organizationId,path,command) => request(path,organizationId,command),
    getWelstorySources: organizationId => request('welstory',organizationId),
    welstoryCommand: (organizationId,command) => request('welstory',organizationId,command),
    adminCommand: (organizationId,command) => request('admin',organizationId,normalizeAdminCommand(command)),
    postCommand: (organizationId, command) => {
      const path = COMMAND_PATHS[command.kind];
      if (!path) throw new StockApiError('COMMAND_UNSUPPORTED', '지원하지 않는 재고 작업입니다.', 400);
      if (typeof command.idempotencyKey !== 'string' || !command.idempotencyKey.trim() || command.idempotencyKey.length > 200 || /[\u0000-\u001f\u007f]/.test(command.idempotencyKey) || !validRevision(command.expectedRevision)) throw new StockApiError('COMMAND_CONTRACT_INVALID', '요청 식별자와 기준 버전이 필요합니다.', 400);
      return request(path, organizationId, { ...command, expectedRevision: String(command.expectedRevision) });
    },
  };
}

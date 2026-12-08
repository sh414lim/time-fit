import { CostingError } from '../../../shared/costing/decimal.js';
import { uuid } from './contracts.js';
import { organizationAccess } from './auth.js';

const USER_READ_RPCS = new Set(['timefit_food_module_settings','timefit_food_stock_quantities','timefit_food_test_menu_estimates']);
const rpcErrors = Object.freeze({
  AUTH_REQUIRED: 'SESSION_REQUIRED', STOCK_SCOPE_FORBIDDEN: 'SCOPE_FORBIDDEN',
  SCOPE_FORBIDDEN: 'SCOPE_FORBIDDEN', FEATURE_NOT_ENABLED: 'FEATURE_NOT_ENABLED',
});
function unavailable() { return new CostingError('SERVICE_UNAVAILABLE', '재고 서비스를 확인할 수 없습니다. 잠시 후 다시 시도해 주세요.'); }

export function createCostingGateway({ supabaseUrl, serviceKey, fetchImpl = globalThis.fetch } = {}) {
  if (!supabaseUrl || !serviceKey || typeof fetchImpl !== 'function') throw unavailable();
  let base;
  try {
    base = new URL(supabaseUrl);
    if (base.protocol !== 'https:' || base.username || base.password || base.search || base.hash || !['','/'].includes(base.pathname)) throw unavailable();
  } catch { throw unavailable(); }
  const readJson = async (path, { token, method = 'GET', body, authRequest = false } = {}) => {
    let response;
    try {
      response = await fetchImpl(new URL(path, base).toString(), {
        method, cache: 'no-store', signal: AbortSignal.timeout(15000),
        headers: { apikey: serviceKey, Authorization: 'Bearer ' + token, ...(body ? { 'Content-Type': 'application/json' } : {}) },
        ...(body ? { body: JSON.stringify(body) } : {}),
      });
    } catch { throw unavailable(); }
    let result;
    try { result = await response.json(); } catch { throw unavailable(); }
    if (!response.ok) {
      if (authRequest && [401,403].includes(response.status)) throw new CostingError('SESSION_REQUIRED', '로그인이 필요합니다.');
      const code = rpcErrors[result?.message];
      if (code) throw new CostingError(code, code === 'FEATURE_NOT_ENABLED' ? '아직 활성화되지 않은 기능입니다.' : '이 업무의 접근 범위를 확인해 주세요.');
      if ([401,403].includes(response.status)) throw new CostingError('SCOPE_FORBIDDEN', '이 업무의 접근 권한이 없습니다.');
      throw unavailable();
    }
    return result;
  };
  const records = async (table, query) => {
    const result = await readJson('/rest/v1/' + table + '?' + new URLSearchParams(query), { token: serviceKey });
    if (!Array.isArray(result)) throw unavailable();
    return result;
  };
  return Object.freeze({
    async authenticate(token) {
      const result = await readJson('/auth/v1/user', { token, authRequest: true });
      try { return Object.freeze({ userId: uuid(result?.id, 'userId'), token }); }
      catch { throw new CostingError('SESSION_REQUIRED', '로그인이 필요합니다.'); }
    },
    async organizationAccess(auth, organizationId) {
      organizationId = uuid(organizationId, 'organizationId');
      const [organizations, memberships, accounts] = await Promise.all([
        records('timefit_user_organizations', { id: 'eq.' + organizationId, select: 'id,owner_id', limit: '1' }),
        records('timefit_user_memberships', { organization_id: 'eq.' + organizationId, user_id: 'eq.' + auth.userId, select: 'organization_id,user_id,role', limit: '1' }),
        // Deliberately read ALL account states: suspended is not absent.
        records('timefit_user_management_accounts', { organization_id: 'eq.' + organizationId, user_id: 'eq.' + auth.userId, select: 'id,organization_id,user_id,status', limit: '1' }),
      ]);
      return organizationAccess({ userId: auth.userId, organizationId, organization: organizations[0], membership: memberships[0], managementAccount: accounts[0] });
    },
    async rpcAsUser(auth, functionName, input) {
      if (!USER_READ_RPCS.has(functionName)) throw new CostingError('RPC_NOT_ALLOWED', '허용되지 않은 조회입니다.');
      if (!auth?.userId || !auth?.token || auth.token === serviceKey) throw new CostingError('SESSION_REQUIRED', '사용자 세션이 필요합니다.');
      return readJson('/rest/v1/rpc/' + functionName, { token: auth.token, method: 'POST', body: input });
    },
  });
}

export function costingGatewayFromEnvironment() {
  return createCostingGateway({ supabaseUrl: process.env.SUPABASE_URL, serviceKey: process.env.SUPABASE_SERVICE_ROLE_KEY });
}

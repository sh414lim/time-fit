import { PROCUREMENT_ERRORS } from '../../../shared/costing/procurement.js';
import { CostingError } from '../../../shared/costing/decimal.js';
import { uuid } from './contracts.js';
import { organizationAccess } from './auth.js';

const USER_READ_RPCS = new Set(['timefit_food_procurement_read','timefit_food_procurement_command','timefit_food_admin_workspace_at_location','timefit_food_module_settings','timefit_food_stock_quantities','timefit_food_test_menu_estimates','timefit_food_admin_workspace','timefit_food_admin_command','timefit_food_sales_usage','timefit_food_welstory']);
const rpcErrors = Object.freeze({
  AUTH_REQUIRED: 'SESSION_REQUIRED', STOCK_SCOPE_FORBIDDEN: 'SCOPE_FORBIDDEN',
  SCOPE_FORBIDDEN: 'SCOPE_FORBIDDEN', FEATURE_NOT_ENABLED: 'FEATURE_NOT_ENABLED',
  ITEM_UNIT_OR_KIND_REQUIRES_NEW_ITEM:'ITEM_IDENTITY_FIXED',
  RECIPE_CYCLE_OR_DEPTH_LIMIT:'RECIPE_COMPONENT_INVALID',RECIPE_OUTPUT_INVALID:'RECIPE_COMPONENT_INVALID',
  RECIPE_COMPONENT_UNPUBLISHED_OR_UNIT_MISSING:'UNIT_CONVERSION_MISSING',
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
      if(result?.code==='PGRST202'&&path==='/rest/v1/rpc/timefit_food_welstory')throw new CostingError('WELSTORY_SETUP_REQUIRED','자료 저장 연결을 준비하고 있습니다. 응답 자료 미리보기는 사용할 수 있습니다.');
      if (authRequest && [401,403].includes(response.status)) throw new CostingError('SESSION_REQUIRED', '로그인이 필요합니다.');
      const commandCodes=new Set([...Object.keys(PROCUREMENT_ERRORS),'WELSTORY_INPUT_INVALID','WELSTORY_MAPPING_CONFLICT','WELSTORY_SNAPSHOT_CONFLICT','WELSTORY_RETURN_REVIEW_REQUIRED','WELSTORY_UNIT_REVIEW_REQUIRED','WELSTORY_SOURCE_FIXED','INVALID_INPUT','REVISION_CONFLICT','IDEMPOTENCY_INPUT_CONFLICT','NOT_FOUND','CONFIRMED_IMMUTABLE','ITEM_STOCK_REMAINS','LOCATION_STOCK_REMAINS','CATEGORY_INVALID','SUPPLIER_INVALID','LOCATION_INVALID','ITEM_INVALID','LOCATION_OR_ITEM_INVALID','EVIDENCE_INVALID','YIELD_INVALID','PRICE_BASIS_REQUIRED','RECIPE_COMPONENT_INVALID','UNIT_CONVERSION_MISSING','PURCHASE_CONFIRM_REQUIRED','RECEIPT_QUANTITY_EXCEEDED','EXPIRY_INVALID','STOCK_OPENING_REQUIRED','STOCK_INSUFFICIENT','STOCK_OPENING_REQUIRED_OR_INSUFFICIENT','STOCK_COUNT_COVERAGE_REQUIRED','STOCK_COUNT_LOT_OMITTED','STOCK_COUNT_BASELINE_STALE','STOCK_COUNT_SEQUENCE_INVALID','STOCK_COUNT_WATERMARK_INVALID','STOCK_COUNT_BASELINE_MISMATCH','STOCK_COUNT_REVISION_CONFLICT','COUNT_TIME_INVALID','STOCK_PERIOD_LOCKED','STOCK_LATE_MOVE_REQUIRES_RECONCILIATION','STOCK_BEFORE_CUTOVER_OR_POLICY_PAUSED','STOCK_UNUSABLE_LOT','LOT_INVALID','COMMAND_UNSUPPORTED']);
      const dbCode=commandCodes.has(result?.message)?result.message:result?.code==='23505'?'ALREADY_EXISTS':result?.code==='23503'?'REFERENCE_CONFLICT':['23514','23502','22P02','22003','22007','22008'].includes(result?.code)?'INVALID_INPUT':null;
      if(dbCode)throw new CostingError(dbCode,'관리 요청을 확인해 주세요.');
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
    async supplierWorker(action,payload) { return readJson('/rest/v1/rpc/timefit_food_supplier_worker',{token:serviceKey,method:'POST',body:{p_action:action,p_payload:payload}}); },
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

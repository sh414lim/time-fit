import { randomUUID } from 'node:crypto';
import { CostingError } from '../../shared/costing/decimal.js';
import { uuid, scalar } from '../domain/costing/contracts.js';
import { bearerToken } from '../domain/costing/auth.js';
import { costingGatewayFromEnvironment } from '../domain/costing/rpcClient.js';
import { moduleSettingsDto, stockSummaryDto } from '../domain/costing/readModels.js';
import { testMenuEstimatesDto } from '../domain/costing/testEstimates.js';

const PUBLIC_ERRORS = Object.freeze({
  SESSION_REQUIRED: [401, '로그인이 필요합니다.'],
  SCOPE_FORBIDDEN: [403, '이 업무의 접근 권한이 없습니다.'],
  FEATURE_NOT_ENABLED: [403, '아직 활성화되지 않은 기능입니다.'],
  INVALID_INPUT: [400, '조회 조건의 형식을 확인해 주세요.'],
  SERVICE_UNAVAILABLE: [503, '재고 서비스를 확인할 수 없습니다. 잠시 후 다시 시도해 주세요.'],
  UPSTREAM_RESPONSE_INVALID: [503, '재고 응답을 확인할 수 없습니다. 잠시 후 다시 조회해 주세요.'],
});

export function createCostingReadHandler(kind, { gatewayFactory = costingGatewayFromEnvironment } = {}) {
  if (!['summary','settings','test-estimates'].includes(kind)) throw new TypeError('Unsupported read handler');
  return async (req, res) => {
    const requestId = randomUUID();
    res.setHeader?.('Cache-Control', 'private, no-store');
    if (req.method !== 'GET') {
      res.setHeader?.('Allow', 'GET');
      return res.status(405).json({ ok: false, code: 'METHOD_NOT_ALLOWED', error: 'GET 요청만 사용할 수 있습니다.', requestId });
    }
    try {
      const token = bearerToken(req);
      const query = req.query || {};
      const allowed = kind === 'summary' ? ['route','organizationId','locationId','itemId'] : ['route','organizationId'];
      if (Object.keys(query).some(key => !allowed.includes(key))) throw new CostingError('INVALID_INPUT', '허용되지 않은 조회 조건입니다.');
      const organizationId = uuid(scalar(query.organizationId, 'organizationId'), 'organizationId');
      const locationId = kind === 'summary' && query.locationId != null ? uuid(scalar(query.locationId, 'locationId'), 'locationId') : null;
      const itemId = kind === 'summary' && query.itemId != null ? uuid(scalar(query.itemId, 'itemId'), 'itemId') : null;
      const gateway = gatewayFactory(); const auth = await gateway.authenticate(token);
      await gateway.organizationAccess(auth, organizationId);
      const settings = moduleSettingsDto(await gateway.rpcAsUser(auth, 'timefit_food_module_settings', { p_organization_id: organizationId }), organizationId);
      if (kind === 'settings') return res.status(200).json({ ok: true, data: settings, requestId });
      if (!settings.pilotApproved) throw new CostingError('FEATURE_NOT_ENABLED', '아직 활성화되지 않은 기능입니다.');
      if (kind==='test-estimates') {
        const raw=await gateway.rpcAsUser(auth,'timefit_food_test_menu_estimates',{ p_organization_id:organizationId });
        return res.status(200).json({ ok:true,data:testMenuEstimatesDto(raw,organizationId),requestId });
      }
      // The RPC independently verifies the actual user's location permissions.
      const raw = await gateway.rpcAsUser(auth, 'timefit_food_stock_quantities', { p_organization_id: organizationId, p_location_id: locationId, p_item_id: itemId });
      return res.status(200).json({ ok: true, data: stockSummaryDto(raw, organizationId), requestId });
    } catch (error) {
      const code = error instanceof CostingError && PUBLIC_ERRORS[error.code] ? error.code : 'SERVICE_UNAVAILABLE';
      const [status, message] = PUBLIC_ERRORS[code];
      return res.status(status).json({ ok: false, code, error: message, requestId });
    }
  };
}

export const stockSummary = createCostingReadHandler('summary');
export const moduleSettings = createCostingReadHandler('settings');
export const testMenuEstimates = createCostingReadHandler('test-estimates');

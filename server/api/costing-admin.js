import { randomUUID } from 'node:crypto';
import { CostingError } from '../../shared/costing/decimal.js';
import { normalizeAdminCommand } from '../../shared/costing/adminContracts.js';
import { uuid,scalar } from '../domain/costing/contracts.js';
import { bearerToken } from '../domain/costing/auth.js';
import { adminWorkspaceDto,adminCommandDto } from '../domain/costing/adminModels.js';
import { costingGatewayFromEnvironment } from '../domain/costing/rpcClient.js';

export const ADMIN_ERRORS=Object.freeze({
  SESSION_REQUIRED:[401,'로그인이 필요합니다.'],SCOPE_FORBIDDEN:[403,'사업장 관리자만 이 기능을 사용할 수 있습니다.'],
  INVALID_INPUT:[400,'입력값의 형식과 필수 항목을 확인해 주세요.'],REVISION_INVALID:[400,'기준 버전을 확인해 주세요.'],
  DECIMAL_INVALID:[400,'숫자의 형식을 확인해 주세요.'],DECIMAL_RANGE:[400,'수량·금액의 입력 범위를 확인해 주세요.'],DECIMAL_OVERFLOW:[400,'숫자의 입력 범위를 초과했습니다.'],PRECISION_EXCEEDED:[400,'소수 자릿수를 확인해 주세요.'],
  FEATURE_NOT_ENABLED:[403,'재고 기록을 활성화한 뒤 다시 진행해 주세요.'],NOT_FOUND:[404,'항목을 찾을 수 없습니다. 새로고침해 주세요.'],
  REVISION_CONFLICT:[409,'다른 작업에서 변경된 자료입니다. 새로고침한 뒤 다시 수정해 주세요.'],IDEMPOTENCY_INPUT_CONFLICT:[409,'같은 요청 식별자로 다른 내용을 저장할 수 없습니다.'],
  ALREADY_EXISTS:[409,'같은 이름·문서 번호·입고 번호 또는 증빙이 이미 등록되어 있습니다.'],REFERENCE_CONFLICT:[409,'연결된 자료를 확인해 주세요.'],
  CONFIRMED_IMMUTABLE:[409,'확정한 자료는 이력을 보존합니다. 추가 기록이나 실사로 정정해 주세요.'],
  ITEM_STOCK_REMAINS:[409,'남아 있는 재고를 처리한 뒤 재료를 보관해 주세요.'],LOCATION_STOCK_REMAINS:[409,'남아 있는 재고를 이동·실사한 뒤 위치를 보관해 주세요.'],
  CATEGORY_INVALID:[400,'사용 중인 카테고리를 선택해 주세요.'],SUPPLIER_INVALID:[400,'사용 중인 발주처를 선택해 주세요.'],LOCATION_INVALID:[400,'사용 중인 재고 위치를 선택해 주세요.'],ITEM_INVALID:[400,'사용 중인 재료를 선택해 주세요.'],LOCATION_OR_ITEM_INVALID:[400,'재료와 재고 위치를 확인해 주세요.'],EVIDENCE_INVALID:[400,'같은 사업장의 중복되지 않은 증빙을 선택해 주세요.'],
  ITEM_IDENTITY_FIXED:[409,'기존 기록의 재료 종류·기준 단위는 바꿀 수 없습니다. 새 재료로 등록해 주세요.'],
  YIELD_INVALID:[400,'수율은 0 초과 100% 이하로 입력해 주세요.'],PRICE_BASIS_REQUIRED:[400,'매입가의 부가세 기준을 선택해 주세요.'],RECIPE_COMPONENT_INVALID:[400,'재료·수량·공개된 프렙 레시피와 단위를 확인해 주세요.'],UNIT_CONVERSION_MISSING:[400,'단위를 환산할 밀도 또는 개당 중량을 등록해 주세요.'],
  PURCHASE_CONFIRM_REQUIRED:[409,'매입을 먼저 확정해 주세요.'],RECEIPT_QUANTITY_EXCEEDED:[409,'남은 매입 수량보다 많이 입고할 수 없습니다. 이미 등록된 입고를 확인해 주세요.'],EXPIRY_INVALID:[400,'사용기한은 현재보다 이후로 입력해 주세요.'],
  STOCK_OPENING_REQUIRED:[409,'먼저 해당 재료·위치의 기초 실사를 확정해 주세요. 실제 수량이 0이면 0개로 실사해 주세요.'],STOCK_INSUFFICIENT:[409,'사용 가능한 재고가 부족합니다. 수량·보류·사용기한을 확인해 주세요.'],STOCK_OPENING_REQUIRED_OR_INSUFFICIENT:[409,'기초 실사 또는 사용 가능한 재고가 부족합니다.'],STOCK_COUNT_COVERAGE_REQUIRED:[409,'해당 재료의 모든 로트와 보류 수량을 실사해 주세요.'],STOCK_COUNT_LOT_OMITTED:[409,'실사에서 빠진 로트가 있습니다. 최신 수량을 불러와 다시 실사해 주세요.'],STOCK_COUNT_BASELINE_STALE:[409,'실사 기준 이후에 재고가 변경됐습니다. 최신 재고로 실사를 다시 작성해 주세요.'],STOCK_COUNT_SEQUENCE_INVALID:[409,'실사 종류와 이미 확정된 기초·최근 실사를 확인해 주세요.'],STOCK_COUNT_WATERMARK_INVALID:[409,'실사 기준 버전이 변경됐습니다. 새로고침해 주세요.'],STOCK_COUNT_BASELINE_MISMATCH:[409,'실사 기준 수량이 변경됐습니다. 다시 작성해 주세요.'],STOCK_COUNT_REVISION_CONFLICT:[409,'실사가 변경됐습니다. 새로고침해 주세요.'],COUNT_TIME_INVALID:[400,'실사 일시는 현재까지 최근 30일 이내여야 합니다.'],STOCK_PERIOD_LOCKED:[409,'마감한 기간에는 재고를 변경할 수 없습니다.'],STOCK_LATE_MOVE_REQUIRES_RECONCILIATION:[409,'최근 실사 이후 일시로 다시 기록해 주세요.'],STOCK_BEFORE_CUTOVER_OR_POLICY_PAUSED:[409,'추적 시작 일시와 중지된 재고 정책을 확인해 주세요.'],STOCK_UNUSABLE_LOT:[409,'보류 또는 사용기한이 지난 재고는 사용할 수 없습니다.'],LOT_INVALID:[400,'로트 정보를 확인해 주세요.'],COMMAND_UNSUPPORTED:[400,'지원하지 않는 관리 작업입니다.'],
  UPSTREAM_RESPONSE_INVALID:[503,'관리 자료를 확인할 수 없습니다. 다시 조회해 주세요.'],SERVICE_UNAVAILABLE:[503,'관리 서비스를 확인할 수 없습니다. 잠시 후 다시 시도해 주세요.'],
});
export function createCostingAdminHandler({gatewayFactory=costingGatewayFromEnvironment}={}){
  return async(req,res)=>{
    const requestId=randomUUID();res.setHeader?.('Cache-Control','private, no-store');
    if(!['GET','POST'].includes(req.method)){res.setHeader?.('Allow','GET, POST');return res.status(405).json({ok:false,code:'METHOD_NOT_ALLOWED',error:'GET·POST 요청만 사용할 수 있습니다.',requestId});}
    try{
      const token=bearerToken(req),gateway=gatewayFactory();let organizationId,command;
      if(req.method==='GET'){
        if(Object.keys(req.query||{}).some(k=>!['route','organizationId','locationId'].includes(k)))throw new CostingError('INVALID_INPUT','');
        organizationId=uuid(scalar(req.query?.organizationId,'organizationId'));
      }else{
        const body=req.body;
        if(!body||typeof body!=='object'||Array.isArray(body)||JSON.stringify(body).length>150000||Object.keys(body).some(k=>!['organizationId','action','payload','requestId'].includes(k)))throw new CostingError('INVALID_INPUT','');
        organizationId=uuid(body.organizationId);command=normalizeAdminCommand({action:body.action,payload:body.payload,requestId:body.requestId});
      }
      const auth=await gateway.authenticate(token),access=await gateway.organizationAccess(auth,organizationId);
      if(!access.isOrganizationAdmin)throw new CostingError('SCOPE_FORBIDDEN','');
      if(req.method==='GET'){
        const locationId=req.query?.locationId?uuid(scalar(req.query.locationId,'locationId')):null;
        const raw=await gateway.rpcAsUser(auth,locationId?'timefit_food_admin_workspace_at_location':'timefit_food_admin_workspace',{p_organization_id:organizationId,...(locationId?{p_location_id:locationId}:{})});
        return res.status(200).json({ok:true,data:adminWorkspaceDto(raw,organizationId),requestId});
      }
      const raw=await gateway.rpcAsUser(auth,'timefit_food_admin_command',{p_organization_id:organizationId,p_action:command.action,p_payload:command.payload,p_request_id:command.requestId});
      return res.status(200).json({ok:true,data:adminCommandDto(raw,organizationId,command.action),requestId});
    }catch(e){
      const code=e instanceof CostingError&&ADMIN_ERRORS[e.code]?e.code:'SERVICE_UNAVAILABLE';const [status,error]=ADMIN_ERRORS[code];
      return res.status(status).json({ok:false,code,error,requestId});
    }
  };
}
export default createCostingAdminHandler();

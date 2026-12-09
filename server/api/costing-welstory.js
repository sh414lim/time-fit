import { randomUUID } from 'node:crypto';
import { CostingError } from '../../shared/costing/decimal.js';
import { adminId } from '../../shared/costing/adminContracts.js';
import { parseWelstoryResponse, welstoryObject, normalizeWelstoryDraft, welstoryTotals, welstoryPackSuggestion, welstoryNeedsAdjustment } from '../../shared/costing/welstory.js';
import { bearerToken } from '../domain/costing/auth.js';
import { uuid,scalar } from '../domain/costing/contracts.js';
import { costingGatewayFromEnvironment } from '../domain/costing/rpcClient.js';
import { ADMIN_ERRORS } from './costing-admin.js';

const ERRORS={...ADMIN_ERRORS,WELSTORY_SETUP_REQUIRED:[409,'자료 저장 연결을 준비하고 있습니다. 응답 자료 미리보기는 사용할 수 있습니다.'],WELSTORY_INPUT_INVALID:[400,'웰스토리 입고 응답 자료를 확인해 주세요.'],WELSTORY_MAPPING_CONFLICT:[409,'같은 원본 자료가 다른 발주처·위치로 이미 저장되어 있습니다. 기존 연결을 확인해 주세요.'],WELSTORY_SNAPSHOT_CONFLICT:[409,'같은 회사·입고 사업장·날짜의 매입이 이미 있습니다. 변경된 자료는 기존 매입과 비교해 주세요.'],WELSTORY_RETURN_REVIEW_REQUIRED:[409,'교환·반품 또는 0 수량은 별도 확인이 필요합니다. 자동 매입 초안으로 만들 수 없습니다.'],WELSTORY_UNIT_REVIEW_REQUIRED:[400,'재료 기준 단위와 포장당 환산량을 확인해 주세요.'],WELSTORY_SOURCE_FIXED:[409,'가져온 매입의 발주처·입고 위치·출처는 변경할 수 없습니다.']};
function documents(payload){
  if(!Array.isArray(payload.documents)||payload.documents.length<1||payload.documents.length>10)throw new CostingError('WELSTORY_INPUT_INVALID','일별 입고 응답 파일을 1~10개 선택해 주세요.');
  const docs=payload.documents.map(parseWelstoryResponse);
  if(new Set(docs.map(d=>[d.companyCode,d.siteCode,d.date].join(':'))).size!==docs.length)throw new CostingError('WELSTORY_INPUT_INVALID','같은 회사·사업장·날짜의 자료는 한 번에 하나만 선택해 주세요.');
  return docs;
}
export function welstoryWorkspaceDto(raw,organizationId){
  try{
    if(raw?.organizationId!==organizationId||!Array.isArray(raw.sources)||raw.sources.length>50||!Number.isSafeInteger(raw.totalSources)||raw.totalSources<raw.sources.length)throw Error();
    return {organizationId,totalSources:raw.totalSources,truncated:raw.totalSources>raw.sources.length,serverApiConnected:false,sources:raw.sources.map(s=>{
      const doc=parseWelstoryResponse({mainList:s.document.rows,summaryList:s.document.summaries});
      if(s.document.companyCode!==doc.companyCode||s.document.siteCode!==doc.siteCode||s.document.date!==doc.date||!['review_required','matched'].includes(s.status)||typeof s.importedAt!=='string'||!Number.isFinite(Date.parse(s.importedAt))||!(/^[a-f0-9]{64}$/).test(s.contentHash))throw Error();
      return {id:uuid(s.id),supplierId:uuid(s.supplierId),locationId:uuid(s.locationId),status:s.status,importedAt:s.importedAt,contentHash:s.contentHash,purchaseId:s.purchaseId===null?null:uuid(s.purchaseId),document:doc,totals:welstoryTotals(doc),needsAdjustment:welstoryNeedsAdjustment(doc)};
    })};
  }catch{throw new CostingError('UPSTREAM_RESPONSE_INVALID','가져온 자료의 저장 결과를 확인할 수 없습니다.');}
}
export function createWelstoryHandler({gatewayFactory=costingGatewayFromEnvironment}={}){
  return async(req,res)=>{
    const requestId=randomUUID();res.setHeader?.('Cache-Control','private, no-store');
    if(!['GET','POST'].includes(req.method)){res.setHeader?.('Allow','GET, POST');return res.status(405).json({ok:false,code:'METHOD_NOT_ALLOWED',error:'GET·POST 요청만 사용할 수 있습니다.',requestId});}
    try{
      let organizationId,action,payload,commandId=null;
      if(req.method==='GET'){
        if(Object.keys(req.query||{}).some(k=>!['route','organizationId'].includes(k)))throw new CostingError('INVALID_INPUT','');
        organizationId=uuid(scalar(req.query?.organizationId,'organizationId'));action='list';payload={};
      }else{
        const body=welstoryObject(req.body,['organizationId','action','payload','requestId']);
        if(JSON.stringify(body).length>850000)throw new CostingError('WELSTORY_INPUT_INVALID','응답 자료는 전체 850KB 이하로 선택해 주세요.');
        organizationId=uuid(body.organizationId);commandId=adminId(body.requestId);action=body.action;payload=body.payload;
        if(!['preview','stage','draft'].includes(action))throw new CostingError('COMMAND_UNSUPPORTED','');
      }
      const gateway=gatewayFactory(),auth=await gateway.authenticate(bearerToken(req)),access=await gateway.organizationAccess(auth,organizationId);
      if(!access.isOrganizationAdmin)throw new CostingError('SCOPE_FORBIDDEN','');
      if(action==='preview'){
        welstoryObject(payload,['documents']);
        return res.status(200).json({ok:true,data:{organizationId,documents:documents(payload).map(doc=>({document:doc,totals:welstoryTotals(doc),needsAdjustment:welstoryNeedsAdjustment(doc),packSuggestions:doc.rows.map(welstoryPackSuggestion)}))},requestId});
      }
      if(action==='stage'){
        welstoryObject(payload,['documents','mappings']);
        const docs=documents(payload);
        if(!Array.isArray(payload.mappings)||payload.mappings.length!==new Set(docs.map(d=>d.companyCode+':'+d.siteCode)).size)throw new CostingError('WELSTORY_INPUT_INVALID','사업장별 발주처와 입고 위치를 연결해 주세요.');
        const mappings=payload.mappings.map(m=>{welstoryObject(m,['companyCode','siteCode','supplierId','locationId']);if(!/^\d{6}$/.test(m.companyCode)||!/^\d{6}$/.test(m.siteCode))throw new CostingError('WELSTORY_INPUT_INVALID','');return {...m,supplierId:adminId(m.supplierId),locationId:adminId(m.locationId)};});
        if(new Set(mappings.map(m=>m.companyCode+':'+m.siteCode)).size!==mappings.length)throw new CostingError('WELSTORY_INPUT_INVALID','사업장 연결이 중복되었습니다.');
        payload={documents:docs.map(document=>{const m=mappings.find(m=>m.companyCode===document.companyCode&&m.siteCode===document.siteCode);if(!m)throw new CostingError('WELSTORY_INPUT_INVALID','입고 사업장 연결을 확인해 주세요.');return {document,supplierId:m.supplierId,locationId:m.locationId};})};
      }
      if(action==='draft')payload=normalizeWelstoryDraft(payload);
      const raw=await gateway.rpcAsUser(auth,'timefit_food_welstory',{p_organization_id:organizationId,p_action:action,p_payload:payload,p_request_id:commandId});
      const data=welstoryWorkspaceDto(raw,organizationId);
      return res.status(200).json({ok:true,data,requestId});
    }catch(e){
      const code=e instanceof CostingError&&ERRORS[e.code]?e.code:'SERVICE_UNAVAILABLE', [status,message]=ERRORS[code];
      return res.status(status).json({ok:false,code,error:code==='WELSTORY_INPUT_INVALID'&&e.message?e.message:message,requestId});
    }
  };
}
export default createWelstoryHandler();

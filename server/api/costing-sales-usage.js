import { randomUUID } from 'node:crypto';
import { salesRange } from '../../shared/costing/salesUsage.js';
import { normalizeDecimal,CostingError } from '../../shared/costing/decimal.js';
import { uuid,scalar } from '../domain/costing/contracts.js';
import { bearerToken } from '../domain/costing/auth.js';
import { costingGatewayFromEnvironment } from '../domain/costing/rpcClient.js';
import { ADMIN_ERRORS } from './costing-admin.js';

export function salesUsageDto(raw,organizationId,range){
  const bad=()=>{throw new CostingError('UPSTREAM_RESPONSE_INVALID','');};
  if(!raw||raw.organizationId!==organizationId||raw.from!==range.from||raw.to!==range.to||raw.matching!=='category_name'||!Number.isFinite(Date.parse(raw.asOf))||raw.sourceLastSyncedAt!==null&&!Number.isFinite(Date.parse(raw.sourceLastSyncedAt))||!Number.isSafeInteger(raw.orderCount)||raw.orderCount<0||!Number.isSafeInteger(raw.invalidLineCount)||raw.invalidLineCount<0||typeof raw.truncated!=='boolean'||!Array.isArray(raw.rows)||raw.rows.length>2000)bad();
  try{return {organizationId,...range,asOf:raw.asOf,sourceLastSyncedAt:raw.sourceLastSyncedAt,orderCount:raw.orderCount,invalidLineCount:raw.invalidLineCount,truncated:raw.truncated,matching:'category_name',rows:raw.rows.map(r=>{if(typeof r.key!=='string'||! /^[a-f0-9]{32}$/.test(r.key)||typeof r.name!=='string'||!r.name||r.name.length>200||typeof r.category!=='string'||r.category.length>100)bad();return {key:r.key,name:r.name,category:r.category,quantity:normalizeDecimal(r.quantity,'quantity',{positive:true}),grossBeforeDiscounts:r.grossBeforeDiscounts==null?null:normalizeDecimal(r.grossBeforeDiscounts,'amount',{nonnegative:true})};})};}catch{bad();}
}
export function createSalesUsageHandler({gatewayFactory=costingGatewayFromEnvironment}={}){
  return async(req,res)=>{
    const requestId=randomUUID();res.setHeader?.('Cache-Control','private, no-store');if(req.method!=='GET'){res.setHeader?.('Allow','GET');return res.status(405).json({ok:false,code:'METHOD_NOT_ALLOWED',error:'GET 요청만 가능합니다.',requestId});}
    try{const token=bearerToken(req);if(Object.keys(req.query||{}).some(k=>!['route','organizationId','from','to'].includes(k)))throw new CostingError('INVALID_INPUT','');const organizationId=uuid(scalar(req.query.organizationId,'organizationId')),range=salesRange(scalar(req.query.from,'from'),scalar(req.query.to,'to')),gateway=gatewayFactory(),auth=await gateway.authenticate(token),access=await gateway.organizationAccess(auth,organizationId);if(!access.isOrganizationAdmin)throw new CostingError('SCOPE_FORBIDDEN','');const raw=await gateway.rpcAsUser(auth,'timefit_food_sales_usage',{p_organization_id:organizationId,p_from:range.from,p_to:range.to});return res.status(200).json({ok:true,data:salesUsageDto(raw,organizationId,range),requestId});}
    catch(e){const code=e instanceof CostingError&&ADMIN_ERRORS[e.code]?e.code:'SERVICE_UNAVAILABLE';const [status,error]=ADMIN_ERRORS[code];return res.status(status).json({ok:false,code,error,requestId});}
  };
}
export default createSalesUsageHandler();

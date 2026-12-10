import { randomUUID } from 'node:crypto';
import { CostingError } from '../../shared/costing/decimal.js';
import { PROCUREMENT_READS,PROCUREMENT_ACTIONS,PROCUREMENT_ERRORS,procurementFilters,procurementCommand } from '../../shared/costing/procurement.js';
import { uuid,scalar } from '../domain/costing/contracts.js';
import { bearerToken } from '../domain/costing/auth.js';
import { costingGatewayFromEnvironment } from '../domain/costing/rpcClient.js';
import { ADMIN_ERRORS } from './costing-admin.js';
const errors={...ADMIN_ERRORS,...PROCUREMENT_ERRORS};
export function createProcurementHandler(path,{gatewayFactory=costingGatewayFromEnvironment}={}){
 return async(req,res)=>{
  const requestId=randomUUID();res.setHeader?.('Cache-Control','private, no-store');
  if(!((req.method==='GET'&&PROCUREMENT_READS[path])||(req.method==='POST'&&PROCUREMENT_ACTIONS[path]))){res.setHeader?.('Allow',[PROCUREMENT_READS[path]?'GET':null,PROCUREMENT_ACTIONS[path]?'POST':null].filter(Boolean).join(', '));return res.status(405).json({ok:false,code:'METHOD_NOT_ALLOWED',error:'지원하지 않는 요청입니다.',requestId});}
  try{
   let organizationId,filters,command;
   if(req.method==='GET'){const {route,organizationId:org,...q}=req.query||{};organizationId=uuid(scalar(org,'organizationId'));filters=procurementFilters(q);if(path==='procurement-detail'&&!filters.documentId||path==='supplier-sync'&&!filters.runId)throw new CostingError('INVALID_INPUT','');}
   else{const body=req.body;if(!body||typeof body!=='object'||Array.isArray(body)||JSON.stringify(body).length>150000||Object.keys(body).some(k=>!['organizationId','action','payload','requestId'].includes(k)))throw new CostingError('INVALID_INPUT','');organizationId=uuid(body.organizationId);const {organizationId:_,...cmd}=body;command=procurementCommand(path,cmd);}
   const g=gatewayFactory(),auth=await g.authenticate(bearerToken(req)),access=await g.organizationAccess(auth,organizationId);if(!access.isOrganizationAdmin)throw new CostingError('SCOPE_FORBIDDEN','');
   const data=await g.rpcAsUser(auth,req.method==='GET'?'timefit_food_procurement_read':'timefit_food_procurement_command',req.method==='GET'?{p_organization_id:organizationId,p_view:PROCUREMENT_READS[path],p_filters:filters}:{p_organization_id:organizationId,p_action:command.action,p_payload:command.payload,p_request_id:command.requestId});
   if(data?.organizationId!==organizationId||JSON.stringify(data).length>1500000)throw new CostingError('UPSTREAM_RESPONSE_INVALID','');
   if(path==='price-history'&&data.hasMore)data.rows=data.rows.slice(0,data.limit);
   return res.status(200).json({ok:true,data,requestId});
  }catch(e){const code=e instanceof CostingError&&errors[e.code]?e.code:'SERVICE_UNAVAILABLE';const [status,error]=errors[code];return res.status(status).json({ok:false,code,error,requestId});}
 };
}

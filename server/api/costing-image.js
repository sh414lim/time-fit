import { randomUUID } from 'node:crypto';
import { bearerToken } from '../domain/costing/auth.js';
import { uuid,scalar } from '../domain/costing/contracts.js';
import { CostingError } from '../../shared/costing/decimal.js';
import { imagePath } from '../../shared/costing/itemMedia.js';
import { costingGatewayFromEnvironment } from '../domain/costing/rpcClient.js';
import { createImageStore,decodeImage } from '../domain/costing/imageStore.js';
import { ADMIN_ERRORS } from './costing-admin.js';

export function createCostingImageHandler({gatewayFactory=costingGatewayFromEnvironment,storeFactory=createImageStore}={}){
  return async(req,res)=>{
    const requestId=randomUUID();res.setHeader?.('Cache-Control','private, no-store');
    if(!['GET','POST'].includes(req.method)){res.setHeader?.('Allow','GET, POST');return res.status(405).json({ok:false,code:'METHOD_NOT_ALLOWED',error:'요청 방법을 확인해 주세요.',requestId});}
    try{
      const token=bearerToken(req),input=req.method==='POST'?req.body:req.query;
      if(!input||typeof input!=='object'||Array.isArray(input)||Object.keys(input).some(k=>!(req.method==='POST'?['organizationId','file']:['route','organizationId','path']).includes(k)))throw new CostingError('INVALID_INPUT','');
      const organizationId=uuid(scalar(input.organizationId,'organizationId'));
      if(req.method==='POST')decodeImage(input.file);else imagePath(scalar(input.path,'path'),organizationId);
      const gateway=gatewayFactory(),auth=await gateway.authenticate(token),access=await gateway.organizationAccess(auth,organizationId);
      if(!access.isOrganizationAdmin)throw new CostingError('SCOPE_FORBIDDEN','');
      const store=storeFactory();const data=req.method==='POST'?await store.upload(organizationId,auth.userId,input.file):await store.sign(input.path,organizationId);
      return res.status(200).json({ok:true,data,requestId});
    }catch(e){const code=e instanceof CostingError&&ADMIN_ERRORS[e.code]?e.code:'SERVICE_UNAVAILABLE';const [status,error]=ADMIN_ERRORS[code];return res.status(status).json({ok:false,code,error,requestId});}
  };
}
export default createCostingImageHandler();

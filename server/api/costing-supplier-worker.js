import { timingSafeEqual } from 'node:crypto';
import { costingGatewayFromEnvironment } from '../domain/costing/rpcClient.js';
// Only reviewed official provider adapters belong here. A browser login session
// cannot supply a server credential or establish a vendor API contract.
export const supplierAdapters=Object.freeze({});
export async function runSupplierJobs({gateway,adapters=supplierAdapters,maxJobs=3,now=Date.now,budgetMs=45000}={}){
 const started=now(),results=[];await gateway.supplierWorker('tick',{});
 for(let n=0;n<maxJobs&&now()-started<budgetMs;n++){
  const {job}=await gateway.supplierWorker('claim',{});if(!job)break;
  let documents;
  try{
   const adapter=adapters[job.provider];
   if(!job.connectionActive||!adapter)throw Object.assign(Error('setup'),{code:'SUPPLIER_SETUP_REQUIRED'});
   documents=await adapter.collect(job,{signal:AbortSignal.timeout(Math.min(20000,budgetMs-(now()-started)))});
   results.push(await gateway.supplierWorker('complete',{jobId:job.id,leaseToken:job.leaseToken,documents}));
  }catch(e){
   const errorCode=['SUPPLIER_SETUP_REQUIRED','SUPPLIER_RESPONSE_INVALID','RATE_LIMITED'].includes(e.code)?e.code:'SUPPLIER_UNAVAILABLE';
   results.push(await gateway.supplierWorker('fail',{jobId:job.id,leaseToken:job.leaseToken,errorCode}));
  }
 }
 return {processed:results.length,statuses:results.map(r=>r.status)};
}
export function createSupplierWorkerHandler({gatewayFactory=costingGatewayFromEnvironment,secret=()=>process.env.CRON_SECRET,run=runSupplierJobs}={}){
 return async(req,res)=>{
  res.setHeader?.('Cache-Control','private, no-store');
  if(!['GET','POST'].includes(req.method)){res.setHeader?.('Allow','GET, POST');return res.status(405).json({ok:false,code:'METHOD_NOT_ALLOWED'});}
  const expected=secret(),actual=req.headers?.authorization;
  const ok=typeof expected==='string'&&expected.length>=16&&typeof actual==='string'&&Buffer.byteLength(actual)===Buffer.byteLength('Bearer '+expected)&&timingSafeEqual(Buffer.from(actual),Buffer.from('Bearer '+expected));
  if(!ok)return res.status(401).json({ok:false,code:'SESSION_REQUIRED'});
  try{return res.status(200).json({ok:true,...await run({gateway:gatewayFactory()})});}
  catch{return res.status(503).json({ok:false,code:'SERVICE_UNAVAILABLE'});}
 };
}
export default createSupplierWorkerHandler();

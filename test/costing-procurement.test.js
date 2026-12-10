import test from 'node:test';
import assert from 'node:assert/strict';
import { procurementCommand,procurementFilters,priceTrend } from '../shared/costing/procurement.js';
import { createProcurementHandler } from '../server/api/_costing-procurement.js';
import { createSupplierWorkerHandler,runSupplierJobs } from '../server/api/costing-supplier-worker.js';
import { clearProcurementCache,procurementScope,writeProcurementCache,readProcurementCache,currentProcurementView } from '../src/features/costing/procurementCache.js';
const org='00000000-0000-4000-8000-000000000001',id='00000000-0000-4000-8000-000000000002';
const res=()=>({statusCode:200,headers:{},setHeader(k,v){this.headers[k]=v;},status(s){this.statusCode=s;return this;},json(v){this.body=v;return this;}});
const row=(day,amount,extra={})=>({documentDate:day,purchaseLineId:day+amount,locationId:'A',supplierId:'S',itemId:'I',event:{amount,quantity:'100',businessDate:day,comparisonKey:'I:g:KRW:gross:manual'},...extra});
test('decimal unit cost and percent change use exact rational arithmetic',()=>{const r=priceTrend([row('2026-12-08','300'),row('2026-12-09','330')]);assert.equal(r[1].unitCost,'3.3');assert.equal(r[1].trend.percent,'10');});
test('same-day ambiguity and supplier/workplace/basis boundaries never imply a trend',()=>{
 const list=[row('2026-12-08','300'),row('2026-12-08','400'),row('2026-12-09','500'),row('2026-12-10','600',{locationId:'B'})];const r=priceTrend(list);assert(r[0].ambiguous);assert(r[1].ambiguous);assert.equal(r[2].trend,null);assert.equal(r[3].trend,null);
 assert.equal(priceTrend([row('2026-12-08','300'),row('2026-12-09','400',{supplierId:'OTHER'})])[1].trend,null);
});
test('negative and numeric JSON input cannot enter quantity commands',()=>{
 const base={action:'inspection.save',requestId:id,payload:{documentId:id,expectedSourceRevision:'1',deliveryNumber:'REAL',receivedAt:'2026-12-10T01:00:00Z',lines:[{sourceLineId:id,lineKey:'1',itemId:null,itemVersionId:null,baseQuantityPerPack:null,deliveredBaseQuantity:null,acceptedTargetBaseQuantity:1,rejectedTargetBaseQuantity:'0',resolution:'pending'}]}};
 assert.throws(()=>procurementCommand('receipt-inspections',base));base.payload.lines[0].acceptedTargetBaseQuantity='-1';assert.throws(()=>procurementCommand('receipt-inspections',base));
});
test('confirmation needs acknowledgement, revision strings and unique line IDs',()=>{
 const p={inspectionId:id,expectedRevision:'9007199254740993',expectedSourceRevision:'2',lineIds:[id],acknowledged:true};assert.equal(procurementCommand('receipt-inspections',{action:'inspection.confirm',requestId:id,payload:p}).payload.expectedRevision,p.expectedRevision);
 for(const q of [{...p,acknowledged:false},{...p,lineIds:[id,id]},{...p,leaseToken:id}])assert.throws(()=>procurementCommand('receipt-inspections',{action:'inspection.confirm',requestId:id,payload:q}));
});
test('strict filters reject arrays, invalid dates, unbounded pagination and injected keys',()=>{for(const q of [{dateFrom:'2026-02-31'},{locationId:[id]},{limit:'101'},{offset:'10001'},{credentialRef:'x'}])assert.throws(()=>procurementFilters(q));assert.deepEqual(procurementFilters({locationId:id,limit:'50'}),{locationId:id,limit:'50'});});
test('administrator API denies non-admin before RPC; errors contain no upstream details',async()=>{
 let called=false;const gatewayFactory=()=>({authenticate:async()=>({userId:id}),organizationAccess:async()=>({isOrganizationAdmin:false}),rpcAsUser:async()=>{called=true;}});const r=res();await createProcurementHandler('procurement-daily',{gatewayFactory})({method:'GET',headers:{authorization:'Bearer session'},query:{organizationId:org}},r);assert.equal(r.statusCode,403);assert.equal(called,false);
 const broken=res();await createProcurementHandler('procurement-daily',{gatewayFactory:()=>{throw Error('secret-value');}})({method:'GET',headers:{authorization:'Bearer session'},query:{organizationId:org}},broken);assert.equal(broken.statusCode,503);assert(!JSON.stringify(broken.body).includes('secret-value'));
});
test('read APIs reject mismatched tenant and worker routes reject ordinary sessions',async()=>{
 const g=()=>({authenticate:async()=>({userId:id}),organizationAccess:async()=>({isOrganizationAdmin:true}),rpcAsUser:async()=>({organizationId:id})});const r=res();await createProcurementHandler('procurement-daily',{gatewayFactory:g})({method:'GET',headers:{authorization:'Bearer session'},query:{organizationId:org}},r);assert.equal(r.statusCode,503);
 const w=res();await createSupplierWorkerHandler({secret:()=> 'long-scheduler-secret',gatewayFactory:()=>{throw Error('MUST_NOT_RUN');}})({method:'POST',headers:{authorization:'Bearer user-session'}},w);assert.equal(w.statusCode,401);
});
test('missing official adapter fails explicitly without returning credential references',async()=>{
 const calls=[];let next=0;const gateway={supplierWorker:async(action,payload)=>{calls.push([action,payload]);if(action==='claim')return {job:next++?null:{id,leaseToken:id,provider:'welstory',credentialRef:'server-reference-only',connectionActive:true}};return {status:'dead'};}};
 const result=await runSupplierJobs({gateway});assert.deepEqual(result,{processed:1,statuses:['dead']});assert.equal(calls.find(([a])=>a==='fail')[1].errorCode,'SUPPLIER_SETUP_REQUIRED');assert(!JSON.stringify(result).includes('server-reference'));
});
test('worker complete and retry use the same leased job and never post receipt or price',async()=>{
 let n=0;const calls=[];const gateway={supplierWorker:async(action,p)=>{calls.push([action,p]);return action==='claim'?{job:n++?null:{id,leaseToken:id,provider:'reviewed',connectionActive:true}}:{status:'succeeded'};}};
 await runSupplierJobs({gateway,adapters:{reviewed:{collect:async()=>[]}}});assert.deepEqual(calls.map(([a])=>a),['tick','claim','complete','claim']);assert.deepEqual(calls[2][1],{jobId:id,leaseToken:id,documents:[]});
});
test('cache is limited to twelve queries and clears when account/workplace changes',()=>{
 clearProcurementCache();procurementScope('user-A:org-A');for(let i=0;i<13;i++)writeProcurementCache(String(i),{n:i});assert.equal(readProcurementCache('0'),null);assert.equal(readProcurementCache('12').n,12);procurementScope('user-B:org-A');assert.equal(readProcurementCache('12'),null);
});

test('tab render cannot reuse a previous response shape, changed filter or tenant',()=>{
 const entry={key:'prices:A:day1',data:{organizationId:org,rows:[]}};
 assert.equal(currentProcurementView(entry,'stock:A:day1',org),null);
 assert.equal(currentProcurementView(entry,'prices:A:day2',org),null);
 assert.equal(currentProcurementView(entry,'prices:A:day1',id),null);
 assert.equal(currentProcurementView(entry,'prices:A:day1',org),entry.data);
});

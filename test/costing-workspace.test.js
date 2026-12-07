import test from 'node:test';
import assert from 'node:assert/strict';
import { canEstimateMenu,canSeeCostingNavigation,createWorkspaceStockLoader,displayDecimal,projectWorkspaceStock } from '../src/features/costing/workspaceModel.js';

const org='00000000-0000-4000-8000-000000000001',other='00000000-0000-4000-8000-000000000002';
const id='00000000-0000-4000-8000-000000000003';
const summary=(organizationId=org)=>({ organizationId,scope:'authorized_locations',aggregation:'per_item_location',asOf:'2026-12-07T10:00:00Z',items:[{ itemId:id,locationId:id,name:'토마토',locationName:'주방',baseUnit:'g',quantityBasis:'unknown_opening',bookQuantity:null,usableQuantity:null,excludedQuantity:'0',lastCountedAt:null,revision:'9007199254740993',qualityFlags:['OPENING_UNKNOWN'] }],missingLocations:[{ itemId:id,locationId:id }],sourceWatermarks:[] });
const api=(data=summary())=>({ getModuleSettings:async organizationId=>({ data:{ organizationId,pilotApproved:true } }),getSummary:async()=>({ data }) });
const context=(managementAccount=null)=>({ session:{ user:{ id:'owner' } },membership:{ organization_id:org,role:'manager',timefit_user_organizations:{ owner_id:'owner' } },isOrganizationOwner:true,managementAccount });
test('ordinary staff and stock-only managers do not gain monetary estimate navigation',()=>{
  assert.equal(canEstimateMenu(context()),true);
  const staff={ ...context(),session:{ user:{ id:'staff' } },isOrganizationOwner:false,membership:{ ...context().membership,role:'employee' } };
  assert.equal(canEstimateMenu(staff),false);
  const stock={ ...staff,managementAccount:{ status:'active',permissions:['stock.view'] } };
  assert.equal(canEstimateMenu(stock),false);assert.equal(canSeeCostingNavigation(stock),true);
  assert.equal(canEstimateMenu({ ...stock,managementAccount:{ status:'active',permissions:['cost.view'] } }),true);
  assert.equal(canEstimateMenu({ ...stock,managementAccount:{ status:'suspended',permissions:['cost.view'] } }),false);
});
test('deferred stock release never calls the network or presents empty inventory as zero',async()=>{
  const states=[];let calls=0;
  const loader=createWorkspaceStockLoader({ api:{ getModuleSettings:()=>{calls++;} },onChange:s=>states.push(s) });
  await loader.refresh(org);assert.equal(calls,0);assert.equal(states.at(-1).kind,'not_enabled');assert.equal(states.at(-1).data,undefined);
});
test('organization ownership has priority while an incomplete delegated role fails closed',()=>{
  assert.equal(canEstimateMenu(context({ status:'suspended',permissions:[] })),true);
  const delegated={ ...context({ permissions:['cost.view'] }),session:{ user:{ id:'other-user' } } };
  assert.equal(canEstimateMenu(delegated),false);
});
test('disabled pilot returns preparation state without querying stock',async()=>{
  const states=[];let calls=0;
  const loader=createWorkspaceStockLoader({ enabled:true,api:{ getModuleSettings:async()=>({ data:{ organizationId:org,pilotApproved:false } }),getSummary:()=>{calls++;} },onChange:s=>states.push(s) });
  await loader.refresh(org);assert.equal(calls,0);assert.equal(states.at(-1).kind,'not_enabled');
});
test('quantity projection preserves unknown, confirmed zero, negative balance and bigint',()=>{
  const raw=summary();const unknown=projectWorkspaceStock(raw,org);assert.equal(unknown.items[0].bookQuantity,null);assert.equal(unknown.items[0].revision,'9007199254740993');
  raw.items[0]={ ...raw.items[0],quantityBasis:'ledger_estimate',bookQuantity:'0',usableQuantity:'-2',unitCost:'PRIVATE',rawSource:'PRIVATE' };
  const result=projectWorkspaceStock(raw,org);assert.equal(result.items[0].bookQuantity,'0');assert.equal(result.items[0].usableQuantity,'-2');assert.equal(JSON.stringify(result).includes('PRIVATE'),false);
  assert.equal(displayDecimal('9007199254740993.12345678'),'9,007,199,254,740,993.12345678');assert.equal(displayDecimal(null),'미확인');
});
test('wrong tenant, malformed numeric values and unknown response states are rejected',()=>{
  assert.throws(()=>projectWorkspaceStock(summary(other),org));
  const numeric=summary();numeric.items[0].excludedQuantity=0;assert.throws(()=>projectWorkspaceStock(numeric,org));
  const mismatch=summary();mismatch.items[0].quantityBasis='ledger_estimate';assert.throws(()=>projectWorkspaceStock(mismatch,org));
});
test('organization switches discard late responses from a prior scope',async()=>{
  let release;const states=[];let aSummaryCalls=0;
  const loader=createWorkspaceStockLoader({ enabled:true,onChange:s=>states.push(s),api:{ getModuleSettings:organizationId=>organizationId===org?new Promise(resolve=>{release=resolve;}):Promise.resolve({ data:{ organizationId,pilotApproved:true } }),getSummary:async organizationId=>{ if(organizationId===org)aSummaryCalls++;return { data:summary(organizationId) }; } } });
  const pending=loader.refresh(org);await loader.refresh(other);release({ data:{ organizationId:org,pilotApproved:true } });await pending;
  assert.equal(aSummaryCalls,0);assert.equal(states.at(-1).organizationId,other);assert.equal(states.at(-1).kind,'ready');
});
test('dispose prevents an outstanding response from publishing after logout or unmount',async()=>{
  let release;const states=[];const loader=createWorkspaceStockLoader({ enabled:true,onChange:s=>states.push(s),api:{ getModuleSettings:()=>new Promise(resolve=>{release=resolve;}) } });
  const pending=loader.refresh(org);loader.dispose();release({ data:{ organizationId:org,pilotApproved:true } });await pending;assert.equal(states.length,1);assert.equal(states[0].kind,'loading');
});
test('refresh failure clears earlier quantities and preserves stable permission states',async()=>{
  for(const [code,kind] of [['SESSION_REQUIRED','signed_out'],['SCOPE_FORBIDDEN','forbidden'],['FEATURE_NOT_ENABLED','not_enabled'],['NETWORK_UNAVAILABLE','unavailable']]) {
    const states=[];const source=api();const loader=createWorkspaceStockLoader({ enabled:true,api:source,onChange:s=>states.push(s) });await loader.refresh(org);
    source.getSummary=async()=>{throw Object.assign(new Error('INTERNAL'),{ code });};await loader.refresh(org);assert.equal(states.at(-1).kind,kind);assert.equal(states.at(-1).data,undefined);
  }
});
test('an empty authorized result is distinct from a deferred or failed query',async()=>{
  const raw=summary();raw.items=[];raw.missingLocations=[];const states=[];const loader=createWorkspaceStockLoader({ enabled:true,api:api(raw),onChange:s=>states.push(s) });
  await loader.refresh(org);assert.equal(states.at(-1).kind,'empty');assert.equal(states.at(-1).data.items.length,0);
});

import test from 'node:test';
import assert from 'node:assert/strict';
import { parseWelstoryResponse,welstoryLineKey,welstoryTotals,welstoryPackSuggestion,welstoryNeedsAdjustment,normalizeWelstoryDraft } from '../shared/costing/welstory.js';
import { createWelstoryHandler,welstoryWorkspaceDto } from '../server/api/costing-welstory.js';
import { CostingError } from '../shared/costing/decimal.js';
import { createCostingGateway } from '../server/domain/costing/rpcClient.js';

const id=n=>'00000000-0000-4000-8000-'+String(n).padStart(12,'0'),org=id(1),supplier=id(2),location=id(3);
export function response({site='123456',qty=24,price=1500,amount=36000,vat=3600,dimension='이탈리아산,500G/PAC',date='20261208'}={}){
  return {summaryList:[{totalprice:amount+vat,purcamt:vat?0:amount,store_typename:'식재료',purczerotaxamt:0,store_type:'L10',stockamt:amount,purctaxamt:vat?amount:0,stockinday:date,taxamt:vat}],mainList:[{stockincode:'N',sellercode:'123456',cateringcode:'654321',amt:amount,messroomcode:site,rejectcode:'00',rejectqty:0,price,unitname:'PAC',cust_no:'A0000001',store_typename:'식재료',dimension,seq_no:1,materialname_s:'스파게티',stockinqty:qty,tax:vat,store_type:'L10',isduty:vat?'1':'0',qualityyn:'N',cust_seq_no:1,materialcode:'1000000001',orderqty:qty,sellername:null,stockinday:date,sellermaterialcode:'1000000001'}]};
}
test('daily response preserves separate site and seller identities and exact net/VAT totals',()=>{
  const gang=parseWelstoryResponse(response()),hall=parseWelstoryResponse(response({site:'123457'}));
  assert.equal(gang.siteCode,'123456');assert.equal(hall.siteCode,'123457');assert.equal(hall.rows[0].sellercode,'123456');
  assert.deepEqual(welstoryTotals(gang),{net:'36000',vat:'3600',gross:'39600'});assert.equal(gang.rows[0].stockinqty,'24');
  assert.deepEqual(welstoryPackSuggestion(gang.rows[0]),{baseUnit:'g',baseQuantityPerPack:'500'});
});
test('fractional quantities are calculated exactly instead of with binary floating arithmetic',()=>{
  const raw=response({qty:3,price:0.1,amount:0.3,vat:0});const d=parseWelstoryResponse(raw);assert.equal(d.rows[0].amt,'0.3');assert.equal(welstoryTotals(d).gross,'0.3');
});
test('pack conversion proposes only an unambiguous quantity in the same purchase unit',()=>{
  const row=parseWelstoryResponse(response()).rows[0];
  assert.deepEqual(welstoryPackSuggestion({...row,dimension:'국내산,20KG/PAC'}),{baseUnit:'g',baseQuantityPerPack:'20000'});
  assert.deepEqual(welstoryPackSuggestion({...row,unitname:'EA',dimension:'수입산,0.75L/EA'}),{baseUnit:'mL',baseQuantityPerPack:'750'});
  assert.equal(welstoryPackSuggestion({...row,dimension:'20GX30T/PAC'}).baseQuantityPerPack,'');
  assert.equal(welstoryPackSuggestion({...row,dimension:'1KG/PAC,500G/PAC'}).baseQuantityPerPack,'');
  assert.equal(welstoryPackSuggestion({...row,dimension:'1KG/EA'}).baseQuantityPerPack,'');
});
test('new reads reject stale or malformed totals, invalid dates and mixed scope',()=>{
  const fixtures=[];let x=response();x.summaryList[0].taxamt=1;fixtures.push(x);x=response();x.mainList[0].price=1;fixtures.push(x);
  x=response({date:'20260230'});fixtures.push(x);x=response();x.mainList.push({...x.mainList[0],messroomcode:'123457',seq_no:2});fixtures.push(x);
  x=response();x.summaryList.push({...x.summaryList[0]});fixtures.push(x);x=response();x.mainList.push({...x.mainList[0]});fixtures.push(x);
  x=response();x.mainList[0].stockinqty=Number.MAX_SAFE_INTEGER+1;fixtures.push(x);
  for(const raw of fixtures)assert.throws(()=>parseWelstoryResponse(raw),e=>e.code==='WELSTORY_INPUT_INVALID');
});
test('only business response fields are accepted; headers, credentials, HAR and empty results are rejected',()=>{
  for(const raw of [{...response(),headers:{Cookie:'secret'}},{...response(),log:{}},{mainList:[],summaryList:[]},'<html>login</html>'])assert.throws(()=>parseWelstoryResponse(raw));
  const raw=response();raw.mainList[0].authorization='secret';assert.throws(()=>parseWelstoryResponse(raw));
});
test('return and zero-quantity snapshots can be reviewed but cannot be treated as ordinary receipts',()=>{
  let d=parseWelstoryResponse(response());assert.equal(welstoryNeedsAdjustment(d),false);
  d.rows[0].rejectqty='1';assert.equal(welstoryNeedsAdjustment(d),true);d=parseWelstoryResponse(response({qty:0,amount:0,vat:0}));assert.equal(welstoryNeedsAdjustment(d),true);
});
test('a draft requires explicit tax and unit review with an existing-item revision',()=>{
  const line={lineKey:welstoryLineKey(parseWelstoryResponse(response()).rows[0]),itemId:null,itemRevision:null,name:'스파게티',baseUnit:'g',baseQuantityPerPack:'500'};
  const p={sourceId:id(8),taxBasis:'net',acknowledged:true,lines:[line]};assert.equal(normalizeWelstoryDraft(p).lines[0].baseQuantityPerPack,'500');
  assert.throws(()=>normalizeWelstoryDraft({...p,acknowledged:false}));assert.throws(()=>normalizeWelstoryDraft({...p,taxBasis:'unknown'}));
  assert.throws(()=>normalizeWelstoryDraft({...p,lines:[{...line,itemId:id(7),itemRevision:null}]}));assert.throws(()=>normalizeWelstoryDraft({...p,lines:[{...line,baseQuantityPerPack:'0'}]}));
  assert.throws(()=>normalizeWelstoryDraft({...p,lines:[line,line]}));
});
const empty=()=>({organizationId:org,totalSources:0,sources:[]});
const mock=({admin=true,authError=false}={})=>{const calls=[];return {calls,authenticate:async token=>{if(authError)throw new CostingError('SESSION_REQUIRED','');assert.equal(token,'user-jwt');return {userId:id(9),token};},organizationAccess:async()=>({isOrganizationAdmin:admin}),rpcAsUser:async(auth,name,payload)=>{calls.push({auth,name,payload});return empty();}};};
async function request(req,gateway=mock()){
  const res={headers:{},setHeader(k,v){this.headers[k]=v;},status(n){this.code=n;return this;},json(v){this.body=v;return this;}};
  await createWelstoryHandler({gatewayFactory:()=>gateway})({method:'POST',headers:{authorization:'Bearer user-jwt'},body:{organizationId:org,action:'preview',requestId:id(99),payload:{documents:[response()]}},...req},res);return res;
}
test('preview authenticates administrators, validates real format, and does not write through an RPC',async()=>{
  const g=mock(),r=await request({},g);assert.equal(r.code,200);assert.equal(g.calls.length,0);assert.equal(r.body.data.documents[0].totals.gross,'39600');assert.equal(r.headers['Cache-Control'],'private, no-store');
  assert.equal((await request({headers:{}},mock())).code,401);assert.equal((await request({},mock({admin:false}))).code,403);assert.equal((await request({},mock({authError:true}))).code,401);
});
test('saved sources are scoped to the user JWT and normalize IDs and documents on the server',async()=>{
  const g=mock();const r=await request({body:{organizationId:org,action:'stage',requestId:id(99),payload:{documents:[response()],mappings:[{companyCode:'654321',siteCode:'123456',supplierId:supplier,locationId:location}]}}},g);
  assert.equal(r.code,200);assert.equal(g.calls[0].name,'timefit_food_welstory');assert.equal(g.calls[0].auth.token,'user-jwt');assert.equal(g.calls[0].payload.p_organization_id,org);assert.equal(g.calls[0].payload.p_payload.documents[0].document.rows[0].amt,'36000');
});
test('multiple dates share one site mapping while duplicate same-day snapshots are rejected',async()=>{
  const payload={documents:[response(),response({date:'20261207'})],mappings:[{companyCode:'654321',siteCode:'123456',supplierId:supplier,locationId:location}]};
  assert.equal((await request({body:{organizationId:org,action:'stage',requestId:id(99),payload}})).code,200);
  assert.equal((await request({body:{organizationId:org,action:'stage',requestId:id(99),payload:{...payload,documents:[response(),response()]}}})).code,400);
});
test('unsupported routes, unbounded reads, forged actions and unexpected payload keys are rejected',async()=>{
  assert.equal((await request({method:'DELETE'})).code,405);
  assert.equal((await request({method:'GET',query:{organizationId:org,url:'https://untrusted.example'}})).code,400);
  assert.equal((await request({body:{organizationId:org,action:'sync',requestId:id(99),payload:{}}})).code,400);
  assert.equal((await request({body:{organizationId:org,action:'preview',requestId:id(99),payload:{documents:[response()],cookies:'secret'}}})).code,400);
});
test('saved-source projection validates business rows and excludes arbitrary database properties',()=>{
  const doc=parseWelstoryResponse(response()),raw={organizationId:org,totalSources:1,sources:[{id:id(10),supplierId:supplier,locationId:location,status:'review_required',importedAt:'2026-12-09T08:00:00Z',contentHash:'a'.repeat(64),purchaseId:null,document:doc,credentialRef:'do-not-return'}],secret:'do-not-return'};
  const safe=welstoryWorkspaceDto(raw,org);assert.equal(safe.serverApiConnected,false);assert.equal(JSON.stringify(safe).includes('do-not-return'),false);
  assert.throws(()=>welstoryWorkspaceDto({...raw,organizationId:id(8)},org));assert.throws(()=>welstoryWorkspaceDto({...raw,sources:[{...raw.sources[0],document:{...doc,siteCode:'123457'}}]},org));
});
test('pending database setup is explicit and does not prevent a read-only response preview',async()=>{
  const g=mock();g.rpcAsUser=async()=>{throw new CostingError('WELSTORY_SETUP_REQUIRED','');};
  const list=await request({method:'GET',query:{organizationId:org}},g);assert.equal(list.code,409);assert.equal(list.body.code,'WELSTORY_SETUP_REQUIRED');
  const preview=await request({},g);assert.equal(preview.code,200);assert.equal(preview.body.data.documents[0].document.rows.length,1);
});
test('missing optional RPC is reported as pending setup without exposing PostgREST details',async()=>{
  const gateway=createCostingGateway({supabaseUrl:'https://project.supabase.co',serviceKey:'server-key',fetchImpl:async()=>({ok:false,status:404,json:async()=>({code:'PGRST202',message:'private function/cache details'})})});
  await assert.rejects(()=>gateway.rpcAsUser({userId:id(9),token:'user-jwt'},'timefit_food_welstory',{}),e=>e.code==='WELSTORY_SETUP_REQUIRED'&&!e.message.includes('private function'));
});

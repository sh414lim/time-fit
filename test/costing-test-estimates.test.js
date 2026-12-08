import test from 'node:test';
import assert from 'node:assert/strict';
import { testMenuEstimatesDto } from '../server/domain/costing/testEstimates.js';
import { createCostingReadHandler } from '../server/api/_costing-reads.js';
import { CostingError } from '../shared/costing/decimal.js';
import { quoteManualMenu } from '../shared/costing/menuQuote.js';
import { createStockApi } from '../src/features/costing/stockApi.js';

const id=n=>'00000000-0000-4000-8000-'+String(n).padStart(12,'0');
const org=id(1);
const fixture=()=>({ organizationId:org,testOnly:true,menus:[{
  recipeVersionId:id(2),testOnly:true,name:'[TEST] 샘플 메뉴',sellingPrice:'0.0000',portions:'1.00000000',channel:'dine_in',expectedCost:'390.0000',
  lines:[{ id:id(3),name:'[TEST] 샘플 재료',purchaseAmount:'6000.0000',purchaseQuantity:'1000.00000000',purchaseUnit:'g',baseUnit:'g',quantity:'65.00000000',unit:'g',quantityBasis:'AP',yieldPercent:'100.00000000',densityGPerMl:null,gramsPerEach:null }],
}] });
const response=()=>({ statusCode:200,headers:{},status(s){this.statusCode=s;return this;},setHeader(k,v){this.headers[k]=v;},json(v){this.body=v;return this;} });
const request=patch=>({ method:'GET',headers:{authorization:'Bearer test-owner-session'},query:{organizationId:org},...patch });
const settings={ organizationId:org,pilotApproved:true,stockWriteEnabled:false,posAutoEnabled:false,supplierSyncEnabled:false,supplierAutoConfirmEnabled:false,revision:'1' };

test('stored synthetic free menu returns exact inputs without inventing VAT or a rate',()=>{
  const raw=fixture();raw.menus[0].rawSource='PRIVATE';raw.menus[0].lines[0].credential='PRIVATE';
  const data=testMenuEstimatesDto(raw,org);const quote=quoteManualMenu(data.menus[0]);
  assert.equal(data.menus[0].sellingPrice,'0');assert.equal(quote.batchCost,'390');assert.equal(quote.status,'complete');
  assert.equal(quote.costRatePercent,null);assert.equal(quote.rateIssue,'FREE_MENU');assert.equal(data.menus[0].taxBasis,'unknown');
  assert.doesNotMatch(JSON.stringify(data),/PRIVATE|credential|rawSource/);
});
test('test estimate projection rejects cross-tenant data, real runs and inconsistent snapshots',()=>{
  const mutations=[r=>r.organizationId=id(9),r=>r.testOnly=false,r=>r.menus[0].testOnly=false,r=>r.menus[0].expectedCost='391',r=>r.menus[0].lines=[],r=>r.menus[0].lines[0].purchaseQuantity='0',r=>r.menus[0].lines[0].yieldPercent='101',r=>{r.menus[0].lines[0].quantityBasis='EP';r.menus[0].lines[0].yieldPercent='0';}];
  for(const mutate of mutations){const raw=fixture();mutate(raw);assert.throws(()=>testMenuEstimatesDto(raw,org),{code:'UPSTREAM_RESPONSE_INVALID'});}
});
test('empty authorized test set stays empty rather than using an example from another tenant',()=>{
  assert.deepEqual(testMenuEstimatesDto({organizationId:org,testOnly:true,menus:[]},org).menus,[]);
});
test('test estimates handler forwards the verified user and respects pilot and RPC denial',async()=>{
  for(const scenario of ['ok','disabled','denied']){
    const calls=[];const handler=createCostingReadHandler('test-estimates',{ gatewayFactory:()=>({
      authenticate:async token=>({userId:id(4),token}),organizationAccess:async()=>{},
      rpcAsUser:async(auth,name,input)=>{calls.push({auth,name,input});if(name==='timefit_food_module_settings')return {...settings,pilotApproved:scenario!=='disabled'};
        if(scenario==='denied')throw new CostingError('SCOPE_FORBIDDEN','private SQL');
        return fixture();},
    })});
    const res=response();await handler(request(),res);
    assert.equal(res.statusCode,scenario==='ok'?200:403);if(scenario==='denied'){assert.equal(res.body.code,'SCOPE_FORBIDDEN');assert.doesNotMatch(JSON.stringify(res.body),/private SQL/);}assert.equal(res.headers['Cache-Control'],'private, no-store');
    assert.equal(calls.length,scenario==='disabled'?1:2);
    if(scenario==='ok'){assert.equal(calls[1].name,'timefit_food_test_menu_estimates');assert.equal(calls[1].auth.token,'test-owner-session');assert.deepEqual(calls[1].input,{p_organization_id:org});}
  }
});
test('test estimates route rejects mutation, missing session and unexpected query parameters before gateway calls',async()=>{
  let calls=0;const handler=createCostingReadHandler('test-estimates',{gatewayFactory:()=>{calls++;throw new Error('must not call');}});
  for(const [req,status] of [[request({method:'POST'}),405],[request({headers:{}}),401],[request({query:{organizationId:org,itemId:id(3)}}),400]]){
    const res=response();await handler(req,res);assert.equal(res.statusCode,status);
  }
  assert.equal(calls,0);
});
test('test menu client uses a read-only authenticated GET scoped to the selected organization',async()=>{
  let seen;const api=createStockApi({getAccessToken:async()=>'test-owner-session',fetchImpl:async(url,input)=>{seen={url,input};return {ok:true,json:async()=>({ok:true,data:fixture()})};}});
  await api.getTestMenuEstimates(org);assert.equal(seen.input.method,'GET');assert.equal(seen.input.headers.Authorization,'Bearer test-owner-session');assert.equal(seen.url,'/api/costing/test-menu-estimates?organizationId='+org);assert.equal(seen.input.body,undefined);
});
test('zero price is valid while a negative price stays blocked and never divides by zero',()=>{
  const menu=testMenuEstimatesDto(fixture(),org).menus[0];
  for(const taxBasis of ['unknown','gross','net']){const quote=quoteManualMenu({...menu,taxBasis});assert.equal(quote.status,'complete');assert.equal(quote.costRatePercent,null);assert.equal(quote.rateIssue,'FREE_MENU');}
  const invalid=quoteManualMenu({...menu,sellingPrice:'-1'});assert.equal(invalid.status,'blocked');assert.equal(invalid.priceIssue,'DECIMAL_RANGE');
});

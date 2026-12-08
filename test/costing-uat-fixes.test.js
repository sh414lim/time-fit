import test from 'node:test';
import assert from 'node:assert/strict';
import { stockRowState,filterWorkspaceStock,projectWorkspaceStock } from '../src/features/costing/workspaceModel.js';
import { manualLineFieldIssues } from '../src/features/costing/manualInput.js';
import { stockSummaryDto } from '../server/domain/costing/readModels.js';

const org='00000000-0000-4000-8000-000000000001',id='00000000-0000-4000-8000-000000000002';
const row=patch=>({itemId:id,locationId:id,name:'건파스타',code:'PASTA',locationName:'TEST',baseUnit:'g',quantityBasis:'ledger_estimate',bookQuantity:'10',usableQuantity:'10',safetyQuantity:'5',excludedQuantity:'0',knownRecordedDelta:'10',lastCountQuantity:'10',lastCountedAt:null,revision:'1',ledgerSequence:'1',qualityFlags:[],...patch});
const summary=items=>({organizationId:org,scope:'authorized_locations',aggregation:'per_item_location',asOf:'2026-12-08T04:00:00Z',items,missingLocations:[],sourceWatermarks:[]});

test('an unknown opening never becomes out of stock or a shortage',()=>{
  for(const safetyQuantity of ['0','10',null])assert.equal(stockRowState(row({quantityBasis:'unknown_opening',bookQuantity:null,usableQuantity:null,safetyQuantity})),'unknown');
});
test('zero, positive shortage, boundary and unusable quantities have distinct states',()=>{
  assert.equal(stockRowState(row({bookQuantity:'0',usableQuantity:'0',safetyQuantity:'10'})),'out');
  assert.equal(stockRowState(row({bookQuantity:'10',usableQuantity:'0',safetyQuantity:'0',qualityFlags:['HELD_QUANTITY']})),'out');
  assert.equal(stockRowState(row({usableQuantity:'4.99999999'})),'low');
  assert.equal(stockRowState(row({usableQuantity:'5'})),'available');
  assert.equal(stockRowState(row({usableQuantity:'5',safetyQuantity:null})),'available');
});
test('paused tracking and negative records are not silently classified as purchasable shortages',()=>{
  assert.equal(stockRowState(row({bookQuantity:'-1',usableQuantity:'-2'})),'negative');
  assert.equal(stockRowState(row({bookQuantity:'0',usableQuantity:'0',qualityFlags:['TRACKING_PAUSED']})),'paused');
});
test('safety comparisons retain fractional digits lost by binary floating point',()=>{
  assert.equal(stockRowState(row({bookQuantity:'999999999999.00000001',usableQuantity:'999999999999',safetyQuantity:'999999999999.00000001'})),'low');
  assert.equal(stockRowState(row({bookQuantity:'999999999999.00000001',usableQuantity:'999999999999.00000001',safetyQuantity:'999999999999.00000001'})),'available');
});
test('search trims only outside whitespace and combines location and state filters',()=>{
  const items=[row({name:'건파스타'}),row({name:'파스타 포장 용기',bookQuantity:'0',usableQuantity:'0',safetyQuantity:'10'}),row({name:'PASTA box',locationId:org})];
  assert.equal(filterWorkspaceStock(items,{search:' 파스타 '}).length,2);
  assert.equal(filterWorkspaceStock(items,{search:' pasta ',locationId:org}).length,1);
  assert.equal(filterWorkspaceStock(items,{search:'파스타',status:'low'}).length,1);
  assert.equal(filterWorkspaceStock(items,{search:'파스타',locationId:org}).length,0);
  assert.throws(()=>filterWorkspaceStock(items,{status:'unsupported'}));
});
test('quantity-only DTO forwards exact safety amounts and still strips monetary or hidden fields',()=>{
  const raw=summary([row({safetyQuantity:'999999999999.00000001',unitCost:'PRIVATE',credential:'PRIVATE'})]);
  const dto=stockSummaryDto(raw,org),workspace=projectWorkspaceStock(dto,org);
  assert.equal(dto.items[0].safetyQuantity,'999999999999.00000001');assert.equal(workspace.items[0].safetyQuantity,'999999999999.00000001');
  assert.doesNotMatch(JSON.stringify(workspace),/PRIVATE|unitCost|credential/);
});
test('old read payloads keep their safety threshold unknown and invalid supplied thresholds fail closed',()=>{
  const legacy=row();delete legacy.safetyQuantity;
  assert.equal(stockSummaryDto(summary([legacy]),org).items[0].safetyQuantity,null);
  assert.equal(projectWorkspaceStock(summary([legacy]),org).items[0].safetyQuantity,null);
  for(const safetyQuantity of ['-1',0,'NaN','0.000000001']){
    assert.throws(()=>stockSummaryDto(summary([row({safetyQuantity})]),org),{code:'UPSTREAM_RESPONSE_INVALID'});
    assert.throws(()=>projectWorkspaceStock(summary([row({safetyQuantity})]),org));
  }
});
test('field issues locate malformed monetary input without changing the supplied text',()=>{
  const input=Object.freeze({purchaseAmount:'10,00',purchaseQuantity:'1000',quantity:'100',quantityBasis:'AP'});
  assert.deepEqual(manualLineFieldIssues(input),{purchaseAmount:'DECIMAL_INVALID'});assert.equal(input.purchaseAmount,'10,00');
  assert.deepEqual(manualLineFieldIssues({...input,purchaseAmount:'10,000'}),{});
});
test('missing and explicitly free money stay distinct from invalid quantities',()=>{
  assert.deepEqual(manualLineFieldIssues({purchaseAmount:'',purchaseQuantity:'',quantity:''}),{});
  assert.deepEqual(manualLineFieldIssues({purchaseAmount:'0',purchaseQuantity:'0',quantity:'-1'}),{purchaseQuantity:'DECIMAL_RANGE',quantity:'DECIMAL_RANGE'});
});
test('EP yield field catches range and exact ratio precision while AP ignores unused yield',()=>{
  assert.deepEqual(manualLineFieldIssues({quantityBasis:'EP',yieldPercent:'101'}),{yieldPercent:'YIELD_INVALID'});
  assert.deepEqual(manualLineFieldIssues({quantityBasis:'EP',yieldPercent:'0'}),{yieldPercent:'DECIMAL_RANGE'});
  assert.deepEqual(manualLineFieldIssues({quantityBasis:'EP',yieldPercent:'80.0000001'}),{yieldPercent:'PRECISION_EXCEEDED'});
  assert.deepEqual(manualLineFieldIssues({quantityBasis:'EP',yieldPercent:'80.000001'}),{});
  assert.deepEqual(manualLineFieldIssues({quantityBasis:'AP',yieldPercent:'101'}),{});
});

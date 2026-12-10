import test from 'node:test';
import assert from 'node:assert/strict';
import { normalizeAdminCommand,groupMenuItems,reorderRows,compareQuantities } from '../shared/costing/adminContracts.js';
import { quoteCatalogItem } from '../shared/costing/catalogQuote.js';
import { CostingError } from '../shared/costing/decimal.js';
import { canManageCosting } from '../src/features/costing/workspaceModel.js';
import { adminWorkspaceDto } from '../server/domain/costing/adminModels.js';
import { createCostingAdminHandler } from '../server/api/costing-admin.js';

const id=n=>'00000000-0000-4000-8000-'+String(n).padStart(12,'0'),org=id(1),other=id(2),actor=id(3);
const command=(action,payload)=>normalizeAdminCommand({action,payload,requestId:id(99)});
const baseItem={name:'부라따 파스타',kind:'menu',baseUnit:'portion',categoryId:id(7),notes:'',sellingPrice:'0',taxType:'unknown',recipe:{outputQuantity:'1',lines:[]}};
const settings={organizationId:org,pilotApproved:true,stockWriteEnabled:true,posAutoEnabled:false,supplierSyncEnabled:false,supplierAutoConfirmEnabled:false,revision:'0'};
const empty=()=>({organizationId:org,asOf:'2026-12-09T02:00:00Z',ledgerSequence:'9007199254740993',settings,categories:[],items:[],recipeVersions:[],suppliers:[],locations:[],policies:[],lots:[],purchases:[],counts:[],operations:[],evidence:[],connections:[],history:[],limits:{items:2000,recipeVersions:4000,purchases:100,counts:100,history:200,evidence:100}});
test('menu save preserves explicit zero selling price and normalizes a scoped category',()=>{
  const c=command('item.save',baseItem);assert.equal(c.payload.sellingPrice,'0');assert.equal(c.payload.recipe.outputQuantity,'1');assert.equal(c.payload.categoryId,id(7));assert.equal(c.payload.id,null);
  assert.throws(()=>command('item.save',{...baseItem,isOwner:true}));assert.throws(()=>normalizeAdminCommand({action:'settings.activate',payload:{stockWriteEnabled:true},requestId:id(99)}));
});
test('verified purchase cost requires an explicit basis and retains fractional precision',()=>{
  const p={name:'올리브유',kind:'raw',baseUnit:'mL',yieldPercent:'99.123456',price:{amount:'30,000.1250',quantity:'1000.12345678',taxBasis:'gross'}};
  assert.equal(command('item.save',p).payload.price.amount,'30000.125');assert.equal(command('item.save',p).payload.price.quantity,'1000.12345678');
  assert.throws(()=>command('item.save',{...p,price:{...p.price,taxBasis:'unknown'}}));assert.throws(()=>command('item.save',{...p,price:{...p.price,amount:'30,00'}}));assert.throws(()=>command('item.save',{...p,yieldPercent:'99.1234567'}));
  assert.equal(command('item.save',{...p,price:null}).payload.price,null);
});
test('quantity zero is valid for a physical count, never for production or receipts',()=>{
  const count={locationId:id(5),countKind:'opening',countedAt:'2026-12-09T02:00:00Z',capturedLedgerSequence:'9007199254740993',lines:[{itemId:id(6),lotId:null,condition:'available',quantity:'0'}]};
  const c=command('count.save',count);assert.equal(c.payload.lines[0].quantity,'0');assert.equal(c.payload.capturedLedgerSequence,'9007199254740993');
  assert.throws(()=>command('count.save',{...count,lines:[...count.lines,...count.lines]}));assert.throws(()=>command('count.save',{...count,lines:[{...count.lines[0],quantity:''}]}));
  assert.throws(()=>command('stock.produce',{itemId:id(6),locationId:id(5),quantity:'0',reason:'생산',recipeVersionId:id(8)}));
});
test('receipt lines, date boundaries, and request identity reject ambiguous inputs',()=>{
  const p={id:id(5),revision:'4',locationId:id(6),deliveryNumber:'DELIVERY-001',lines:[{purchaseLineId:id(7),quantity:'1',expiresAt:null}]};
  assert.equal(command('purchase.receive',p).payload.lines[0].quantity,'1');assert.throws(()=>command('purchase.receive',{...p,lines:[...p.lines,...p.lines]}));
  const draft={supplierId:id(5),documentNumber:'INV-001',documentDate:'2026-02-30',lines:[{itemId:id(7),quantity:'1',amount:'0'}]};
  assert.throws(()=>command('purchase.save',draft),e=>e.code==='INVALID_INPUT');assert.throws(()=>command('purchase.save',{...draft,documentDate:'2026-99-01'}),e=>e.code==='INVALID_INPUT');
  assert.throws(()=>normalizeAdminCommand({action:'toss.import',payload:{},requestId:'not-a-uuid'}));
});
test('stock movement rejects a same-location transfer and forged permissions',()=>{
  const p={itemId:id(4),locationId:id(5),destinationId:id(5),quantity:'1',reason:'위치 이동'};
  assert.throws(()=>command('stock.transfer',p));assert.throws(()=>command('stock.waste',{...p,destinationId:undefined,actorId:actor}));
  assert.throws(()=>command('admin.raw-sql',{sql:'select 1'}));
});
test('category filtering trims search without changing source lists or archived items',()=>{
  const categories=[{id:id(7),name:'피자',status:'active',sortOrder:1},{id:id(8),name:'파스타',status:'active',sortOrder:0}],items=[{id:id(11),name:'마르게리타',categoryId:id(7),kind:'menu',status:'active',sortOrder:0},{id:id(12),name:'토마토 파스타',categoryId:id(8),kind:'menu',status:'active',sortOrder:0},{id:id(13),name:'보관 파스타',categoryId:id(8),kind:'menu',status:'archived',sortOrder:1},{id:id(14),name:'물',categoryId:null,kind:'menu',status:'active',sortOrder:0}];
  const before=JSON.stringify({items,categories}),groups=groupMenuItems(items,categories,{search:' 파스타 '});assert.equal(groups[0].name,'파스타');assert.equal(groups[0].items.length,1);assert.equal(groupMenuItems(items,categories,{categoryId:'uncategorized'})[0].items[0].name,'물');assert.equal(JSON.stringify({items,categories}),before);
  assert.deepEqual(reorderRows(categories,0,1).map(c=>c.id),[id(8),id(7)]);assert.equal(categories[0].id,id(7));assert.throws(()=>command('category.reorder',{rows:[{id:id(7),revision:'0'},{id:id(7),revision:'0'}]}));
});
test('remaining receipt quantities preserve eight fractional places at the numeric boundary',()=>{
  assert.equal(compareQuantities('999999999999.12345677','999999999999.12345678'),-1);
  assert.equal(compareQuantities('600.00000000','600'),0);
  assert.equal(compareQuantities('-0.00000001','0'),-1);
});
test('a recipe save must bind the ingredient revision used by its preview',()=>{
  const line={itemId:id(11),quantity:'100',unit:'g',quantityBasis:'AP'};
  assert.throws(()=>command('item.save',{...baseItem,recipe:{outputQuantity:'1',lines:[line]}}));
  const out=command('item.save',{...baseItem,recipe:{outputQuantity:'1',lines:[{...line,expectedItemRevision:'9007199254740993'}]}});assert.equal(out.payload.recipe.lines[0].expectedItemRevision,'9007199254740993');
});
const recipeCatalog=()=>({items:[{id:id(10),kind:'menu',baseUnit:'portion',recipeVersionId:id(20),sale:{grossPrice:'10000',taxType:'unknown',vatRate:null}},{id:id(11),name:'원육',kind:'raw',baseUnit:'g',price:{amount:'30000',quantity:'2000',taxBasis:'gross'}}],recipeVersions:[{id:id(20),itemId:id(10),status:'published',outputQuantity:'1',outputUnit:'portion',lines:[{itemId:id(11),quantity:'120',unit:'g',quantityBasis:'EP',itemVersion:{edibleYield:'0.8',densityGPerMl:null,gramsPerEach:null},childRecipeVersionId:null}]}]});
test('stored recipe uses pinned edible yield with exact total and consistent tax basis',()=>{
  const c=recipeCatalog(),q=quoteCatalogItem(c,id(10));assert.equal(q.portionDisplayKrw,'2250');assert.equal(q.costRatePercent,'22.5');
  c.items[1].version={edibleYield:'1'};assert.equal(quoteCatalogItem(c,id(10)).portionDisplayKrw,'2250');
  c.items[1].price.taxBasis='net';assert.equal(quoteCatalogItem(c,id(10)).costRatePercent,null);c.items[0].sale={grossPrice:'11000',taxType:'taxable',vatRate:'0.1'};assert.equal(quoteCatalogItem(c,id(10)).costRatePercent,'22.5');
});
test('unknown prices never become zero cost, while confirmed free prices remain zero',()=>{
  const c=recipeCatalog();c.items[1].price=null;assert.equal(quoteCatalogItem(c,id(10)).portionDisplayKrw,null);
  c.items[1].price={amount:'0',quantity:'2000',taxBasis:'gross'};assert.equal(quoteCatalogItem(c,id(10)).portionDisplayKrw,'0');assert.equal(quoteCatalogItem(c,id(10)).costRatePercent,'0');
  c.items[0].sale.grossPrice='0';assert.equal(quoteCatalogItem(c,id(10)).rateIssue,'FREE_MENU');assert.equal(quoteCatalogItem(c,id(10)).costRatePercent,null);
});
test('recursive prep recipe resolves versioned output and stops a cycle',()=>{
  const c=recipeCatalog();c.items.push({id:id(12),name:'소스',kind:'prep',baseUnit:'g',recipeVersionId:id(21)});c.recipeVersions.push({id:id(21),itemId:id(12),status:'published',outputQuantity:'100',outputUnit:'g',lines:c.recipeVersions[0].lines});c.recipeVersions[0].lines=[{itemId:id(12),quantity:'50',unit:'g',quantityBasis:'output',itemVersion:null,childRecipeVersionId:id(21)}];assert.equal(quoteCatalogItem(c,id(10)).portionDisplayKrw,'1125');
  c.recipeVersions[1].lines=[{itemId:id(10),quantity:'1',unit:'portion',quantityBasis:'output',itemVersion:null,childRecipeVersionId:id(20)}];assert.equal(quoteCatalogItem(c,id(10)).portionDisplayKrw,null);assert.equal(quoteCatalogItem(c,id(10)).issues[0],'RECIPE_CYCLE');
});
test('catalog DTO rejects cross-tenant data and strips unknown fields',()=>{
  const c=empty();c.rawCredential='SECRET';c.settings.rawCredential='SECRET';const out=adminWorkspaceDto(c,org);assert.equal(JSON.stringify(out).includes('SECRET'),false);assert.equal(out.ledgerSequence,'9007199254740993');assert.throws(()=>adminWorkspaceDto({...c,organizationId:other},org));
});
test('only organization owners and non-delegated managers see administration',()=>{
  const context={session:{user:{id:actor}},membership:{organization_id:org,role:'employee',timefit_user_organizations:{owner_id:actor}}};assert.equal(canManageCosting(context),true);
  const delegated={...context,session:{user:{id:id(4)}},managementAccount:{status:'active',permissions:['cost.view','cost.ingredient.manage']}};assert.equal(canManageCosting(delegated),false);assert.equal(canManageCosting({...delegated,managementAccount:null,membership:{...context.membership,role:'manager'}}),true);
});
function response(){return {headers:{},setHeader(k,v){this.headers[k]=v;},status(code){this.code=code;return this;},json(body){this.body=body;return this;}};}
function gateway({admin=true,raw=empty(),error=null}={}){const calls=[];return {calls,authenticate:async token=>({userId:actor,token}),organizationAccess:async()=>({isOrganizationAdmin:admin}),rpcAsUser:async(...args)=>{calls.push(args);if(error)throw error;return raw;}};}
const purchaseWorkspace=quantity=>({...empty(),purchases:[{id:id(50),supplierId:id(51),locationId:id(52),sourceDocumentId:null,documentNumber:'receiving-fixture',documentDate:'2026-12-08',taxBasis:'gross',notes:'',status:'draft',revision:'0',lines:[{id:id(53),itemId:id(54),quantity,amount:'39600.0000',receivedQuantity:'0.00000000'}]}]});
test('a saved pack-based purchase remains readable with PostgreSQL multiplication scale',async()=>{
  for(const [stored,expected] of [['12000.0000000000000000','12000'],['999999999999.1234567800000000','999999999999.12345678']]){
    const handler=createCostingAdminHandler({gatewayFactory:()=>gateway({raw:purchaseWorkspace(stored)})}),res=response();
    await handler({method:'GET',headers:{authorization:'Bearer session'},query:{organizationId:org}},res);
    assert.equal(res.code,200);assert.equal(res.body.data.purchases[0].lines[0].quantity,expected);assert.equal(res.body.data.purchases[0].lines[0].amount,'39600');
  }
});
test('database quantity padding never rounds nonzero digits or relaxes numeric limits',async()=>{
  for(const stored of ['0.0000000010000000','1000000000000.0000000000000000','NaN','1e3','1.0000oops','1.'+'0'.repeat(70),12000]){
    const handler=createCostingAdminHandler({gatewayFactory:()=>gateway({raw:purchaseWorkspace(stored)})}),res=response();
    await handler({method:'GET',headers:{authorization:'Bearer session'},query:{organizationId:org}},res);
    assert.equal(res.code,503,String(stored));assert.equal(res.body.code,'UPSTREAM_RESPONSE_INVALID');
  }
});
test('non-admin or missing-session requests cannot reach a mutation RPC',async()=>{
  const g=gateway({admin:false}),handler=createCostingAdminHandler({gatewayFactory:()=>g}),req={method:'POST',headers:{authorization:'Bearer session'},body:{organizationId:org,action:'settings.activate',payload:{},requestId:id(99)}};let res=response();await handler(req,res);assert.equal(res.code,403);assert.equal(g.calls.length,0);
  res=response();await handler({...req,headers:{}},res);assert.equal(res.code,401);assert.equal(g.calls.length,0);
});
test('valid writes use actual user context and preserve normalized idempotency UUID',async()=>{
  const g=gateway({raw:{organizationId:org,action:'category.save',id:id(10),replayed:false,secret:'PRIVATE'}}),handler=createCostingAdminHandler({gatewayFactory:()=>g}),res=response();await handler({method:'POST',headers:{authorization:'Bearer owner-session'},body:{organizationId:org,action:'category.save',payload:{name:' 피자 '},requestId:id(99)}},res);
  assert.equal(res.code,200);assert.equal(g.calls[0][0].userId,actor);assert.equal(g.calls[0][0].token,'owner-session');assert.equal(g.calls[0][1],'timefit_food_admin_command');assert.equal(g.calls[0][2].p_payload.name,'피자');assert.equal(g.calls[0][2].p_request_id,id(99));assert.equal(JSON.stringify(res.body).includes('PRIVATE'),false);
});
test('read failures and write conflicts return actionable codes without private messages',async()=>{
  const g=gateway({raw:{...empty(),organizationId:other}}),handler=createCostingAdminHandler({gatewayFactory:()=>g}),req={method:'GET',headers:{authorization:'Bearer session'},query:{organizationId:org}};let res=response();await handler(req,res);assert.equal(res.code,503);
  const conflict=createCostingAdminHandler({gatewayFactory:()=>gateway({error:new CostingError('REVISION_CONFLICT','PRIVATE_DATABASE_DETAIL')})});res=response();await conflict(req,res);assert.equal(res.code,409);assert.equal(JSON.stringify(res.body).includes('PRIVATE_DATABASE_DETAIL'),false);assert.match(res.headers['Cache-Control'],/no-store/);
});

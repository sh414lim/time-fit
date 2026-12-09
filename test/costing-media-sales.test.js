import test from 'node:test';
import assert from 'node:assert/strict';
import { calculateSalesUsage,demoUsageRows,salesRange,usageScenario } from '../shared/costing/salesUsage.js';
import { imagePath,imageUrl,normalizeItemImage,MAX_IMAGE_BYTES } from '../shared/costing/itemMedia.js';
import { decodeImage,createImageStore } from '../server/domain/costing/imageStore.js';
import { createCostingImageHandler } from '../server/api/costing-image.js';
import { createSalesUsageHandler,salesUsageDto } from '../server/api/costing-sales-usage.js';
import { clearAdminCache,readAdminCache,loadAdminCache } from '../src/features/costing/adminCache.js';

const org='00000000-0000-4000-8000-000000000001',actor='00000000-0000-4000-8000-000000000002',asset='00000000-0000-4000-8000-000000000003';
const path=org+'/'+actor+'/'+asset+'.png';
const menu={id:'menu',baseUnit:'portion',sale:{grossPrice:'23000',taxType:'unknown',vatRate:null}};
const png={mimeType:'image/png',base64:'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+afooAAAAASUVORK5CYII='};
const response=()=>({statusCode:200,headers:{},setHeader(k,v){this.headers[k]=v;},status(code){this.statusCode=code;return this;},json(body){this.body=body;return this;}});

test('demo recipe times actual sales keeps yield, money, and shortages exact',()=>{
  const rows=demoUsageRows(),c=usageScenario(menu,rows),result=calculateSalesUsage(c,'menu','73',Object.fromEntries(rows.map(r=>[r.id,r.opening])));
  assert.equal(result.totalCostKrw,'186150');assert.equal(result.status,'complete');
  assert.deepEqual(result.rows.map(r=>[r.usage,r.remaining,r.insufficient]),[['7300','2700',false],['18250','-3250',true],['730','2270',false]]);
  assert.equal(rows[1].quantity,'200');assert.equal(c.recipeVersions[0].lines[1].itemVersion.edibleYield,'0.8');
});
test('sales quantity is multiplied before monetary rounding and unknown price stays unknown',()=>{
  const rows=[{...demoUsageRows()[0],amount:'1',purchaseQuantity:'3',quantity:'1',opening:''}],c=usageScenario(menu,rows);
  assert.equal(calculateSalesUsage(c,'menu','3').totalCostKrw,'1');
  c.items[0].price=null;const unknown=calculateSalesUsage(c,'menu','3');assert.equal(unknown.totalCostKrw,null);assert.equal(unknown.rows[0].remaining,null);assert.equal(unknown.rows[0].usage,'3');
  c.items[0].price={amount:'0',quantity:'3'};assert.equal(calculateSalesUsage(c,'menu','3').totalCostKrw,'0');
});
test('zero sales is explicit and invalid count/yield or missing recipes cannot invent usage',()=>{
  const c=usageScenario(menu,demoUsageRows());assert.equal(calculateSalesUsage(c,'menu','0').totalCostKrw,'0');
  assert.throws(()=>calculateSalesUsage(c,'menu','-1'));assert.throws(()=>calculateSalesUsage(c,'menu','NaN'));
  assert.throws(()=>usageScenario(menu,[{...demoUsageRows()[0],yieldPercent:'100.1'}]));
  c.items[3].recipeVersionId=null;const r=calculateSalesUsage(c,'menu','73');assert.equal(r.totalCostKrw,null);assert.equal(r.status,'blocked');assert.deepEqual(r.rows,[]);
});
test('duplicate ingredient lines aggregate before stock comparison and recursive prep uses its output',()=>{
  const c=usageScenario(menu,[demoUsageRows()[0]]),r=c.recipeVersions[0];r.lines.push({...r.lines[0]});
  const result=calculateSalesUsage(c,'menu','2',{'demo-pasta':'350'});assert.equal(result.rows.length,1);assert.equal(result.rows[0].usage,'400');assert.equal(result.rows[0].remaining,'-50');
  c.items.push({id:'prep',kind:'prep',baseUnit:'g'});c.recipeVersions.push({id:'prep-recipe',itemId:'prep',status:'published',outputQuantity:'1000',outputUnit:'g',lines:r.lines});r.lines=[{itemId:'prep',quantity:'250',unit:'g',childRecipeVersionId:'prep-recipe'}];
  assert.equal(calculateSalesUsage(c,'menu','2').rows[0].usage,'100');
  c.recipeVersions[1].lines=r.lines;assert.equal(calculateSalesUsage(c,'menu','2').status,'blocked');
});
test('sales date range permits 31 inclusive days but rejects date rollovers',()=>{
  assert.deepEqual(salesRange('2026-12-01','2026-12-31'),{from:'2026-12-01',to:'2026-12-31'});
  for(const pair of [['2026-12-01','2027-01-01'],['2026-02-30','2026-03-01'],['2026-12-09','2026-12-08']])assert.throws(()=>salesRange(...pair));
});
test('media paths are organization scoped and remote URLs cannot use script, credentials or private addresses',()=>{
  assert.equal(imagePath(path,org),path);assert.throws(()=>imagePath(path,actor));assert.throws(()=>imagePath(org+'/../'+asset+'.png',org));
  assert.equal(imageUrl('https://example.com/menu.jpg'),'https://example.com/menu.jpg');
  for(const value of ['http://example.com/a','javascript:alert(1)','data:image/png;base64,AA','https://user:secret@example.com/a','https://127.0.0.1/a','https://localhost/a','https://server.local/a','https://example.com/a#secret'])assert.throws(()=>imageUrl(value));
  assert.deepEqual(normalizeItemImage({source:'upload',path},org),{source:'upload',path});assert.throws(()=>normalizeItemImage({source:'url',url:'https://example.com/a',token:'secret'}));
});
test('image bytes require matching raster signatures, valid base64 and a bounded payload',()=>{
  assert.equal(decodeImage(png).extension,'png');assert.throws(()=>decodeImage({...png,mimeType:'image/jpeg'}));
  assert.throws(()=>decodeImage({mimeType:'image/svg+xml',base64:Buffer.from('<svg/>').toString('base64')}));
  assert.throws(()=>decodeImage({...png,base64:'%%%%'}));assert.throws(()=>decodeImage({...png,base64:Buffer.alloc(MAX_IMAGE_BYTES+1).toString('base64')}));
});
test('image store uses private paths and rejects a signing redirect to another origin',async()=>{
  const calls=[],store=createImageStore({url:'https://project.supabase.co',key:'server-key',fetchImpl:async(url,opts)=>{calls.push({url:String(url),opts});return {ok:true,json:async()=>String(url).includes('/sign/')?{signedURL:'/object/sign/timefit-food-images/'+path+'?token=short'}:{Key:path}};}});
  const out=await store.upload(org,actor,png);assert.equal(calls.length,2);assert.ok(calls[0].url.startsWith('https://project.supabase.co/storage/v1/object/timefit-food-images/'+org+'/'+actor+'/'));assert.equal(calls[0].opts.headers['x-upsert'],'false');assert.equal(out.image.source,'upload');assert.ok(out.url.startsWith('https://project.supabase.co/storage/v1/object/sign/'));
  const unsafe=createImageStore({url:'https://project.supabase.co',key:'key',fetchImpl:async()=>({ok:true,json:async()=>({signedURL:'https://evil.example/a'})})});await assert.rejects(unsafe.sign(path,org));
});
test('a delegated account cannot upload or sign an image',async()=>{
  let storeCalls=0;const handler=createCostingImageHandler({gatewayFactory:()=>({authenticate:async()=>({userId:actor}),organizationAccess:async()=>({isOrganizationAdmin:false})}),storeFactory:()=>{storeCalls++;return {};}});
  for(const req of [{method:'GET',query:{organizationId:org,path}},{method:'POST',body:{organizationId:org,file:png}}]){const res=response();await handler({...req,headers:{authorization:'Bearer user-session'}},res);assert.equal(res.statusCode,403);}
  assert.equal(storeCalls,0);
});
test('image API rejects cross-workplace paths before signing and does not expose private errors',async()=>{
  let called=false;const handler=createCostingImageHandler({gatewayFactory:()=>{called=true;return {};}}),res=response();await handler({method:'GET',query:{organizationId:actor,path},headers:{authorization:'Bearer session'}},res);assert.equal(res.statusCode,400);assert.equal(called,false);assert.equal(res.body.error.includes(path),false);
});
const rawSales=()=>({organizationId:org,from:'2026-12-02',to:'2026-12-08',asOf:'2026-12-09T03:00:00Z',sourceLastSyncedAt:null,orderCount:266,invalidLineCount:0,truncated:false,matching:'category_name',rows:[{key:'44dde51b5c721e8fd20e69889694a27d',name:'파스타',category:'파스타',quantity:'73',grossBeforeDiscounts:'1679000',customer:'PRIVATE'}]});
test('sales projection only returns aggregate product fields and preserves exact quantities',()=>{
  const raw=rawSales(),range={from:raw.from,to:raw.to},out=salesUsageDto(raw,org,range);assert.equal(out.rows[0].quantity,'73');assert.equal(JSON.stringify(out).includes('PRIVATE'),false);
  assert.throws(()=>salesUsageDto(raw,actor,range));assert.throws(()=>salesUsageDto({...raw,rows:[{...raw.rows[0],quantity:'NaN'}]},org,range));assert.throws(()=>salesUsageDto({...raw,rows:[{...raw.rows[0],key:null}]},org,range));
});
test('sales API verifies the real administrator and calls the scoped user RPC',async()=>{
  const calls=[],gateway={authenticate:async token=>({userId:actor,token}),organizationAccess:async()=>({isOrganizationAdmin:true}),rpcAsUser:async(auth,name,input)=>{calls.push({auth,name,input});return rawSales();}},handler=createSalesUsageHandler({gatewayFactory:()=>gateway}),res=response();
  await handler({method:'GET',query:{organizationId:org,from:'2026-12-02',to:'2026-12-08'},headers:{authorization:'Bearer session'}},res);assert.equal(res.statusCode,200);assert.equal(calls[0].auth.token,'session');assert.equal(calls[0].name,'timefit_food_sales_usage');assert.equal(calls[0].input.p_organization_id,org);
  const denied=createSalesUsageHandler({gatewayFactory:()=>({...gateway,organizationAccess:async()=>({isOrganizationAdmin:false})})}),r=response();await denied({method:'GET',query:{organizationId:org,from:'2026-12-02',to:'2026-12-08'},headers:{authorization:'Bearer session'}},r);assert.equal(r.statusCode,403);assert.equal(calls.length,1);
});
test('workspace cache is idle until explicitly loaded and shares simultaneous reads',async()=>{
  clearAdminCache();let reads=0,release;const pending=new Promise(resolve=>{release=resolve;});const load=()=>{reads++;return pending;};assert.equal(readAdminCache('user:org'),null);assert.equal(reads,0);
  const first=loadAdminCache('user:org',load),second=loadAdminCache('user:org',load);await Promise.resolve();assert.equal(reads,1);release({revision:'5'});await Promise.all([first,second]);assert.equal(readAdminCache('user:org').revision,'5');assert.equal(readAdminCache('other:org'),null);clearAdminCache();assert.equal(readAdminCache('user:org'),null);
});
test('clearing or changing account prevents a late response repopulating the cache',async()=>{
  clearAdminCache();let release;const old=loadAdminCache('old:org',()=>new Promise(r=>{release=r;}));await Promise.resolve();await loadAdminCache('new:org',async()=>({value:'new'}));release({value:'old'});await old;assert.equal(readAdminCache('old:org'),null);assert.equal(readAdminCache('new:org').value,'new');
  let release2;const late=loadAdminCache('new:org',()=>new Promise(r=>{release2=r;}));await Promise.resolve();clearAdminCache();release2({value:'late'});await late;assert.equal(readAdminCache('new:org'),null);
});

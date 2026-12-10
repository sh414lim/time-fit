import { normalizeItemImage } from '../../../shared/costing/itemMedia.js';
import { CostingError,normalizeDecimal,parseRevision } from '../../../shared/costing/decimal.js';
import { uuid } from './contracts.js';
import { moduleSettingsDto } from './readModels.js';

const bad=()=>{throw new CostingError('UPSTREAM_RESPONSE_INVALID','관리 자료의 응답을 확인할 수 없습니다.');};
const str=(v,max=2000)=>typeof v==='string'&&v.length<=max?v:bad();
const bool=v=>typeof v==='boolean'?v:bad();
const id=v=>uuid(v);
const rev=v=>parseRevision(v);
const num=v=>Number.isSafeInteger(v)&&v>=0&&v<=100000?v:bad();
const q=value=>{
  // PostgreSQL numeric multiplication retains both operands' scale. Remove
  // insignificant padding from RPC output without rounding meaningful digits.
  const v=typeof value==='string'&&value.length<=64&&/^-?\d+\.\d+$/.test(value)
    ? value.replace(/0+$/,'').replace(/\.$/,'') : value;
  return normalizeDecimal(v,'quantity');
};
const a=v=>normalizeDecimal(v,'amount',{nonnegative:true});
const ratio=v=>normalizeDecimal(v,'ratio',{nonnegative:true});
const time=v=>typeof v==='string'&&v.length<80&&Number.isFinite(Date.parse(v))?v:bad();
const nullable=fn=>v=>v===null?null:fn(v);
const one=values=>v=>values.includes(v)?v:bad();
function project(v,spec){if(!v||typeof v!=='object'||Array.isArray(v))bad();return Object.fromEntries(Object.entries(spec).map(([k,fn])=>[k,fn(v[k])]));}
const list=(fn,max=5000)=>v=>Array.isArray(v)&&v.length<=max?v.map(fn):bad();
const version=v=>project(v,{id,edibleYield:ratio,densityGPerMl:nullable(q),gramsPerEach:nullable(q)});
const line=v=>project(v,{itemId:id,quantity:q,unit:one(['g','mL','ea','portion','set']),quantityBasis:one(['AP','EP','output']),childRecipeVersionId:nullable(id),itemVersion:nullable(version)});
const item=v=>project(v,{id,name:v=>str(v,200),kind:one(['raw','packaging','prep','menu','set']),baseUnit:one(['g','mL','ea','portion','set']),categoryId:nullable(id),sortOrder:num,status:one(['active','archived']),revision:rev,sourceKind:one(['manual','toss']),sourceKey:nullable(v=>str(v,80)),image:nullable(normalizeItemImage),notes:str,priceSource:v=>str(v,80),sourceObservedAt:nullable(time),
  version:nullable(v=>({...version(v),version:num(v.version)})),
  price:nullable(v=>project(v,{id,amount:a,quantity:q,taxBasis:one(['net','gross']),confirmedAt:time})),
  sale:nullable(v=>project(v,{id,grossPrice:a,taxType:one(['taxable','tax_free','unknown']),vatRate:nullable(ratio)})),recipeVersionId:nullable(id)});
function workspaceProjection(raw,organizationId){
  if(raw?.organizationId!==organizationId)bad();
  return project(raw,{organizationId:id,asOf:time,ledgerSequence:rev,settings:v=>moduleSettingsDto(v,organizationId),
    categories:list(v=>project(v,{id,name:v=>str(v,100),sortOrder:num,status:one(['active','archived']),revision:rev}),2000),
    items:list(item,2000),
    recipeVersions:list(v=>project(v,{id,itemId:id,version:num,status:one(['draft','published']),outputQuantity:q,outputUnit:one(['g','mL','ea','portion','set']),stockMode:one(['tracked','virtual']),lines:list(line,100)}),4000),
    suppliers:list(v=>project(v,{id,name:v=>str(v,200),businessNumber:v=>str(v,20),contact:v=>str(v,200),notes:v=>str(v,1000),status:one(['active','archived']),revision:rev}),2000),
    locations:list(v=>project(v,{id,name:v=>str(v,200),status:one(['active','archived']),revision:rev}),2000),
    policies:list(v=>project(v,{id,itemId:id,locationId:id,status:one(['active','paused','archived']),safetyQuantity:q,revision:rev,openingKnown:bool})),
    lots:list(v=>project(v,{itemId:id,locationId:id,lotId:id,lotKey:v=>str(v,200),condition:one(['available','held']),quantity:q,expiresAt:nullable(time),receivedAt:nullable(time)}),10000),
    purchases:list(v=>project(v,{id,supplierId:id,locationId:nullable(id),sourceDocumentId:nullable(id),documentNumber:v=>str(v,200),documentDate:v=>str(v,10),taxBasis:one(['unknown','net','gross']),notes:str,status:one(['draft','confirmed','cancelled']),revision:rev,
      lines:list(v=>project(v,{id,itemId:id,quantity:q,amount:nullable(a),receivedQuantity:q}),100)}),100),
    counts:list(v=>project(v,{id,locationId:id,countKind:one(['opening','cycle']),countedAt:time,capturedLedgerSequence:rev,status:one(['draft','submitted','applied']),revision:rev,
      lines:list(v=>project(v,{itemId:id,lotId:id,condition:one(['available','held']),quantity:q,baselineQuantity:q}),300)}),100),
    operations:list(v=>project(v,{id,kind:v=>str(v,40),effectiveAt:time,reason:v=>str(v,500),ledgerSequence:rev,
      lines:list(v=>project(v,{itemId:id,locationId:id,lotId:id,condition:one(['available','held']),quantity:q}),1000)}),200),
    evidence:list(v=>project(v,{id,title:v=>str(v,1000),storagePath:nullable(v=>str(v,2000)),date:nullable(v=>str(v,10)),status:nullable(v=>str(v,100)),
      lines:list(v=>project(v,{id,name:v=>str(v,1000),quantity:nullable(v=>str(v,100)),unit:nullable(v=>str(v,100)),amount:nullable(v=>str(v,100))}),1000)}),100),
    connections:list(v=>project(v,{id,supplierId:id,provider:v=>str(v,100),status:one(['pending','active','suspended','revoked']),lastSuccessAt:nullable(time)}),2000),
    history:list(v=>project(v,{id,action:v=>str(v,80),subjectType:v=>str(v,80),subjectId:nullable(id),createdAt:time,actorId:id}),200),
    limits:v=>project(v,{items:num,recipeVersions:num,purchases:num,counts:num,history:num,evidence:num}),
    ...(raw.pricingScope?{pricingScope:v=>project(v,{mode:one(['shared','location']),locationId:nullable(id)})}:{}),
  });
}
function commandProjection(raw,organizationId,action){
  if(raw?.organizationId!==organizationId||raw.action!==action)bad();
  return project(raw,{organizationId:id,action:v=>str(v,80),id:nullable(id),replayed:bool,...(action==='toss.import'?{added:num,skipped:num}:{})});
}
export function adminWorkspaceDto(raw,organizationId){try{return workspaceProjection(raw,organizationId);}catch{bad();}}
export function adminCommandDto(raw,organizationId,action){try{return commandProjection(raw,organizationId,action);}catch{bad();}}

import { CostingError, normalizeDecimal, parseRevision, fromDecimal, divide, multiply, fraction, serializeFraction } from './decimal.js';
import { adminId } from './adminContracts.js';
export const PROCUREMENT_ERRORS=Object.freeze({
 SOURCE_REVISION_CONFLICT:[409,'가져온 원본이 변경됐습니다. 새 자료를 조회한 뒤 다시 검수해 주세요.'],
 INSPECTION_ALREADY_EXISTS:[409,'같은 납품 번호의 검수가 있습니다. 기존 검수에서 수량을 추가해 주세요.'],
 RECEIPT_TARGET_BELOW_POSTED:[409,'이미 입고한 누적 수량보다 줄일 수 없습니다. 실제 차이는 실사·조정에서 기록해 주세요.'],
 RECEIPT_INSPECTION_REQUIRED:[409,'검수를 시작한 자료입니다. 일일 입고에서 기존 검수를 계속해 주세요.'],
 LEGACY_RECEIPT_REVIEW_REQUIRED:[409,'기존 방식으로 입고된 자료입니다. 입고 이력을 확인해 주세요.'],
 DELIVERY_IDENTITY_REVIEW:[409,'발주 자료는 실제 입고 수량으로 반영할 수 없습니다. 납품 자료를 선택해 주세요.'],
 UNIT_REVIEW_REQUIRED:[409,'재료·기준 단위·환산량과 검수 수량을 확인해 주세요.'],
 RETURN_REVIEW_REQUIRED:[409,'반품·교환 자료는 별도 검토가 필요합니다. 재고 실사·조정에서 확인해 주세요.'],
 PRICE_EVIDENCE_MISMATCH:[409,'매입 금액이 원본의 공급가·부가세와 다릅니다. 매입 초안을 확인해 주세요.'],
 SUPPLIER_SETUP_REQUIRED:[409,'공급처의 공식 API 인증과 사업장 연결 설정이 필요합니다. 응답 파일 가져오기는 사용할 수 있습니다.'],
 LEASE_CONFLICT:[409,'수집 작업의 실행 시간이 만료됐습니다. 작업 상태를 다시 조회해 주세요.'],
});
export const PROCUREMENT_READS=Object.freeze({'procurement-daily':'daily','procurement-detail':'detail','procurement-stock':'stock','price-history':'price_history','supplier-sync-settings':'settings','supplier-sync':'sync'});
export const PROCUREMENT_ACTIONS=Object.freeze({'receipt-inspections':['inspection.save','inspection.confirm','inspection.void'],'price-confirmations':['price.confirm'],'supplier-sync':['sync.enqueue'],'supplier-sync-settings':['schedule.save']});
const object=(v,keys)=>{if(!v||typeof v!=='object'||Array.isArray(v)||Object.keys(v).some(k=>!keys.includes(k)))throw new CostingError('INVALID_INPUT','');return v;};
const optionalId=v=>v==null||v===''?null:adminId(v);
export function procurementFilters(input={}){
 object(input,['locationId','itemId','supplierId','dateFrom','dateTo','documentId','runId','limit','offset']);const out={};
 for(const [k,v] of Object.entries(input)){
  if(v==null||v==='')continue;
  if(k.endsWith('Id'))out[k]=adminId(v);
  else if(k==='limit'||k==='offset'){if(typeof v!=='string'||!/^\d{1,5}$/.test(v)||Number(v)>(k==='limit'?100:10000)||Number(v)<(k==='limit'?1:0))throw new CostingError('INVALID_INPUT','');out[k]=v;}
  else {if(typeof v!=='string'||!/^\d{4}-\d{2}-\d{2}$/.test(v)||!Number.isFinite(Date.parse(v+'T00:00:00Z'))||new Date(v+'T00:00:00Z').toISOString().slice(0,10)!==v)throw new CostingError('INVALID_INPUT','');out[k]=v;}
 }return out;
}
export function procurementCommand(route,input){
 object(input,['action','payload','requestId']);if(!PROCUREMENT_ACTIONS[route]?.includes(input.action))throw new CostingError('COMMAND_UNSUPPORTED','');
 const p={...object(input.payload,Object.keys(input.payload||{}))};if(JSON.stringify(p).length>140000)throw new CostingError('INVALID_INPUT','');
 if(input.action==='inspection.save'){
  object(p,['inspectionId','documentId','expectedRevision','expectedSourceRevision','deliveryNumber','receivedAt','lines']);
  p.inspectionId=optionalId(p.inspectionId);p.documentId=adminId(p.documentId);p.expectedSourceRevision=parseRevision(p.expectedSourceRevision);p.expectedRevision=p.inspectionId?parseRevision(p.expectedRevision):null;
  if(typeof p.deliveryNumber!=='string'||!p.deliveryNumber.trim()||p.deliveryNumber.length>120||typeof p.receivedAt!=='string'||!Number.isFinite(Date.parse(p.receivedAt))||!Array.isArray(p.lines)||!p.lines.length||p.lines.length>100)throw new CostingError('INVALID_INPUT','');
  p.deliveryNumber=p.deliveryNumber.trim();p.lines=p.lines.map(l=>{
   object(l,['sourceLineId','lineKey','itemId','itemVersionId','itemRevision','baseUnit','baseQuantityPerPack','deliveredBaseQuantity','acceptedTargetBaseQuantity','rejectedTargetBaseQuantity','resolution']);
   const n={...l,sourceLineId:adminId(l.sourceLineId),itemId:optionalId(l.itemId),itemVersionId:optionalId(l.itemVersionId)};
   if(typeof n.lineKey!=='string'||!n.lineKey||n.lineKey.length>500||!['pending','accept','reject_no_replacement','replacement_due','review_required'].includes(n.resolution))throw new CostingError('INVALID_INPUT','');
   n.itemRevision=n.itemId?parseRevision(l.itemRevision):null;
   n.baseQuantityPerPack=n.itemId?normalizeDecimal(l.baseQuantityPerPack,'quantity',{positive:true}):null;
   if(n.itemId&&!['g','mL','ea'].includes(n.baseUnit))throw new CostingError('INVALID_INPUT','');
   n.deliveredBaseQuantity=l.deliveredBaseQuantity==null||l.deliveredBaseQuantity===''?null:normalizeDecimal(l.deliveredBaseQuantity,'quantity',{nonnegative:true});
   n.acceptedTargetBaseQuantity=normalizeDecimal(l.acceptedTargetBaseQuantity,'quantity',{nonnegative:true});n.rejectedTargetBaseQuantity=normalizeDecimal(l.rejectedTargetBaseQuantity,'quantity',{nonnegative:true});return n;
  });if(new Set(p.lines.map(l=>l.sourceLineId)).size!==p.lines.length)throw new CostingError('INVALID_INPUT','');
 }else if(input.action.startsWith('inspection.')){
  object(p,['inspectionId','expectedRevision','expectedSourceRevision','lineIds','acknowledged']);p.inspectionId=adminId(p.inspectionId);p.expectedRevision=parseRevision(p.expectedRevision);
  if(input.action==='inspection.confirm'){p.expectedSourceRevision=parseRevision(p.expectedSourceRevision);if(p.acknowledged!==true||!Array.isArray(p.lineIds)||!p.lineIds.length||p.lineIds.length>100||new Set(p.lineIds).size!==p.lineIds.length)throw new CostingError('INVALID_INPUT','');p.lineIds=p.lineIds.map(adminId);}
 }else if(input.action==='price.confirm'){
  object(p,['purchaseId','expectedRevision','expectedSourceRevision','locationId','taxBasis','effectiveBusinessDate','acknowledged']);p.purchaseId=adminId(p.purchaseId);p.locationId=adminId(p.locationId);p.expectedRevision=parseRevision(p.expectedRevision);if(p.expectedSourceRevision!=null)p.expectedSourceRevision=parseRevision(p.expectedSourceRevision);
  if(p.acknowledged!==true||!['net','gross'].includes(p.taxBasis))throw new CostingError('INVALID_INPUT','');procurementFilters({dateFrom:p.effectiveBusinessDate});
 }else if(input.action==='sync.enqueue'){
  object(p,['connectionId','lookbackDays']);p.connectionId=adminId(p.connectionId);if(![3,7,14,30].includes(p.lookbackDays))throw new CostingError('INVALID_INPUT','');
 }else if(input.action==='schedule.save'){
  object(p,['connectionId','expectedRevision','enabled','localRunTime','lookbackDays']);p.connectionId=adminId(p.connectionId);p.expectedRevision=parseRevision(p.expectedRevision);
  if(typeof p.enabled!=='boolean'||typeof p.localRunTime!=='string'||!/^([01]\d|2[0-3]):[0-5]\d$/.test(p.localRunTime)||![3,7,14].includes(p.lookbackDays))throw new CostingError('INVALID_INPUT','');
 }
 return {action:input.action,payload:p,requestId:adminId(input.requestId)};
}
// Compare exact like-for-like cost per base unit. Never compare another supplier,
// workplace, tax basis or ambiguous same-day observations as a price change.
export function priceTrend(rows){
 const previous=new Map();const ordered=[...rows].sort((a,b)=>a.documentDate.localeCompare(b.documentDate)||a.purchaseLineId.localeCompare(b.purchaseLineId));
 const counts=new Map();for(const r of ordered){if(r.event){const key=[r.locationId,r.supplierId,r.itemId,r.event.comparisonKey,r.event.businessDate].join(':');counts.set(key,(counts.get(key)||0)+1);}}
 return ordered.map(r=>{
  if(!r.event)return {...r,trend:null};const key=[r.locationId,r.supplierId,r.itemId,r.event.comparisonKey].join(':');
  const day=key+':'+r.event.businessDate;const value=divide(fromDecimal(r.event.amount,'amount'),fromDecimal(r.event.quantity,'quantity'));
  const prior=previous.get(key);let trend=null;
  if(counts.get(day)===1&&!r.event.ambiguous){if(prior&&prior.value.n>0n)trend={percent:serializeFraction(multiply(divide(fraction(value.n*prior.value.d-prior.value.n*value.d,value.d*prior.value.d),prior.value),fraction(100n)),'calculation',{rounding:'half_up'}),previousDate:prior.date};previous.set(key,{value,date:r.documentDate});}else previous.delete(key);
  return {...r,unitCost:serializeFraction(value,'unitCost',{rounding:'half_up'}),trend,ambiguous:counts.get(day)>1||r.event.ambiguous===true};
 });
}

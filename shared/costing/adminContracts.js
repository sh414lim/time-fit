import { normalizeItemImage } from './itemMedia.js';
import { CostingError, normalizeDecimal, parseDecimal, parseRevision } from './decimal.js';

const ID=/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const fail=message=>{throw new CostingError('INVALID_INPUT',message||'입력값을 확인해 주세요.');};
export const adminId=value=>typeof value==='string'&&ID.test(value)?value.toLowerCase():fail('항목 식별자를 확인해 주세요.');
const nullableId=value=>value==null||value===''?null:adminId(value);
function object(value,keys){if(!value||typeof value!=='object'||Array.isArray(value)||Object.keys(value).some(k=>!keys.includes(k)))fail('허용되지 않은 입력 항목입니다.');return value;}
function text(value,max,optional=false){if(value==null&&optional)return '';if(typeof value!=='string')fail();const s=value.trim();if((!optional&&!s)||s.length>max||(max>=500?/[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f]/:/[\u0000-\u001f\u007f]/).test(s))fail('이름과 설명의 길이·문자를 확인해 주세요.');return s;}
function choice(value,values){if(!values.includes(value))fail('선택 항목을 확인해 주세요.');return value;}
const quantity=(value,positive=true)=>normalizeDecimal(value,'quantity',{positive,nonnegative:true});
function money(value){if(typeof value!=='string')fail('금액을 입력해 주세요.');let s=value.trim();if(s.includes(',')){if(!/^(0|[1-9]\d{0,2})(,\d{3})+(\.\d{1,4})?$/.test(s))fail('금액의 쉼표는 10,000처럼 입력해 주세요.');s=s.replaceAll(',','');}return normalizeDecimal(s,'amount',{nonnegative:true});}
function revision(value){return parseRevision(value).toString();}
function identity(p){const id=nullableId(p.id);return {id,revision:id?revision(p.revision):null};}
function array(value,max=100){if(!Array.isArray(value)||value.length>max)fail('항목 수를 확인해 주세요.');return value;}
function instant(value,optional=false){if(optional&&(value==null||value===''))return null;if(typeof value!=='string'||!/^20\d\d-\d\d-\d\dT/.test(value)||!Number.isFinite(Date.parse(value)))fail('기준 일시를 확인해 주세요.');return new Date(value).toISOString();}
function date(value){if(typeof value!=='string'||!/^20\d\d-\d\d-\d\d$/.test(value)||!Number.isFinite(Date.parse(value+'T00:00:00Z'))||new Date(value+'T00:00:00Z').toISOString().slice(0,10)!==value)fail('문서 날짜를 확인해 주세요.');return value;}

export const ADMIN_ACTIONS=Object.freeze(['settings.activate','toss.import','category.save','category.reorder','item.save','item.archive','item.move','item.reorder','supplier.save','location.save','policy.save','purchase.save','purchase.confirm','purchase.cancel','purchase.receive','count.save','count.apply','count.cancel','stock.waste','stock.consume','stock.transfer','stock.produce']);
export function normalizeAdminCommand(input){
  object(input,['action','payload','requestId']);
  const action=choice(input.action,ADMIN_ACTIONS),p=input.payload,requestId=adminId(input.requestId);let payload;
  if(['settings.activate','toss.import'].includes(action)){object(p,[]);payload={};}
  else if(action==='category.save'){object(p,['id','revision','name','status']);payload={...identity(p),name:text(p.name,100),status:choice(p.status||'active',['active','archived'])};}
  else if(action.endsWith('.reorder')){
    object(p,['rows']);const rows=array(p.rows,500).map(r=>{object(r,['id','revision']);return {id:adminId(r.id),revision:revision(r.revision)};});if(!rows.length||new Set(rows.map(r=>r.id)).size!==rows.length)fail('정렬 항목이 중복되었거나 비어 있습니다.');payload={rows};
  }else if(action==='item.save'){
    object(p,['id','revision','name','kind','baseUnit','categoryId','notes','status','yieldPercent','densityGPerMl','gramsPerEach','price','sellingPrice','taxType','recipe','image']);
    const kind=choice(p.kind,['raw','packaging','prep','menu','set']),baseUnit=choice(p.baseUnit,['g','mL','ea','portion','set']);
    if(['raw','packaging'].includes(kind)&&!['g','mL','ea'].includes(baseUnit))fail('재료 기준 단위를 확인해 주세요.');
    payload={...identity(p),name:text(p.name,200),kind,baseUnit,categoryId:['menu','set'].includes(kind)?nullableId(p.categoryId):null,notes:text(p.notes,2000,true),status:choice(p.status||'active',['active','archived']),...(p.image!==undefined?{image:normalizeItemImage(p.image)}:{})};
    if(['raw','packaging'].includes(kind)){
      const yieldPercent=quantity(p.yieldPercent||'100');if(Number(yieldPercent)>100||yieldPercent.split('.')[1]?.replace(/0+$/,'').length>6)fail('수율은 0 초과 100% 이하, 소수 6자리까지 입력해 주세요.');
      payload={...payload,yieldPercent,densityGPerMl:p.densityGPerMl?quantity(p.densityGPerMl):null,gramsPerEach:p.gramsPerEach?quantity(p.gramsPerEach):null,price:null};
      if(p.price!=null){object(p.price,['amount','quantity','taxBasis']);payload.price={amount:money(p.price.amount),quantity:quantity(p.price.quantity),taxBasis:choice(p.price.taxBasis,['net','gross'])};}
    }else{
      if(['menu','set'].includes(kind)){payload.sellingPrice=p.sellingPrice==null||p.sellingPrice===''?null:money(p.sellingPrice);payload.taxType=choice(p.taxType||'unknown',['unknown','taxable','tax_free']);}
      if(p.recipe!=null){object(p.recipe,['outputQuantity','lines']);payload.recipe={outputQuantity:quantity(p.recipe.outputQuantity),lines:array(p.recipe.lines).map(r=>{object(r,['itemId','quantity','unit','quantityBasis','expectedItemRevision']);return {itemId:adminId(r.itemId),expectedItemRevision:revision(r.expectedItemRevision),quantity:quantity(r.quantity),unit:choice(r.unit,['g','mL','ea','portion','set']),quantityBasis:choice(r.quantityBasis,['AP','EP','output'])};})};}
    }
  }else if(action==='item.archive'){object(p,['id','revision','status']);payload={id:adminId(p.id),revision:revision(p.revision),status:choice(p.status,['active','archived'])};}
  else if(action==='item.move'){object(p,['id','revision','categoryId']);payload={id:adminId(p.id),revision:revision(p.revision),categoryId:nullableId(p.categoryId)};}
  else if(action==='supplier.save'){object(p,['id','revision','name','businessNumber','contact','notes','status']);payload={...identity(p),name:text(p.name,200),businessNumber:text(p.businessNumber,20,true),contact:text(p.contact,200,true),notes:text(p.notes,1000,true),status:choice(p.status||'active',['active','archived'])};}
  else if(action==='location.save'){object(p,['id','revision','name','status']);payload={...identity(p),name:text(p.name,200),status:choice(p.status||'active',['active','archived'])};}
  else if(action==='policy.save'){object(p,['itemId','locationId','revision','safetyQuantity','status']);payload={itemId:adminId(p.itemId),locationId:adminId(p.locationId),revision:p.revision==null?null:revision(p.revision),safetyQuantity:quantity(p.safetyQuantity,false),status:choice(p.status||'active',['active','paused'])};}
  else if(action==='purchase.save'){
    object(p,['id','revision','supplierId','locationId','sourceDocumentId','documentNumber','documentDate','taxBasis','notes','lines']);
    const lines=array(p.lines).map(l=>{object(l,['itemId','quantity','amount']);return {itemId:adminId(l.itemId),quantity:quantity(l.quantity),amount:l.amount==null||l.amount===''?null:money(l.amount)};});if(!lines.length)fail('매입 재료를 추가해 주세요.');
    payload={...identity(p),supplierId:adminId(p.supplierId),locationId:nullableId(p.locationId),sourceDocumentId:nullableId(p.sourceDocumentId),documentNumber:text(p.documentNumber,120),documentDate:date(p.documentDate),taxBasis:choice(p.taxBasis||'unknown',['unknown','net','gross']),notes:text(p.notes,2000,true),lines};
  }else if(['purchase.confirm','purchase.cancel','count.apply','count.cancel'].includes(action)){object(p,['id','revision']);payload={id:adminId(p.id),revision:revision(p.revision)};}
  else if(action==='purchase.receive'){
    object(p,['id','revision','locationId','deliveryNumber','lines']);
    const lines=array(p.lines).map(l=>{object(l,['purchaseLineId','quantity','expiresAt']);return {purchaseLineId:adminId(l.purchaseLineId),quantity:quantity(l.quantity),expiresAt:instant(l.expiresAt,true)};});if(!lines.length||new Set(lines.map(l=>l.purchaseLineId)).size!==lines.length)fail('입고 품목을 확인해 주세요.');
    payload={id:adminId(p.id),revision:revision(p.revision),locationId:adminId(p.locationId),deliveryNumber:text(p.deliveryNumber,120),lines};
  }else if(action==='count.save'){
    object(p,['id','revision','locationId','countKind','countedAt','capturedLedgerSequence','lines']);
    const lines=array(p.lines,300).map(l=>{object(l,['itemId','lotId','condition','quantity']);return {itemId:adminId(l.itemId),lotId:nullableId(l.lotId),condition:choice(l.condition||'available',['available','held']),quantity:quantity(l.quantity,false)};});if(!lines.length||new Set(lines.map(l=>[l.itemId,l.lotId,l.condition].join(':'))).size!==lines.length)fail('실사 품목과 로트가 중복되지 않게 입력해 주세요.');
    payload={...identity(p),locationId:adminId(p.locationId),countKind:choice(p.countKind,['opening','cycle']),countedAt:instant(p.countedAt),capturedLedgerSequence:revision(p.capturedLedgerSequence),lines};
  }else{
    object(p,['itemId','locationId','destinationId','quantity','condition','reason','recipeVersionId','expiresAt']);
    payload={itemId:adminId(p.itemId),locationId:adminId(p.locationId),quantity:quantity(p.quantity),condition:choice(p.condition||'available',['available','held']),reason:text(p.reason,500)};
    if(action==='stock.transfer'){payload.destinationId=adminId(p.destinationId);if(payload.destinationId===payload.locationId)fail('다른 이동 위치를 선택해 주세요.');}
    if(action==='stock.produce'){payload.recipeVersionId=adminId(p.recipeVersionId);payload.expiresAt=instant(p.expiresAt,true);}
  }
  return {action,payload,requestId};
}

export function reorderRows(rows,index,direction){const copy=rows.slice(),next=index+direction;if(![-1,1].includes(direction)||index<0||next<0||index>=copy.length||next>=copy.length)return copy;[copy[index],copy[next]]=[copy[next],copy[index]];return copy;}
export function compareQuantities(left,right){const a=parseDecimal(left,{precision:20,scale:8}),b=parseDecimal(right,{precision:20,scale:8});return a===b?0:a>b?1:-1;}
export function groupMenuItems(items,categories,{search='',categoryId='all',archived=false}={}){
  const term=search.trim().toLocaleLowerCase('ko');const menus=items.filter(i=>['menu','set'].includes(i.kind)&&(archived||i.status==='active')&&(!term||i.name.toLocaleLowerCase('ko').includes(term)));
  const groups=[...categories.filter(c=>c.status==='active').sort((a,b)=>a.sortOrder-b.sortOrder||a.name.localeCompare(b.name,'ko')),{id:'uncategorized',name:'미분류',sortOrder:100001}];
  return groups.filter(c=>categoryId==='all'||c.id===categoryId).map(c=>({...c,items:menus.filter(i=>(i.categoryId||'uncategorized')===c.id).sort((a,b)=>a.sortOrder-b.sortOrder||a.name.localeCompare(b.name,'ko'))}));
}

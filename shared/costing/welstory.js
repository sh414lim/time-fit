import { CostingError, normalizeDecimal, parseDecimal, formatDecimal, fromDecimal, multiply, serializeFraction } from './decimal.js';
import { adminId } from './adminContracts.js';

const fail=message=>{throw new CostingError('WELSTORY_INPUT_INVALID',message||'웰스토리 입고 응답 자료를 확인해 주세요.');};
export function welstoryObject(value,keys){if(!value||typeof value!=='object'||Array.isArray(value)||Object.keys(value).some(k=>!keys.includes(k)))fail('입고 응답 JSON만 사용해 주세요. 요청 헤더·쿠키·HAR 파일은 받지 않습니다.');return value;}
const text=(v,max=200)=>typeof v==='string'&&v.length>0&&v.length<=max&&!/[\u0000-\u001f\u007f]/.test(v)?v:fail();
const code=(v,re)=>typeof v==='string'&&re.test(v)?v:fail('회사·입고 사업장·품목 코드를 확인해 주세요.');
const number=(v,type='quantity')=>{
  if(typeof v==='number'&&(!Number.isFinite(v)||Number.isInteger(v)&&!Number.isSafeInteger(v)))fail();
  try{return normalizeDecimal(typeof v==='number'?String(v):v,type,{nonnegative:true});}catch{fail('수량·금액의 형식과 허용 자릿수를 확인해 주세요.');}
};
const sum=(rows,key)=>formatDecimal(rows.reduce((a,r)=>a+parseDecimal(r[key],{precision:20,scale:4,nonnegative:true}),0n),4);
const plus=(a,b)=>formatDecimal(parseDecimal(a,{precision:20,scale:4})+parseDecimal(b,{precision:20,scale:4}),4);
const integer=v=>{const s=number(v);if(!/^[1-9]\d{0,7}$/.test(s))fail('원본 행 순번을 확인해 주세요.');return s;};
export const welstoryLineKey=r=>[r.cust_no,r.seq_no,r.cust_seq_no,r.materialcode,r.stockincode].join(':');

export function parseWelstoryResponse(raw){
  welstoryObject(raw,['mainList','summaryList']);
  if(!Array.isArray(raw.mainList)||raw.mainList.length<1||raw.mainList.length>100||!Array.isArray(raw.summaryList)||raw.summaryList.length<1||raw.summaryList.length>20)fail('일별 입고 품목 1~100건의 응답 자료를 선택해 주세요.');
  const rowKeys=['stockincode','sellercode','cateringcode','amt','messroomcode','rejectcode','rejectqty','price','unitname','cust_no','store_typename','dimension','seq_no','materialname_s','stockinqty','tax','store_type','isduty','qualityyn','cust_seq_no','materialcode','orderqty','sellername','stockinday','sellermaterialcode'];
  const rows=raw.mainList.map(r=>{
    welstoryObject(r,rowKeys);
    const out={stockincode:text(r.stockincode,8),sellercode:code(r.sellercode,/^\d{6}$/),cateringcode:code(r.cateringcode,/^\d{6}$/),amt:number(r.amt,'amount'),messroomcode:code(r.messroomcode,/^\d{6}$/),rejectcode:text(r.rejectcode,8),rejectqty:number(r.rejectqty),price:number(r.price,'amount'),unitname:text(r.unitname,20),cust_no:text(r.cust_no,80),store_typename:text(r.store_typename,100),dimension:text(r.dimension,1000),seq_no:integer(r.seq_no),materialname_s:text(r.materialname_s,200),stockinqty:number(r.stockinqty),tax:number(r.tax,'amount'),store_type:text(r.store_type,20),isduty:text(r.isduty,8),qualityyn:text(r.qualityyn,8),cust_seq_no:integer(r.cust_seq_no),materialcode:code(r.materialcode,/^\d{10}$/),orderqty:number(r.orderqty),sellername:r.sellername==null?null:text(r.sellername,200),stockinday:code(r.stockinday,/^20\d{6}$/),sellermaterialcode:text(r.sellermaterialcode,100)};
    const calculated=serializeFraction(multiply(fromDecimal(out.price,'amount'),fromDecimal(out.stockinqty)),'amount',{rounding:'half_up'});
    if(calculated!==out.amt)fail('단가 × 입고량과 공급가액이 일치하지 않는 품목이 있습니다.');
    return out;
  }).sort((a,b)=>welstoryLineKey(a).localeCompare(welstoryLineKey(b),'en'));
  const first=rows[0],date=first.stockinday.replace(/^(\d{4})(\d{2})(\d{2})$/,'$1-$2-$3');
  if(!Number.isFinite(Date.parse(date+'T00:00:00Z'))||new Date(date+'T00:00:00Z').toISOString().slice(0,10)!==date)fail('입고일을 확인해 주세요.');
  if(rows.some(r=>r.cateringcode!==first.cateringcode||r.messroomcode!==first.messroomcode||r.stockinday!==first.stockinday))fail('한 파일에는 같은 회사·입고 사업장·입고일의 자료만 넣어 주세요.');
  if(new Set(rows.map(welstoryLineKey)).size!==rows.length)fail('중복된 원본 품목 행이 있습니다.');
  const summaries=raw.summaryList.map(s=>{
    welstoryObject(s,['totalprice','purcamt','store_typename','purczerotaxamt','store_type','stockamt','purctaxamt','stockinday','taxamt']);
    const out={totalprice:number(s.totalprice,'amount'),purcamt:number(s.purcamt,'amount'),store_typename:text(s.store_typename,100),purczerotaxamt:number(s.purczerotaxamt,'amount'),store_type:text(s.store_type,20),stockamt:number(s.stockamt,'amount'),purctaxamt:number(s.purctaxamt,'amount'),stockinday:code(s.stockinday,/^20\d{6}$/),taxamt:number(s.taxamt,'amount')};
    const group=rows.filter(r=>r.store_type===out.store_type);
    if(!group.length||out.stockinday!==first.stockinday||sum(group,'amt')!==out.stockamt||sum(group,'tax')!==out.taxamt||plus(out.stockamt,out.taxamt)!==out.totalprice||plus(plus(out.purcamt,out.purctaxamt),out.purczerotaxamt)!==out.stockamt)fail('입고 품목과 집계 금액이 일치하지 않습니다.');
    return out;
  }).sort((a,b)=>a.store_type.localeCompare(b.store_type,'en'));
  if(new Set(summaries.map(s=>s.store_type)).size!==summaries.length||new Set(rows.map(r=>r.store_type)).size!==summaries.length)fail('구분별 집계가 누락되거나 중복되었습니다.');
  return {companyCode:first.cateringcode,siteCode:first.messroomcode,date,rows,summaries};
}

export function welstoryTotals(document){const net=sum(document.rows,'amt'),vat=sum(document.rows,'tax');return {net,vat,gross:plus(net,vat)};}
export function welstoryPackSuggestion(row){
  const matches=[...row.dimension.matchAll(/(?:^|,)\s*(\d+(?:\.\d+)?)\s*(KG|G|ML|L)\s*\/(EA|PAC)(?=,|$)/gi)];
  if(matches.length!==1||matches[0][3].toUpperCase()!==row.unitname.toUpperCase())return {baseUnit:'g',baseQuantityPerPack:''};
  const [,q,u]=matches[0],unit=u.toUpperCase();
  return {baseUnit:['KG','G'].includes(unit)?'g':'mL',baseQuantityPerPack:serializeFraction(multiply(fromDecimal(number(q)),fromDecimal(['KG','L'].includes(unit)?'1000':'1')))};
}
export function welstoryNeedsAdjustment(document){return document.rows.some(r=>r.stockincode!=='N'||r.rejectcode!=='00'||r.rejectqty!=='0'||r.stockinqty==='0');}
export function normalizeWelstoryDraft(p){
  welstoryObject(p,['sourceId','taxBasis','acknowledged','lines']);
  if(p.acknowledged!==true||!['net','gross'].includes(p.taxBasis)||!Array.isArray(p.lines)||p.lines.length<1||p.lines.length>100)fail('재료·포장 환산량·부가세 기준을 확인해 주세요.');
  const lines=p.lines.map(l=>{welstoryObject(l,['lineKey','itemId','itemRevision','name','baseUnit','baseQuantityPerPack']);if(!['g','mL','ea'].includes(l.baseUnit))fail();const q=number(l.baseQuantityPerPack);if(q==='0')fail('포장당 기준 수량은 0보다 커야 합니다.');const itemId=l.itemId?adminId(l.itemId):null;if(itemId&&!/^(0|[1-9]\d{0,18})$/.test(l.itemRevision))fail('연결 재료의 기준 버전을 확인해 주세요.');return {lineKey:text(l.lineKey,220),itemId,itemRevision:itemId?l.itemRevision:null,name:itemId?'':text(l.name,200),baseUnit:l.baseUnit,baseQuantityPerPack:q};});
  if(new Set(lines.map(l=>l.lineKey)).size!==lines.length)fail('재료 연결 행이 중복되었습니다.');
  return {sourceId:adminId(p.sourceId),taxBasis:p.taxBasis,acknowledged:true,lines};
}

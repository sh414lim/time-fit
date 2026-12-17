import React,{useEffect,useId,useRef,useState} from 'react';
import { displayDecimal } from './workspaceModel.js';
import { quoteCatalogItem } from '../../../shared/costing/catalogQuote.js';
import { compareQuantities } from '../../../shared/costing/adminContracts.js';
import { toBaseQuantity } from '../../../shared/costing/unitCost.js';
import { fraction,fromDecimal,multiply,serializeFraction } from '../../../shared/costing/decimal.js';
import { normalizeManualMoneyInput } from './manualInput.js';
import { createReceiptSubmission,loadCostCenters,processReceiptDocument,uploadReceiptToGoogleDrive,openFinanceDocument } from '../../lib/supabase';
import { receiptRequestFailure, receiptRequestFeedback } from '../../lib/receipt-processing-status.js';
import { prepareReceiptFiles } from '../finance/receiptQuality.js';
import { ImageField } from './ItemImage.jsx';
import s from './AdminWorkspace.module.css';

export const unit=value=>({ea:'개',portion:'인분',set:'세트'})[value]||value;
export const won=value=>value==null?'미확인':displayDecimal(value)+'원';
export const at=value=>value?new Intl.DateTimeFormat('ko-KR',{timeZone:'Asia/Seoul',month:'numeric',day:'numeric',hour:'2-digit',minute:'2-digit'}).format(new Date(value)):'미확인';
const active=rows=>rows.filter(r=>r.status==='active');
const yieldPercent=value=>serializeFraction(multiply(fromDecimal(value,'ratio'),fraction(100n)));
const decimalInput=String.raw`(?:0|[1-9]\d*)(?:\.\d{1,8})?`;

export function Field({label,value,onChange,children,hint,required=false,numeric=false,positive=false,maxLength=200,type='text',...rest}){
  const id=useId(),[invalid,setInvalid]=useState(false);const change=e=>{setInvalid(false);onChange(e.target.value);};
  const error=invalid?(numeric?(positive?'0보다 큰 수량을 숫자로 입력해 주세요.':'0 이상의 수량을 숫자로 입력해 주세요.'):'필수 항목과 입력 형식을 확인해 주세요.'):null;
  const props={id,value:value??'',onChange:change,required,'aria-invalid':invalid||undefined,'aria-errormessage':invalid?id+'-error':undefined,'aria-describedby':[hint?id+'-hint':null,invalid?id+'-error':null].filter(Boolean).join(' ')||undefined,onInvalid:()=>setInvalid(true),...rest};
  return <div className={s.field}><label htmlFor={id}>{label}{required&&<span aria-hidden="true"> *</span>}</label>{children?<select {...props}>{children}</select>:<input {...props} type={type} inputMode={numeric?'decimal':rest.inputMode} maxLength={maxLength} pattern={numeric?(positive?'(?=.*[1-9])'+decimalInput:decimalInput):undefined}/>} {hint&&<small id={id+'-hint'}>{hint}</small>}{error&&<small id={id+'-error'} className={s.error} role="alert">{error}</small>}</div>;
}
function Notes({value,onChange,maxLength=2000}){const id=useId();return <div className={s.field}><label htmlFor={id}>메모</label><textarea id={id} value={value||''} maxLength={maxLength} onChange={e=>onChange(e.target.value)} rows={3}/></div>;}
export function Modal({title,onClose,children,wide=false,busy=false}){
  const ref=useRef(null),titleId=useId();
  useEffect(()=>{const el=ref.current;el.showModal();return()=>{if(el.open)el.close();};},[]);
  return <dialog ref={ref} className={s.dialog+(wide?' '+s.wideDialog:'')} aria-labelledby={titleId} onCancel={e=>{e.preventDefault();if(!busy)onClose();}}><header className={s.dialogHeader}><h2 id={titleId}>{title}</h2><button type="button" className={s.iconButton} aria-label="닫기" disabled={busy} onClick={onClose}>×</button></header>{children}</dialog>;
}
function SaveForm({onSave,onClose,busy,children,saveLabel='저장',footer}){
  const [error,setError]=useState(''),errorRef=useRef(null);
  return <form onSubmit={async e=>{e.preventDefault();setError('');try{await onSave();}catch(err){setError(err.message||'저장하지 못했습니다.');requestAnimationFrame(()=>errorRef.current?.focus());}}} aria-busy={busy}>
    <fieldset disabled={busy} className={s.fieldset}>{children}</fieldset>{error&&<p ref={errorRef} tabIndex={-1} role="alert" className={s.alert}>{error}</p>}
    <footer className={s.dialogFooter}>{footer}<button type="button" className={s.secondary} disabled={busy} onClick={onClose}>닫기</button><button type="submit" className={s.primary} disabled={busy}>{busy?'저장 중…':saveLabel}</button></footer>
  </form>;
}
export function ItemForm({api,cacheKey,item,kind='menu',initialCategoryId=null,data,onSave,onClose,busy}){
  const [imageBusy,setImageBusy]=useState(false);
  const recipe=data.recipeVersions.find(r=>r.id===item?.recipeVersionId);
  const [form,setForm]=useState(()=>({id:item?.id||null,revision:item?.revision||null,name:item?.name||'',kind:item?.kind||kind,baseUnit:item?.baseUnit||(kind==='menu'?'portion':kind==='set'?'set':'g'),categoryId:item?.categoryId||initialCategoryId,image:item?.image||null,notes:item?.notes||'',status:item?.status||'active',yieldPercent:item?.version?yieldPercent(item.version.edibleYield):'100',densityGPerMl:item?.version?.densityGPerMl||'',gramsPerEach:item?.version?.gramsPerEach||'',price:item?.price?{amount:item.price.amount,quantity:item.price.quantity,taxBasis:item.price.taxBasis}:null,sellingPrice:item?.sale?.grossPrice??'',taxType:item?.sale?.taxType||'unknown',recipe:{outputQuantity:recipe?.outputQuantity||'1',lines:recipe?.lines.map(l=>({itemId:l.itemId,quantity:l.quantity,unit:l.unit,quantityBasis:l.quantityBasis}))||[]}}));
  const set=(k,v)=>setForm(f=>({...f,[k]:v}));const raw=['raw','packaging'].includes(form.kind),menu=['menu','set'].includes(form.kind);
  const ingredients=active(data.items).filter(i=>['raw','packaging','prep'].includes(i.kind)&&i.id!==item?.id);
  const changeLine=(index,key,value)=>setForm(f=>({...f,recipe:{...f.recipe,lines:f.recipe.lines.map((l,i)=>{
    if(i!==index)return l;if(key==='itemId'){const match=ingredients.find(x=>x.id===value);return {...l,itemId:value,unit:match?.baseUnit||'g',quantityBasis:match?.kind==='prep'?'output':'AP'};}return {...l,[key]:value};})}}));
  const draftId=item?.id||'new-menu';
  const previewRecipe={id:'draft-recipe',itemId:draftId,status:'published',outputQuantity:form.recipe.outputQuantity,outputUnit:form.baseUnit,stockMode:form.kind==='prep'?'tracked':'virtual',lines:form.recipe.lines.filter(l=>l.itemId).map(l=>{const i=data.items.find(x=>x.id===l.itemId);return {...l,itemVersion:i?.version||null,childRecipeVersionId:i?.kind==='prep'?i.recipeVersionId:null};})};
  const previewItem={id:draftId,recipeVersionId:'draft-recipe',sale:form.sellingPrice===''?null:{grossPrice:normalizeManualMoneyInput(form.sellingPrice),taxType:form.taxType,vatRate:form.taxType==='tax_free'?'0':form.taxType==='taxable'?'0.1':null}};
  let preview;try{preview=quoteCatalogItem({...data,items:[...data.items.filter(i=>i.id!==draftId),previewItem],recipeVersions:[...data.recipeVersions,previewRecipe]},draftId);}catch{preview={portionDisplayKrw:null,costRatePercent:null,issues:['INPUT_INCOMPLETE']};}
  const save=()=>onSave({...form,...(raw?{recipe:undefined,sellingPrice:undefined,taxType:undefined}:{recipe:{...form.recipe,lines:form.recipe.lines.map(l=>({...l,expectedItemRevision:data.items.find(i=>i.id===l.itemId)?.revision}))},price:undefined,yieldPercent:undefined,densityGPerMl:undefined,gramsPerEach:undefined})});
  return <Modal title={item?`${item.name} 수정`:menu?'메뉴 추가':form.kind==='prep'?'프렙 추가':'재료 추가'} onClose={onClose} busy={busy||imageBusy} wide><SaveForm onSave={save} onClose={onClose} busy={busy||imageBusy}>
    <div className={s.formGrid}><Field label={menu?'메뉴명':'재료명'} value={form.name} onChange={v=>set('name',v)} maxLength={200} required autoFocus/>
      <Field label="종류" value={form.kind} onChange={v=>{set('kind',v);set('baseUnit',v==='menu'?'portion':v==='set'?'set':'g');}} disabled={Boolean(item)}>{(menu?[['menu','메뉴'],['set','세트']]:[['raw','식재료'],['packaging','포장재'],['prep','프렙']]).map(([v,n])=><option key={v} value={v}>{n}</option>)}</Field>
      <Field label="기준 단위" value={form.baseUnit} onChange={v=>set('baseUnit',v)} disabled={Boolean(item)} hint={item?'기존 기록의 단위는 유지됩니다. 다른 단위는 새 재료로 등록해 주세요.':undefined}>{(menu?[['portion','인분'],['set','세트']]:[['g','g'],['mL','mL'],['ea','개']]).map(([v,n])=><option key={v} value={v}>{n}</option>)}</Field>
      {menu&&<><Field label="카테고리" value={form.categoryId||''} onChange={v=>set('categoryId',v||null)}><option value="">미분류</option>{active(data.categories).map(c=><option key={c.id} value={c.id}>{c.name}</option>)}</Field><Field label="판매가 · 부가세 포함" value={form.sellingPrice} onChange={v=>set('sellingPrice',v)} inputMode="decimal" placeholder="미확인 시 비워 두세요"/><Field label="판매 세금 구분" value={form.taxType} onChange={v=>set('taxType',v)}><option value="unknown">미확인</option><option value="taxable">과세 10%</option><option value="tax_free">면세</option></Field></>}
      {raw&&<><Field label="손질 수율 (%)" value={form.yieldPercent} onChange={v=>set('yieldPercent',v)} required numeric positive/><Field label="밀도 (g/mL)" value={form.densityGPerMl} onChange={v=>set('densityGPerMl',v)} numeric positive placeholder="단위 환산 시 입력"/><Field label="개당 중량 (g/개)" value={form.gramsPerEach} onChange={v=>set('gramsPerEach',v)} numeric positive placeholder="단위 환산 시 입력"/></>}
    </div>
    {raw?<section className={s.formSection}><h3>확인한 매입가</h3><label className={s.check}><input type="checkbox" checked={form.price!==null} onChange={e=>set('price',e.target.checked?{amount:'',quantity:'',taxBasis:'gross'}:null)}/>매입가를 확인했습니다</label><p className={s.help}>영수증·거래명세서 등으로 확인한 할인·배송비 반영 금액과 그 금액으로 구매한 전체 수량을 입력하세요. 매입가는 재고 수량을 바꾸지 않습니다.</p>{form.price&&<div className={s.formGrid}><Field label="원가에 반영할 매입금액" value={form.price.amount} onChange={v=>set('price',{...form.price,amount:v})} required inputMode="decimal" placeholder="예: 30,000"/><Field label={`해당 금액으로 산 총수량 (${unit(form.baseUnit)})`} value={form.price.quantity} onChange={v=>set('price',{...form.price,quantity:v})} required numeric positive/><Field label="매입금액의 부가세 기준" value={form.price.taxBasis} onChange={v=>set('price',{...form.price,taxBasis:v})}><option value="gross">부가세 포함</option><option value="net">공제 가능한 부가세 제외</option></Field></div>}</section>:<>
      <section className={s.formSection}><div className={s.sectionBar}><h3>레시피</h3><Field label={`아래 재료로 만드는 양 (${unit(form.baseUnit)})`} value={form.recipe.outputQuantity} onChange={v=>set('recipe',{...form.recipe,outputQuantity:v})} required numeric positive/></div>
      <p className={s.help}>확정한 레시피는 새 버전으로 보존됩니다. 재료의 규격·수율 변경은 이 레시피를 다시 저장할 때 반영됩니다. 재료 없이 메뉴 기본정보만 저장할 수도 있습니다.</p>
      {form.recipe.lines.map((l,index)=>{const ingredient=ingredients.find(i=>i.id===l.itemId);return <section className={s.lineCard} aria-label={`레시피 재료 ${index+1}`} key={index}><div className={s.lineGrid}><Field label="연결 재료" value={l.itemId} onChange={v=>changeLine(index,'itemId',v)} required><option value="">재료 선택</option>{ingredients.map(i=><option key={i.id} value={i.id}>{i.name}{i.status!=='active'?' · 보관됨':''}</option>)}</Field><Field label="사용량" value={l.quantity} onChange={v=>changeLine(index,'quantity',v)} required numeric positive/><Field label="사용 단위" value={l.unit} onChange={v=>changeLine(index,'unit',v)}>{(ingredient?.kind==='prep'?[ingredient.baseUnit]:['g','mL','ea']).map(u=><option key={u} value={u}>{unit(u)}</option>)}</Field><Field label="수량 기준" value={l.quantityBasis} onChange={v=>changeLine(index,'quantityBasis',v)} disabled={ingredient?.kind==='prep'}>{ingredient?.kind==='prep'?<option value="output">생산된 프렙 사용량</option>:<><option value="AP">손질 전</option><option value="EP">손질 후</option></>}</Field><button type="button" className={s.iconButton} aria-label={`${index+1}번 레시피 재료 삭제`} onClick={()=>set('recipe',{...form.recipe,lines:form.recipe.lines.filter((_,i)=>i!==index)})}>×</button></div>{ingredient&&!ingredient.price&&ingredient.kind!=='prep'&&<p className={s.help}>이 재료의 매입가가 미확인입니다. 원가는 확인 전까지 미확인으로 표시됩니다.</p>}</section>;})}
      <button type="button" className={s.secondary} disabled={form.recipe.lines.length>=100} onClick={()=>set('recipe',{...form.recipe,lines:[...form.recipe.lines,{itemId:'',quantity:'',unit:'g',quantityBasis:'AP'}]})}>＋ 레시피 재료 추가</button>
      </section><div className={s.costPreview} role="status"><div><span>{form.kind==='prep'?`기준 ${displayDecimal(form.recipe.outputQuantity)}${unit(form.baseUnit)} 재료비`:'1인분 재료비'}</span><strong>{won(form.kind==='prep'?preview.batchDisplayKrw:preview.portionDisplayKrw)}</strong></div><div><span>원가율</span><strong>{preview.costRatePercent==null?'미확인':displayDecimal(preview.costRatePercent)+'%'}</strong></div><small>{preview.status==='complete'?'등록된 매입가·수율 기준':form.recipe.lines.length?'매입가·수율·재료 연결을 확인해 주세요.':'레시피를 등록하면 원가를 확인할 수 있습니다.'}</small></div>
    </>}
    <ImageField value={form.image} onChange={v=>set('image',v)} api={api} organizationId={data.organizationId} cacheKey={cacheKey} onBusy={setImageBusy}/>
    <Notes value={form.notes} onChange={v=>set('notes',v)}/><p className={s.help}>실제 재고 변경은 입고·생산·실사·사용 기록에서 반영됩니다.</p>
  </SaveForm></Modal>;
}

export function EntityForm({kind,item,onSave,onClose,busy}){
  const [form,setForm]=useState({...item,id:item?.id||null,revision:item?.revision||null,name:item?.name||'',businessNumber:item?.businessNumber||'',contact:item?.contact||'',notes:item?.notes||'',status:item?.status||'active'});
  const label={category:'카테고리',supplier:'발주처',location:'재고 위치'}[kind];
  return <Modal title={label+(item?' 수정':' 추가')} onClose={onClose} busy={busy}><SaveForm onSave={()=>onSave(kind==='supplier'?form:{id:form.id,revision:form.revision,name:form.name,status:form.status})} onClose={onClose} busy={busy}>
    <Field label={label+'명'} value={form.name} onChange={v=>setForm(f=>({...f,name:v}))} required autoFocus maxLength={kind==='category'?100:200}/>
    {kind==='supplier'&&<><Field label="사업자등록번호" value={form.businessNumber} onChange={v=>setForm(f=>({...f,businessNumber:v}))} maxLength={20}/><Field label="담당자·연락처" value={form.contact} onChange={v=>setForm(f=>({...f,contact:v}))}/><Notes value={form.notes} maxLength={1000} onChange={v=>setForm(f=>({...f,notes:v}))}/></>}
    {item&&<Field label="사용 상태" value={form.status} onChange={v=>setForm(f=>({...f,status:v}))}><option value="active">사용 중</option><option value="archived">보관</option></Field>}
    {kind==='category'&&form.status==='archived'&&<p className={s.help}>이 카테고리의 메뉴는 미분류로 이동하며, 메뉴와 이전 기록은 보존됩니다.</p>}
  </SaveForm></Modal>;
}

export function PurchaseForm({purchase,evidence,data,onSave,onClose,busy}){
  const materials=active(data.items).filter(i=>['raw','packaging'].includes(i.kind));
  const [form,setForm]=useState(()=>({id:purchase?.id||null,revision:purchase?.revision||null,supplierId:purchase?.supplierId||'',locationId:purchase?.locationId||'',sourceDocumentId:purchase?.sourceDocumentId||evidence?.id||null,documentNumber:purchase?.documentNumber||'',documentDate:purchase?.documentDate||evidence?.date||new Date().toLocaleDateString('en-CA',{timeZone:'Asia/Seoul'}),taxBasis:purchase?.taxBasis||'unknown',notes:purchase?.notes||'',lines:purchase?.lines.map(l=>({itemId:l.itemId,quantity:l.quantity,amount:l.amount??''}))||evidence?.lines.map(l=>({itemId:'',quantity:'',amount:l.amount??'',sourceQuantity:l.quantity,sourceUnit:l.unit,sourceName:l.name}))||[{itemId:'',quantity:'',amount:''}]}));
  const set=(k,v)=>setForm(f=>({...f,[k]:v}));
  const change=(index,key,value)=>setForm(f=>({...f,lines:f.lines.map((l,i)=>{if(i!==index)return l;let next={...l,[key]:value};if(key==='itemId'&&l.sourceQuantity&&l.sourceUnit){const item=materials.find(m=>m.id===value);try{next.quantity=toBaseQuantity(l.sourceQuantity,l.sourceUnit,item.baseUnit,item.version);}catch{next.quantity='';}}return next;})}));
  return <Modal title={purchase?'매입 초안 수정':evidence?'영수증에서 매입 등록':'매입 등록'} onClose={onClose} busy={busy} wide><SaveForm onSave={()=>onSave({...form,lines:form.lines.map(({itemId,quantity,amount})=>({itemId,quantity,amount}))})} onClose={onClose} busy={busy} saveLabel="매입 초안 저장">
    <div className={s.formGrid}><Field label="발주처" value={form.supplierId} onChange={v=>set('supplierId',v)} required autoFocus><option value="">발주처 선택</option>{active(data.suppliers).map(r=><option key={r.id} value={r.id}>{r.name}</option>)}</Field><Field label="문서·거래 번호" value={form.documentNumber} onChange={v=>set('documentNumber',v)} required maxLength={120}/><Field label="매입일" value={form.documentDate} onChange={v=>set('documentDate',v)} type="date" required/><Field label="입고 예정 위치" value={form.locationId||''} onChange={v=>set('locationId',v)}><option value="">나중에 선택</option>{active(data.locations).map(l=><option key={l.id} value={l.id}>{l.name}</option>)}</Field><Field label="매입금액의 부가세 기준" value={form.taxBasis} onChange={v=>set('taxBasis',v)}><option value="unknown">미확인 · 원가 미반영</option><option value="gross">부가세 포함</option><option value="net">공제 가능한 부가세 제외</option></Field><Field label="연결 영수증·증빙" value={form.sourceDocumentId||''} onChange={v=>set('sourceDocumentId',v||null)}><option value="">연결하지 않음</option>{data.evidence.map(e=><option key={e.id} value={e.id}>{e.title}</option>)}</Field></div>
    <p className={s.help}>원가에 반영할 할인·배송비 반영 금액과 구매 총수량을 확인하세요. 초안을 수정한 뒤 매입을 확정하면 확인된 매입가를 반영합니다. 실제 입고 수량은 별도로 등록합니다.</p>
    {form.lines.map((l,index)=>{const item=materials.find(i=>i.id===l.itemId);return <section key={index} className={s.lineCard} aria-label={`매입 재료 ${index+1}`}>{l.sourceName&&<p className={s.help}>영수증 품목: {l.sourceName} · 수량 {l.sourceQuantity||'미확인'} {l.sourceUnit||''}</p>}<div className={s.lineGrid}><Field label="연결 재료" value={l.itemId} onChange={v=>change(index,'itemId',v)} required><option value="">재료 선택</option>{materials.map(i=><option key={i.id} value={i.id}>{i.name}</option>)}</Field><Field label={`구매 총수량 (${unit(item?.baseUnit||'기준 단위')})`} value={l.quantity} onChange={v=>change(index,'quantity',v)} required numeric positive/><Field label="원가 반영 금액" value={l.amount} onChange={v=>change(index,'amount',v)} inputMode="decimal" placeholder="미확인 시 비워 두세요"/><button type="button" className={s.iconButton} disabled={form.lines.length===1} aria-label={`${index+1}번 매입 재료 삭제`} onClick={()=>set('lines',form.lines.filter((_,i)=>i!==index))}>×</button></div></section>;})}
    <button type="button" className={s.secondary} disabled={form.lines.length>=100} onClick={()=>set('lines',[...form.lines,{itemId:'',quantity:'',amount:''}])}>＋ 매입 재료 추가</button><Notes value={form.notes} onChange={v=>set('notes',v)}/>
  </SaveForm></Modal>;
}

export function ReceiveForm({purchase,data,onSave,onClose,busy}){
  const [location,setLocation]=useState(purchase.locationId||''),[number,setNumber]=useState(''),[rows,setRows]=useState(purchase.lines.map(l=>({...l,receiveQuantity:'',expiresAt:''})));
  return <Modal title="실제 입고 등록" onClose={onClose} busy={busy} wide><SaveForm onSave={()=>onSave({id:purchase.id,revision:purchase.revision,locationId:location,deliveryNumber:number,lines:rows.filter(l=>l.receiveQuantity!=='').map(l=>({purchaseLineId:l.id,quantity:l.receiveQuantity,expiresAt:l.expiresAt?new Date(l.expiresAt+':00+09:00').toISOString():null}))})} onClose={onClose} busy={busy} saveLabel="입고 확정">
    <p className={s.help}>납품 수량을 확인한 항목만 입력하세요. 확정하면 장부에 반영되며 같은 입고 번호는 중복 등록되지 않습니다. 기초 실사 전에는 입고 기록이 있어도 전체 재고량을 미확인으로 표시합니다.</p><div className={s.formGrid}><Field label="입고 위치" value={location} onChange={setLocation} required><option value="">위치 선택</option>{active(data.locations).map(l=><option key={l.id} value={l.id}>{l.name}</option>)}</Field><Field label="입고·납품 번호" value={number} onChange={setNumber} required maxLength={120}/></div>
    {rows.map((l,index)=>{const item=data.items.find(i=>i.id===l.itemId);return <section key={l.id} className={s.lineCard}><h3>{item?.name||'재료'}</h3><p className={s.help}>매입 {displayDecimal(l.quantity)}{unit(item?.baseUnit)} · 누적 입고 {displayDecimal(l.receivedQuantity)}{unit(item?.baseUnit)}</p><div className={s.formGrid}><Field label={`이번 입고 수량 (${unit(item?.baseUnit)})`} value={l.receiveQuantity} onChange={v=>setRows(r=>r.map((row,i)=>i===index?{...row,receiveQuantity:v}:row))} numeric positive hint="이번에 입고되지 않은 항목은 비워 두세요."/><Field label="사용기한 · 한국 시간" value={l.expiresAt} onChange={v=>setRows(r=>r.map((row,i)=>i===index?{...row,expiresAt:v}:row))} type="datetime-local"/></div></section>;})}
  </SaveForm></Modal>;
}

export function CountForm({count,data,onSave,onClose,busy}){
  const [location,setLocation]=useState(count?.locationId||''),[kind,setKind]=useState(count?.countKind||'opening'),[selected,setSelected]=useState(''),[lines,setLines]=useState(count?.lines.map(l=>({...l}))||[]);
  const countedAt=count?.countedAt||data.asOf,captured=count?.capturedLedgerSequence||data.ledgerSequence;
  const candidates=active(data.items).filter(i=>['raw','packaging','prep'].includes(i.kind)&&!lines.some(l=>l.itemId===i.id)&&Boolean(data.policies.find(p=>p.itemId===i.id&&p.locationId===location)?.openingKnown)===(kind==='cycle'));
  const add=()=>{
    if(!selected)return;const lots=data.lots.filter(l=>l.itemId===selected&&l.locationId===location&&compareQuantities(l.quantity,'0')!==0);
    setLines(current=>[...current,...(lots.length?lots.map(l=>({itemId:selected,lotId:l.lotId,condition:l.condition,quantity:'',baselineQuantity:l.quantity})): [{itemId:selected,lotId:null,condition:'available',quantity:'',baselineQuantity:'0'}])]);setSelected('');
  };
  return <Modal title={count?'실사 초안 수정':'재고 실사 등록'} onClose={onClose} busy={busy} wide><SaveForm onSave={()=>onSave({id:count?.id||null,revision:count?.revision||null,locationId:location,countKind:kind,countedAt,capturedLedgerSequence:captured,lines:lines.map(({itemId,lotId,condition,quantity})=>({itemId,lotId,condition,quantity}))})} onClose={onClose} busy={busy} saveLabel="실사 초안 저장">
    <p className={s.help}>기준 시각 {at(countedAt)}. 실물 수량을 확인한 뒤 각 로트의 수량을 입력하세요. 실제로 없으면 0을 입력합니다. 실사 초안을 저장한 후 확정해야 장부에 반영됩니다.</p>
    <div className={s.formGrid}><Field label="실사 위치" value={location} onChange={v=>{setLocation(v);setLines([]);setSelected('');}} disabled={Boolean(count)} required><option value="">위치 선택</option>{active(data.locations).map(l=><option key={l.id} value={l.id}>{l.name}</option>)}</Field><Field label="실사 종류" value={kind} onChange={v=>{setKind(v);setLines([]);setSelected('');}} disabled={Boolean(count)}><option value="opening">기초 실사 · 첫 수량 확정</option><option value="cycle">정기 실사 · 수량 차이 조정</option></Field></div>
    <div className={s.inlineControls}><Field label="실사할 재료" value={selected} onChange={setSelected} disabled={!location}><option value="">재료 선택</option>{candidates.map(i=><option key={i.id} value={i.id}>{i.name}</option>)}</Field><button type="button" className={s.secondary} disabled={!selected||lines.length>=300} onClick={add}>실사 항목 추가</button></div>
    {!candidates.length&&location&&<p className={s.help}>{kind==='opening'?'기초 실사를 마친 재료는 정기 실사에서 선택할 수 있습니다.':'기초 수량이 없는 재료는 기초 실사를 먼저 진행해 주세요.'}</p>}
    {lines.map((l,index)=>{const item=data.items.find(i=>i.id===l.itemId),lot=data.lots.find(b=>b.lotId===l.lotId&&b.locationId===location);return <section className={s.lineCard} aria-label={`실사 항목 ${index+1}`} key={[l.itemId,l.lotId,l.condition].join(':')}><div className={s.sectionBar}><div><h3>{item?.name||'재료'}</h3><p className={s.help}>{l.lotId?`로트 ${index+1} · ${l.condition==='held'?'보류':'사용 가능'} · ${lot?.expiresAt?'사용기한 '+at(lot.expiresAt):'사용기한 미지정'}`:'기초 재고'} · 기준 장부 {displayDecimal(l.baselineQuantity)} {unit(item?.baseUnit)}</p></div><button type="button" className={s.iconButton} aria-label={`${item?.name||'재료'} 실사 제외`} onClick={()=>setLines(current=>current.filter(row=>row.itemId!==l.itemId))}>×</button></div><Field label={`확인한 실제 수량 (${unit(item?.baseUnit)})`} value={l.quantity} onChange={v=>setLines(current=>current.map((row,i)=>i===index?{...row,quantity:v}:row))} numeric required/></section>;})}
    {!lines.length&&<p className={s.emptyInline}>실사할 재료를 선택해 추가해 주세요.</p>}
  </SaveForm></Modal>;
}

export function MovementForm({action,data,onSave,onClose,busy}){
  const [itemId,setItem]=useState(''),[locationId,setLocation]=useState(''),[destinationId,setDestination]=useState(''),[quantity,setQuantity]=useState(''),[reason,setReason]=useState(''),[condition,setCondition]=useState('available'),[expiresAt,setExpires]=useState('');
  const title={'stock.waste':'폐기 기록','stock.consume':'사용 기록','stock.transfer':'재고 위치 이동','stock.produce':'프렙 생산'}[action],produce=action==='stock.produce';
  const candidates=active(data.items).filter(i=>produce?i.kind==='prep'&&data.recipeVersions.some(r=>r.id===i.recipeVersionId&&r.status==='published'):['raw','packaging','prep'].includes(i.kind));
  const item=data.items.find(i=>i.id===itemId),recipe=data.recipeVersions.find(r=>r.id===item?.recipeVersionId);
  const sourcePolicy=data.policies.find(p=>p.itemId===itemId&&p.locationId===locationId);
  return <Modal title={title} onClose={onClose} busy={busy}><SaveForm onSave={()=>onSave({itemId,locationId,quantity,reason,condition,...(action==='stock.transfer'?{destinationId}:{}),...(produce?{recipeVersionId:recipe?.id,expiresAt:expiresAt?new Date(expiresAt+':00+09:00').toISOString():null}:{})})} onClose={onClose} busy={busy} saveLabel={title+' 확정'}>
    <Field label={produce?'생산할 프렙':'재료'} value={itemId} onChange={setItem} required><option value="">선택해 주세요</option>{candidates.map(i=><option key={i.id} value={i.id}>{i.name}</option>)}</Field>
    <Field label={action==='stock.transfer'?'출발 위치':'재고 위치'} value={locationId} onChange={setLocation} required><option value="">위치 선택</option>{active(data.locations).map(l=><option key={l.id} value={l.id}>{l.name}</option>)}</Field>
    {action==='stock.transfer'&&<Field label="도착 위치" value={destinationId} onChange={setDestination} required><option value="">위치 선택</option>{active(data.locations).filter(l=>l.id!==locationId).map(l=><option key={l.id} value={l.id}>{l.name}</option>)}</Field>}
    <Field label={`${produce?'생산 완료량':'수량'} (${unit(item?.baseUnit||'기준 단위')})`} value={quantity} onChange={setQuantity} required numeric positive/>
    {['stock.waste','stock.transfer'].includes(action)&&<Field label="재고 상태" value={condition} onChange={setCondition}><option value="available">사용 가능 재고</option><option value="held">보류 재고</option></Field>}
    {produce&&<><Field label="생산품 사용기한 · 한국 시간" value={expiresAt} onChange={setExpires} type="datetime-local"/><p className={s.help}>확정 시 레시피 {recipe?.version||'미선택'} 버전의 재료를 차감하고 생산량을 더합니다. 출고량은 재고의 소수 8자리 정밀도에서 올림합니다.</p></>}
    <Field label="기록 사유" value={reason} onChange={setReason} required maxLength={500}/>
    {itemId&&locationId&&!sourcePolicy?.openingKnown&&<p className={s.alert}>먼저 이 재료·위치의 기초 실사를 확정해 주세요. 실물 재고가 없으면 0으로 실사할 수 있습니다.</p>}
    <p className={s.help}>{produce?'생산품과 사용 재료':action==='stock.transfer'?'출발·도착 위치':'사용 재료'}의 기초 수량이 확정되어야 합니다. 사용 가능량을 초과하거나 보류·사용기한 경과 재료를 소비하는 기록은 차단됩니다.</p>
  </SaveForm></Modal>;
}

export function PolicyForm({data,onSave,onClose,busy}){
  const [itemId,setItem]=useState(''),[locationId,setLocation]=useState(''),[safety,setSafety]=useState('0'),[status,setStatus]=useState('active');
  const change=(nextItem,nextLocation)=>{const row=data.policies.find(p=>p.itemId===nextItem&&p.locationId===nextLocation);setItem(nextItem);setLocation(nextLocation);setSafety(row?.safetyQuantity||'0');setStatus(row?.status==='paused'?'paused':'active');};
  const policy=data.policies.find(p=>p.itemId===itemId&&p.locationId===locationId),item=data.items.find(i=>i.id===itemId);
  return <Modal title="안전재고·추적 설정" onClose={onClose} busy={busy}><SaveForm onSave={()=>onSave({itemId,locationId,safetyQuantity:safety,status,revision:policy?.revision||null})} onClose={onClose} busy={busy}>
    <Field label="재료" value={itemId} onChange={v=>change(v,locationId)} required><option value="">재료 선택</option>{active(data.items).filter(i=>['raw','packaging','prep'].includes(i.kind)).map(i=><option key={i.id} value={i.id}>{i.name}</option>)}</Field>
    <Field label="재고 위치" value={locationId} onChange={v=>change(itemId,v)} required><option value="">위치 선택</option>{active(data.locations).map(l=><option key={l.id} value={l.id}>{l.name}</option>)}</Field>
    <Field label={`안전재고 (${unit(item?.baseUnit||'기준 단위')})`} value={safety} onChange={setSafety} required numeric/>
    <Field label="추적 상태" value={status} onChange={setStatus}><option value="active">추적 중</option><option value="paused">추적 중지</option></Field><p className={s.help}>안전재고를 바꿔도 장부 수량은 바뀌지 않습니다. 추적을 중지하면 해당 위치의 입고·사용·실사를 차단합니다.</p>
  </SaveForm></Modal>;
}

export function ReviewForm({title,description,children,onSave,onClose,busy,saveLabel='확정'}){
  return <Modal title={title} onClose={onClose} busy={busy} wide><SaveForm onSave={onSave} onClose={onClose} busy={busy} saveLabel={saveLabel}><p className={s.help}>{description}</p>{children}</SaveForm></Modal>;
}

export function ReceiptUploadForm({organizationId,onClose,onRefresh}){
  const [centers,setCenters]=useState([]),[centerId,setCenter]=useState(''),[files,setFiles]=useState([]),[busy,setBusy]=useState(false),[message,setMessage]=useState(''),[result,setResult]=useState(null),[backup,setBackup]=useState(true);
  useEffect(()=>{let live=true;loadCostCenters(organizationId).then(v=>{if(live)setCenters(v);}).catch(e=>{if(live)setMessage(e.message);});return()=>{live=false;};},[organizationId]);
  const close=()=>{onClose();onRefresh();};
  const submit=async()=>{
    setBusy(true);let document;
    try{
      if(!files.length)throw new Error('영수증 이미지를 선택해 주세요.');
      const prepared=await prepareReceiptFiles(files);
      document=await createReceiptSubmission({organizationId,files:prepared,costCenterId:centerId,source:'manager_web',submissionReason:'재료 매입 증빙'});
      setResult({id:document.id,analysis:null});setMessage('원본을 저장했습니다. 분석을 요청하고 있습니다.');
      let analysis;
      try { analysis = receiptRequestFeedback(await processReceiptDocument({ organizationId, documentId: document.id })); }
      catch (error) { analysis = receiptRequestFailure(error); }
      setResult({ id: document.id, analysis });
      const archived=backup?await Promise.allSettled(files.map(file=>uploadReceiptToGoogleDrive({organizationId,file}))):[];const failed=archived.filter(r=>r.status==='rejected').length;
      setMessage((analysis.state === 'started' ? '원본 등록·분석 요청을 완료했습니다. 추출 품목을 검토해 매입으로 연결해 주세요.' : `원본은 저장됐습니다. ${analysis.message}`)+(failed?` Drive 백업 ${failed}개는 실패했으며 타임핏 원본은 보존되어 있습니다.`:backup?' Drive 백업도 저장했습니다.':''));
    }catch(e){setMessage(document?'원본은 저장됐습니다. '+e.message:e.message);if(!document)throw e;}
    finally{setBusy(false);}
  };
  const retry = async () => {
    setBusy(true);
    let analysis;
    try {
      const request = await processReceiptDocument({ organizationId, documentId: result.id });
      analysis = receiptRequestFeedback(request);
    } catch (error) {
      analysis = receiptRequestFailure(error);
    } finally {
      setBusy(false);
    }
    setResult({ ...result, analysis });
    setMessage(analysis.message);
  };
  return <Modal title="영수증 등록·분석" onClose={close} busy={busy}>{result?<div className={s.dialogBody}><p role="status">{message}</p>{result.analysis?.canRetry&&<button type="button" className={s.primary} disabled={busy} onClick={retry}>분석 다시 요청</button>}<button type="button" className={s.secondary} disabled={busy} onClick={close}>증빙 목록 확인</button></div>:<SaveForm onSave={submit} onClose={close} busy={busy} saveLabel="원본 등록·분석 요청">
    <p className={s.help}>등록된 원본으로 기존 타임핏 영수증 분석과 지출 검토를 진행합니다. 추출 품목은 확인 후 매입에 연결하며, 분석만으로 재고가 증가하지 않습니다.</p><Field label="사용 부서·섹션" value={centerId} onChange={setCenter} required><option value="">부서·섹션 선택</option>{centers.map(c=><option key={c.id} value={c.id}>{c.name}</option>)}</Field>
    <div className={s.field}><label htmlFor="costing-receipt-upload">영수증 이미지 · 최대 20장</label><input id="costing-receipt-upload" type="file" accept="image/jpeg,image/png,image/webp,image/heic,image/heif" multiple required onChange={e=>{setFiles(Array.from(e.target.files||[]));setMessage('');}}/><small>JPG·PNG·WebP·HEIC. 분석용 이미지는 장당 7MB, 전체 60MB 이내로 준비합니다.</small></div>
    <label className={s.check}><input type="checkbox" checked={backup} onChange={e=>setBackup(e.target.checked)}/>기존 Google Drive 연결에 원본 백업</label>{message&&<p role="status">{message}</p>}
  </SaveForm>}</Modal>;
}

export function EvidenceForm({evidence,onClose}){
  const [url,setUrl]=useState(''),[error,setError]=useState('');
  return <Modal title={evidence.title} onClose={onClose} wide><div className={s.dialogBody}><p className={s.help}>추출된 품목은 원본과 대조한 후 재료·수량·매입금액을 확정해 주세요.</p>{evidence.storagePath&&<button type="button" className={s.secondary} onClick={async()=>{try{setUrl(await openFinanceDocument(evidence.storagePath));}catch(e){setError(e.message);}}}>원본 열기 링크 만들기</button>}{url&&<a className={s.primary} href={url} target="_blank" rel="noreferrer">영수증 원본 보기</a>}{error&&<p role="alert" className={s.alert}>{error}</p>}
    <ul className={s.simpleList}>{evidence.lines.map(l=><li key={l.id}><strong>{l.name||'품목명 확인 필요'}</strong><span>{l.quantity==null?'수량 미확인':l.quantity+' '+(l.unit||'')}</span><b>{won(l.amount)}</b></li>)}</ul>{!evidence.lines.length&&<p className={s.emptyInline}>추출 품목이 없습니다. 분석 상태를 확인하거나 원본을 보고 매입을 직접 등록해 주세요.</p>}<button type="button" className={s.secondary} onClick={onClose}>닫기</button></div></Modal>;
}

import React,{useEffect,useRef,useState} from 'react';
import { welstoryLineKey,welstoryPackSuggestion,welstoryTotals } from '../../../shared/costing/welstory.js';
import { clearAdminCache } from './adminCache.js';
import { Modal,Field,unit,won,at } from './AdminForms.jsx';
import { displayDecimal } from './workspaceModel.js';
import s from './AdminWorkspace.module.css';
import w from './WelstoryIntake.module.css';

const available=rows=>rows.filter(r=>r.status==='active');
const scopeKey=d=>d.companyCode+':'+d.siteCode;
export default function WelstoryIntake({api,organizationId,data,onClose,onRefresh}){
  const [sources,setSources]=useState(null),[error,setError]=useState(''),[message,setMessage]=useState(''),[working,setWorking]=useState(false),[raw,setRaw]=useState([]),[input,setInput]=useState(''),[preview,setPreview]=useState(null),[mapping,setMapping]=useState({}),[draft,setDraft]=useState(null),[setupRequired,setSetupRequired]=useState(false);
  const alive=useRef(true),fileRead=useRef(0),writing=useRef(false),retry=useRef(new Map()),inputId=useRef('welstory-file-'+organizationId);
  const suppliers=available(data.suppliers),locations=available(data.locations),materials=available(data.items).filter(i=>['raw','packaging'].includes(i.kind));
  useEffect(()=>{alive.current=true;api.getWelstorySources(organizationId).then(r=>{if(alive.current){setSources(r.data);setSetupRequired(false);}}).catch(e=>{if(alive.current){if(e.code==='WELSTORY_SETUP_REQUIRED'){setMessage(e.message);setSetupRequired(true);setSources({sources:[],totalSources:0});}else setError(e.message);}});return()=>{alive.current=false;fileRead.current+=1;};},[api,organizationId]);
  async function run(action,payload){
    if(writing.current)return null;writing.current=true;setWorking(true);setError('');setMessage('');
    const signature=JSON.stringify({action,payload}),requestId=retry.current.get(signature)||crypto.randomUUID();retry.current.set(signature,requestId);
    try{const result=await api.welstoryCommand(organizationId,{action,payload,requestId});retry.current.delete(signature);return result.data;}
    catch(e){if(alive.current)setError(e.message||'자료를 처리하지 못했습니다.');return null;}
    finally{writing.current=false;if(alive.current)setWorking(false);}
  }
  function resetInput(){setPreview(null);setDraft(null);setError('');setMessage('');}
  async function chooseFiles(event){
    resetInput();setRaw([]);setInput('');const version=++fileRead.current;const files=Array.from(event.target.files||[]);
    if(!files.length)return;
    if(files.length>10||files.reduce((n,f)=>n+f.size,0)>800000){setError('일별 입고 응답 JSON을 10개, 전체 800KB 이하로 선택해 주세요.');return;}
    try{const values=await Promise.all(files.map(async file=>JSON.parse(await file.text())));if(alive.current&&fileRead.current===version){setRaw(values);setMessage(files.length+'개 응답 파일을 선택했습니다. 자료 검토를 눌러 주세요.');}}
    catch{if(alive.current&&fileRead.current===version)setError('JSON 파일을 읽을 수 없습니다. 도레미 입고 조회의 응답 파일을 선택해 주세요.');}
  }
  async function inspect(){
    let documents=raw;
    if(input.trim()){try{const value=JSON.parse(input);documents=Array.isArray(value)?value:[value];}catch{setError('입고 응답 JSON 형식을 확인해 주세요.');return;}}
    if(!documents.length){setError('응답 파일을 선택하거나 JSON을 붙여 넣어 주세요.');return;}
    const result=await run('preview',{documents});if(!result||!alive.current)return;
    setRaw(documents);setPreview(result.documents);setDraft(null);
    const next={};
    for(const {document:doc} of result.documents){
      const previous=sources?.sources.find(s=>scopeKey(s.document)===scopeKey(doc));
      const name=doc.companyCode==='117806'?({'100001':'버터빌라(강릉)','100002':'버터빌라(홀)'})[doc.siteCode]:null;
      next[scopeKey(doc)]={supplierId:suppliers.find(s=>s.id===previous?.supplierId)?.id||suppliers.find(s=>s.name.includes('웰스토리'))?.id||'',locationId:locations.find(l=>l.id===previous?.locationId)?.id||locations.find(l=>name&&l.name===name)?.id||''};
    }setMapping(next);
  }
  async function saveSources(){
    const result=await run('stage',{documents:raw,mappings:[...new Map(preview.map(({document:doc})=>[scopeKey(doc),{companyCode:doc.companyCode,siteCode:doc.siteCode,...mapping[scopeKey(doc)]}])).values()]});
    if(result&&alive.current){setSources(result);setPreview(null);setInput('');setRaw([]);setMessage('입고 자료를 검토함에 저장했습니다. 같은 원본은 중복 저장하지 않습니다.');}
  }
  function openDraft(source){
    setError('');setMessage('');setPreview(null);
    setDraft({source,taxBasis:'',acknowledged:false,lines:source.document.rows.map(row=>{const hint=welstoryPackSuggestion(row),match=materials.find(m=>m.name===row.materialname_s);return {lineKey:welstoryLineKey(row),itemId:match?.id||'',itemRevision:match?.revision||null,name:row.materialname_s,baseUnit:match?.baseUnit||hint.baseUnit,baseQuantityPerPack:match&&match.baseUnit!==hint.baseUnit?'':hint.baseQuantityPerPack};})});
  }
  function changeLine(index,key,value){setDraft(d=>({...d,acknowledged:false,lines:d.lines.map((l,i)=>{if(i!==index)return l;if(key==='itemId'){const item=materials.find(m=>m.id===value),hint=welstoryPackSuggestion(d.source.document.rows[index]);return {...l,itemId:value,itemRevision:item?.revision||null,baseUnit:item?.baseUnit||hint.baseUnit,baseQuantityPerPack:item&&item.baseUnit!==hint.baseUnit?'':hint.baseQuantityPerPack};}return {...l,[key]:value};})}));}
  async function saveDraft(event){
    event.preventDefault();const payload={sourceId:draft.source.id,taxBasis:draft.taxBasis,acknowledged:draft.acknowledged,lines:draft.lines};
    const result=await run('draft',payload);
    if(result&&alive.current){setSources(result);setDraft(null);setMessage('재료 연결과 매입 초안을 저장했습니다. 매입·입고는 각각 검토 후 확정해 주세요.');clearAdminCache();await onRefresh?.();}
  }
  const staged=sources?.sources||[],limited=sources?.truncated;
  return <Modal title="웰스토리 입고 자료" onClose={onClose} busy={working} wide><div className={w.body} aria-busy={working}>
    <section className={w.intro}><div><strong>일별 입고 자료를 매입으로 연결하세요</strong><p>도레미에서 조회한 응답 JSON을 가져와 사업장별로 검토합니다. 화면 진입 시 도레미를 조회하지 않습니다.</p></div><a className={s.secondary} href="https://doremi.welstory.com/afterLogin.do" target="_blank" rel="noopener noreferrer">도레미 열기 ↗</a></section>
    <p className={w.connection}><span>{setupRequired?'응답 자료 미리보기 사용 가능':'응답 파일 가져오기 사용 가능'}</span><span>서버 API 자동 조회 · 미연결</span></p>
    {error&&<p role="alert" className={s.error}>{error}</p>}{message&&<p role="status" className={s.notice}>{message}</p>}
    <fieldset disabled={working} className={w.fieldset}>{!draft&&<>
      <details className={w.upload} open={!preview}><summary>입고 응답 가져오기{raw.length>0&&<span> · 응답 {raw.length}개</span>}</summary><p>품목 목록과 합계가 담긴 JSON만 선택하세요. 로그인 정보·요청 헤더·쿠키·HAR 파일은 받지 않습니다.</p><label htmlFor={inputId.current}>입고 응답 JSON 파일 <input id={inputId.current} type="file" accept=".json,application/json" multiple onChange={chooseFiles} disabled={working}/></label><details><summary>JSON 직접 붙여 넣기</summary><label className={w.jsonLabel}>입고 응답 JSON<textarea aria-label="입고 응답 JSON" value={input} maxLength={800000} disabled={working} placeholder={'{ "summaryList": [...], "mainList": [...] }'} onChange={e=>{fileRead.current+=1;setInput(e.target.value);setRaw([]);resetInput();}}/></label></details><div className={w.actions}><small>파일 10개 · 전체 800KB 이하</small><button type="button" className={s.primary} disabled={working||(!raw.length&&!input.trim())} onClick={inspect}>자료 검토</button></div></details>
      {preview&&<section aria-label="가져올 입고 자료 검토"><h3>입고 사업장 연결 확인</h3>{preview.map(({document:doc,totals,needsAdjustment})=><article className={w.source} key={scopeKey(doc)}><header><div><strong>{locations.find(l=>l.id===mapping[scopeKey(doc)]?.locationId)?.name||'입고 사업장 '+doc.siteCode}</strong><small>회사 {doc.companyCode} · 사업장 {doc.siteCode}</small></div><span>{doc.date} · {doc.rows.length}품목</span></header><div className={s.formGrid}><Field label={'사업장 '+doc.siteCode+' 발주처'} value={mapping[scopeKey(doc)]?.supplierId||''} onChange={v=>setMapping(m=>({...m,[scopeKey(doc)]:{...m[scopeKey(doc)],supplierId:v}}))}><option value="">발주처 선택</option>{suppliers.map(s=><option key={s.id} value={s.id}>{s.name}</option>)}</Field><Field label={'사업장 '+doc.siteCode+' 입고 위치'} value={mapping[scopeKey(doc)]?.locationId||''} onChange={v=>setMapping(m=>({...m,[scopeKey(doc)]:{...m[scopeKey(doc)],locationId:v}}))}><option value="">입고 위치 선택</option>{locations.map(l=><option key={l.id} value={l.id}>{l.name}</option>)}</Field></div><SourceTotals totals={totals}/><details><summary>품목 {doc.rows.length}건 보기</summary><SourceRows document={doc}/></details>{needsAdjustment&&<p className={s.help}>교환·반품 또는 0 수량을 포함합니다. 자료는 보존하며 매입 초안 자동 작성은 제한됩니다.</p>}</article>)}<p className={s.help}>연결은 입고 사업장코드를 기준으로 합니다. 판매자코드와 다를 수 있습니다. 저장해도 매입가·현재 재고는 바뀌지 않습니다.</p>{setupRequired&&<p className={s.help}>금액·사업장 미리보기를 확인할 수 있습니다. 자료 저장은 연결 준비가 끝나면 사용할 수 있습니다.</p>}<button type="button" className={s.primary} disabled={working||setupRequired||preview.some(({document:d})=>!mapping[scopeKey(d)]?.supplierId||!mapping[scopeKey(d)]?.locationId)} onClick={saveSources}>검토함에 자료 저장</button></section>}
      <section aria-label="웰스토리 가져온 자료"><div className={w.actions}><h3>가져온 자료 {sources?.totalSources??'조회 중'}</h3><button type="button" className={s.secondary} disabled={working} onClick={async()=>{setError('');try{const r=await api.getWelstorySources(organizationId);if(alive.current){setSources(r.data);setSetupRequired(false);}}catch(e){if(alive.current)setError(e.message);}}}>가져온 자료 새로고침</button></div>{!staged.length&&<p className={s.help}>{setupRequired?'자료 저장 연결을 준비하고 있습니다. 먼저 미리보기에서 내용을 확인하세요.':sources?'저장한 입고 자료가 없습니다.':'저장한 자료를 조회하고 있습니다.'}</p>}{limited&&<p className={s.help}>최근 50개 자료를 표시합니다.</p>}{staged.map(source=><article className={w.source} key={source.id}><header><div><strong>{data.locations.find(l=>l.id===source.locationId)?.name||source.document.siteCode}</strong><small>회사 {source.document.companyCode} · 사업장 {source.document.siteCode} · {source.document.date}</small></div><span className={s.badge}>{source.purchaseId?'매입 연결됨':source.needsAdjustment?'수량 확인 필요':'재료 연결 대기'}</span></header><SourceTotals totals={source.totals}/><p className={w.meta}>{source.document.rows.length}품목 · {at(source.importedAt)} 가져옴</p><details><summary>품목·단가 보기</summary><SourceRows document={source.document}/></details><div className={w.actions}><small>원본 자료 보존 · 재고 자동 반영 없음</small>{source.purchaseId?<span className={s.help}>매입·입고 목록에서 초안과 확정 상태를 확인하세요.</span>:<button type="button" className={s.primary} disabled={working||source.needsAdjustment} onClick={()=>openDraft(source)}>재료 연결·매입 초안 작성</button>}</div></article>)}</section>
    </>}
    {draft&&<form onSubmit={saveDraft} aria-label="웰스토리 매입 초안 작성" className={w.draftForm}><div className={w.actions}><h3>{data.locations.find(l=>l.id===draft.source.locationId)?.name} · {draft.source.document.date}</h3><button type="button" className={s.secondary} disabled={working} onClick={()=>setDraft(null)}>자료 목록으로</button></div><SourceTotals totals={welstoryTotals(draft.source.document)}/><p className={s.help}>원본의 포장 수량을 재료 기준 단위로 환산합니다. 기존 재료를 선택하거나 새 재료명을 확인하세요. 새 재료의 기본 손질 수율은 100%이며 재료 관리에서 수정할 수 있습니다.</p>
      {draft.lines.map((l,index)=>{const row=draft.source.document.rows[index];return <section className={w.line} key={l.lineKey} aria-label={'웰스토리 재료 '+(index+1)}><header><strong>{row.materialname_s}</strong><small>{row.materialcode} · {row.dimension}</small></header><p>{displayDecimal(row.stockinqty)} {row.unitname} · 공급가 {won(row.amt)} · 부가세 {won(row.tax)}</p><div className={s.formGrid}><Field label={(index+1)+'번 연결 재료'} value={l.itemId} onChange={v=>changeLine(index,'itemId',v)}><option value="">새 재료로 등록</option>{materials.map(m=><option key={m.id} value={m.id}>{m.name} ({unit(m.baseUnit)})</option>)}</Field>{!l.itemId&&<Field label={(index+1)+'번 신규 재료명'} value={l.name} onChange={v=>changeLine(index,'name',v)} required/>}<Field label={(index+1)+'번 재료 기준 단위'} value={l.baseUnit} disabled={Boolean(l.itemId)} onChange={v=>changeLine(index,'baseUnit',v)}><option value="g">g</option><option value="mL">mL</option><option value="ea">개</option></Field><Field label={(index+1)+'번 포장당 기준 수량'} value={l.baseQuantityPerPack} onChange={v=>changeLine(index,'baseQuantityPerPack',v)} required numeric positive hint={'1 '+row.unitname+' = 입력한 수량 '+unit(l.baseUnit)}/></div></section>;})}
      <Field label="초안 원가 금액의 부가세 기준" value={draft.taxBasis} required onChange={v=>setDraft(d=>({...d,taxBasis:v,acknowledged:false}))}><option value="">기준 선택</option><option value="gross">부가세 포함 금액</option><option value="net">공제 가능한 부가세 제외 금액</option></Field><label className={w.ack}><input type="checkbox" checked={draft.acknowledged} onChange={e=>setDraft(d=>({...d,acknowledged:e.target.checked}))} required disabled={working}/>입고 위치·재료 연결·포장 환산량·신규 재료 기본 수율·금액 기준을 확인했습니다.</label><p className={s.help}>저장하면 재료와 매입 초안을 등록합니다. 매입 확정 전에는 원가에, 실제 입고 확정 전에는 재고에 반영하지 않습니다.</p><button type="submit" className={s.primary} disabled={working||!draft.acknowledged||!draft.taxBasis}>재료 연결·매입 초안 저장</button>
    </form>}</fieldset>
  </div></Modal>;
}
function SourceTotals({totals}){return <dl className={w.totals}><div><dt>공급가액</dt><dd>{won(totals.net)}</dd></div><div><dt>부가세</dt><dd>{won(totals.vat)}</dd></div><div><dt>합계</dt><dd>{won(totals.gross)}</dd></div></dl>;}
function SourceRows({document:doc}){return <div className={w.tableScroll}><table><thead><tr><th>품목·규격</th><th>입고량</th><th>단가</th><th>공급가액</th><th>부가세</th></tr></thead><tbody>{doc.rows.map(r=><tr key={welstoryLineKey(r)}><td><strong>{r.materialname_s}</strong><small>{r.materialcode} · {r.dimension}</small></td><td>{displayDecimal(r.stockinqty)} {r.unitname}</td><td>{won(r.price)}</td><td>{won(r.amt)}</td><td>{won(r.tax)}</td></tr>)}</tbody></table></div>;}

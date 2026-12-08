import React, { useEffect, useId, useMemo, useRef, useState } from 'react';
import { quoteManualMenu } from '../../../shared/costing/menuQuote.js';
import { getAuthContext, supabase } from '../../lib/supabase';
import { createStockApi } from './stockApi.js';
import { canEstimateMenu, createWorkspaceStockLoader, displayDecimal } from './workspaceModel.js';
import { normalizeManualMoneyInput, manualLineFieldIssues } from './manualInput.js';
import StockView from './StockView.jsx';
import styles from './CostInventoryWorkspace.module.css';

const UNITS = [['g','g'],['kg','kg'],['mL','mL'],['L','L'],['ea','개']];
const BASE = { g:'g', kg:'g', mL:'mL', L:'mL', ea:'ea' };
const ISSUES = {
  NAME_REQUIRED:'재료명을 입력해 주세요.', purchaseAmount_REQUIRED:'매입금액을 입력해 주세요.', purchaseQuantity_REQUIRED:'구매량을 입력해 주세요.', quantity_REQUIRED:'메뉴 사용량을 입력해 주세요.',
  YIELD_MISSING:'손질 수율을 입력해 주세요.', YIELD_INVALID:'수율은 0 초과 100% 이하여야 합니다.', UNIT_CONVERSION_MISSING:'다른 단위를 환산할 밀도 또는 개당 중량이 필요합니다.',
  DECIMAL_INVALID:'숫자와 소수 자릿수를 확인해 주세요.', DECIMAL_RANGE:'수량은 0 초과, 금액은 0 이상이어야 합니다.', DECIMAL_OVERFLOW:'계산할 수 있는 숫자 범위를 초과했습니다.', PRECISION_EXCEEDED:'수율은 소수 6자리까지 입력해 주세요.',
};
const freshLine = () => ({ id:globalThis.crypto?.randomUUID?.() || String(Date.now()) + Math.random(), name:'',purchaseAmount:'',purchaseQuantity:'',purchaseUnit:'kg',baseUnit:'g',quantity:'',unit:'g',quantityBasis:'AP',yieldPercent:'',densityGPerMl:'',gramsPerEach:'' });
const knownExample = () => ({ ...freshLine(), name:'토마토 · 계산 예시',purchaseAmount:'30000',purchaseQuantity:'2',quantity:'120',quantityBasis:'EP',yieldPercent:'80' });
const won = value => value === null || value === undefined ? '미확인' : displayDecimal(value) + '원';
const issueMessage=(field,code)=>field==='yieldPercent'&&['DECIMAL_RANGE','YIELD_INVALID'].includes(code)?ISSUES.YIELD_INVALID:ISSUES[code]||'입력값을 확인해 주세요.';

function NumberField({ label, value, onChange, suffix, hint, error, trailing, ...props }) {
  const id = useId();
  return <div className={styles.field}><label id={id+'-label'} htmlFor={id}>{label}</label><div className={styles.numberControlRow}><div className={styles.inputWrap}>
    <input id={id} type="text" inputMode="decimal" autoComplete="off" maxLength={64} value={value} onChange={event=>onChange(event.target.value)} aria-labelledby={id+'-label'} aria-invalid={error?true:undefined} aria-errormessage={error?id+'-error':undefined} aria-describedby={[hint?id+'-hint':null,error?id+'-error':null].filter(Boolean).join(' ')||undefined} {...props}/>{suffix && <small>{suffix}</small>}
  </div>{trailing}</div>{hint && <em id={id+'-hint'}>{hint}</em>}{error && <em id={id+'-error'} className={styles.fieldError} role="alert">{error}</em>}</div>;
}
function UnitField({ value, onChange, label, invalid=false, errorId }) {
  return <label className={styles.unitField}><span className={styles.srOnly}>{label}</span><select aria-label={label} aria-invalid={invalid?true:undefined} aria-describedby={invalid?errorId:undefined} aria-errormessage={invalid?errorId:undefined} value={value} onChange={event=>onChange(event.target.value)}>{UNITS.map(([unit,title])=><option key={unit} value={unit}>{title}</option>)}</select></label>;
}

function RegisteredTestMenus({ api,organizationId,onApply }) {
  const [state,setState]=useState({ kind:'idle',menus:[] });
  const [selected,setSelected]=useState('');
  const generation=useRef(0);
  useEffect(()=>{ generation.current+=1;setState({ kind:'idle',menus:[] });setSelected('');return ()=>{generation.current+=1;}; },[organizationId]);
  const load=async()=>{
    const current=++generation.current;setState({ kind:'loading',menus:[] });setSelected('');
    try {
      const result=await api.getTestMenuEstimates(organizationId);
      if(current!==generation.current)return;
      if(result.data?.organizationId!==organizationId || result.data?.testOnly!==true || !Array.isArray(result.data.menus))throw new Error('invalid_menu_response');
      setState({ kind:'ready',menus:result.data.menus });
    } catch(error) {
      if(current!==generation.current)return;
      setState({ kind:error.code==='FEATURE_NOT_ENABLED'?'not_enabled':error.code==='SCOPE_FORBIDDEN'?'forbidden':'error',menus:[] });
    }
  };
  return <section className={styles.panel+' '+styles.testMenuPanel} aria-label="등록 테스트 메뉴">
    <div className={styles.sectionHeading}><div><span className={styles.eyebrow}>TEST MENU</span><h2>등록된 테스트 메뉴</h2></div><span className={styles.badge}>관리자용 TEST</span></div>
    <p className={styles.fieldHelp}>토스에서 가져온 메뉴명·최근 주문 단가를 기준으로 만든 시험 자료입니다. 재료·매입가·레시피·재고량은 가정값이며 실제 영수증과 실사로 확인해야 합니다.</p>
    {state.kind==='ready' && state.menus.length>0 ? <>
      <label className={styles.basisField}><span>불러올 테스트 메뉴</span><select value={selected} onChange={e=>setSelected(e.target.value)}><option value="">메뉴 선택 ({state.menus.length}개)</option>{state.menus.map(menu=><option key={menu.recipeVersionId} value={menu.recipeVersionId}>{menu.name}</option>)}</select></label>
      <button type="button" className={styles.outline+' '+styles.testMenuAction} disabled={!selected} onClick={()=>{const menu=state.menus.find(row=>row.recipeVersionId===selected);if(menu)onApply(menu);}}>선택 메뉴 불러오기</button>
    </> : <button type="button" className={styles.outline} disabled={state.kind==='loading'} onClick={load}>{state.kind==='loading'?'테스트 메뉴 확인 중…':'등록 테스트 메뉴 조회'}</button>}
    <p className={styles.fieldHelp} role="status">{state.kind==='ready'?(state.menus.length?'불러오면 현재 계산 입력이 바뀝니다. 변경값은 등록 원본과 재고에 저장되지 않습니다.':'등록된 테스트 메뉴가 없습니다.'):state.kind==='not_enabled'?'테스트 메뉴 연결이 활성화되지 않은 사업장입니다.':state.kind==='forbidden'?'등록 테스트 메뉴는 사업장 관리자만 조회할 수 있습니다.':state.kind==='error'?'테스트 메뉴를 불러오지 못했습니다. 다시 조회해 주세요.':''}</p>
  </section>;
}

function Estimator({ api,organizationId }) {
  const [lines,setLines] = useState(()=>[freshLine()]);
  const [menuName,setMenuName] = useState('');
  const [portions,setPortions] = useState('1');
  const [sellingPrice,setSellingPrice] = useState('');
  const [taxBasis,setTaxBasis] = useState('unknown');
  const [loadedTest,setLoadedTest]=useState(false);
  const resultRef=useRef(null);
  const quote = useMemo(()=>{
    try { return quoteManualMenu({ lines:lines.map(line=>({ ...line,purchaseAmount:normalizeManualMoneyInput(line.purchaseAmount) })),portions,sellingPrice:normalizeManualMoneyInput(sellingPrice),taxBasis }); }
    catch (error) { return { status:'blocked',lines:[],completedLines:0,totalLines:lines.length,portionDisplayKrw:null,batchDisplayKrw:null,costRatePercent:null,error:ISSUES[error.code] || '입력 범위와 숫자 형식을 확인해 주세요.' }; }
  },[lines,portions,sellingPrice,taxBasis]);
  const change = (id,field,value) => setLines(current=>current.map(line=>line.id===id ? { ...line,[field]:value,...(field==='purchaseUnit'?{ baseUnit:BASE[value] }:{} ) } : line));
  const drop = id => setLines(current=>current.length===1 ? [freshLine()] : current.filter(line=>line.id!==id));
  const priceError=quote.priceIssue?(quote.priceIssue==='DECIMAL_INVALID'?'판매가의 숫자와 소수 자릿수를 확인해 주세요.':'판매가는 0 이상인 금액으로 입력해 주세요.'):undefined;
  return <div className={styles.estimatorGrid}>
    <div>
      <section className={styles.mobileQuoteSummary} aria-label="원가 빠른 요약"><div><span>{loadedTest?'TEST 가정값':'임시 입력 기준'} · 1인분 재료비</span><strong>{won(quote.portionDisplayKrw)}</strong><small>재료 입력 {quote.completedLines}/{quote.totalLines} · {quote.rateIssue==='FREE_MENU'?'무료 메뉴 · 원가율 없음':quote.costRatePercent===null?'원가율 미확인':'원가율 '+displayDecimal(quote.costRatePercent)+'%'}</small></div><button type="button" className={styles.outline} onClick={()=>{resultRef.current?.focus({preventScroll:true});resultRef.current?.scrollIntoView({block:'start'});}}>상세 결과</button></section>
      <RegisteredTestMenus api={api} organizationId={organizationId} onApply={menu=>{
        setMenuName(menu.name);setPortions(menu.portions);setSellingPrice(menu.sellingPrice);setTaxBasis('unknown');
        setLines(menu.lines.map(line=>({ ...freshLine(),...line })));setLoadedTest(true);
      }}/>
      {loadedTest && <p className={styles.footnote} role="status">TEST 자료를 불러왔습니다. 표시 원가는 가상 매입가 기준이며, 부가세 기준을 확인하기 전에는 원가율을 표시하지 않습니다.</p>}
      <section className={styles.panel} aria-labelledby="cost-menu-heading">
        <div className={styles.sectionHeading}><div><span className={styles.eyebrow}>MENU COST</span><h2 id="cost-menu-heading">메뉴의 원가를 계산해 보세요</h2></div><span className={styles.badge}>이번 계산에만 사용</span></div>
        <div className={styles.menuFields}>
          <label className={styles.field}><span>메뉴명</span><input maxLength={120} placeholder="예: 토마토 파스타" value={menuName} onChange={e=>setMenuName(e.target.value)}/></label>
          <NumberField label="아래 재료로 만드는 수량" value={portions} onChange={setPortions} suffix="인분" error={quote.portionIssue?'조리 수량은 0보다 큰 숫자로 입력해 주세요.':undefined}/>
          <NumberField label="1인분 판매가" value={sellingPrice} onChange={setSellingPrice} suffix="원" placeholder="선택 입력" hint="예: 10000 또는 10,000" error={priceError}/>
        </div>
        <label className={styles.basisField}><span>원가율의 금액 기준</span><select value={taxBasis} onChange={e=>setTaxBasis(e.target.value)}><option value="unknown">부가세 기준을 확인해 주세요</option><option value="net">매입금액·판매가 모두 부가세 제외</option><option value="gross">매입금액·판매가 모두 부가세 포함</option></select></label>
      </section>
      <div className={styles.listHeading}><h2>재료별 사용량</h2><span>{lines.length}개 재료</span></div>
      {lines.map((line,index)=>{
        const result = quote.lines[index];
        const fields=manualLineFieldIssues(line),fieldError=field=>fields[field]?issueMessage(field,fields[field]):undefined;
        const conversionIssue=result?.issues?.includes('UNIT_CONVERSION_MISSING'),lineErrorId='cost-line-error-'+line.id;
        return <section key={line.id} className={styles.ingredient} aria-label={'재료 '+(index+1)}>
          <div className={styles.ingredientHeading}><span className={styles.number}>{String(index+1).padStart(2,'0')}</span><label className={styles.nameField}><span className={styles.srOnly}>{index+1}번 재료명</span><input maxLength={120} placeholder="재료명을 입력하세요" value={line.name} onChange={e=>change(line.id,'name',e.target.value)}/></label><button type="button" className={styles.remove} onClick={()=>drop(line.id)} aria-label={(line.name || '재료 '+(index+1))+' 삭제'}>삭제</button></div>
          <div className={styles.ingredientFields}>
            <NumberField label="원가에 반영할 매입금액" value={line.purchaseAmount} onChange={value=>change(line.id,'purchaseAmount',value)} suffix="원" placeholder="구매량 전체의 금액" hint="쉼표는 30,000처럼 세 자리마다 입력해 주세요." error={fieldError('purchaseAmount')}/>
            <div className={styles.quantityField}><NumberField label="해당 금액으로 산 구매량" value={line.purchaseQuantity} onChange={value=>change(line.id,'purchaseQuantity',value)} placeholder="예: 2" error={fieldError('purchaseQuantity')} trailing={<UnitField label={(index+1)+'번 구매 단위'} value={line.purchaseUnit} onChange={value=>change(line.id,'purchaseUnit',value)}/>}/></div>
            <div className={styles.quantityField}><NumberField label="메뉴에 사용하는 양" value={line.quantity} onChange={value=>change(line.id,'quantity',value)} placeholder="예: 120" error={fieldError('quantity')} trailing={<UnitField label={(index+1)+'번 사용 단위'} value={line.unit} onChange={value=>change(line.id,'unit',value)} invalid={conversionIssue} errorId={lineErrorId}/>}/></div>
          </div>
          <div className={styles.yieldFields}>
            <label className={styles.field}><span>사용량의 기준</span><select value={line.quantityBasis} onChange={e=>change(line.id,'quantityBasis',e.target.value)}><option value="AP">손질 전(AP)</option><option value="EP">손질 후(EP)</option></select></label>
            {line.quantityBasis==='EP' ? <NumberField label="손질 수율" value={line.yieldPercent} onChange={value=>change(line.id,'yieldPercent',value)} suffix="%" placeholder="예: 80" error={fieldError('yieldPercent')}/> : <p className={styles.fieldHelp}>손질 전 사용량에는 수율을 다시 적용하지 않아요.</p>}
            <div className={styles.lineCost}><span>이 재료의 원가</span><strong>{won(result?.displayKrw)}</strong></div>
          </div>
          <details className={styles.conversion}><summary>중량·부피·개수 환산이 필요한 경우</summary><p>서로 다른 단위는 이 재료의 환산값을 입력해야 계산할 수 있어요.</p><div className={styles.conversionFields}><NumberField label="밀도" value={line.densityGPerMl} onChange={value=>change(line.id,'densityGPerMl',value)} suffix="g/mL" error={fieldError('densityGPerMl')}/><NumberField label="개당 중량" value={line.gramsPerEach} onChange={value=>change(line.id,'gramsPerEach',value)} suffix="g/개" error={fieldError('gramsPerEach')}/></div></details>
          {result?.status==='blocked' && (conversionIssue||!Object.keys(fields).length) && <p id={lineErrorId} role="alert" className={styles.inputError}>{ISSUES[result.issues[0]] || '단위와 입력값을 확인해 주세요.'}</p>}
        </section>;
      })}
      <button type="button" className={styles.addButton} disabled={lines.length>=100} onClick={()=>setLines(current=>[...current,freshLine()])}>＋ 재료 추가</button>
      <p className={styles.footnote}>매입금액에는 할인·배송비·부가세의 반영 여부를 확인한 금액을 입력해 주세요. 입력 내용은 서버에 저장되지 않으며, 새로고침하면 초기화됩니다.</p>
    </div>
    <aside className={styles.quoteColumn} aria-label="메뉴 원가 계산 결과">
      <section ref={resultRef} tabIndex={-1} className={styles.quoteCard} aria-label="상세 원가 결과" aria-live="polite">
        <span className={styles.eyebrow}>YOUR MENU</span><h2>{menuName || '새 메뉴의 원가'}</h2><p>1인분 이론 재료비</p><div className={styles.total}>{won(quote.portionDisplayKrw)}</div>
        <div className={styles.progress}><span style={{ width:(quote.completedLines/quote.totalLines*100)+'%' }}/></div><p className={styles.completeness}>재료 입력 완료 {quote.completedLines}/{quote.totalLines}</p>
        <dl><div><dt>전체 조리량 재료비</dt><dd>{won(quote.batchDisplayKrw)}</dd></div><div><dt>판매가 대비 원가율</dt><dd>{quote.costRatePercent===null?'미확인':displayDecimal(quote.costRatePercent)+'%'}</dd></div></dl>
        {quote.error && <p className={styles.inputError} role="alert">{quote.error}</p>}
        {quote.portionIssue && <p className={styles.inputError}>조리 수량은 0보다 큰 숫자로 입력해 주세요.</p>}
        {quote.priceIssue && <p className={styles.inputError}>{quote.priceIssue==='DECIMAL_INVALID'?'판매가의 숫자와 소수 자릿수를 확인해 주세요. 쉼표는 10,000처럼 입력해 주세요.':'판매가는 0 이상인 금액으로 입력해 주세요.'}</p>}
        {quote.costRatePercent===null && <p className={styles.quoteHint}>{quote.rateIssue==='FREE_MENU'?'무료 제공 메뉴는 재료비만 계산하며 원가율은 표시하지 않습니다.':'재료 입력, 조리 수량, 판매가와 부가세 기준을 확인하면 원가율이 표시돼요.'}</p>}
        <span className={styles.estimateLabel}>입력한 금액 기준의 참고 원가</span>
        {quote.completedLines>1 && <p className={styles.roundingNote}>재료별 금액과 합계는 원 단위로 각각 반올림해 표시해요. 합계는 반올림 전 금액으로 계산하므로 표시된 재료비의 합과 다를 수 있어요.</p>}
      </section>
      <section className={styles.guideCard}><span className={styles.guideIcon}>↗</span><h3>수율까지 한 번에</h3><p>2kg을 30,000원에 구입하고 수율이 80%라면, 손질 후 120g을 사용하는 원가는 2,250원이에요.</p><button type="button" className={styles.textButton} disabled={lines.some(line=>line.name || line.purchaseAmount || line.purchaseQuantity || line.quantity || line.yieldPercent || line.densityGPerMl || line.gramsPerEach)} onClick={()=>setLines([knownExample()])}>빈 계산에 예시 넣기 →</button><small>계산 예시이며 실제 매장 자료가 아닙니다.</small></section>
      <p className={styles.scopeNote}>포장재·소스도 재료 행으로 추가할 수 있어요. 인건비·임대료·카드 수수료와 실제 재고 소모는 이번 계산에 포함되지 않습니다.</p>
    </aside>
  </div>;
}

export default function CostInventoryWorkspace({ authContext, embedded = false, stockReadEnabled = process.env.NEXT_PUBLIC_TIMEFIT_STOCK_READ_UI !== 'false' }) {
  const canEstimate = canEstimateMenu(authContext); const organizationId = authContext?.membership?.organization_id;
  const [tab,setTab] = useState(canEstimate?'calculator':'stock');
  const [stock,setStock] = useState({ kind:'loading' }); const loader = useRef(null); const tabId = useId();
  const api = useMemo(()=>createStockApi({ getAccessToken:async()=>{
    if (!supabase) return null;
    const { data,error } = await supabase.auth.getSession();
    if (error) return null;
    return data.session?.access_token || null;
  } }),[]);
  useEffect(()=>{
    const current = createWorkspaceStockLoader({ api,enabled:stockReadEnabled,onChange:setStock }); loader.current=current;
    current.refresh(organizationId);
    return ()=>{ current.dispose(); loader.current=null; };
  },[api,organizationId,stockReadEnabled]);
  const activeTab = !canEstimate && tab==='calculator' ? 'stock' : tab;
  const tabRefs = useRef({});
  const handleTabKeyDown = event => {
    if (event.target.getAttribute('role')!=='tab') return;
    const tabs = canEstimate?['calculator','stock']:['stock'];
    const index = tabs.indexOf(activeTab);
    let next;
    switch (event.key) {
      case 'ArrowRight': next=tabs[(index+1)%tabs.length]; break;
      case 'ArrowLeft': next=tabs[(index+tabs.length-1)%tabs.length]; break;
      case 'Home': next=tabs[0]; break;
      case 'End': next=tabs[tabs.length-1]; break;
      default: return;
    }
    event.preventDefault();
    setTab(next);
    tabRefs.current[next]?.focus();
  };
  return <div className={styles.workspace+(embedded?' '+styles.embeddedWorkspace:'')}>
    <div className={styles.masthead}><div><p className={styles.eyebrow}>TIMEFIT · COST & INVENTORY</p><h1>원가·재고</h1><p>메뉴의 재료비를 계산하고 연결된 사업장의 재고를 확인하세요.</p></div>{!embedded && <a href="/" className={styles.outline}>타임핏 홈으로</a>}</div>
    <div className={styles.workspaceBar}><span className={styles.workplace}>{authContext?.membership?.timefit_user_organizations?.name || '현재 사업장'}</span><span>원가 계산은 임시 입력 기준 · 재고 변경 없음</span></div>
    <div className={styles.tabs} role="tablist" aria-label="원가·재고 업무" aria-orientation="horizontal" onKeyDown={handleTabKeyDown}>{canEstimate && <button ref={node=>{tabRefs.current.calculator=node;}} id={tabId+'-calculator'} aria-controls={tabId+'-calculator-panel'} type="button" role="tab" tabIndex={activeTab==='calculator'?0:-1} aria-selected={activeTab==='calculator'} className={activeTab==='calculator'?styles.activeTab:''} onClick={()=>setTab('calculator')}>메뉴 원가 계산</button>}<button ref={node=>{tabRefs.current.stock=node;}} id={tabId+'-stock'} aria-controls={tabId+'-stock-panel'} type="button" role="tab" tabIndex={activeTab==='stock'?0:-1} aria-selected={activeTab==='stock'} className={activeTab==='stock'?styles.activeTab:''} onClick={()=>setTab('stock')}>재고 현황{!stockReadEnabled && <span>연결 준비</span>}</button></div>
    {canEstimate && <div id={tabId+'-calculator-panel'} hidden={activeTab!=='calculator'} role="tabpanel" tabIndex={0} aria-labelledby={tabId+'-calculator'}><Estimator api={api} organizationId={organizationId}/></div>}
    <div id={tabId+'-stock-panel'} hidden={activeTab!=='stock'} role="tabpanel" tabIndex={0} aria-labelledby={tabId+'-stock'}><StockView state={stock.organizationId===organizationId?stock:{ kind:'loading' }} onRefresh={()=>loader.current?.refresh(organizationId)}/></div>
  </div>;
}

export function CostInventoryEntry() {
  const [entry,setEntry] = useState({ kind:'loading' }); const [retry,setRetry] = useState(0);
  useEffect(()=>{
    let active = true; let generation = 0; const timers = new Set();
    const refresh = async()=>{
      const current = ++generation;
      try { const context=await getAuthContext(); if (active && current===generation) setEntry({ kind:context.session ? context.membership?.organization_id?'ready':'no_organization' : 'signed_out',context }); }
      catch { if (active && current===generation) setEntry({ kind:'unavailable' }); }
    };
    refresh();
    const subscription = supabase?.auth.onAuthStateChange((event,session)=>{
      if (event==='INITIAL_SESSION') return;
      if (!session) { generation+=1; if(active)setEntry({ kind:'signed_out' }); return; }
      if (event==='SIGNED_IN' && active) setEntry({ kind:'loading' });
      const timer=setTimeout(()=>{timers.delete(timer);if(active)refresh();},0);timers.add(timer);
    });
    return ()=>{active=false;generation+=1;for(const timer of timers)clearTimeout(timer);subscription?.data?.subscription?.unsubscribe();};
  },[retry]);
  if (entry.kind==='ready') {
    const context=entry.context; const identity=[context.session.user.id,context.membership.organization_id,context.membership.role,context.managementAccount?.id,context.managementAccount?.status,...(context.managementAccount?.permissions || []).slice().sort()].join(':');
    return <CostInventoryWorkspace key={identity} authContext={context}/>;
  }
  const title=entry.kind==='loading'?'계정을 확인하고 있어요':entry.kind==='signed_out'?'로그인 후 원가·재고를 확인하세요':entry.kind==='no_organization'?'사업장 연결이 필요해요':'연결을 확인해 주세요';
  return <div className={styles.workspace}><div className={styles.masthead}><div><span className={styles.eyebrow}>TIMEFIT</span><h1>원가·재고</h1></div><a href="/" className={styles.outline}>타임핏 홈으로</a></div><section className={styles.emptyState} aria-live="polite"><div className={styles.emptyIcon}>◇</div><h2>{title}</h2><p>{entry.kind==='signed_out'?'타임핏에 로그인하면 매입금액과 수율을 기준으로 메뉴의 원가를 계산할 수 있어요.':entry.kind==='loading'?'기존 타임핏 계정과 사업장 연결을 확인합니다.':'타임핏 홈에서 계정과 사업장 연결을 확인한 뒤 다시 시도해 주세요.'}</p>{entry.kind!=='loading' && <a href="/" className={styles.primary}>{entry.kind==='signed_out'?'타임핏 로그인':'타임핏 홈 열기'}</a>}{entry.kind==='unavailable' && <button type="button" className={styles.outline} onClick={()=>{setEntry({ kind:'loading' });setRetry(value=>value+1);}}>다시 확인</button>}</section></div>;
}

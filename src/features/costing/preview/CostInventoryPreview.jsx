import React, { useEffect, useMemo, useRef, useState } from 'react';
import { addQuantities, applyStockCommand, deriveStock, integerToQuantity, multiplyQuantities, quantityToInteger, subtractQuantities, summarizeStock, toBaseQuantity } from '../../../../shared/costing/stockDomain.js';
import { createDemoState, DEMO_MENUS } from './demoData.js';
import s from './CostInventoryPreview.module.css';

const TABS = [
  ['stock', '현재 재고', 'boxes'], ['receipts', '매입·입고', 'receipt'],
  ['menus', '메뉴·레시피', 'book'], ['production', '프렙 생산', 'chef'],
  ['counts', '실사·조정', 'scale'], ['review', '확인할 항목', 'check'],
];
const DialogFeedbackContext = React.createContext(null);
const money = value => new Intl.NumberFormat('ko-KR', { maximumFractionDigits: 0 }).format(Number(value));
const unitLabel = item => item.baseUnit === 'g' ? 'kg' : item.baseUnit === 'mL' ? 'L' : '개';
const displayDecimal = (value, item) => value == null ? '' : integerToQuantity(quantityToInteger(value) / (item.baseUnit === 'ea' ? 1n : 1000n));
const formatQty = (value, item) => value == null ? '미확인' : new Intl.NumberFormat('ko-KR', { maximumFractionDigits: 3 }).format(Number(displayDecimal(value, item))) + ' ' + unitLabel(item);
const baseInput = (value, item) => toBaseQuantity(value, item.displayUnit, item.baseUnit);
const timeLabel = value => new Intl.DateTimeFormat('ko-KR', { timeZone: 'Asia/Seoul', month: 'numeric', day: 'numeric', hour: '2-digit', minute: '2-digit', hour12: false }).format(new Date(value));
const signedQty = (value, item) => (quantityToInteger(value) > 0n ? '+' : '') + formatQty(value, item);

function Icon({ name, size = 20, ...props }) {
  const paths = {
    home: ['M3 10 12 3l9 7', 'M5 9v12h5v-7h4v7h5V9'],
    clock: ['M12 8v4l3 2', 'M21 12a9 9 0 1 1-18 0 9 9 0 0 1 18 0'],
    calendar: ['M4 5h16v16H4z', 'M7 3v4M17 3v4M4 11h16'],
    users: ['M16 21v-2a4 4 0 0 0-4-4H6a4 4 0 0 0-4 4v2', 'M13 7a4 4 0 1 1-8 0 4 4 0 0 1 8 0M18 3a4 4 0 0 1 0 8M22 21v-2a4 4 0 0 0-3-3.9'],
    wallet: ['M3 6h17v15H3zM3 6V3h14', 'M20 11h-6v5h6M16 13.5h.01'],
    chart: ['M4 3v18h17', 'm7 15 4-5 4 2 5-7'],
    receipt: ['M6 3h12v18l-3-2-3 2-3-2-3 2z', 'M9 7h6M9 11h6M9 15h3'],
    boxes: ['m12 3 9 5v9l-9 5-9-5V8z', 'm3 8 9 5 9-5M12 13v9M7 5.7l9 5'],
    chef: ['M7 14a5 5 0 1 1 2-9 4 4 0 0 1 6 0 5 5 0 1 1 2 9v6H7z', 'M7 16h10'],
    book: ['M12 5v16M3 3h5a4 4 0 0 1 4 2 4 4 0 0 1 4-2h5v16h-5a4 4 0 0 0-4 2 4 4 0 0 0-4-2H3z'],
    scale: ['M12 3v18M5 21h14M4 6h16', 'm6 6-4 8h8zM18 6l-4 8h8z'],
    check: ['m7 12 3 3 7-7', 'M21 12a9 9 0 1 1-4-7.5'],
    alert: ['m12 3 10 18H2z', 'M12 9v4M12 17h.01'],
    settings: ['M12 8a4 4 0 1 1 0 8 4 4 0 0 1 0-8', 'M12 2v3M12 19v3M2 12h3M19 12h3M5 5l2 2M17 17l2 2M5 19l2-2M17 7l2-2'],
    search: ['M17 10a7 7 0 1 1-14 0 7 7 0 0 1 14 0', 'm15 15 6 6'],
    plus: ['M12 5v14M5 12h14'], close: ['m6 6 12 12M6 18 18 6'],
    chevron: ['m9 5 7 7-7 7'], down: ['m6 9 6 6 6-6'],
    refresh: ['M20 7v5h-5M4 17v-5h5', 'M6 6a8 8 0 0 1 13 2M18 18A8 8 0 0 1 5 16'],
    download: ['M12 3v12m-5-5 5 5 5-5M4 16v5h16v-5'],
    bell: ['M18 8a6 6 0 0 0-12 0c0 7-3 7-3 9h18c0-2-3-2-3-9M10 21h4'],
    info: ['M12 11v6M12 7h.01', 'M21 12a9 9 0 1 1-18 0 9 9 0 0 1 18 0'],
    trash: ['M3 6h18M9 6V3h6v3M5 6l1 15h12l1-15M10 10v7M14 10v7'],
    link: ['m10 13 4-4', 'M8 15 6 17a4 4 0 0 1-6-6l4-4a4 4 0 0 1 6 0M16 9l2-2a4 4 0 0 1 6 6l-4 4a4 4 0 0 1-6 0'],
    shield: ['m12 2 9 4v6c0 5-9 10-9 10S3 17 3 12V6z', 'm8 12 3 3 5-6'],
    menu: ['M4 6h16M4 12h16M4 18h16'],
  };
  return <svg width={size} height={size} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.7" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true" {...props}>{(paths[name] || paths.boxes).map((d, i) => <path key={i} d={d} />)}</svg>;
}

function Badge({ tone = 'gray', children }) { return <span className={[s.badge, s['tone_' + tone]].join(' ')}>{children}</span>; }
function Button({ children, icon, primary = false, className = '', ...props }) {
  return <button className={[s.button, primary ? s.primary : s.secondary, className].join(' ')} type="button" {...props}>{icon && <Icon name={icon} size={17} />}{children}</button>;
}
function ItemMark({ item, large = false }) { return <span className={[s.itemMark, s['item_' + item.color], large ? s.largeMark : ''].join(' ')}>{item.initials}</span>; }
function StockBadge({ item }) {
  const row = deriveStock(item);
  return row.status === 'opening_missing' ? <Badge tone="purple">기초 실사 필요</Badge> : row.review ? <Badge tone="red">확인 필요</Badge> : row.low ? <Badge tone="amber">재고 부족</Badge> : <Badge tone="green">기록 반영</Badge>;
}

function Dialog({ title, subtitle, children, onClose, wide = false }) {
  const ref = useRef(null);
  const feedback = React.useContext(DialogFeedbackContext);
  useEffect(() => { const previous = document.activeElement; ref.current?.showModal(); return () => previous?.focus?.(); }, []);
  return <dialog ref={ref} className={[s.dialog, wide ? s.wideDialog : ''].join(' ')} onCancel={event => { event.preventDefault(); onClose(); }} onMouseDown={event => { if (event.target === event.currentTarget) { const r = event.currentTarget.getBoundingClientRect(); if (event.clientX < r.left || event.clientX > r.right || event.clientY < r.top || event.clientY > r.bottom) onClose(); } }} aria-labelledby="cost-dialog-title">
    <div className={s.dialogHeader}><div><span className={s.overline}>TIMEFIT · DESIGN PREVIEW</span><h2 id="cost-dialog-title">{title}</h2>{subtitle && <p>{subtitle}</p>}</div><button className={s.iconButton} aria-label="닫기" onClick={onClose}><Icon name="close" /></button></div>
    <div className={s.dialogBody}>{children}{feedback?.error && <div className={s.formError} role="alert">{feedback.text}</div>}</div>
  </dialog>;
}

function Field({ label, children, hint }) { return <label className={s.field}><span>{label}</span>{children}{hint && <small>{hint}</small>}</label>; }
function Metric({ label, value, suffix, meta, icon, tone, onClick }) {
  return <button type="button" onClick={onClick} className={[s.metric, tone ? s['metric_' + tone] : ''].join(' ')}><div><span>{label}</span><i><Icon name={icon} size={19} /></i></div><strong>{value}<em>{suffix}</em></strong><small>{meta}</small></button>;
}

function StockView({ model, canViewCost, onItem, onTab, onWaste, notify, stockFilter, setStockFilter }) {
  const [query, setQuery] = useState(''); const [location, setLocation] = useState(''); const [page, setPage] = useState(0);
  const summary = summarizeStock(model.items);
  const rows = useMemo(() => model.items.map(deriveStock).filter(item => (!query || [item.name, item.category, item.supplier, item.sku].some(value => value.includes(query))) && (!location || item.location === location) && (stockFilter === 'all' || stockFilter === 'low' && item.low || stockFilter === 'review' && item.review || stockFilter === 'prep' && item.type === 'prep')), [model.items, query, location, stockFilter]);
  useEffect(() => setPage(0), [query, location, stockFilter]);
  const pages = Math.max(1, Math.ceil(rows.length / 6));
  const download = () => {
    const columns = ['재료명', '위치', '예상 현재고(기준 단위)', '기준 단위', '사용 가능량', '최근 실사량', '최근 실사 시각', '상태'];
    if (canViewCost) columns.push('현재 단가(원/기준 단위)');
    const data = rows.map(item => [item.name, item.location, item.bookQuantity ?? '미확인', item.baseUnit, item.usableQuantity ?? '미확인', item.lastCountQuantity ?? '미확인', item.lastCountAt, item.status, ...(canViewCost ? [item.unitCost ?? '미확인'] : [])]);
    const text = '\ufeff' + [columns, ...data].map(row => row.map(value => '"' + String(value).replaceAll('"', '""') + '"').join(',')).join('\n');
    const url = URL.createObjectURL(new Blob([text], { type: 'text/csv;charset=utf-8' })); const anchor = document.createElement('a'); anchor.href = url; anchor.download = 'timefit-design-demo-stock.csv'; anchor.click(); URL.revokeObjectURL(url); notify('가상 재고 데이터를 CSV로 내보냈습니다.');
  };
  return <>
    <div className={s.metrics}>
      <Metric label="관리 중인 품목" value={summary.items} suffix="종" meta="재료·프렙·부자재" icon="boxes" onClick={() => setStockFilter('all')} />
      <Metric label="재고 부족" value={summary.low} suffix="종" meta="설정한 최소 재고 미만" icon="alert" tone="amber" onClick={() => setStockFilter('low')} />
      <Metric label="확인이 필요한 재고" value={summary.review} suffix="종" meta="기초 실사·기록 확인" icon="scale" tone="purple" onClick={() => setStockFilter('review')} />
      {canViewCost ? <Metric label="재고 환산액" value={money(summary.estimatedValue)} suffix="원" meta={'현재 단가 기준 · ' + summary.omittedValueItems + '종 제외'} icon="wallet" onClick={() => notify('현재 매입단가 기준 추정액입니다. 회계 재고평가액과 구분합니다.')} /> : <Metric label="입고 확인 대기" value={model.receipts.filter(row => row.status === 'pending').length} suffix="건" meta="실제 받은 수량을 확인해 주세요" icon="receipt" onClick={() => onTab('receipts')} />}
    </div>
    <div className={s.notice}><span className={s.noticeIcon}><Icon name="info" size={18} /></span><p><b>실사 이후 기록을 반영한 예상 재고입니다.</b><span> 실제 수량은 실사로 확인하고, 미확인 값은 0으로 계산하지 않아요.</span></p><button onClick={() => onTab('counts')}>재고 실사<Icon name="chevron" size={15} /></button></div>
    <section className={s.panel}>
      <div className={s.panelHeading}><div><h2>재료별 현재고 <span>{summary.items}</span></h2><p>잔량에서 원인까지, 재료를 선택해 확인하세요.</p></div><Button icon="download" onClick={download}>내보내기</Button></div>
      <div className={s.tableTools}><div className={s.pills}>{[['all', '전체', summary.items], ['low', '부족', summary.low], ['review', '확인 필요', summary.review], ['prep', '프렙', model.items.filter(item => item.type === 'prep').length]].map(([id, label, count]) => <button key={id} className={stockFilter === id ? s.pillActive : ''} onClick={() => setStockFilter(id)}>{label}<span>{count}</span></button>)}</div><div className={s.searchTools}><label className={s.searchBox}><Icon name="search" size={17} /><input aria-label="재료 검색" placeholder="재료명, 공급처 검색" value={query} onChange={event => setQuery(event.target.value)} /></label><label className={s.selectWrap}><span className={s.srOnly}>보관 위치</span><select value={location} onChange={event => setLocation(event.target.value)}><option value="">모든 위치</option>{[...new Set(model.items.map(item => item.location))].map(value => <option key={value}>{value}</option>)}</select><Icon name="down" size={14} /></label></div></div>
      <div className={[s.tableScroll, s.desktopStockTable].join(' ')}><table className={s.stockTable}><thead><tr><th>재료·규격</th><th>예상 현재고</th><th>사용 가능량</th><th>보관 위치</th><th>최소 재고</th><th>상태</th><th><span className={s.srOnly}>상세 보기</span></th></tr></thead><tbody>{rows.slice(page * 6, page * 6 + 6).map(item => <tr key={item.id} onClick={() => onItem(item.id)}><td><div className={s.itemCell}><ItemMark item={item} /><div><button className={s.itemName} onClick={event => { event.stopPropagation(); onItem(item.id); }}>{item.name}</button><small>{item.sku}{item.type === 'prep' && ' · 재고형'}</small></div></div></td><td><strong className={item.bookQuantity == null ? s.muted : ''}>{formatQty(item.bookQuantity, item)}</strong><small className={s.cellMeta}>{item.bookQuantity == null ? '기초 수량 미입력' : '기록 기반 예상'}</small></td><td><span className={item.low ? s.amberText : ''}>{formatQty(item.usableQuantity, item)}</span>{Number(item.unavailableQuantity) > 0 && <small className={s.cellMeta}>보류 {formatQty(item.unavailableQuantity, item)}</small>}</td><td><span className={s.location}><i />{item.location}</span></td><td className={s.muted}>{formatQty(item.minimumQuantity, item)}</td><td><StockBadge item={item} /></td><td><button className={s.iconButton} aria-label={item.name + ' 상세 보기'} onClick={event => { event.stopPropagation(); onItem(item.id); }}><Icon name="chevron" size={17} /></button></td></tr>)}</tbody></table>{!rows.length && <div className={s.emptyState}><Icon name="search" size={30} /><b>조건에 맞는 재료가 없어요</b><span>검색어나 위치 필터를 바꿔 주세요.</span></div>}</div>
      <div className={s.mobileStockList}>{rows.slice(page * 6, page * 6 + 6).map(item => <button className={s.mobileStockCard} key={item.id} onClick={() => onItem(item.id)}><ItemMark item={item} /><span className={s.mobileStockInfo}><b>{item.name}</b><small>{item.location} · {item.sku}</small><span>예상 {formatQty(item.bookQuantity, item)}<em>사용 가능 {formatQty(item.usableQuantity, item)}</em></span></span><span className={s.mobileStockStatus}><StockBadge item={item} /><Icon name="chevron" size={16} /></span></button>)}{!rows.length && <div className={s.emptyInline}>조건에 맞는 재료가 없어요.</div>}</div>
      <div className={s.tableFooter}><span>{rows.length ? page * 6 + 1 : 0}–{Math.min((page + 1) * 6, rows.length)} / {rows.length}개 품목</span><div><button disabled={page === 0} aria-label="이전 페이지" onClick={() => setPage(value => value - 1)}><Icon name="chevron" className={s.rotate} size={16} /></button><b>{page + 1}</b><button disabled={page >= pages - 1} aria-label="다음 페이지" onClick={() => setPage(value => value + 1)}><Icon name="chevron" size={16} /></button></div></div>
    </section>
    <div className={s.bottomGrid}><section className={s.panel}><div className={s.panelHeading}><div><h2>오늘 확인할 업무</h2><p>작은 누락이 재고 차이를 만들지 않도록</p></div><button className={s.textButton} onClick={() => onTab('review')}>전체 보기</button></div><button className={s.taskRow} onClick={() => onTab('receipts')}><span className={s.taskIcon}><Icon name="receipt" /></span><span><b>받은 재료의 수량을 확인해 주세요</b><small>입고 확인 대기 {model.receipts.filter(row => row.status === 'pending').length}건</small></span><Icon name="chevron" size={16} /></button><button className={s.taskRow} onClick={() => { setStockFilter('review'); }}><span className={s.taskIconPurple}><Icon name="scale" /></span><span><b>생크림의 기초 재고를 확인해 주세요</b><small>실사 전에는 현재고를 계산하지 않아요</small></span><Icon name="chevron" size={16} /></button></section><section className={s.panel}><div className={s.panelHeading}><div><h2>최근 재고 변동</h2><p>입고·사용·실사 기록이 남습니다.</p></div><button className={s.textButton} onClick={onWaste}>폐기 등록</button></div><MovementList operations={model.operations.slice(0, 3)} items={model.items} compact /></section></div>
  </>;
}

function MovementList({ operations, items, itemId, compact = false }) {
  return <div className={s.movements}>{operations.map(operation => {
    const line = itemId ? operation.lines.find(row => row.itemId === itemId) : operation.lines[operation.lines.length - 1];
    if (!line) return null; const item = items.find(row => row.id === line.itemId);
    return <div className={s.movement} key={operation.id}><span className={[s.movementDot, Number(line.quantity) < 0 ? s.outDot : ''].join(' ')} /><div><b>{operation.label}</b><small>{compact ? timeLabel(operation.postedAt) : line.note + ' · ' + timeLabel(operation.postedAt)}</small></div><strong className={Number(line.quantity) < 0 ? s.muted : s.blueText}>{signedQty(line.quantity, item)}</strong></div>;
  })}</div>;
}

function ReceiptsView({ model, canViewCost, onReceipt, onConnection, notify }) {
  const pending = model.receipts.filter(row => row.status === 'pending').length;
  return <>
    <div className={s.sectionIntro}><div><span className={s.overline}>PURCHASE & RECEIVING</span><h2>매입 자료부터 실제 입고까지</h2><p>금액 확인과 실제 수령을 나누어, 중복 없이 재고에 반영합니다.</p></div><Button icon="plus" onClick={() => { notify('첫 번째 가상 거래명세서를 열었습니다.'); onReceipt(model.receipts[0].id); }}>샘플 명세서 보기</Button></div>
    <div className={s.sourceCards}><div><span className={s.sourceIcon}><Icon name="receipt" /></span><b>영수증·거래명세서</b><p>원본의 품목과 수량을 재료에 연결</p><Badge tone="blue">시안 자료 {model.receipts.filter(row => row.source !== 'API 형식 예시').length}건</Badge></div><div><span className={s.sourceIcon}><Icon name="link" /></span><b>발주처 API</b><p>구매자 조회 범위 확인 후 연결</p><button className={s.textButton} onClick={onConnection}>연동 범위 확인<Icon name="chevron" size={14} /></button></div><div><span className={s.sourceIcon}><Icon name="check" /></span><b>실제 수령 확인</b><p>받은 수량만 현재 재고에 반영</p><Badge tone={pending ? 'amber' : 'green'}>{pending ? pending + '건 확인 대기' : '확인 완료'}</Badge></div></div>
    <section className={s.panel}><div className={s.panelHeading}><div><h2>매입 수집함</h2><p>각 자료를 선택해 실제 받은 수량을 확인하세요.</p></div><Badge>{model.receipts.length}건</Badge></div><div className={s.tableScroll}><table className={s.receiptTable}><thead><tr><th>공급처·자료</th><th>연결 재료</th><th>예정 수량</th>{canViewCost && <th>예정 매입액</th>}<th>처리 상태</th><th>작업</th></tr></thead><tbody>{model.receipts.map(receipt => { const item = model.items.find(row => row.id === receipt.itemId); return <tr key={receipt.id}><td><b>{receipt.supplier}</b><small className={s.cellMeta}>{receipt.source} · {receipt.reference}</small></td><td><div className={s.itemCell}><ItemMark item={item} /><div><b>{item.name}</b><small>{item.sku}</small></div></div></td><td>{formatQty(receipt.expectedQuantity, item)}</td>{canViewCost && <td>{receipt.unitCost == null ? <span className={s.muted}>단가 확인 필요</span> : money(multiplyQuantities(receipt.expectedQuantity, receipt.unitCost)) + '원'}</td>}<td><Badge tone={receipt.status === 'received' ? 'green' : receipt.costStatus === 'missing' ? 'purple' : 'amber'}>{receipt.status === 'received' ? '수령 반영' : receipt.costStatus === 'missing' ? '수량·단가 확인' : '수령 확인 대기'}</Badge>{receipt.status === 'received' && Number(receipt.remainderQuantity) > 0 && <small className={s.cellMeta}>잔여 예정 {formatQty(receipt.remainderQuantity, item)}</small>}</td><td><Button primary={receipt.status !== 'received'} onClick={() => onReceipt(receipt.id)}>{receipt.status === 'received' ? '입고 보기' : '수령 확인'}</Button></td></tr>; })}</tbody></table></div></section>
    <div className={s.softInfo}><Icon name="shield" /><p><b>같은 납품의 API와 영수증은 한 번만 반영합니다.</b><span>주문이나 결제만 확인된 자료는 실제 입고로 계산하지 않습니다.</span></p></div>
  </>;
}

function menuValue(menu, items, channel = 'store', changePercent = 0, changedId = null, grossOverride = null) {
  const ingredients = menu.ingredients.map(line => {
    const item = items.find(row => row.id === line.itemId);
    const unitCost = changedId === item.id ? multiplyQuantities(item.unitCost, String(1 + changePercent / 100)) : item.unitCost;
    return { ...line, item, unitCost, amount: multiplyQuantities(line.quantity, unitCost) };
  });
  const food = addQuantities(...ingredients.map(line => line.amount));
  const packaging = channel === 'takeout' && menu.category === '피자' ? '400' : '0';
  const direct = addQuantities(food, packaging);
  const gross = grossOverride || menu.grossPrice;
  // Display-only simulation; the production cost engine owns tax/rounding policy.
  const net = Number(gross) / 1.1;
  return { ingredients, food, packaging, direct, gross, net, ratio: Number(direct) / net };
}

function MenusView({ model, canViewCost, onMenu }) {
  const [channel, setChannel] = useState('store');
  return <>
    <div className={s.sectionIntro}><div><span className={s.overline}>MENU COST</span><h2>메뉴 하나의 원가를 분명하게</h2><p>현재 매입단가와 표준 레시피 기준 · 가상 판매가 · VAT 10% 예시</p></div><div className={s.segment}>{[['store', '매장'], ['takeout', '포장']].map(([id, name]) => <button key={id} onClick={() => setChannel(id)} className={channel === id ? s.segmentActive : ''}>{name}</button>)}</div></div>
    <section className={s.panel}><div className={s.panelHeading}><div><h2>메뉴·레시피 <span>{DEMO_MENUS.length}</span></h2><p>재료 구성과 단가 변동 영향을 비교해 보세요.</p></div><Badge tone="blue">판매 수량은 가상 예시</Badge></div><div className={s.tableScroll}><table><thead><tr><th>메뉴</th><th>판매가</th>{canViewCost && <><th>직접원가</th><th>직접원가율</th><th>목표</th></>}<th>레시피</th></tr></thead><tbody>{DEMO_MENUS.map(menu => { const value = menuValue(menu, model.items, channel); return <tr key={menu.id}><td><div className={s.menuCell}><span className={s.menuIcon}><Icon name={menu.category === '피자' ? 'chef' : 'book'} size={25} /></span><div><button className={s.itemName} onClick={() => onMenu(menu.id, channel)}>{menu.name}</button><small>{menu.category} · 가상 판매 {menu.sold}개</small></div></div></td><td>{money(menu.grossPrice)}원</td>{canViewCost && <><td><strong>{money(value.direct)}원</strong></td><td><div className={s.rateCell}><b>{(value.ratio * 100).toFixed(1)}%</b><span><i style={{ width: Math.min(value.ratio / menu.target * 100, 100) + '%' }} /></span></div></td><td><Badge tone={value.ratio > menu.target ? 'amber' : 'green'}>{Math.round(menu.target * 100)}% 이하</Badge></td></>}<td><Button onClick={() => onMenu(menu.id, channel)}>상세 보기</Button></td></tr>; })}</tbody></table></div></section>
    <div className={s.explainerGrid}><div><Icon name="link" /><h3>어떤 재료가 영향을 줄까요?</h3><p>메뉴를 열어 주요 재료의 단가를 바꾸면 원가와 원가율의 변화를 확인할 수 있습니다.</p></div><div><Icon name="boxes" /><h3>원가 계산과 재고 소모를 연결</h3><p>재고형 프렙은 생산할 때 원재료를, 판매할 때 만들어 둔 프렙을 차감합니다.</p></div></div>
  </>;
}

function ProductionView({ model, canViewCost, commit }) {
  const recipe = model.prepRecipes[0]; const outputItem = model.items.find(item => item.id === recipe.outputItemId);
  const [quantity, setQuantity] = useState('4');
  let output = '0'; let valid = true; let inputs = []; let error = '';
  try {
    output = toBaseQuantity(quantity, 'kg', 'g');
    if (quantityToInteger(output) <= 0n) throw new Error('완성량을 입력해 주세요.');
    inputs = recipe.inputs.map(line => {
      const item = model.items.find(row => row.id === line.itemId);
      const amount = integerToQuantity(quantityToInteger(line.quantity) * quantityToInteger(output) / quantityToInteger(recipe.outputQuantity));
      const usable = deriveStock(item).usableQuantity;
      const enough = usable != null && quantityToInteger(usable) >= quantityToInteger(amount);
      return { item, amount, enough, cost: multiplyQuantities(amount, item.unitCost) };
    });
    if (inputs.some(line => !line.enough)) { valid = false; error = '사용 가능한 원재료가 부족합니다. 입고 또는 생산량을 확인해 주세요.'; }
  } catch (issue) { valid = false; error = issue.message; }
  const submit = event => { event.preventDefault(); if (valid) commit({ kind: 'produce', recipeId: recipe.id, outputQuantity: output, idempotencyKey: 'produce:' + model.version }, '토마토소스 생산을 시안 재고에 반영했습니다.'); };
  return <>
    <div className={s.sectionIntro}><div><span className={s.overline}>PREP PRODUCTION</span><h2>만든 만큼 기록하고, 한 번만 차감</h2><p>실제 완성량을 입력하면 원재료 투입과 프렙 입고가 함께 반영됩니다.</p></div><Badge tone="blue">재고형 프렙</Badge></div>
    <div className={s.productionGrid}><form className={s.panel} onSubmit={submit}><div className={s.panelHeading}><div><h2>프렙 생산 등록</h2><p>가상 레시피 · 토마토소스 v1</p></div><span className={s.prepIllustration}><Icon name="chef" size={34} /></span></div><div className={s.formBody}><Field label="생산할 프렙"><input value="토마토소스" readOnly /></Field><Field label="실제 완성량" hint="배치의 실제 완성량을 입력합니다. 투입량을 그대로 복사하지 않아요."><div className={s.unitInput}><input aria-label="프렙 실제 완성량" type="number" min="0.001" step="0.001" value={quantity} onChange={event => setQuantity(event.target.value)} required /><span>kg</span></div></Field><div className={s.formSectionTitle}><b>레시피 기준 투입량</b><small>필요량 / 사용 가능량</small></div>{inputs.map(line => <div className={s.inputMaterial} key={line.item.id}><ItemMark item={line.item} /><div><b>{line.item.name}</b><small>{line.item.location}</small></div><span className={!line.enough ? s.redText : ''}><b>{formatQty(line.amount, line.item)}</b><small>/ {formatQty(deriveStock(line.item).usableQuantity, line.item)}</small></span></div>)}{canViewCost && inputs.length > 0 && <div className={s.formTotal}><span>예상 투입 원가</span><b>{money(addQuantities(...inputs.map(line => line.cost)))}원</b></div>}{error && <p className={s.formError} role="alert">{error}</p>}<button type="submit" className={[s.button, s.primary, s.fullWidth].join(' ')} disabled={!valid}><Icon name="check" size={18} />생산 완료 반영</button></div></form><div className={s.productionAside}><section className={[s.panel, s.outputCard].join(' ')}><span className={s.overline}>생산 후 프렙 재고</span><ItemMark item={outputItem} large /><h3>토마토소스</h3><div className={s.beforeAfter}><span>{formatQty(outputItem.bookQuantity, outputItem)}<small>현재 재고</small></span><Icon name="chevron" size={23} /><strong>{valid ? formatQty(addQuantities(outputItem.bookQuantity, output), outputItem) : '확인 필요'}<small>생산 후 예상</small></strong></div><Badge tone="green">메뉴 판매에서는 소스만 차감</Badge></section><section className={[s.panel, s.helpCard].join(' ')}><Icon name="info" /><h3>원재료를 두 번 빼지 않아요</h3><p>생산할 때 원재료를 사용하고, 판매할 때 완성된 소스를 사용합니다. 생산 기록이 없으면 원재료로 자동 대체하지 않습니다.</p></section></div></div>
    <section className={s.panel}><div className={s.panelHeading}><div><h2>이번 시안의 생산 기록</h2><p>초기화하면 입력한 시안 기록이 사라집니다.</p></div></div>{model.operations.some(row => row.kind === 'produce') ? <MovementList operations={model.operations.filter(row => row.kind === 'produce')} items={model.items} /> : <div className={s.emptyInline}>아직 생산 기록이 없어요. 위에서 완성량을 입력해 보세요.</div>}</section>
  </>;
}

function CountsView({ model, commitMany, notify }) {
  const [drafts, setDrafts] = useState({});
  const entered = Object.entries(drafts).filter(([, draft]) => draft.value !== '');
  const changeDraft = (item, value) => setDrafts(current => ({ ...current, [item.id]: { value, expectedAtCount: current[item.id] ? current[item.id].expectedAtCount : item.bookQuantity, countedAt: current[item.id]?.countedAt || new Date(Date.parse(model.demoTime) + model.version * 60000).toISOString() } }));
  const apply = event => {
    event.preventDefault();
    try {
      const commands = entered.map(([id, draft]) => { const item = model.items.find(row => row.id === id); return { kind: 'count', itemId: id, physicalQuantity: baseInput(draft.value, item), expectedAtCount: draft.expectedAtCount, countedAt: draft.countedAt, idempotencyKey: 'count:' + model.version + ':' + id }; });
      if (commitMany(commands)) setDrafts({});
    } catch (error) { notify(error.message, true); }
  };
  return <>
    <div className={s.sectionIntro}><div><span className={s.overline}>PHYSICAL COUNT</span><h2>직접 확인한 수량으로 차이를 줄여요</h2><p>빈칸은 미측정, 0은 실제로 없는 재고입니다. 입력한 품목만 반영합니다.</p></div><Badge tone="blue">현재 위치 전체 · 가상 실사</Badge></div>
    <div className={s.countSteps}><div className={s.currentStep}><span><Icon name="boxes" size={19} /></span><b>실사 대상 확인</b></div><i /><div><span><Icon name="scale" size={19} /></span><b>실측 수량 입력</b></div><i /><div><span><Icon name="check" size={19} /></span><b>차이 검토·반영</b></div></div>
    <form className={s.panel} onSubmit={apply}><div className={s.panelHeading}><div><h2>재고 실사표</h2><p>실사 이후 입출고는 보존하고 차이만 반영합니다.</p></div><span className={s.countHint}>입력 {entered.length} / {model.items.length}</span></div><div className={s.tableScroll}><table className={s.countTable}><thead><tr><th>재료</th><th>위치</th><th>기준 장부 수량</th><th>실측 수량</th><th>조정 예상</th></tr></thead><tbody>{model.items.map(item => {
      const draft = drafts[item.id]; let difference = null; let invalid = false;
      if (draft?.value !== undefined && draft.value !== '') try { const actual = baseInput(draft.value, item); if (quantityToInteger(actual) < 0n) invalid = true; else if (draft.expectedAtCount != null) difference = subtractQuantities(actual, draft.expectedAtCount); } catch { invalid = true; }
      return <tr key={item.id}><td><div className={s.itemCell}><ItemMark item={item} /><div><b>{item.name}</b><small>{item.bookQuantity == null ? '기초 재고 미확인' : '실사 수량 확인'}</small></div></div></td><td className={s.muted}>{item.location}</td><td>{formatQty(draft?.expectedAtCount ?? item.bookQuantity, item)}</td><td><div className={s.countInput}><input aria-label={item.name + ' 실측 수량'} type="number" min="0" step={item.baseUnit === 'ea' ? '1' : '0.001'} value={draft?.value ?? ''} placeholder="미입력" onChange={event => changeDraft(item, event.target.value)} /><span>{unitLabel(item)}</span></div></td><td>{invalid ? <Badge tone="red">수량 확인</Badge> : difference == null ? <span className={s.muted}>{draft?.value ? '기초 수량 등록' : '—'}</span> : <b className={quantityToInteger(difference) < 0n ? s.redText : quantityToInteger(difference) > 0n ? s.blueText : s.muted}>{signedQty(difference, item)}</b>}</td></tr>;
    })}</tbody></table></div><div className={s.countFooter}><p><Icon name="info" size={16} />입력하지 않은 품목의 수량은 유지됩니다.</p><button className={[s.button, s.primary].join(' ')} type="submit" disabled={!entered.length}>입력한 {entered.length}개 실사 반영</button></div></form>
  </>;
}

function ReviewView({ model, onReceipt, onTab, onItem, setStockFilter }) {
  const rows = model.items.map(deriveStock); const cases = [
    ...model.receipts.filter(row => row.status === 'pending').map(row => ({ id: row.id, icon: 'receipt', tone: 'blue', title: row.supplier + ' 입고 수량 확인', body: row.source + ' · ' + row.reference, label: '수령 확인', action: () => onReceipt(row.id) })),
    ...rows.filter(row => row.status === 'opening_missing').map(row => ({ id: 'opening-' + row.id, icon: 'scale', tone: 'purple', title: row.name + ' 기초 실사', body: '수량 미확인은 품절 0과 달라요. 실제 남은 양을 확인해 주세요.', label: '실사 입력', action: () => onTab('counts') })),
    ...rows.filter(row => row.low).map(row => ({ id: 'low-' + row.id, icon: 'alert', tone: 'amber', title: row.name + ' 최소 재고 미만', body: '사용 가능 ' + formatQty(row.usableQuantity, row) + ' · 최소 ' + formatQty(row.minimumQuantity, row), label: '재료 보기', action: () => onItem(row.id) })),
  ];
  return <><div className={s.sectionIntro}><div><span className={s.overline}>ACTION INBOX</span><h2>확인할 일만 모아두었어요</h2><p>입고·기초 실사·부족 재고를 각각의 업무로 이어서 처리하세요.</p></div><Badge tone="amber">{cases.length}건</Badge></div><div className={s.reviewList}>{cases.map(row => <article key={row.id} className={s.reviewCard}><span className={[s.reviewIcon, s['tone_' + row.tone]].join(' ')}><Icon name={row.icon} size={23} /></span><div><h3>{row.title}</h3><p>{row.body}</p></div><Button onClick={row.action}>{row.label}</Button></article>)}</div><div className={s.softInfo}><Icon name="info" /><p><b>발주 제안 전에 재고의 근거부터 확인해요.</b><span>미실사·미수령·판매 미매핑 자료가 있으면 예상 잔량의 상태를 함께 확인합니다.</span></p><button className={s.textButton} onClick={() => { setStockFilter('review'); onTab('stock'); }}>확인 필요 재고</button></div></>;
}

function ItemDetail({ model, itemId, canViewCost, onClose, onWaste, onCount }) {
  const item = deriveStock(model.items.find(row => row.id === itemId));
  const history = model.operations.filter(operation => operation.lines.some(line => line.itemId === itemId));
  return <Dialog title={item.name} subtitle={item.category + ' · ' + item.sku} onClose={onClose}><div className={s.detailHero}><ItemMark item={item} large /><StockBadge item={item} /><div><span>기록 기반 예상 현재고</span><strong>{formatQty(item.bookQuantity, item)}</strong></div></div><div className={s.detailGrid}><div><span>사용 가능량</span><b>{formatQty(item.usableQuantity, item)}</b></div><div><span>보관 위치</span><b>{item.location}</b></div><div><span>최근 실사량</span><b>{formatQty(item.lastCountQuantity, item)}</b></div><div><span>최근 실사 시각</span><b>{item.lastCountQuantity == null ? '아직 실사 전' : timeLabel(item.lastCountAt)}</b></div>{canViewCost && <><div><span>현재 기준 단가</span><b>{item.unitCost == null ? '단가 미확인' : money(item.unitCost) + '원 / ' + (item.baseUnit === 'ea' ? '개' : item.baseUnit)}</b></div><div><span>재고 환산액 · 추정</span><b>{item.unitCost == null || item.bookQuantity == null ? '계산 보류' : money(multiplyQuantities(item.bookQuantity, item.unitCost)) + '원'}</b></div></>}</div><div className={s.inlineNote}><Icon name="info" size={17} /><span>{item.note}</span></div><div className={s.formSectionTitle}><b>재고 변동 이력</b><small>가상 기록</small></div>{history.length ? <MovementList operations={history} items={model.items} itemId={item.id} /> : <div className={s.emptyInline}>이 시안에서 아직 추가 변동이 없는 재료예요.</div>}<div className={s.dialogActions}><Button icon="trash" onClick={() => onWaste(item.id)}>폐기 등록</Button><Button primary icon="scale" onClick={onCount}>실사 입력</Button></div></Dialog>;
}

function ReceiptDetail({ model, receiptId, canViewCost, onClose, commit }) {
  const receipt = model.receipts.find(row => row.id === receiptId); const item = model.items.find(row => row.id === receipt.itemId);
  const [quantity, setQuantity] = useState(displayDecimal(receipt.expectedQuantity, item)); let amount = '0'; let valid = true;
  try { amount = baseInput(quantity, item); valid = quantityToInteger(amount) > 0n && quantityToInteger(amount) <= quantityToInteger(receipt.expectedQuantity); } catch { valid = false; }
  const apply = event => { event.preventDefault(); if (valid && commit({ kind: 'receive', receiptId: receipt.id, quantity: amount, idempotencyKey: 'receive:' + receipt.id }, item.name + ' 수령량을 시안 재고에 반영했습니다.')) onClose(); };
  return <Dialog title="실제 받은 수량 확인" subtitle={receipt.supplier + ' · ' + receipt.reference} onClose={onClose} wide><div className={s.receiptDetailGrid}><section className={s.documentPreview}><div className={s.paper}><span>가상 자료 · 원본 예시</span><h3>거래명세서</h3><div className={s.paperMeta}><p>공급처 <b>{receipt.supplier}</b></p><p>거래일 <b>2026.12.07</b></p><p>수신처 <b>버터빌라 · 시안</b></p></div><table><thead><tr><th>품목</th><th>규격</th><th>수량</th></tr></thead><tbody><tr><td>{item.name}</td><td>{item.sku}</td><td>{receipt.orderedPackages}</td></tr></tbody></table>{canViewCost && <div className={s.paperTotal}><span>매입 반영액 · 예정</span><b>{receipt.unitCost == null ? '금액 확인 필요' : money(multiplyQuantities(receipt.expectedQuantity, receipt.unitCost)) + '원'}</b></div>}<p className={s.paperFoot}>실제 영수증·공급처 API에 연결되지 않은 디자인 시안 자료입니다.</p></div><Badge>자료 확인과 수령 확인을 분리합니다</Badge></section><form className={s.receiptForm} onSubmit={apply}><div className={s.linkedItem}><Badge tone="blue">재료 연결됨</Badge><div className={s.itemCell}><ItemMark item={item} /><div><b>{item.name}</b><small>{item.sku} · {item.location}</small></div></div></div><div className={s.detailGrid}><div><span>입고 예정</span><b>{formatQty(receipt.expectedQuantity, item)}</b></div><div><span>매입 단가</span><Badge tone={receipt.costStatus === 'missing' ? 'purple' : 'green'}>{receipt.costStatus === 'missing' ? '확인 필요' : '자료 기준 확인'}</Badge></div></div>{receipt.status === 'received' ? <div className={s.receivedBlock}><Icon name="check" size={32} /><h3>수령량이 반영됐어요</h3><strong>{formatQty(receipt.receivedQuantity, item)}</strong><p>같은 자료는 다시 입고되지 않습니다.</p>{Number(receipt.remainderQuantity) > 0 && <span>남은 예정 수량 {formatQty(receipt.remainderQuantity, item)}</span>}</div> : <><Field label="실제 수령한 수량" hint="일부만 받았다면 받은 수량만 입력하세요."><div className={s.unitInput}><input aria-label="실제 수령 수량" type="number" min="0.001" step={item.baseUnit === 'ea' ? '1' : '0.001'} value={quantity} onChange={event => setQuantity(event.target.value)} required /><span>{unitLabel(item)}</span></div></Field><Field label="입고 위치"><input readOnly value={item.location} /></Field><div className={s.receiveImpact}><span>반영 후 예상 현재고</span><strong>{item.bookQuantity == null ? '기초 수량 미확인' : valid ? formatQty(addQuantities(item.bookQuantity, amount), item) : '수량 확인 필요'}</strong><small>{item.bookQuantity == null ? '입고 변동을 기록하고 기초 실사를 기다립니다.' : '현재 ' + formatQty(item.bookQuantity, item) + ' + 수령 확인량'}</small></div><button type="submit" disabled={!valid} className={[s.button, s.primary, s.fullWidth].join(' ')}><Icon name="check" size={18} />수령량 재고 반영</button></>}</form></div></Dialog>;
}

function WasteDialog({ model, defaultItemId, onClose, commit, notify }) {
  const [id, setId] = useState(defaultItemId || 'cheese'); const [quantity, setQuantity] = useState('0.5'); const [reason, setReason] = useState('품질 확인 후 폐기'); const [condition, setCondition] = useState('usable');
  const item = model.items.find(row => row.id === id);
  const submit = event => { event.preventDefault(); try { if (commit({ kind: 'waste', itemId: id, quantity: baseInput(quantity, item), condition, reason, idempotencyKey: 'waste:' + model.version + ':' + id }, '폐기 수량을 시안 재고에 반영했습니다.')) onClose(); } catch (error) { notify(error.message, true); } };
  return <Dialog title="폐기 등록" subtitle="실제로 폐기한 수량만 기록합니다." onClose={onClose}><form onSubmit={submit}><Field label="재료"><select value={id} onChange={event => { setId(event.target.value); setQuantity(''); }}>{model.items.map(row => <option key={row.id} value={row.id}>{row.name}</option>)}</select></Field><Field label="폐기할 수량"><div className={s.unitInput}><input aria-label="폐기 수량" required type="number" min="0.001" step="0.001" value={quantity} onChange={event => setQuantity(event.target.value)} /><span>{unitLabel(item)}</span></div></Field><Field label="수량 구분"><select value={condition} onChange={event => setCondition(event.target.value)}><option value="usable">사용 가능 재고</option><option value="unavailable">보류·사용 제외 재고</option></select></Field><Field label="폐기 사유"><input value={reason} onChange={event => setReason(event.target.value)} required maxLength={160} /></Field><div className={s.inlineNote}><Icon name="info" size={17} />사용 가능 {formatQty(deriveStock(item).usableQuantity, item)} · 보류 {formatQty(item.unavailableQuantity, item)}</div><button className={[s.button, s.primary, s.fullWidth].join(' ')} type="submit">폐기 수량 반영</button></form></Dialog>;
}

function MenuDetail({ model, menuId, channel, canViewCost, onClose }) {
  const menu = DEMO_MENUS.find(row => row.id === menuId); const changedId = menu.id === 'pizza' ? 'cheese' : menu.id === 'shrimp-pasta' ? 'shrimp' : 'oil';
  const [percent, setPercent] = useState(0); const original = menuValue(menu, model.items, channel); const simulated = menuValue(menu, model.items, channel, percent, changedId);
  const changedItem = model.items.find(row => row.id === changedId);
  return <Dialog title={menu.name} subtitle={'1인분 · ' + (channel === 'takeout' ? '포장' : '매장') + ' 기준 · 가상 레시피'} onClose={onClose} wide><div className={s.menuDetailGrid}><div><div className={s.recipeHeading}><h3>표준 레시피</h3><Badge>{menu.ingredients.length}개 구성</Badge></div><div className={s.recipeLines}>{simulated.ingredients.map(line => <div className={s.recipeLine} key={line.item.id}><ItemMark item={line.item} /><div><b>{line.item.name}</b><small>{line.label || (line.item.type === 'prep' ? '재고형 프렙' : '구매량 기준')}</small></div><span>{formatQty(line.quantity, line.item)}</span>{canViewCost && <strong>{money(line.amount)}원</strong>}</div>)}</div>{Number(simulated.packaging) > 0 && <div className={s.formTotal}><span>포장 박스 1개</span>{canViewCost ? <b>{money(simulated.packaging)}원</b> : <b>1개</b>}</div>}<div className={s.inlineNote}><Icon name="info" size={17} /><span>소스·도우는 생산된 프렙 재고에서 사용합니다.</span></div></div><section className={s.simulationCard}>{canViewCost ? <><span className={s.overline}>원가 시뮬레이션</span><h3>재료값이 바뀐다면?</h3><div className={s.simulationPrice}><span>1인분 직접원가</span><strong>{money(simulated.direct)}<small>원</small></strong><span className={percent ? s.amberText : s.muted}>{percent ? '+' + money(subtractQuantities(simulated.direct, original.direct)) + '원 · 현재 대비' : '현재 매입단가 기준'}</span></div><div className={s.simulationRate}><span>직접원가율</span><b>{(simulated.ratio * 100).toFixed(2)}%</b></div><Field label={changedItem.name + ' 단가 변동'}><input aria-label="재료 단가 변동률" type="range" min="0" max="40" step="5" value={percent} onChange={event => setPercent(Number(event.target.value))} /><span className={s.rangeValue}>+{percent}%</span></Field><Button onClick={() => setPercent(0)} icon="refresh">시뮬레이션 초기화</Button><p>판매가 {money(menu.grossPrice)}원 · VAT 10% 가정<br />시뮬레이션은 실제 단가·재고를 바꾸지 않습니다.</p></> : <div className={s.emptyState}><Icon name="shield" size={30} /><b>수량 전용 보기</b><span>원가 금액은 표시하지 않습니다.</span></div>}</section></div></Dialog>;
}

export default function CostInventoryPreview() {
  const [model, setModel] = useState(createDemoState); const [tab, setTab] = useState('stock'); const [stockFilter, setStockFilter] = useState('all');
  const [modal, setModal] = useState(null); const [canViewCost, setCanViewCost] = useState(true); const [toast, setToast] = useState(null);
  const [resetKey, setResetKey] = useState(0);
  const summary = summarizeStock(model.items); const pending = model.receipts.filter(row => row.status === 'pending').length;
  const notify = (text, error = false) => setToast({ text, error, id: Date.now() });
  useEffect(() => { if (!toast) return undefined; const id = window.setTimeout(() => setToast(null), 4500); return () => window.clearTimeout(id); }, [toast]);
  const commit = (command, message) => {
    try { const result = applyStockCommand(model, command); setModel(result.state); notify(result.duplicate ? '이미 반영된 요청입니다.' : message); return true; }
    catch (error) { notify(error.message, true); return false; }
  };
  const commitMany = commands => {
    try { let next = model; commands.forEach(command => { next = applyStockCommand(next, command).state; }); setModel(next); notify(commands.length + '개 품목의 실사 차이를 시안에 반영했습니다.'); return true; }
    catch (error) { notify(error.message, true); return false; }
  };
  const onReceipt = id => setModal({ type: 'receipt', id });
  const onItem = id => setModal({ type: 'item', id });
  const onWaste = id => setModal({ type: 'waste', id: typeof id === 'string' ? id : null });
  const navGroups = [
    ['매장 운영', [['home', '홈'], ['clock', '출퇴근'], ['calendar', '스케줄'], ['users', '직원 관리']]],
    ['정산·매출', [['wallet', '급여 관리'], ['chart', '매출 분석'], ['receipt', '지출·증빙'], ['boxes', '원가·재고']]],
  ];
  return <DialogFeedbackContext.Provider value={toast}><div className={s.app}>
    <aside className={s.sidebar}><a className={s.brand} href="#stock" onClick={() => setTab('stock')}><span><Icon name="clock" size={23} /></span>TimeFit</a><div className={s.workspace}><span className={s.workspaceMark}>B</span><div><b>버터빌라</b><small>강릉점 · 가상 매장</small></div><Icon name="down" size={15} /></div><nav aria-label="타임핏 메뉴">{navGroups.map(([title, links]) => <div className={s.navGroup} key={title}><span>{title}</span>{links.map(([icon, label]) => label === '원가·재고' ? <button className={s.navActive} key={label} onClick={() => setTab('stock')} aria-current="page"><Icon name={icon} /><b>{label}</b><i>NEW</i></button> : <div className={s.navContext} key={label}><Icon name={icon} /><span>{label}</span></div>)}</div>)}</nav><div className={s.sidebarBottom}><span><Icon name="settings" />운영 설정</span><div><Badge tone="blue">PRO</Badge><p>함께 만드는<br /><b>더 나은 매장 운영</b></p></div><small>TIMEFIT DESIGN · 2026</small></div></aside>
    <div className={s.mainColumn}>
      <div className={s.demoBanner}><span><Badge tone="blue">디자인 시안</Badge><b>가상 데이터</b><span>변경 내용은 현재 화면에서만 적용됩니다.</span></span><div><button onClick={() => setCanViewCost(value => !value)}><Icon name="shield" size={14} />{canViewCost ? '수량만 보기' : '금액 함께 보기'}</button><button onClick={() => { setModel(createDemoState()); setModal(null); setResetKey(value => value + 1); setStockFilter('all'); setTab('stock'); notify('시안 데이터를 처음 상태로 되돌렸습니다.'); }}><Icon name="refresh" size={14} />초기화</button></div></div>
      <div className={s.topbar}><div>정산·매출 <Icon name="chevron" size={13} /><b>원가·재고</b></div><div><span className={s.topDate}>2026년 12월 7일 · 시안 기준</span><button className={s.iconButton} aria-label="확인할 항목 열기" onClick={() => setTab('review')}><Icon name="bell" />{pending > 0 && <i className={s.bellDot} />}</button><span className={s.userAvatar}>관</span></div></div>
      <main className={s.content}>
        <div className={s.pageHeading}><div><span className={s.overline}>MY STORE OPERATIONS</span><h1>원가·재고<span className={s.headingAccent}>.</span></h1><p>재료가 들어오는 순간부터, 메뉴가 완성될 때까지.</p></div><div className={s.headingActions}><Button icon="trash" onClick={() => onWaste()}>폐기 등록</Button><Button primary icon="plus" onClick={() => setTab('receipts')}>입고 확인{pending > 0 && <span className={s.buttonCount}>{pending}</span>}</Button></div></div>
        <div className={s.tabs} role="tablist" aria-label="원가·재고 업무">{TABS.map(([id, label, icon]) => <button key={id} id={'cost-tab-' + id} role="tab" aria-selected={tab === id} aria-controls={'cost-panel-' + id} tabIndex={tab === id ? 0 : -1} className={tab === id ? s.tabActive : ''} onClick={() => setTab(id)} onKeyDown={event => { if (event.key === 'ArrowLeft' || event.key === 'ArrowRight') { event.preventDefault(); const index = TABS.findIndex(row => row[0] === id); const next = TABS[(index + (event.key === 'ArrowRight' ? 1 : -1) + TABS.length) % TABS.length][0]; setTab(next); document.getElementById('cost-tab-' + next)?.focus(); } }}><Icon name={icon} size={18} />{label}{id === 'receipts' && pending > 0 && <span>{pending}</span>}{id === 'review' && <i className={s.tabDot} />}</button>)}</div>
        <div key={resetKey}>
          <div role="tabpanel" id="cost-panel-stock" aria-labelledby="cost-tab-stock" hidden={tab !== 'stock'} className={s.tabPanel}><StockView model={model} canViewCost={canViewCost} onItem={onItem} onTab={setTab} onWaste={() => onWaste()} notify={notify} stockFilter={stockFilter} setStockFilter={setStockFilter} /></div>
          <div role="tabpanel" id="cost-panel-receipts" aria-labelledby="cost-tab-receipts" hidden={tab !== 'receipts'} className={s.tabPanel}><ReceiptsView model={model} canViewCost={canViewCost} onReceipt={onReceipt} onConnection={() => setModal({ type: 'connection' })} notify={notify} /></div>
          <div role="tabpanel" id="cost-panel-menus" aria-labelledby="cost-tab-menus" hidden={tab !== 'menus'} className={s.tabPanel}><MenusView model={model} canViewCost={canViewCost} onMenu={(id, channel) => setModal({ type: 'menu', id, channel })} /></div>
          <div role="tabpanel" id="cost-panel-production" aria-labelledby="cost-tab-production" hidden={tab !== 'production'} className={s.tabPanel}><ProductionView model={model} canViewCost={canViewCost} commit={commit} /></div>
          <div role="tabpanel" id="cost-panel-counts" aria-labelledby="cost-tab-counts" hidden={tab !== 'counts'} className={s.tabPanel}><CountsView model={model} commitMany={commitMany} notify={notify} /></div>
          <div role="tabpanel" id="cost-panel-review" aria-labelledby="cost-tab-review" hidden={tab !== 'review'} className={s.tabPanel}><ReviewView model={model} onReceipt={onReceipt} onTab={setTab} onItem={onItem} setStockFilter={setStockFilter} /></div>
        </div>
        <footer className={s.footer}><span><Icon name="shield" size={14} />실제 매입·POS·재고 DB에 연결되지 않은 시안입니다.</span><span>설계 R3 · 화면 내 반영 {model.version}회</span></footer>
      </main>
    </div>
    <nav className={s.mobileNav} aria-label="모바일 원가·재고 메뉴">{TABS.filter(([id]) => id !== 'review').map(([id, label, icon]) => <button key={id} className={tab === id ? s.mobileActive : ''} onClick={() => setTab(id)}><Icon name={icon} size={21} /><span>{label}</span></button>)}</nav>
    {modal?.type === 'item' && <ItemDetail key={modal.id} model={model} itemId={modal.id} canViewCost={canViewCost} onClose={() => setModal(null)} onWaste={onWaste} onCount={() => { setModal(null); setTab('counts'); }} />}
    {modal?.type === 'receipt' && <ReceiptDetail key={modal.id} model={model} receiptId={modal.id} canViewCost={canViewCost} onClose={() => setModal(null)} commit={commit} />}
    {modal?.type === 'waste' && <WasteDialog key={modal.id || 'waste'} model={model} defaultItemId={modal.id} onClose={() => setModal(null)} commit={commit} notify={notify} />}
    {modal?.type === 'menu' && <MenuDetail key={modal.id} model={model} menuId={modal.id} channel={modal.channel} canViewCost={canViewCost} onClose={() => setModal(null)} />}
    {modal?.type === 'connection' && <Dialog title="발주처 API 연동 범위" subtitle="현재 연결된 공급처는 없습니다." onClose={() => setModal(null)}><div className={s.connectionState}><span className={s.sourceIcon}><Icon name="link" size={30} /></span><Badge>연동 전</Badge><h3>구매자의 실제 매입내역을 연결합니다</h3><p>공급처의 구매자 조회 권한, 상품 규격, 출고/반품 내역을 확인한 뒤 연결합니다.</p></div><div className={s.connectionChecks}>{['구매자 계정의 사업장 조회 범위', '주문·출고·실제 수령 수량의 구분', '계약 단가·세금·할인·반품의 의미', '문서와 API의 동일 입고 중복 방지'].map(label => <div key={label}><Icon name="check" size={17} />{label}</div>)}</div><Button primary className={s.fullWidth} onClick={() => setModal(null)}>확인</Button></Dialog>}
    {toast && !(modal && toast.error) && <div key={toast.id} className={[s.toast, toast.error ? s.errorToast : ''].join(' ')} role={toast.error ? 'alert' : 'status'}><Icon name={toast.error ? 'alert' : 'check'} size={18} />{toast.text}<button aria-label="알림 닫기" onClick={() => setToast(null)}><Icon name="close" size={15} /></button></div>}
  </div></DialogFeedbackContext.Provider>;
}

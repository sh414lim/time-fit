import React, { useState } from 'react';
import { displayDecimal, filterWorkspaceStock, stockRowState } from './workspaceModel.js';
import styles from './CostInventoryWorkspace.module.css';

const time=value=>new Intl.DateTimeFormat('ko-KR',{timeZone:'Asia/Seoul',month:'numeric',day:'numeric',hour:'2-digit',minute:'2-digit'}).format(new Date(value));
const unit=base=>base==='ea'?'개':base;
const STATUS={ unknown:['기초 실사 필요','warning'],paused:['추적 중지','warning'],negative:['음수 · 기록 확인','negativeBadge'],out:['품절','warning'],low:['안전재고 미달','warning'],available:['장부 추정','badge'] };
const EMPTY={
  loading:['재고를 확인하고 있어요','허용된 위치의 장부 수량을 불러오는 중입니다.'],
  not_enabled:['재고 연결을 준비하고 있어요','재고 조회는 연결이 완료된 사업장에서 제공됩니다.'],
  no_organization:['사업장 연결을 확인해 주세요','타임핏 홈에서 사업장 연결을 확인한 뒤 다시 열어 주세요.'],
  signed_out:['다시 로그인해 주세요','로그인이 만료되었습니다. 타임핏 홈에서 로그인한 뒤 다시 확인해 주세요.'],
  forbidden:['조회 가능한 재고 위치를 확인해 주세요','사업장 관리자에게 재고 조회 권한과 담당 위치를 확인해 주세요.'],
  unavailable:['재고를 불러오지 못했어요','연결을 확인한 뒤 다시 조회해 주세요. 이전 수량은 현재 재고로 표시하지 않습니다.'],
  empty:['등록된 재고 항목이 없어요','조회가 허용된 위치에 등록된 항목이 없습니다. 사업장 관리자에게 확인해 주세요.'],
};
function Quantity({value,baseUnit}) { return <>{displayDecimal(value)}{value!==null && <small>{unit(baseUnit)}</small>}</>; }
function StockStatus({row}) {
  const [label,tone]=STATUS[stockRowState(row)];
  return <><span className={styles[tone]}>{label}</span>{row.qualityFlags.includes('HELD_QUANTITY')&&<small>보류 수량 포함</small>}{row.qualityFlags.includes('EXPIRED_QUANTITY')&&<small>사용기한 확인 필요</small>}</>;
}

export default function StockView({state,onRefresh}) {
  const [search,setSearch]=useState(''),[location,setLocation]=useState(''),[status,setStatus]=useState('all');
  if(state.kind!=='ready') {
    const [title,description]=EMPTY[state.kind]||EMPTY.unavailable;
    return <section className={styles.emptyState} aria-live="polite"><div className={styles.emptyIcon}>{state.kind==='loading'?'◌':'▦'}</div><span className={styles.eyebrow}>STOCK OVERVIEW</span><h2>{title}</h2><p>{description}</p>{['unavailable','forbidden','empty'].includes(state.kind)&&<button type="button" className={styles.primary} onClick={onRefresh}>다시 조회</button>}{state.kind==='signed_out'&&<a className={styles.primary} href="/">로그인하러 가기</a>}<div className={styles.stockSteps}><span>재료 등록</span><i>→</i><span>기초 실사</span><i>→</i><span>실제 입고 확인</span></div><small>실사하지 않은 수량은 0으로 간주하지 않습니다.</small></section>;
  }
  const {data}=state,locations=[...new Map(data.items.map(row=>[row.locationId,row.locationName]))];
  const counts={all:data.items.length,low:data.items.filter(row=>['out','low'].includes(stockRowState(row))).length,unknown:data.items.filter(row=>stockRowState(row)==='unknown').length,negative:data.items.filter(row=>stockRowState(row)==='negative').length};
  const filters=[['all','전체',counts.all],['low','부족·품절',counts.low],['unknown','미실사',counts.unknown],['negative','음수 확인',counts.negative]];
  const rows=filterWorkspaceStock(data.items,{search,locationId:location,status});
  const clear=()=>{setSearch('');setLocation('');setStatus('all');};
  return <>
    {data.items.some(row=>row.locationName.startsWith('[TEST]'))&&<p className={styles.footnote} role="note">[TEST] 위치의 수량은 기능 시험용 가상 재고입니다. 실제 입고·실사 수량과 구분해 주세요.</p>}
    <div className={styles.stockMetrics}>{[['all','조회 중인 재료',new Set(data.items.map(row=>row.itemId)).size,'개'],['low','부족·품절',counts.low,'항목'],['unknown','기초 실사 미확인',counts.unknown,'항목'],['negative','음수 장부 확인',counts.negative,'항목']].map(([key,label,count,suffix])=><button key={key} type="button" aria-pressed={status===key} className={key==='low'&&count?styles.metricWarning:undefined} onClick={()=>setStatus(key)}><span>{label}</span><strong>{count}<small>{suffix}</small></strong></button>)}</div>
    <section className={styles.panel}>
      <div className={styles.stockToolbar}><div><h2>위치별 재고</h2><p>{time(data.asOf)} 조회 · 허용된 전체 위치의 장부 기준</p></div><button type="button" className={styles.outline} onClick={onRefresh}>새로고침</button></div>
      <div className={styles.stockFilterPills} role="group" aria-label="재고 상태 필터">{filters.map(([key,label,count])=><button type="button" key={key} aria-pressed={status===key} onClick={()=>setStatus(key)}>{label}<span>{count}</span></button>)}</div>
      <div className={styles.stockFilters}><label><span className={styles.srOnly}>재료 검색</span><input placeholder="재료명 검색" value={search} onChange={e=>setSearch(e.target.value)}/></label><label><span className={styles.srOnly}>조회 위치</span><select value={location} onChange={e=>setLocation(e.target.value)}><option value="">허용된 전체 위치</option>{locations.map(([id,name])=><option key={id} value={id}>{name}</option>)}</select></label></div>
      <p className={styles.resultCount} role="status">검색·필터 결과 {rows.length}항목 / 전체 {data.items.length}항목</p>
      <div className={styles.tableScroll+' '+styles.desktopStockTable}><table className={styles.stockTable}><thead><tr><th>재료 / 위치</th><th>장부 수량</th><th>사용 가능 수량</th><th>안전재고</th><th>확인 상태</th></tr></thead><tbody>{rows.map(row=><tr key={row.itemId+row.locationId}><td><strong>{row.name}</strong><small>{row.locationName}</small></td><td className={stockRowState(row)==='negative'?styles.negative:''}><Quantity value={row.bookQuantity} baseUnit={row.baseUnit}/></td><td><Quantity value={row.usableQuantity} baseUnit={row.baseUnit}/></td><td><Quantity value={row.safetyQuantity} baseUnit={row.baseUnit}/></td><td><StockStatus row={row}/>{row.lastCountedAt&&<small>최근 실사 {time(row.lastCountedAt)}</small>}</td></tr>)}</tbody></table></div>
      <div className={styles.stockCardList} aria-label="재료별 재고 카드">{rows.map(row=><article className={styles.stockCard} key={row.itemId+row.locationId} aria-label={row.name+' 재고'}><div className={styles.stockCardHeader}><div><h3>{row.name}</h3><p>{row.locationName}</p></div><div className={styles.stockCardStatus}><StockStatus row={row}/></div></div><dl className={styles.stockQuantityGrid}><div><dt>장부 수량</dt><dd className={stockRowState(row)==='negative'?styles.negative:''}><Quantity value={row.bookQuantity} baseUnit={row.baseUnit}/></dd></div><div><dt>사용 가능 수량</dt><dd><Quantity value={row.usableQuantity} baseUnit={row.baseUnit}/></dd></div><div><dt>안전재고</dt><dd><Quantity value={row.safetyQuantity} baseUnit={row.baseUnit}/></dd></div><div><dt>최근 실사</dt><dd className={styles.stockCardTime}>{row.lastCountedAt?time(row.lastCountedAt):'미실사'}</dd></div></dl></article>)}</div>
      {!rows.length&&<div className={styles.noResults}><p>검색 조건에 맞는 재료가 없습니다.</p><button type="button" className={styles.outline} onClick={clear}>검색·필터 초기화</button></div>}
      <p className={styles.footnote}>미실사 항목은 0이나 부족으로 판단하지 않습니다. 기초 수량이 확인된 재료는 사용 가능량이 0이면 품절, 안전재고보다 적으면 부족으로 표시합니다. 보류·기한 경과 수량은 사용 가능량에서 제외됩니다.</p>
    </section>
    <section className={styles.sourceStatus}><h3>원천 반영 상태</h3>{data.sources.length?data.sources.map(source=><p key={source.source}><span>{source.source}</span><b>{({healthy:'정상',delayed:'반영 지연',gap:'누락 확인 필요',disabled:'연동 중지'})[source.status]}</b><span>미처리 {source.unresolvedCount}건</span></p>):<p>외부 자료의 반영 완료 상태가 아직 확인되지 않았습니다.</p>}</section>
  </>;
}

import React, { useEffect, useId, useRef, useState } from 'react';
import { filterAttendanceLedger } from './ledgerModel.js';

export function AttendanceLedger({ rows, date, dateControls, status, setStatus, statuses, onOpenEmployee, formatTime, dataError }) {
  const [query, setQuery] = useState('');
  const [team, setTeam] = useState('');
  const [selection, setSelection] = useState(null);
  const titleId = useId();
  const detailId = useId();
  const details = useRef(null);
  const scroll = useRef(null);
  const opener = useRef(null);
  const returnFocus = useRef(false);
  const listTitle = useRef(null);
  const teams = [...new Set(rows.map(({ employee }) => employee.team).filter(Boolean))].sort((a,b)=>a.localeCompare(b,'ko'));
  const filtered = filterAttendanceLedger(rows, { status, team, query });
  const selected = !dataError && selection?.date === date ? filtered.find(({ employee }) => employee.id === selection.id) : null;
  useEffect(() => {
    if (!selected) {
      if (returnFocus.current) {
        (opener.current?.isConnected ? opener.current : listTitle.current)?.focus({ preventScroll: true });
        if (scroll.current) {
          const { scroller, top } = scroll.current;
          scroller.scrollTop = top;
        }
      }
      returnFocus.current = false;
      if (selection) setSelection(null);
      return;
    }
    details.current?.focus({ preventScroll: true });
    if (scroll.current) details.current?.scrollIntoView({ block: 'start', behavior: 'instant' });
  }, [selected?.employee.id, date, selection]);
  const close = () => { returnFocus.current = true; setSelection(null); };
  const open = (event, id) => {
    opener.current = event.currentTarget;
    const scroller = document.scrollingElement;
    scroll.current = window.matchMedia('(max-width: 760px)').matches && scroller ? { scroller, top: scroller.scrollTop } : null;
    setSelection({ id, date });
  };
  const stamp = value => value ? formatTime(value) : '—';

  return <div className="tf-ledger" data-detail-open={Boolean(selected)}>
    <div className="tf-ledger-filters">
      {dateControls}
      <label>직원 검색<input type="search" placeholder="이름으로 검색" value={query} onChange={event=>setQuery(event.target.value)} /></label>
      <label>소속<select value={team} onChange={event=>setTeam(event.target.value)}><option value="">전체 소속</option>{teams.map(name=><option key={name}>{name}</option>)}</select></label>
      <label>상태<select value={status} onChange={event=>setStatus(event.target.value)}>{statuses.map(name=><option key={name}>{name}</option>)}</select></label>
    </div>
    <div className="tf-ledger-split">
      <section className="tf-ledger-list" aria-labelledby={titleId}>
        <div className="tf-ledger-section-title"><h2 id={titleId} tabIndex={-1} ref={listTitle}>출퇴근 원장</h2><span role="status">{dataError ? '갱신 필요' : `${filtered.length}건`}</span></div>
        {dataError ? <p role="alert" className="tf-ledger-empty">최신 출퇴근 기록을 확인할 수 없습니다. 새로고침 후 다시 확인해 주세요.</p> : filtered.length ? <table className="tf-ledger-table">
          <thead><tr><th scope="col">직원</th><th scope="col" className="tf-ledger-wide">예정 근무</th><th scope="col" className="tf-ledger-wide">출근</th><th scope="col" className="tf-ledger-wide">퇴근</th><th scope="col">상태</th></tr></thead>
          <tbody>{filtered.map(({ employee, attendance, planned, status: label }) => <tr key={employee.id} data-selected={selected?.employee.id===employee.id}>
            <th scope="row"><button className="tf-ledger-open" type="button" aria-label={`${employee.name} · ${employee.team} 기록 상세`} aria-expanded={selected?.employee.id===employee.id} onClick={event=>open(event,employee.id)}>{employee.name}<small>{employee.team} · {employee.role}</small></button><span className="tf-ledger-mobile-time">{stamp(attendance?.checked_in_at)} 출근 · {stamp(attendance?.checked_out_at)} 퇴근</span></th>
            <td className="tf-ledger-wide">{planned}</td><td className="tf-ledger-wide">{stamp(attendance?.checked_in_at)}</td><td className="tf-ledger-wide">{stamp(attendance?.checked_out_at)}</td><td><span className="tf-ledger-badge" data-status={label}>{label}</span></td>
          </tr>)}</tbody>
        </table> : <p className="tf-ledger-empty">조건에 해당하는 직원이 없습니다.</p>}
      </section>
      {selected && <section className="tf-ledger-detail" aria-labelledby={detailId}>
        <div className="tf-ledger-section-title"><div><p>기록 상세 · {date}</p><h2 id={detailId} ref={details} tabIndex={-1}>{selected.employee.name}</h2><p>{selected.employee.team} · {selected.employee.role}</p></div><button type="button" className="outline" onClick={close}>목록으로</button></div>
        <dl className="tf-ledger-facts">
          <div><dt>예정 근무</dt><dd>{selected.planned}</dd></div><div><dt>상태</dt><dd>{selected.status}</dd></div>
          <div><dt>실제 출근</dt><dd>{stamp(selected.attendance?.checked_in_at)}</dd></div><div><dt>실제 퇴근</dt><dd>{stamp(selected.attendance?.checked_out_at)}</dd></div>
          <div><dt>지각</dt><dd>{selected.lateMinutes ? `${selected.lateMinutes}분` : '—'}</dd></div><div><dt>실제 근무</dt><dd>{selected.worked}</dd></div>
        </dl>
        <div className="tf-ledger-detail-actions"><button type="button" className="outline" onClick={()=>onOpenEmployee(selected.employee)}>기존 직원 상세 보기</button></div>
      </section>}
    </div>
  </div>;
}

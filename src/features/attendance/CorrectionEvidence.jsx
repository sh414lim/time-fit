import React,{useEffect,useState} from 'react';
import { getAuthContext, loadPayrollWorkspace, loadWorkforce } from '../../lib/supabase';
import { reviewPresentation } from './reviewEvidence';

async function checkedOwner(organizationId) {
  const context = await getAuthContext();
  if (!context.session || !context.isOrganizationOwner || context.membership?.organization_id !== organizationId) {
    throw new Error('현재 사업장의 급여 산출 근거를 볼 수 없습니다.');
  }
}
export function CorrectionEvidence({refKey, saved, onBack}) {
  const [state,setState] = useState({loading:true});
  useEffect(() => {
    let active = true;
    setState({loading:true});
    const run = async () => {
      await checkedOwner(refKey.organizationId);
      const [workforce, payroll] = await Promise.all([
        loadWorkforce(refKey.organizationId),
        loadPayrollWorkspace(refKey.organizationId, refKey.workDate.slice(0,7)),
      ]);
      await checkedOwner(refKey.organizationId);
      const latest = workforce.attendance.find(row => row.id === refKey.attendanceId);
      if (!Number.isFinite(Date.parse(saved.updated_at)) || Date.parse(latest?.updated_at) !== Date.parse(saved.updated_at)) throw new Error('저장 이후 기록이 변경됐거나 조회할 수 없어요. 목록을 새로고침해 주세요.');
      const evidence = reviewPresentation({ref:refKey,record:latest,staff:workforce.staff.find(s=>s.id===refKey.staffId),
        contracts:payroll.contracts,payrollDraft:payroll.draft,policy:workforce.settings,schedules:workforce.schedules});
      if (!evidence) throw new Error('같은 기록의 근거를 확인할 수 없어요. 다른 기록을 대신 표시하지 않습니다.');
      if (active) setState({evidence});
    };
    run().catch(err=>{if(active)setState({error:err.message||'급여 근거를 불러오지 못했어요.'})});
    return ()=>{active=false};
  },[refKey,saved]);
  const e=state.evidence;
  const won=n=>n===null?'표시 보류':n.toLocaleString('ko-KR')+'원';
  const min=n=>n===undefined?'계산 보류':Math.round(n)+'분';
  return <section className="ops-correction renewal-correction" aria-label="일별 급여 산출 근거">
    <button className="ops-back" onClick={onBack}>← 확인 목록</button>
    <h2>일별 산출 근거 · {refKey.workDate}</h2>
    {state.loading && <p role="status">같은 기록의 최신 상태를 확인하고 있어요.</p>}
    {state.error && <p role="alert" className="ops-error">{state.error}</p>}
    {e && <><dl className="renewal-evidence">
      <div><dt>유급 시간 기준 분</dt><dd>{min(e.minutes?.payableMinutes)}</dd></div>
      <div><dt>차감 휴게</dt><dd>{min(e.minutes?.breakMinutes)}</dd></div>
      <div><dt>근무일 적용 시급</dt><dd>{won(e.hourlyRate)}{e.effectiveFrom && ' · '+e.effectiveFrom+' 계약'}</dd></div>
      <div><dt>이 기록의 일급 참고액</dt><dd>{won(e.estimatedWon)}</dd></div>
    </dl>{e.estimatedWon===null && <p className="ops-note">정책, 퇴근 기록 또는 단일 유효 시급 계약을 확인할 수 없으면 참고액을 표시하지 않습니다.</p>}
    <p className="ops-note">{e.reviewPending?'저장된 월급여 초안은 이 정정 이전 버전입니다. 재검토가 필요합니다.':'이 화면은 일별 참고용입니다.'} 월급여 초안·확정본은 변경되지 않습니다.</p></>}
  </section>;
}

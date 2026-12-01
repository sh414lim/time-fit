import { day, ensure, hasText } from './domain.js';
import { reconcileAttendance } from './attendance.js';
import { calculateEmployee } from './calculation.js';
import { financeRest } from '../api/_finance-server.js';

const uuid=/^[a-f0-9]{8}(-[a-f0-9]{4}){3}-[a-f0-9]{12}$/i;
const canonicalTime=s=>{
  const d=new Date(s);
  ensure(s&&Number.isFinite(+d),'ATTENDANCE_MISSING');
  return d.toISOString();
};

// Pipeline reads source timestamps only from the persisted attendance. A human-reviewed
// classification packet must cover exactly the same source IDs and revisions.
export async function calculateFromTimeFit({organizationId,periodStart,periodEnd,employee,reviewedAttendance,
  contracts,policies,weekly,deductions,review,legacyComparison=null},{rest=financeRest}={}) {
  ensure(uuid.test(organizationId)&&uuid.test(employee?.id),'INVALID_SCOPE');
  day(periodStart);day(periodEnd);
  const duration=(Date.parse(periodEnd)-Date.parse(periodStart))/86400000+1;
  ensure(duration>0&&duration<=31,'INVALID_PERIOD');
  const id=employee.id, org='organization_id=eq.'+organizationId;
  const staff=await rest('timefit_user_staff?'+org+'&id=eq.'+id+'&select=id&limit=2');
  ensure(Array.isArray(staff)&&staff.length===1&&staff[0].id===id,'STAFF_NOT_FOUND');
  const query='timefit_user_attendance_records?'+org+'&staff_id=eq.'+id+
    '&work_date=gte.'+periodStart+'&work_date=lte.'+periodEnd+
    '&select=id,organization_id,staff_id,work_date,checked_in_at,checked_out_at,updated_at&order=work_date.asc,id.asc&limit=102';
  const raw=await rest(query);
  ensure(Array.isArray(raw)&&raw.length<102,'ATTENDANCE_REVIEW_REQUIRED');
  ensure(Array.isArray(reviewedAttendance)&&reviewedAttendance.length===raw.length,'ATTENDANCE_REVIEW_REQUIRED');
  const evidence=new Map(reviewedAttendance.map(r=>[r.id,r]));
  ensure(evidence.size===raw.length,'ATTENDANCE_REVIEW_REQUIRED');
  const records=raw.map(r=>{
    const attest=evidence.get(r.id);
    ensure(attest&&hasText(r.updated_at)&&attest.sourceVersion===r.updated_at,'STALE_ATTENDANCE_REVIEW');
    return {...attest,id:r.id,staffId:r.staff_id,organizationId:r.organization_id,workDate:r.work_date,
      from:canonicalTime(r.checked_in_at),to:canonicalTime(r.checked_out_at),sourceVersion:r.updated_at};
  });
  const attendance=reconcileAttendance(records,{organizationId,staffId:id,periodStart,periodEnd,legacyComparison});
  return calculateEmployee({organizationId,employee,attendance,contracts,policies,weekly,deductions,review,periodStart,periodEnd});
}

// For the trusted worker only: load reviewed packets from its authorized source,
// not from an untrusted HTTP client's calculation payload.
export async function stageTimeFitPayroll(input,{rest=financeRest}={}) {
  const {organizationId,runId=null,actorId,expectedVersion=0,periodStart,periodEnd,scheduledPayDate,employeeInputs}=input;
  ensure(uuid.test(actorId)&&uuid.test(organizationId)&&(!runId||uuid.test(runId)),'INVALID_SCOPE');
  ensure(Number.isSafeInteger(expectedVersion)&&expectedVersion>=0&&expectedVersion<=2147483647,'INVALID_VERSION');
  const first=day(periodStart), last=day(periodEnd), payDay=day(scheduledPayDate);
  ensure(first<=last&&last<=payDay,'INVALID_PERIOD');
  ensure(Array.isArray(employeeInputs)&&employeeInputs.length>0&&employeeInputs.length<=250,'INVALID_PAYLOAD');
  const policyRows=await rest('rpc/timefit_payroll_v1_manage_policy',{method:'POST',
    body:JSON.stringify({p_org:organizationId,p_actor:actorId})});
  ensure(Array.isArray(policyRows),'POLICY_MISSING');
  const policies=policyRows.map(v=>({...v,approvedRules:true,rounding:v.rules?.rounding,
    multipliers:v.rules?.multipliers,baseCoverage:v.rules?.baseCoverage}));
  const snapshots=[];
  for(const reviewed of employeeInputs) snapshots.push(await calculateFromTimeFit({...reviewed,organizationId,periodStart,periodEnd,policies},{rest}));
  return rest('rpc/timefit_payroll_v1_stage',{method:'POST',body:JSON.stringify({
    p_org:organizationId,p_run:runId,p_actor:actorId,p_version:expectedVersion,p_start:first,p_end:last,p_pay_day:payDay,p_payload:snapshots
  })});
}

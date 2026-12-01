import { day, ensure, hasText, int, sum, validateVersions, versionOn } from './domain.js';

const decimal = (s, code) => {
  const match=/^(\d{1,12})(?:\.(\d{1,4}))?$/.exec(String(s));
  ensure(match,code);
  const digits=match[2]??'';
  return [BigInt(match[1]+digits),10n**BigInt(digits.length)];
};
function earned(minutes, rate, multiplier, rounding) {
  const [r,ru]=decimal(rate,'INVALID_RATE'), [m,mu]=decimal(multiplier,'INVALID_MULTIPLIER');
  ensure(r>0n && m>0n,'INVALID_RATE');
  const d=ru*mu*60n, n=BigInt(int(minutes))*r*m;
  ensure(['HALF_UP','FLOOR','CEIL'].includes(rounding),'ROUNDING_REVIEW_REQUIRED');
  const units = rounding==='CEIL' ? (n+d-1n)/d : rounding==='HALF_UP' ? (n*2n+d)/(2n*d) : n/d;
  return int(Number(units),'AMOUNT_OVERFLOW');
}
const labels={BASE:'기본급',OT:'연장근로수당',NIGHT:'야간근로수당',HOLIDAY:'휴일근로수당',WEEKLY:'주휴수당'};
export function calculateEmployee({organizationId,employee,attendance,contracts,policies,weekly,otherEarnings=[],deductions,review,periodStart,periodEnd}) {
  ensure(employee?.organizationId===organizationId && hasText(employee.id) && hasText(employee.name) &&
    (hasText(employee.employeeNo) || hasText(employee.birthDate)), 'EMPLOYEE_REQUIRED');
  day(periodStart); day(periodEnd);
  ensure(periodStart <= periodEnd,'INVALID_PERIOD');
  ensure(review?.attendanceComplete===true && review?.deductionsComplete===true && hasText(review.evidenceRef),'REVIEW_REQUIRED');
  for(const list of [contracts,policies]) {
    ensure(Array.isArray(list),'VERSION_MISSING');
    validateVersions(list);
    ensure(list.every(v=>v.organizationId===organizationId),'SCOPE_MISMATCH');
  }
  ensure(contracts.every(c=>c.staffId===employee.id),'SCOPE_MISMATCH');
  const first=versionOn(contracts,periodStart,'CONTRACT_MISSING');
  const last=versionOn(contracts,periodEnd,'CONTRACT_MISSING');
  const wageType=first.wageType;
  ensure(['HOURLY','MONTHLY'].includes(wageType),'UNSUPPORTED_WAGE_TYPE');
  // Resolve every Seoul calendar day to detect coverage gaps, even on non-working days.
  const dateCursor=new Date(periodStart+'T00:00:00Z');
  while(dateCursor.toISOString().slice(0,10)<=periodEnd) {
    const key=dateCursor.toISOString().slice(0,10);
    ensure(versionOn(contracts,key,'CONTRACT_MISSING').wageType===wageType,'WAGE_TYPE_CHANGE_REVIEW');
    versionOn(policies,key,'POLICY_MISSING');
    dateCursor.setUTCDate(dateCursor.getUTCDate()+1);
  }
  const groups=new Map(), fixed=[];
  if (wageType==='MONTHLY') {
    ensure(first.id===last.id && periodStart.endsWith('-01') && periodStart.slice(0,7)===periodEnd.slice(0,7)
       && dateCursor.getUTCDate()===1, 'MONTHLY_PRORATION_REVIEW_REQUIRED');
    const amount=int(first.monthlyBase,'INVALID_AMOUNT');
    ensure(amount>0,'INVALID_AMOUNT');
    fixed.push({code:'BASE',label:labels.BASE,amount,formulaText:'계약 월정액'+(first.weeklyIncluded?' (주휴 포함)':''),sourceRefs:[first.id]});
  }
  const add=(code,quantityMinutes,on,sourceRef)=>{
    if(!int(quantityMinutes)) return;
    const c=versionOn(contracts,on,'CONTRACT_MISSING'), p=versionOn(policies,on,'POLICY_MISSING');
    ensure(p.approvedRules===true,'PAYMENT_RULE_REVIEW_REQUIRED');
    let multiplier='1';
    if (!['BASE','WEEKLY'].includes(code)) {
      multiplier=p.multipliers?.[code];
      ensure(typeof multiplier==='string','PREMIUM_REVIEW_REQUIRED');
      // Approved premium rules must say whether the ordinary wage was already paid.
      const coverage = p.baseCoverage?.[code];
      ensure(coverage==='INCLUDED'||coverage==='EXCLUDED','PREMIUM_REVIEW_REQUIRED');
      if (code==='OT' && wageType==='HOURLY') ensure(coverage==='EXCLUDED','BASE_OVERLAP_REVIEW_REQUIRED');
    }
    const rate = ['BASE','WEEKLY'].includes(code)&&wageType==='HOURLY' ? c.hourlyRate : c.ordinaryHourlyRate;
    const key=JSON.stringify([code,c.id,p.id]);
    const g=groups.get(key) ?? {code,label:labels[code],quantityMinutes:0,rate:String(rate),multiplier,rounding:p.rounding,sourceRefs:[c.id,p.id]};
    g.quantityMinutes=sum([g.quantityMinutes,quantityMinutes]);
    g.sourceRefs.push(sourceRef);
    groups.set(key,g);
  };
  ensure(Array.isArray(attendance?.lines), 'ATTENDANCE_MISSING');
  for(const row of attendance.lines) {
    if(wageType==='HOURLY') add('BASE',row.regularMinutes,row.workDate,row.attendanceId);
    add('OT',row.overtimeMinutes,row.workDate,row.attendanceId);
    add('NIGHT',row.nightMinutes,row.workDate,row.attendanceId);
    add('HOLIDAY',row.holidayMinutes,row.workDate,row.attendanceId);
  }
  ensure(weekly?.reviewed===true && hasText(weekly.evidenceRef) && Array.isArray(weekly.lines),'WEEKLY_REVIEW_REQUIRED');
  const weekRefs=new Set();
  for (const w of weekly.lines) {
    ensure(day(w.earnedOn)>=periodStart && w.earnedOn<=periodEnd && hasText(w.evidenceRef) && hasText(w.weekId) &&
      !weekRefs.has(w.weekId),'WEEKLY_REVIEW_REQUIRED');
    weekRefs.add(w.weekId);
    const contract=versionOn(contracts,w.earnedOn,'CONTRACT_MISSING');
    ensure(!contract.weeklyIncluded || w.minutes===0,'WEEKLY_ALREADY_INCLUDED');
    add('WEEKLY',w.minutes,w.earnedOn,w.evidenceRef);
  }
  const earnings=[...fixed,...[...groups.values()].map(({rounding,...r})=>({...r,
    amount:earned(r.quantityMinutes,r.rate,r.multiplier,rounding),
    formulaText:`${r.quantityMinutes}분 ÷ 60 × ${r.rate}원 × ${r.multiplier}`
  })),...otherEarnings.map(x=>{
    ensure(hasText(x.code)&&!Object.hasOwn(labels,x.code)&&hasText(x.label)&&hasText(x.formulaText)&&hasText(x.sourceRef)&&x.verified===true,'EARNING_UNVERIFIED');
    return {code:x.code,label:x.label,amount:int(x.amount),formulaText:x.formulaText,sourceRefs:[x.sourceRef]};
  })];
  ensure(Array.isArray(deductions),'DEDUCTION_UNVERIFIED');
  const deductionCodes=new Set();
  const verifiedDeductions=deductions.map(x=>{
    ensure(hasText(x?.code)&&!deductionCodes.has(x.code)&&hasText(x.label)&&hasText(x.legalBasis)&&hasText(x.sourceRef)&&hasText(x.verifiedBy),'DEDUCTION_UNVERIFIED');
    deductionCodes.add(x.code);
    return {code:x.code,label:x.label,amount:int(x.amount),legalBasis:x.legalBasis,sourceRef:x.sourceRef,verifiedBy:x.verifiedBy};
  });
  const gross=sum(earnings.map(x=>x.amount)), deduction=sum(verifiedDeductions.map(x=>x.amount));
  ensure(gross>=deduction,'NEGATIVE_NET_PAY');
  const identity={id:employee.id,name:employee.name,employeeNo:employee.employeeNo??null,birthDate:employee.birthDate??null,
    hireDate:employee.hireDate??null,department:employee.department??null,job:employee.job??null};
  return {organizationId,employee:identity,wageType,currency:'KRW',periodStart,periodEnd,
    attendance:{...attendance,weeklyPaidMinutes:sum(weekly.lines.map(w=>w.minutes))},
    earnings,deductions:verifiedDeductions,gross,deduction,net:gross-deduction,
    weeklyIncluded: first.weeklyIncluded===true, reviewEvidence:review.evidenceRef,weeklyEvidence:weekly.evidenceRef,
    versions:{contracts:contracts.map(v=>v.id),policies:policies.map(v=>v.id)}};
}

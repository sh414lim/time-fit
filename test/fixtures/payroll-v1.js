import {reconcileAttendance} from '../../server/payroll/attendance.js';
import {calculateEmployee} from '../../server/payroll/calculation.js';
export function goldenPayroll(state='FINALIZED') {
  const organizationId='company-example', periodStart='2026-11-01',periodEnd='2026-11-30';
  const period={organizationId,periodStart,periodEnd};
  const review={attendanceComplete:true,deductionsComplete:true,evidenceRef:'synthetic-only'};
  const v={organizationId,effectiveFrom:periodStart,approved:true};
  const policies=[{...v,id:'policy-1',approvedRules:true,rounding:'HALF_UP',multipliers:{OT:'1.5'},baseCoverage:{OT:'EXCLUDED'}}];
  const names=['김직원','이직원','박직원'];
  const days=Array.from({length:26},(_,i)=>new Date(Date.UTC(2026,10,i+2))).filter(d=>d.getUTCDay()>0&&d.getUTCDay()<6).map(d=>d.toISOString().slice(0,10));
  const employees=names.map((name,i)=>{
    const staffId='synthetic-'+(i+1),employeeNo='TF-00'+(i+1),wageType=i===2?'MONTHLY':'HOURLY';
    const row=(date,index)=>{
      const overtime=i===0&&index<8?60:0, regular=i===1?360:480, start=9,end=start+1+(regular+overtime)/60;
      return {id:staffId+'-'+date,organizationId,staffId,sourceVersion:'fixture-1',workDate:date,
        from:date+'T09:00:00+09:00',to:date+'T'+end+':00:00+09:00',
        unpaidBreaks:[{from:date+'T12:00:00+09:00',to:date+'T13:00:00+09:00'}],
        approved:true,regularMinutes:regular,overtimeMinutes:overtime,nightMinutes:0,holidayMinutes:0,classificationEvidence:'fixture-review'};
    };
    const attendance=reconcileAttendance(days.map(row),{...period,staffId});
    const employee={id:staffId,name,employeeNo,organizationId,hireDate:'2025-03-01',job:'매장 운영',department:'운영팀'};
    const contracts=[{...v,id:staffId+'-contract',staffId,wageType,hourlyRate:[12500,14000,null][i],ordinaryHourlyRate:[12500,14000,null][i],monthlyBase:i===2?3000000:null,weeklyIncluded:i===2}];
    const weekly={reviewed:true,evidenceRef:'fixture-weekly-evidence',lines:i===2?[]:days.filter((_,j)=>j%5===4).map((d,j)=>({earnedOn:d,minutes:i===0?480:360,evidenceRef:'fixture-'+d,weekId:'week-'+j}))};
    const deductions=[{code:'D1',label:'확인 공제',amount:[267000,205000,320000][i],legalBasis:'테스트 예시',sourceRef:'테스트 증빙',verifiedBy:'fixture-reviewer'}];
    return calculateEmployee({...period,employee,contracts,policies,attendance,weekly,review,deductions});
  });
  return {...period,id:'demo-2026-11',state,siteName:'데모 사업장',siteCode:'DEMO',issuerName:'데모 주식회사',revision:1,
    createdOn:'2026-12-01',scheduledPayDate:'2026-12-10',actualPayDate:'2026-12-10',employees};
}

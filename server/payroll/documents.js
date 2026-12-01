import { day, ensure, hasText, int, sum } from './domain.js';
export function documentData(run,{preview=false}={}) {
  ensure(run && hasText(run.id)&&hasText(run.organizationId)&&hasText(run.siteName)&&hasText(run.issuerName)
    && Array.isArray(run.employees)&&run.employees.length>0,'INVALID_DOCUMENT_SOURCE');
  day(run.periodStart); day(run.periodEnd); day(run.scheduledPayDate);
  ensure(run.periodStart<=run.periodEnd&&run.periodEnd<=run.scheduledPayDate,'INVALID_PERIOD');
  ensure(int(run.revision)>0,'INVALID_REVISION');
  if(!preview) ensure(run.state==='FINALIZED','RUN_NOT_FINALIZED');
  const ids=new Set();
  for(const s of run.employees){
    ensure(s.organizationId===run.organizationId&&s.periodStart===run.periodStart&&s.periodEnd===run.periodEnd,'SCOPE_MISMATCH');
    ensure(hasText(s.employee?.id)&&hasText(s.employee.name)&&(hasText(s.employee.employeeNo)||hasText(s.employee.birthDate))&&!ids.has(s.employee.id),'EMPLOYEE_REQUIRED');
    ids.add(s.employee.id);
    ensure(['HOURLY','MONTHLY'].includes(s.wageType)&&Array.isArray(s.attendance?.lines),'INVALID_DOCUMENT_SOURCE');
    ensure(sum(s.earnings.map(x=>x.amount))===s.gross&&sum(s.deductions.map(x=>x.amount))===s.deduction&&s.net===s.gross-s.deduction&&s.net>=0,'AMOUNT_MISMATCH');
    ensure(s.earnings.every(x=>hasText(x.code)&&hasText(x.label)&&hasText(x.formulaText))&&s.deductions.every(x=>hasText(x.code)&&hasText(x.label)),'INVALID_DOCUMENT_SOURCE');
  }
  return run;
}
export const wageLabel = type => type==='HOURLY'?'시급제':'월급제';
export const filePart = value => String(value||'').replace(/[^0-9A-Za-z가-힣_-]/g,'_').slice(0,60) || 'TimeFit';

// SQL sources explicitly provide null until trusted payment evidence is recorded.
export function paymentDate(run,employee) {
  const value=Object.hasOwn(employee,'actualPayDate')?employee.actualPayDate:run.actualPayDate;
  if(value==null) return null;
  ensure(day(value)>=run.periodEnd,'INVALID_PAY_DATE');
  return value;
}

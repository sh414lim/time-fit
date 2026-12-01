import {test} from 'node:test';
import assert from 'node:assert/strict';
import {calculateEmployee} from '../server/payroll/calculation.js';
const organizationId='demo';
const dates={periodStart:'2026-11-01',periodEnd:'2026-11-30'};
const version={organizationId,effectiveFrom:'2026-11-01',approved:true};
const policy={...version,id:'rules',approvedRules:true,rounding:'HALF_UP',multipliers:{OT:'1.5'},baseCoverage:{OT:'EXCLUDED'}};
const employee={organizationId,id:'staff1',name:'김직원',employeeNo:'TF-001'};
const line={workDate:'2026-11-10',attendanceId:'source',regularMinutes:9600,overtimeMinutes:480,nightMinutes:0,holidayMinutes:0};
const deduction=amount=>({code:'D1',label:'확인 공제',amount,legalBasis:'fixture',sourceRef:'receipt',verifiedBy:'reviewer'});
const contract={...version,id:'contract',staffId:employee.id,wageType:'HOURLY',hourlyRate:12500,ordinaryHourlyRate:12500};
const params={...dates,organizationId,employee,contracts:[contract],policies:[policy],attendance:{lines:[line]},
 weekly:{reviewed:true,evidenceRef:'approval',lines:[{weekId:'nov',earnedOn:'2026-11-14',evidenceRef:'approved',minutes:1920}]},
 review:{attendanceComplete:true,deductionsComplete:true,evidenceRef:'review'}, deductions:[deduction(267000)]};
test('sample hourly calculation, verified deductions and ordinary pay are reconciled',()=>{
 const out=calculateEmployee(params);
 assert.deepEqual([out.gross,out.deduction,out.net],[2550000,267000,2283000]);
 assert.throws(()=>calculateEmployee({...params,deductions:[{...deduction(1),verifiedBy:null}]}),/DEDUCTION_UNVERIFIED/);
 assert.throws(()=>calculateEmployee({...params,deductions:[deduction(3000000)]}),/NEGATIVE_NET_PAY/);
 assert.throws(()=>calculateEmployee({...params,policies:[{...policy,baseCoverage:{OT:'INCLUDED'}}]}),/BASE_OVERLAP/);
});
test('monthly pay cannot include weekly pay twice',()=>{
 const c={...contract,wageType:'MONTHLY',monthlyBase:3000000,weeklyIncluded:true};
 const q={...params,contracts:[c],attendance:{lines:[{...line,overtimeMinutes:0}]},deductions:[deduction(320000)]};
 assert.throws(()=>calculateEmployee(q),/WEEKLY_ALREADY_INCLUDED/);
 assert.equal(calculateEmployee({...q,weekly:{...params.weekly,lines:[]}}).net,2680000);
});
test('exact decimals with reviewed midmonth rate change and explicit rounding',()=>{
 const out=calculateEmployee({...params,contracts:[{...contract,hourlyRate:'12500.50',effectiveTo:'2026-11-14'},
 { ...contract,id:'later',hourlyRate:'15000.50',effectiveFrom:'2026-11-15'}],
 attendance:{lines:[{...line,regularMinutes:60,overtimeMinutes:0},{...line,workDate:'2026-11-18',attendanceId:'next',regularMinutes:60,overtimeMinutes:0}]},
 weekly:{...params.weekly,lines:[]},deductions:[]});
 assert.equal(out.net,27502);
});

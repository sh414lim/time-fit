import {test} from 'node:test';
import assert from 'node:assert/strict';
import ExcelJS from 'exceljs';
import {payrollWorkbook} from '../server/payroll/xlsx.js';
import {payslipTemplate} from '../server/payroll/payslip.js';
import {goldenPayroll} from './fixtures/payroll-v1.js';
test('60 attendance records, both payslips and all six XLSX sheets agree',async()=>{
  const run=goldenPayroll(), book=new ExcelJS.Workbook();
  await book.xlsx.load((await payrollWorkbook(run)).bytes);
  assert.deepEqual(book.worksheets.map(s=>s.name),['급여요약','급여대장','근태상세','수당산출','공제상세','정산검증']);
  assert.equal(book.getWorksheet('근태상세').rowCount,63);
  const sheet=book.getWorksheet('급여요약');
  assert.deepEqual(['D7','E7','F7','G7'].map(a=>sheet.getCell(a).value),[26880,7566000,792000,6774000]);
  const result=run.employees.map((r,i)=>{
    const html=payslipTemplate(run,r.employee.id,{documentId:'TEST'+i}).html;
    return [sheet.getCell('G'+(i+4)).value,html.includes(new Intl.NumberFormat('ko-KR').format(r.net)+'원')];
  });
  assert.deepEqual(result,[[2283000,true],[1811000,true],[2680000,true]]);
});
test('unsafe text never acts as formula/markup and official documents require a finalized source and paid date',async()=>{
  const run=goldenPayroll();
  run.employees[0].employee.name='=1+1<img src=x>';
  const book=new ExcelJS.Workbook(); await book.xlsx.load((await payrollWorkbook(run)).bytes);
  assert.equal(book.getWorksheet('급여요약').getCell('B4').type,ExcelJS.ValueType.String);
  assert.equal(book.getWorksheet('급여요약').getCell('B4').value,'=1+1<img src=x>');
  const id=run.employees[0].employee.id;
  assert.doesNotMatch(payslipTemplate(run,id,{documentId:'ONE'}).html,/<img src=x>/);
  assert.throws(()=>payslipTemplate({...run,actualPayDate:null},id,{documentId:'ONE'}),/ACTUAL_PAY_DATE_REQUIRED/);
  const draft={...run,state:'DRAFT'};
  assert.match(payslipTemplate(draft,id,{preview:true}).html,/실제 발급 금지/);
  assert.throws(()=>payslipTemplate(draft,id,{documentId:'ONE'}),/RUN_NOT_FINALIZED/);
  await assert.rejects(payrollWorkbook(draft),/RUN_NOT_FINALIZED/);
  run.employees[0].net+=1;
  await assert.rejects(payrollWorkbook(run),/AMOUNT_MISMATCH/);
});

test('finalized Excel and payslip print template agree on a variable line and actual payment date',async()=>{
  const run=goldenPayroll();
  run.actualPayDate='2026-12-11'; // Unlike the scheduled date, tests both output paths' field choice.
  const s=run.employees[0];
  const book=new ExcelJS.Workbook();
  await book.xlsx.load((await payrollWorkbook(run)).bytes);
  const lines=book.getWorksheet('수당산출');
  const ot=lines.getRows(4,lines.rowCount-3).find(row=>row.getCell(1).value==='TF-001'&&row.getCell(2).value==='OT');
  const values=[3,4,5,6,7,8].map(n=>ot.getCell(n).value);
  assert.deepEqual(values,['연장근로수당',480,'12500','1.5',150000,'480분 ÷ 60 × 12500원 × 1.5']);
  const register=book.getWorksheet('급여대장');
  assert.equal(register.getCell('G3').value,'지급일');
  assert.equal(register.getCell('G4').value.toISOString().slice(0,10),'2026-12-11');
  const deduction=book.getWorksheet('공제상세');
  assert.deepEqual([1,3,4].map(n=>deduction.getRow(4).getCell(n).value),['TF-001','확인 공제',267000]);
  const {html}=payslipTemplate(run,s.employee.id,{documentId:'FIXTURE-1'});
  assert.match(html,/<label>지급일<\/label>2026-12-11/);
  assert.match(html,/<tr><td>연장근로수당<\/td><td>480분 ÷ 60 × 12500원 × 1\.5<\/td><td>150,000원<\/td><\/tr>/);
  assert.match(html,/<tr><td>확인 공제<\/td><td>267,000원<\/td><\/tr>/);
  assert.match(html,/문서 ID: FIXTURE-1 \/ v1/);
});

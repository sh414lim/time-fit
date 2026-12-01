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

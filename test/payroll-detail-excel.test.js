import test from 'node:test';
import assert from 'node:assert/strict';
import ExcelJS from 'exceljs';
import { payrollDraftExcel } from '../src/payrollDetailExcel.js';
test('export uses six supplied tabs and preserves the exact draft; unverified totals stay blank', async () => {
  const rows = [
    {
      staffId: 'east',
      name: '=2+2',
      payType: 'hourly',
      workedMinutes: 90,
      rate: 12000,
      basePay: 18000,
      estimatedTotal: 18000,
      completedDays: 1,
    },
    {
      staffId: 'west',
      name: '월급 예시',
      payType: 'monthly',
      basePay: 2200000,
      rate: 2200000,
      estimatedTotal: 2100000,
      completedDays: 20,
    },
  ];
  const staff = [
    {
      id: 'east',
      department: '운영',
      job_title: '준비',
      joined_on: '2026-01-01',
    },
  ];
  const details = [
    {
      staffId: 'east',
      date: '2026-11-03',
      checkIn: '2026-11-03T09:00:00+09:00',
      checkOut: '2026-11-03T11:00:00+09:00',
      attendanceId: 'row-1',
      payableMinutes: 90,
    },
    { staffId: 'unrelated', date: '2026-11-03', attendanceId: 'must-not-leak' },
  ];
  const book = new ExcelJS.Workbook();
  await book.xlsx.load(
    await payrollDraftExcel({
      month: '2026-11',
      siteName: '테스트',
      rows,
      staff,
      details,
      savedDraft: true,
    }),
  );
  assert.deepEqual(
    book.worksheets.map((s) => s.name),
    ['급여요약', '급여대장', '근태상세', '수당산출', '공제상세', '정산검증'],
  );
  const register = book.getWorksheet('급여대장');
  assert.equal(register.getRow(5).actualCellCount, 36);
  assert.equal(register.getCell('W5').value, '지급합계');
  assert.equal(register.getCell('W6').value, 18000);
  assert.equal(register.getCell('W7').value, 2100000);
  assert.equal(register.getCell('W8').value, 2118000);
  for (const name of ['AE6', 'AF6', 'AG6'])
    assert.equal(register.getCell(name).value, null);
  assert.equal(register.getCell('AH6').value, '초안 · 검토용');
  assert.equal(register.getCell('B6').type, ExcelJS.ValueType.String);
  assert.equal(register.getCell('B6').value, '=2+2');
  assert.equal(book.getWorksheet('근태상세').getCell('N6').value, 90);
  assert.equal(book.getWorksheet('근태상세').getCell('Q6').value, 'row-1');
  assert.equal(book.getWorksheet('근태상세').rowCount, 6);
  assert.equal(book.getWorksheet('공제상세').getCell('J6').value, null);
  assert.equal(book.getWorksheet('수당산출').getCell('I7').value, 2200000);
});

import { documentData, wageLabel, filePart, paymentDate } from './documents.js';
import { sum } from './domain.js';

const money='#,##0"원";[Red]-#,##0"원"';
const toDate = value => value ? new Date(value+'T00:00:00Z') : null;
const fill = argb => ({type:'pattern',pattern:'solid',fgColor:{argb}});
const metadata=(r,preview)=>`${r.siteName} | ${r.periodStart} ~ ${r.periodEnd} | 지급예정 ${r.scheduledPayDate} | v${r.revision} | ${preview?'초안/미리보기':r.state} | 생성일 ${r.createdOn||'미기록'}`;
export async function payrollWorkbook(run,{preview=false}={}) {
  const r=documentData(run,{preview});
  const {default: ExcelJS}=await import('exceljs');
  const book=new ExcelJS.Workbook();
  book.creator='TimeFit Payroll';
  function sheet(name,headers,rows,{amounts=[],dates=[],group={}}={}) {
    const ws=book.addWorksheet(name,{views:[{state:'frozen',ySplit:3,xSplit:2}]});
    ws.mergeCells(1,1,1,headers.length); ws.getCell('A1').value=`TIMEFIT / ${name}`;
    ws.getCell('A1').font={bold:true,size:16,color:{argb:'FFFFFFFF'}}; ws.getCell('A1').fill=fill('FF182B47'); ws.getRow(1).height=28;
    ws.mergeCells(2,1,2,headers.length); ws.getCell('A2').value=metadata(r,preview);
    ws.addRow(headers);
    ws.getRow(3).eachCell((c,i)=>{c.fill=fill(group[i]||'FFEDF4FF'); c.font={bold:true,color:{argb:'FF182B47'}};});
    ws.addRows(rows);
    ws.autoFilter={from:{row:3,column:1},to:{row:Math.max(3,ws.rowCount),column:headers.length}};
    ws.columns.forEach((c,i)=>{c.width=Math.min(36,Math.max(14,headers[i].length*2+5));});
    for(const i of amounts) ws.getColumn(i).numFmt=money;
    for(const i of dates) ws.getColumn(i).numFmt='yyyy-mm-dd';
    return ws;
  }
  const list=r.employees, ref=s=>s.employee.employeeNo||s.employee.id;
  const totals=list.map(s=>[ref(s),s.employee.name,wageLabel(s.wageType),s.attendance.actualMinutes,s.gross,s.deduction,s.net]);
  const summary=sheet('급여요약',['사원 식별','성명','급여형태','실근무(분)','지급합계','공제합계','실지급액'],totals,{amounts:[5,6,7]});
  summary.addRow(['정산 총계',list.length,null,sum(list.map(s=>s.attendance.actualMinutes)),sum(list.map(s=>s.gross)),sum(list.map(s=>s.deduction)),sum(list.map(s=>s.net))]).font={bold:true};
  sheet('급여대장',['사원 식별','성명','입사일','업무','소속','급여형태','실제 지급일','지급 예정일','근무일수','실근무(분)','정산(분)','기본(분)','연장(분)','야간(분)','휴일(분)','주휴(분)','지급합계','공제합계','실지급액'],
    list.map(s=>[ref(s),s.employee.name,toDate(s.employee.hireDate),s.employee.job,s.employee.department,wageLabel(s.wageType),toDate(paymentDate(r,s)),toDate(r.scheduledPayDate),
      s.attendance.workDays,s.attendance.actualMinutes,s.attendance.payableMinutes,s.attendance.regularMinutes,s.attendance.overtimeMinutes,
      s.attendance.nightMinutes,s.attendance.holidayMinutes,s.attendance.weeklyPaidMinutes,s.gross,s.deduction,s.net]),{amounts:[17,18,19],dates:[3,7,8]});
  sheet('근태상세',['사원 식별','원본 ID','일자','스케줄 ID','실제 시작','실제 종료','무급휴게(분)','실근무(분)','정산(분)','기본(분)','연장(분)','야간(분)','휴일(분)','근거'],
    list.flatMap(s=>s.attendance.lines.map(a=>[ref(s),a.attendanceId,toDate(a.workDate),a.scheduleId,a.from,a.to,a.unpaidMinutes,a.actualMinutes,a.payableMinutes,a.regularMinutes,a.overtimeMinutes,a.nightMinutes,a.holidayMinutes,a.classificationEvidence])),{dates:[3]});
  sheet('수당산출',['사원 식별','코드','항목','시간(분)','단가','배율','금액','산식','근거 ID'],list.flatMap(s=>s.earnings.map(e=>[ref(s),e.code,e.label,e.quantityMinutes??null,e.rate??null,e.multiplier??null,e.amount,e.formulaText,e.sourceRefs?.join(', ')])),{amounts:[7]});
  sheet('공제상세',['사원 식별','코드','항목','공제액','근거','증빙','검토자'],list.flatMap(s=>s.deductions.map(e=>[ref(s),e.code,e.label,e.amount,e.legalBasis,e.sourceRef,e.verifiedBy])),{amounts:[4]});
  sheet('정산검증',['사원 식별','검증','실근무(분)','비교(분)','차이(분)','지급합계','공제합계','실지급액'],
    list.flatMap(s=>[[ref(s),'지급/공제/실지급 일치',s.attendance.actualMinutes,null,null,s.gross,s.deduction,s.net],
      ...s.attendance.lines.filter(a=>a.dailyComparison).map(a=>[ref(s),a.dailyComparison.warning||'비교용',a.dailyComparison.actualMinutes,a.dailyComparison.comparisonMinutes,a.dailyComparison.deltaMinutes])]),{amounts:[6,7,8]});
  // User-supplied text is assigned only as primitive Excel string cells, never formula objects.
  return {fileName:`TimeFit_Payroll_${filePart(r.siteCode)}_${r.periodStart.slice(0,7)}_v${r.revision}${preview?'_DRAFT':''}.xlsx`,
    bytes:Buffer.from(await book.xlsx.writeBuffer())};
}

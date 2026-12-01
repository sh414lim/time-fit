import { documentData, filePart, wageLabel } from './documents.js';
import { day, ensure, hasText } from './domain.js';
const escape = value => String(value??'').replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'})[c]);
const amount = x => new Intl.NumberFormat('ko-KR').format(x)+'원';
const minutes = x => `${Math.floor(x/60)}시간 ${x%60}분`;
const table = (title, headers, rows) => `<section><h2>${title}</h2><table><thead><tr>${headers.map(s=>'<th>'+escape(s)+'</th>').join('')}</tr></thead><tbody>${rows.map(row=>'<tr>'+row.map(s=>'<td>'+escape(s)+'</td>').join('')+'</tr>').join('')}</tbody></table></section>`;

export function payslipTemplate(run,staffId,{preview=false,documentId}={}) {
  const r=documentData(run,{preview});
  const s=r.employees.find(v=>v.employee.id===staffId);
  ensure(s,'STAFF_NOT_FOUND');
  ensure(preview||hasText(documentId),'DOCUMENT_ID_REQUIRED');
  if(!preview) {
    ensure(r.actualPayDate,'ACTUAL_PAY_DATE_REQUIRED');
    ensure(day(r.actualPayDate)>=r.periodEnd,'INVALID_PAY_DATE');
  }
  const a=s.attendance;
  const weeklyIncluded=s.wageType==='MONTHLY'&&s.weeklyIncluded===true;
  const meta=[['근로자 성명',s.employee.name],['근로자 식별',s.employee.employeeNo||s.employee.birthDate],
    ['소속 / 급여형태',[s.employee.department,wageLabel(s.wageType)].filter(Boolean).join(' / ')],
    ['사업장',r.siteName],['귀속기간',r.periodStart+' ~ '+r.periodEnd], [preview?'지급 예정일':'지급일',preview?r.scheduledPayDate:r.actualPayDate]];
  const html=`<!doctype html><html lang="ko"><meta charset="utf-8"><title>TimeFit 임금명세서</title>
<style>
@page { size:A4; margin:15mm; @bottom-right { content:counter(page) " / " counter(pages); color:#64748b; font-size:9pt; } }
*{box-sizing:border-box} body{margin:0;color:#182B47;font:10pt/1.45 "Noto Sans CJK KR","Apple SD Gothic Neo","Malgun Gothic",sans-serif;print-color-adjust:exact;-webkit-print-color-adjust:exact}
header{border-top:4px solid #2563eb;padding:3mm 0 0;display:flex;justify-content:space-between;align-items:center}
h1{font-size:22pt;margin:3mm 0 0}h2{font-size:11pt;margin:4mm 0 1.5mm;break-after:avoid}
p{margin:1mm 0} .who{display:grid;grid-template-columns:1fr 1fr 1fr;gap:2mm;margin:4mm 0;background:#f6f8fb;padding:3mm}
label{display:block;color:#475569;font-size:8pt} .net{background:#edf4ff;border:1px solid #bccfea;padding:4mm;display:flex;justify-content:space-between;align-items:center;break-inside:avoid}
.net strong{font-size:29pt;line-height:1.08;white-space:nowrap;font-variant-numeric:tabular-nums} .net aside{text-align:right} .pair{display:grid;grid-template-columns:1fr 1fr;gap:4mm;align-items:start}.pair section{min-width:0}
table{width:100%;border-collapse:collapse;table-layout:fixed} thead{display:table-header-group} tr{break-inside:avoid} th,td{padding:1.6mm 2mm;border-bottom:1px solid #d5dfed;overflow-wrap:anywhere;text-align:left}
th{background:#edf4ff}td:last-child{text-align:right} .wide th:nth-child(2){width:58%}.wide th:first-child{width:23%}
.small{font-size:8pt;color:#475569;margin-top:4mm;border-top:1px solid #d5dfed;padding-top:2mm}
.preview{border:2px dashed #92520d;padding:1mm 3mm;font-weight:bold;color:#92520d}
</style><body><header><b>TimeFit · PAYROLL</b>${preview?'<span class="preview">초안 / 미리보기 · 실제 발급 금지</span>':''}</header>
<h1>${escape(r.periodStart.slice(0,4))}년 ${Number(r.periodStart.slice(5,7))}월 임금명세서</h1>
<p>개인별 급여 지급 및 근태 정산 내역</p><div class="who">${meta.map(([k,v])=>'<div><label>'+escape(k)+'</label>'+escape(v)+'</div>').join('')}</div>
<div class="net"><div><label>실지급액</label><strong>${amount(s.net)}</strong></div><aside>지급 합계 ${amount(s.gross)}<br>공제 합계 ${amount(s.deduction)}</aside></div>
${table('근태 정산 요약',['근무일','실근무','기본','연장','야간','휴일','주휴'],[[a.workDays+'일',...['actual','regular','overtime','night','holiday','weeklyPaid'].map(k=>k==='weeklyPaid'&&weeklyIncluded?'월급 포함':minutes(a[k+'Minutes']))]])}
<div class="pair">${table('01 지급 내역',['항목','금액'],[...s.earnings.map(x=>[x.label,amount(x.amount)]),['지급 합계',amount(s.gross)]])}
${table('02 공제 내역',['항목','금액'],[...s.deductions.map(x=>[x.label,amount(x.amount)]),['공제 합계',amount(s.deduction)]])}</div>
<div class="wide">${table('03 급여 산출 근거',['항목','계산방법 / 적용 기준','금액'],s.earnings.map(x=>[x.label,x.formulaText,amount(x.amount)]))}</div>
<footer class="small">${escape(r.issuerName)} | TimeFit Payroll · 문서 ID: ${escape(documentId??'PREVIEW')} / v${r.revision}</footer></body></html>`;
  const fileName=`TimeFit_Payslip_${r.periodStart.slice(0,7)}_${filePart(s.employee.employeeNo||s.employee.id)}_v${r.revision}${preview?'_DRAFT':''}.pdf`;
  return {html,fileName};
}

export async function payrollPdf(run,staffId,{render,...options}) {
  ensure(typeof render==='function','PDF_RENDERER_REQUIRED');
  const {fileName,html}=payslipTemplate(run,staffId,options);
  const bytes=Buffer.from(await render(html));
  ensure(bytes.length>100 && bytes.subarray(0,5).toString()==='%PDF-','DOCUMENT_FAILED');
  return {fileName,bytes};
}

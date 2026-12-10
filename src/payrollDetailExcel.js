const head = {
  급여요약: '사원번호,성명,급여형태,실근무(h),지급합계,공제합계,실지급액,상태',
  급여대장:
    '사원번호,성명,사업장,부서,담당업무,입사일,급여형태,시급(원),월 기본급(원),근무일수,실근무(h),기본(h),연장(h),야간(h),휴일(h),주휴(h),기본급,주휴수당,연장수당,야간수당,휴일수당,기타지급,지급합계,국민연금,건강보험,장기요양,고용보험,소득세,지방소득세,기타공제,공제합계,실지급액,지급예정일,정산상태,계산기초,버전',
  근태상세:
    '근무일,사원번호,성명,스케줄 시작,스케줄 종료,실제 출근,실제 퇴근,실제 휴게(분),실근무(분),기본(분),연장(분),야간(분),휴일(분),정산(분),정산-실근무(분),검증,근태 ID',
  수당산출:
    '사원번호,성명,항목 코드,지급 항목,수량,단위,기준 단가(원),배율,금액(원),계산 근거,입력 유형',
  공제상세:
    '사원번호,성명,국민연금,건강보험,장기요양,고용보험,소득세,지방소득세,기타공제,공제합계,근거·입력 유형,상태',
  정산검증: '검증 항목,실제값,기대값,결과,,,,',
};
const status = '초안 · 검토용';
const payLabel = {
  hourly: '시급제',
  daily: '일급제',
  monthly: '월급제',
  annual: '연봉제',
};
const number = (v) =>
  typeof v === 'number' && Number.isFinite(v) && v >= 0 ? v : null;
const money = (v) => (v === null ? null : Math.round(v));
const text = (v) => (typeof v === 'string' ? v : null);
const date = (v) =>
  typeof v === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(v)
    ? new Date(v + 'T00:00:00Z')
    : null;
const paint = (color) => ({
  type: 'pattern',
  pattern: 'solid',
  fgColor: { argb: color },
});
const descriptions = {
  급여요약: '월별 전체 급여 · 승인 전 검토용',
  급여대장: '직원 1인 1행 · 기존 급여 화면의 초안 금액만 사용',
  근태상세: '원본 출퇴근과 기존 급여 정책의 정산 반영 분을 구분',
  수당산출: '기존 계산의 기본급 추정치만 표시 · 확정 수당 없음',
  공제상세: '검증된 공제 데이터 없음 · 공란은 0원이 아님',
  정산검증: '기존 화면 초안과 원 단위 대사 · 공제·수당·지급일은 별도 확인',
};

export async function payrollDraftExcel({
  month,
  siteName,
  rows,
  details = [],
  staff = [],
  savedDraft = false,
}) {
  if (!/^\d{4}-(0[1-9]|1[0-2])$/.test(month) || !rows.length)
    throw Error('PAYROLL_EXPORT_EMPTY');
  const { default: ExcelJS } = await import('exceljs');
  const wb = new ExcelJS.Workbook();
  wb.creator = 'TimeFit';
  const monthStart = date(month + '-01');
  const end = new Date(
    Date.UTC(monthStart.getUTCFullYear(), monthStart.getUTCMonth() + 1, 0),
  )
    .toISOString()
    .slice(0, 10);
  const note = `귀속 ${month}-01 ~ ${end} | ${text(siteName) || '현재 사업장'} | 지급예정일 미확인 | 원·시간·분`;
  const fill = (
    n,
    rows,
    { groups = [], amounts = [], hours = [], dates = [] } = {},
  ) => {
    const cols = head[n].split(',');
    const ws = wb.addWorksheet(n, {
      views: [{ state: 'frozen', ySplit: 5, xSplit: n === '정산검증' ? 0 : 2 }],
    });
    [
      [1, `TIMEFIT  /  ${n}`],
      [2, descriptions[n]],
      [3, note],
    ].forEach(([i, str]) => {
      ws.mergeCells(i, 1, i, cols.length);
      const c = ws.getCell(i, 1);
      c.value = str;
      c.fill = paint(i === 1 ? 'FF172C49' : 'FFF1F5F9');
      c.font = {
        bold: i !== 3,
        color: { argb: i === 1 ? 'FFFFFFFF' : 'FF334155' },
        size: i === 1 ? 16 : 11,
      };
      ws.getRow(i).height = i === 1 ? 27 : 18;
    });
    for (const [a, b, label] of groups) {
      if (a !== b) ws.mergeCells(4, a, 4, b);
      const c = ws.getCell(4, a);
      c.value = label;
      c.fill = paint('FFF1F5F9');
      c.font = { bold: true, color: { argb: 'FF334155' } };
    }
    ws.getRow(5).values = cols;
    ws.getRow(5).eachCell((c) => {
      c.fill = paint('FFDBEAFE');
      c.font = { bold: true, color: { argb: 'FF1E3A5F' } };
    });
    ws.addRows(rows);
    if (n !== '정산검증')
      ws.autoFilter = {
        from: { row: 5, column: 1 },
        to: { row: Math.max(5, ws.rowCount), column: cols.length },
      };
    cols.forEach((c, i) => {
      ws.getColumn(i + 1).width = Math.min(36, Math.max(13, c.length * 2 + 5));
    });
    for (const i of amounts) ws.getColumn(i).numFmt = '#,##0"원"';
    for (const i of hours) ws.getColumn(i).numFmt = '0.00';
    for (const i of dates) ws.getColumn(i).numFmt = 'yyyy-mm-dd';
    return ws;
  };
  const byId = new Map(staff.map((s) => [s.id, s]));
  const selected = new Map(rows.map((r) => [r.staffId, r]));
  const idOf = (r) => text(byId.get(r.staffId)?.employee_no);
  const amountOf = (r) => money(number(r.estimatedTotal));
  const known = rows.map(amountOf).filter((x) => x !== null);
  const total =
    known.length === rows.length ? known.reduce((a, b) => a + b, 0) : null;
  const summary = fill(
    '급여요약',
    rows.map((r) => [
      idOf(r),
      text(r.name),
      payLabel[r.payType] ?? null,
      null,
      amountOf(r),
      null,
      null,
      status,
    ]),
    { amounts: [5, 6, 7] },
  );
  summary.addRow([
    '정산 대상',
    rows.length,
    null,
    null,
    total,
    null,
    null,
    status,
  ]).font = { bold: true };
  summary.addRow([
    '공란: 실제 휴게·수당·공제·실지급·지급일 등 현재 화면에서 확인할 수 없는 항목',
  ]);
  summary.addRow([
    savedDraft
      ? '저장된 초안의 금액을 표시합니다. 근태·산식은 현재 조회값이라 저장 당시와 다를 수 있습니다.'
      : '현재 급여 화면의 예상 금액을 표시합니다. 정산·발급된 임금명세서가 아닙니다.',
  ]);
  const reg = fill(
    '급여대장',
    rows.map((r) => {
      const p = byId.get(r.staffId);
      return [
        idOf(r),
        text(r.name),
        text(siteName),
        text(p?.department),
        text(p?.job_title),
        date(p?.joined_on),
        payLabel[r.payType] ?? null,
        r.payType === 'hourly' ? money(number(r.rate)) : null,
        r.payType === 'monthly' ? money(number(r.rate)) : null,
        number(r.completedDays),
        null,
        null,
        null,
        null,
        null,
        null,
        null,
        null,
        null,
        null,
        null,
        null,
        amountOf(r),
        null,
        null,
        null,
        null,
        null,
        null,
        null,
        null,
        null,
        null,
        status,
        '급여 관리 화면의 초안 금액',
        '초안',
      ];
    }),
    {
      groups: [
        [1, 9, '인적·계약 정보'],
        [10, 16, '근태 정산'],
        [17, 23, '지급 항목'],
        [24, 31, '공제 항목'],
        [32, 36, '최종 정산'],
      ],
      amounts: [8, 9, ...Array.from({ length: 16 }, (_, i) => 17 + i)],
      hours: [11, 12, 13, 14, 15, 16],
      dates: [6, 33],
    },
  );
  const totalRow = Array(36).fill(null);
  totalRow[0] = '합계';
  totalRow[22] = total;
  reg.addRow(totalRow).font = { bold: true };
  fill(
    '근태상세',
    details
      .filter((x) => selected.has(x.staffId))
      .map((d) => {
        const r = selected.get(d.staffId);
        return [
          date(d.date),
          idOf(r),
          text(r.name),
          text(d.scheduleStart),
          text(d.scheduleEnd),
          text(d.checkIn),
          text(d.checkOut),
          null,
          null,
          null,
          null,
          null,
          null,
          number(d.payableMinutes),
          null,
          '출퇴근 원본 · 정산은 기존 기준',
          text(d.attendanceId),
        ];
      }),
    {
      groups: [
        [1, 3, '식별'],
        [4, 8, '근태 원본'],
        [9, 13, '실근무·구분'],
        [14, 17, '정산·검증'],
      ],
      dates: [1],
    },
  );
  fill(
    '수당산출',
    rows.map((r) => [
      idOf(r),
      text(r.name),
      'BASE_ESTIMATE',
      '기본급 추정',
      r.payType === 'hourly' && number(r.workedMinutes) !== null
        ? r.workedMinutes / 60
        : r.payType === 'monthly'
          ? 1
          : r.payType === 'daily'
            ? number(r.completedDays)
            : null,
      { hourly: '시간', monthly: '월', daily: '일' }[r.payType] ?? null,
      money(number(r.rate)),
      null,
      money(number(r.basePay)),
      {
        hourly: '기존 정산시간 × 시급',
        monthly: '월 계약 고정액',
        daily: '퇴근 완료일 × 일급',
        annual: '연 계약액 ÷ 12',
      }[r.payType] ?? null,
      '현재 조회값 · 확정 수당 아님',
    ]),
    { amounts: [7, 9] },
  );
  fill(
    '공제상세',
    rows.map((r) => [
      idOf(r),
      text(r.name),
      null,
      null,
      null,
      null,
      null,
      null,
      null,
      null,
      '공제 금액 미확인',
      '검토 필요',
    ]),
    { amounts: [3, 4, 5, 6, 7, 8, 9, 10] },
  );
  fill(
    '정산검증',
    [
      [
        '지급 합계',
        total,
        total,
        total === null ? '확인 필요' : '초안 원 단위 집계',
      ],
      ['공제 합계', null, null, '미확인'],
      ['실지급 합계', null, null, '미확인'],
      ['근태 원본 분', null, null, '실제 휴게 미확인'],
      ['정산 분 차이', null, null, '실근무 확정값 없음'],
      ['수당 합계 대사', null, null, '검토 전'],
      ['공제 합계 대사', null, null, '검토 전'],
      [
        '정책 비교 수치는 새로 적용하지 않았습니다. 기존 사업장 설정의 정산 분만 표시합니다.',
      ],
    ],
    { amounts: [2, 3] },
  );
  return wb.xlsx.writeBuffer();
}

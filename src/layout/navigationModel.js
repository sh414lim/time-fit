export function groupWorkspaceNavigation(items, groups) {
  // Items are already authorized by the caller. Never derive access from group IDs.
  return {
    home: items.filter(([id]) => id === 'dashboard'),
    sections: groups.flatMap(({ id, label, items: ids }) => {
      const links = items.filter(([itemId]) => itemId !== 'dashboard' && ids.includes(itemId));
      return links.length ? [{ id, label, links }] : [];
    }),
  };
}

const sectionsByPage = {
  attendance: [['ledger', '출퇴근 원장'], ['checkout', '퇴근 누락'], ['absent', '출근 누락'], ['schedule', '스케줄 불일치']],
  schedule: [['day', '일간'], ['week', '주간'], ['month', '월간']],
  leave: [['overview', '휴가 현황'], ['history', '휴가 신청 내역']],
  payroll: [['draft', '급여 초안'], ['staff', '직원별 급여'], ['contracts', '급여 계약']],
  sales: [['daily', '일별 흐름'], ['menus', '메뉴 기여도']],
  documents: [['hub', '재무 통합', [['hub:transactions', '전체 거래'], ['hub:cards', '카드별 집계'], ['hub:banks', '통장'], ['hub:evidence', '증빙 매칭']]], ['overview', '운영손익·결산'], ['ledger', '지출 원장'], ['evidence', '증빙 검토'], ['cards', '법인카드'], ['settlement', '정산 문서']],
  feedback: [['import', '리뷰 가져오기'], ['issues', '이슈·처리 목록'], ['notes', '회의 노트']],
  settings: [['workspace', '사업장 기본'], ['accounts', '관리자 계정'], ['staff', '직원 분류'], ['cost', '부서·비용 분류'], ['pos', 'POS 연동'], ['tablet', '태블릿'], ['leave', '휴가 기준'], ['holiday', '휴일 근무'], ['payroll', '근태·급여 기준']],
};
export const anchorWorkspacePages = new Set(['leave', 'payroll', 'feedback', 'settings']);

export function getWorkspaceSubsections(items, { isOwner = false, staffGroups = [] } = {}) {
  return Object.fromEntries(items.flatMap(([page]) => {
    const sections = page === 'employees'
      ? [['all', '전체 직원'], ...staffGroups.map(name => ['group:' + name, name])]
      : Object.hasOwn(sectionsByPage, page) ? sectionsByPage[page] : null;
    if (!sections) return [];
    return [[page, sections.filter(([key]) => isOwner || !(
      (page === 'payroll' && key === 'contracts') || (page === 'settings' && key === 'accounts')
    ))]];
  }));
}

export function flattenWorkspaceSubsections(sections = []) {
  return sections.flatMap(([id, label, children]) => [[id, label], ...flattenWorkspaceSubsections(children)]);
}

export function getWorkspaceSubsection(subsections, page, selected) {
  const sections = Object.hasOwn(subsections, page) ? subsections[page] : [];
  return flattenWorkspaceSubsections(sections).find(([id]) => id === selected)?.[0] ?? sections[0]?.[0] ?? null;
}

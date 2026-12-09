import { normalizePayrollDraftLine } from './payrollDraftLine.js';

export function preparePayrollDraftRequest(previous, input, createId = () => globalThis.crypto.randomUUID()) {
  const lines = input.lines.map(normalizePayrollDraftLine)
    .sort((a, b) => a.staff_id.localeCompare(b.staff_id));
  const payload = { ...input, expectedUpdatedAt: input.expectedUpdatedAt ?? null, lines };
  const signature = JSON.stringify([
    payload.organizationId, payload.settlementMonth, payload.expectedUpdatedAt, lines,
  ]);
  return previous?.signature === signature
    ? previous
    : { signature, input: { ...payload, requestId: createId() } };
}

export async function saveAtomicPayrollDraft(client, {
  organizationId, settlementMonth, expectedUpdatedAt, requestId, lines,
}) {
  if (!organizationId || !/^\d{4}-(0[1-9]|1[0-2])$/.test(settlementMonth) || !requestId || !lines?.length)
    throw new Error('invalid_payroll_draft');

  const month = `${settlementMonth}-01`;
  const { data, error } = await client.rpc('timefit_user_save_payroll_draft_atomic', {
    p_organization_id: organizationId,
    p_month: month,
    p_expected_updated_at: expectedUpdatedAt ?? null,
    p_request_id: requestId,
    p_lines: lines,
  });
  if (error) throw error;
  // PostgREST may serialize the composite result as a single-row array.
  const draft = Array.isArray(data) ? (data.length === 1 ? data[0] : null) : data;
  if (!draft?.id || draft.organization_id !== organizationId ||
      draft.settlement_month !== month || draft.status !== 'draft' || !draft.updated_at)
    throw new Error('payroll_draft_unconfirmed');
  return draft;
}

export function payrollDraftSaveMessage(error) {
  switch (error?.message) {
    case 'payroll_draft_changed': return '다른 곳에서 이 달 초안이 변경됐어요. 새로 불러온 내용을 확인한 뒤 다시 저장해 주세요.';
    case 'payroll_draft_closed': return '이미 마감된 급여는 다시 저장할 수 없어요.';
    case 'payroll_draft_forbidden': return '사업장 소유자 계정으로 급여 초안을 저장해 주세요.';
    case 'invalid_payroll_draft_staff': return '직원 정보가 바뀌었어요. 페이지를 새로고침한 후 다시 확인해 주세요.';
    case 'invalid_payroll_draft':
    case 'invalid_payroll_draft_lines': return '급여 대상 직원과 입력값을 확인해 주세요.';
    case 'payroll_draft_request_conflict': return '이전 저장 요청과 내용이 달라요. 페이지를 새로고침한 뒤 확인해 주세요.';
    default: return '급여 초안 저장을 확인하지 못했어요. 다시 시도하거나 페이지를 새로고침해 확인해 주세요.';
  }
}

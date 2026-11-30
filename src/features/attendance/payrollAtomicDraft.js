import { normalizePayrollDraftLine } from '../../payrollDraftLine.js';

export async function saveAtomicDraft(client, {organizationId, month, expectedUpdatedAt, requestId, lines}) {
  if (!client || !organizationId || !/^\d{4}-\d{2}$/.test(month) || !requestId || !lines?.length) {
    throw new Error('급여 초안과 저장 요청을 확인해 주세요.');
  }
  const {data,error}=await client.rpc('timefit_user_save_payroll_draft_atomic',{
    p_organization_id:organizationId,p_month:month+'-01',
    p_expected_updated_at:expectedUpdatedAt??null,p_request_id:requestId,p_lines:lines.map(normalizePayrollDraftLine),
  });
  if(error) throw error;
  if(!data?.id||data.organization_id!==organizationId||data.settlement_month!==month+'-01'){
    throw new Error('저장 응답을 확인하지 못했습니다. 원장을 다시 조회해 주세요.');
  }
  return data;
}

// Keep a lost-response retry on exactly the same revision, month and payload.
export function prepareAtomicDraftRequest(previous, input, createId = () => crypto.randomUUID()) {
  const lines = input.lines.map(normalizePayrollDraftLine).sort((a, b) => a.staff_id.localeCompare(b.staff_id));
  const payload = { ...input, expectedUpdatedAt: input.expectedUpdatedAt ?? null, lines };
  const signature = JSON.stringify([payload.organizationId, payload.month, payload.expectedUpdatedAt, lines]);
  return previous?.signature === signature
    ? previous
    : { signature, input: { ...payload, requestId: createId() } };
}

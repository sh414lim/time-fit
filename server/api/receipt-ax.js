import { authorizeFinance, authorizeOrganizationMember, canAccessFinanceCostCenter, financeError, financeRest, financeServerConfigured, methodNotAllowed } from './_finance-server.js';
import { extractReceiptWithTimefitAx, isUnconfirmedReceiptOutcome, normalizedRequestId, RECEIPT_OUTCOME_UNKNOWN, RECEIPT_OUTCOME_UNKNOWN_MESSAGE } from './_timefit-ax.js';
import { restoreReceiptConfirmation } from '../domain/receipt-confirmation.js';
import { receiptValidation } from '../domain/receipt-validation.js';

export { axBaseUrl, axTimeout, normalizeImageUrls, normalizedRequestId } from './_timefit-ax.js';

const FINAL_REVIEW_STATES = new Set(['approved', 'rejected', 'withdrawn']);
const documentFields = 'id,organization_id,uploaded_by,cost_center_id,extracted_data,storage_path,mime_type,processing_status,processing_error,review_status,processed_at';

function sendExtraction(res, documentId, requestId, extraction, duplicateRequest = false) {
  return res.status(200).json({ ok: true, requestId, documentId, extraction, validation: receiptValidation(extraction), duplicateRequest });
}

async function authorizeDocument(req, document) {
  const member = await authorizeOrganizationMember(req, document.organization_id);
  if (member?.user?.id === document.uploaded_by) return member;
  const manager = await authorizeFinance(req, document.organization_id, { permissionsAny: ['expense.receipt.review', 'expense.manage'] });
  if (!manager || !await canAccessFinanceCostCenter(manager, document.organization_id, document.cost_center_id)) return null;
  return manager;
}

export default async function handler(req, res) {
  if (req.method !== 'POST') return methodNotAllowed(res);
  if (!financeServerConfigured()) return res.status(503).json({ ok: false, error: 'Supabase 서버 설정이 필요합니다.' });
  if (!process.env.TIMEFIT_AX_TRANSPORT_KEY || process.env.TIMEFIT_AX_TRANSPORT_KEY.length < 32) {
    return res.status(503).json({ ok: false, error: 'Timefit AX 공유키 설정이 필요합니다.' });
  }
  const organizationId = String(req.body?.organizationId || '');
  const documentId = String(req.body?.documentId || '');
  if (!organizationId || !documentId) return res.status(400).json({ ok: false, error: '영수증 문서를 확인해 주세요.' });
  let document = null;
  let ownsClaim = false;
  let resultSaved = false;
  const documentPath = `timefit_user_finance_documents?id=eq.${encodeURIComponent(documentId)}&organization_id=eq.${encodeURIComponent(organizationId)}&document_type=eq.receipt`;
  try {
    const requestId = normalizedRequestId(req.body?.requestId, documentId);
    const documents = await financeRest(`${documentPath}&select=${documentFields}`);
    document = documents[0];
    if (!document) return res.status(404).json({ ok: false, error: '영수증 문서를 찾을 수 없습니다.' });
    const auth = await authorizeDocument(req, document);
    if (!auth) return res.status(req.headers.authorization ? 403 : 401).json({ ok: false, error: '영수증 분석 권한이 없습니다.' });
    if (document.extracted_data?.axRequestId === requestId) {
      return sendExtraction(res, documentId, requestId, document.extracted_data, true);
    }
    if (req.body?.requestId && document.extracted_data?.axRequestId) {
      const [prior] = await financeRest(`timefit_user_expense_audit_logs?organization_id=eq.${encodeURIComponent(organizationId)}&entity_type=eq.finance_document&entity_id=eq.${encodeURIComponent(documentId)}&action=eq.timefit_ax_extracted&after_value->>axRequestId=eq.${encodeURIComponent(requestId)}&select=after_value&order=created_at.desc&limit=1`);
      if (prior?.after_value?.axRequestId === requestId) {
        return sendExtraction(res, documentId, requestId, prior.after_value, true);
      }
    }
    if (FINAL_REVIEW_STATES.has(document.review_status)) return res.status(409).json({ ok: false, error: '검토가 종료된 영수증은 다시 분석할 수 없습니다.' });
    if (document.processing_status === 'failed' && isUnconfirmedReceiptOutcome(document.processing_error)) {
      return res.status(409).json({ ok: false, code: RECEIPT_OUTCOME_UNKNOWN, error: RECEIPT_OUTCOME_UNKNOWN_MESSAGE });
    }
    if (document.processing_status === 'processing' || document.processing_status === 'queued') {
      return res.status(409).json({ ok: false, code: 'receipt_processing', error: '이미 분석 중입니다. 처리 상태를 확인해 주세요.' });
    }
    const pages = await financeRest(`timefit_user_finance_document_pages?document_id=eq.${encodeURIComponent(documentId)}&select=storage_path,mime_type&page_number=not.is.null&order=page_number.asc`);
    const sourcePages = pages.length ? pages : [{ storage_path: document.storage_path, mime_type: document.mime_type }];
    if (sourcePages.some(page => !String(page.mime_type || '').startsWith('image/'))) return res.status(400).json({ ok: false, error: '이미지 영수증만 분석할 수 있습니다.' });
    const observed = value => value == null ? 'is.null' : `eq.${encodeURIComponent(value)}`;
    const claim = await financeRest(`${documentPath}&processing_status=${observed(document.processing_status)}&review_status=${observed(document.review_status)}&processed_at=${observed(document.processed_at)}&select=id`, {
      method: 'PATCH', headers: { Prefer: 'return=representation' }, body: JSON.stringify({ processing_status: 'processing', processing_error: null }),
    });
    if (!claim.length) {
      const [current] = await financeRest(`${documentPath}&select=${documentFields}`);
      if (current?.extracted_data?.axRequestId === requestId && await authorizeDocument(req, current)) {
        return sendExtraction(res, documentId, requestId, current.extracted_data, true);
      }
      return res.status(409).json({ ok: false, code: 'receipt_processing', error: '영수증 상태가 바뀌었습니다. 처리 상태를 다시 확인해 주세요.' });
    }
    ownsClaim = true;
    const result = await extractReceiptWithTimefitAx({ organizationId, documentId, requestId, storagePaths: sourcePages.map(page => page.storage_path) });
    const currentAuth = await authorizeDocument(req, document);
    if (!currentAuth) { const error = new Error('timefit_ax_authorization_revoked'); error.status = 403; throw error; }
    const extraction = restoreReceiptConfirmation({ ...result.extracted, rawText: result.rawText, axRequestId: result.requestId,
      imageContentSha256: result.imageContentSha256, extractionModel: result.model }, document.extracted_data);
    const validation = receiptValidation(extraction);
    await financeRest(documentPath, {
      method: 'PATCH', headers: { Prefer: 'return=minimal' }, body: JSON.stringify({
        extracted_data: extraction, ocr_text: String(extraction.rawText || '').slice(0, 50000), processing_status: 'ready',
        review_status: validation.requiresSubmitterReview ? 'submitter_review' : 'manager_review', processing_error: null,
        document_date: extraction.transactionDate || null, processed_at: new Date().toISOString(),
      }),
    });
    resultSaved = true;
    await financeRest('timefit_user_expense_audit_logs', {
      method: 'POST', headers: { Prefer: 'return=minimal' }, body: JSON.stringify([{
        organization_id: organizationId, entity_type: 'finance_document', entity_id: documentId, action: 'timefit_ax_extracted',
        before_value: document.extracted_data || null, after_value: extraction, actor_id: currentAuth.user.id, source: 'system',
      }]),
    });
    return sendExtraction(res, documentId, requestId, extraction);
  } catch (error) {
    const outcomeUnknown = [RECEIPT_OUTCOME_UNKNOWN, 'receipt_transport_interrupted', 'request_in_progress'].includes(error.message);
    if (ownsClaim && !resultSaved) {
      await financeRest(documentPath, {
        method: 'PATCH', headers: { Prefer: 'return=minimal' }, body: JSON.stringify({
          processing_status: 'failed', review_status: 'submitter_review',
          processing_error: outcomeUnknown ? RECEIPT_OUTCOME_UNKNOWN_MESSAGE : String(error.message || 'timefit_ax_failed').slice(0, 300),
          processed_at: new Date().toISOString(),
        }),
      }).catch(() => {});
    }
    if (error.message === 'timefit_ax_request_id_invalid') return res.status(400).json({ ok: false, error: '영수증 요청 식별자를 확인해 주세요.' });
    if (error.status === 403) return res.status(403).json({ ok: false, error: '영수증 분석 권한이 취소되었습니다.' });
    if (outcomeUnknown) return res.status(409).json({ ok: false, code: RECEIPT_OUTCOME_UNKNOWN, error: RECEIPT_OUTCOME_UNKNOWN_MESSAGE });
    return financeError(res, error, 'Timefit AX 영수증 분석을 완료하지 못했습니다.');
  }
}

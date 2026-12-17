import React, { useEffect, useMemo, useState } from 'react';
import {
  confirmReceiptSubmission,
  createReceiptSubmission,
  loadCostCenters,
  loadDriveReceiptUploads,
  loadMyExpenseReceiptReminders,
  loadMyReceiptDocuments,
  loadReceiptSubmission,
  markExpenseReceiptReminderRead,
  processReceiptDocument,
  uploadReceiptToGoogleDrive,
} from '../../lib/supabase';
import { receiptProcessingIssue, receiptRequestFailure, receiptRequestFeedback } from '../../lib/receipt-processing-status.js';
import { inspectReceiptImage, prepareReceiptFiles, receiptPhotoGroups } from './receiptQuality';
import ReceiptLineItems, { readReceiptEdits } from './ReceiptLineItems';
import ReceiptSourceEvidence from './ReceiptSourceEvidence';

const processing = new Set(['uploaded', 'queued', 'processing']);
const money = value => `${Number(value || 0).toLocaleString('ko-KR')}원`;

const statusInfo = (item, issue) => {
  if (item.review_status === 'approved') return ['처리 완료', 'complete'];
  if (item.processing_status === 'failed') return [issue?.title || '자동 인식 확인 필요', 'attention'];
  if (processing.has(item.processing_status)) return ['내용 확인 중', 'processing'];
  if (item.review_status === 'change_requested') return ['수정 요청이 왔어요', 'attention'];
  if (item.review_status === 'submitter_review') return ['내용 확인 필요', 'attention'];
  if (item.review_status === 'manager_review' || item.review_status === 'resubmitted') return ['관리자 확인 중', 'review'];
  return ['제출 접수', 'submitted'];
};

function centerLabel(center, centers) {
  if (!center) return '부서·섹션 미선택';
  const parent = centers.find(item => item.id === center.parent_id);
  return parent ? `${parent.name} > ${center.name}` : center.name;
}

async function archiveFilesToDrive(organizationId, files) {
  const results = await Promise.allSettled(files.map(file => uploadReceiptToGoogleDrive({ organizationId, file })));
  return {
    uploaded: results.filter(result => result.status === 'fulfilled').map(result => result.value),
    failed: results.filter(result => result.status === 'rejected').length,
  };
}

const dateLabels = { shipment: '출고일', issue: '발행일', payment: '결제일' };

function ReceiptCorrection({ organizationId, detail, centers, busy, onClose, onConfirm }) {
  const [editLines, setEditLines] = useState(false);
  const document = detail.document;
  const extracted = document.extracted_data || {};
  const validation = detail.extraction?.validation_result || {};
  const hasResult = document.processing_status === 'ready' || Boolean(detail.extraction);
  const editable = document.processing_status === 'ready' && ['submitter_review', 'change_requested'].includes(document.review_status);
  const dateLabel = dateLabels[extracted.transactionDateKind] || '거래일';
  return <section className="receipt-result-review" aria-labelledby="receipt-result-title">
    <div className="receipt-result-head"><div><b id="receipt-result-title">{hasResult ? '영수증 추출 결과' : '영수증 원본'}</b>
      {validation.amountStatus === 'matched' && <span>금액 검산 통과</span>}
      {validation.amountStatus === 'review' && <span>금액 확인 필요</span>}
    </div><button type="button" className="outline" onClick={onClose}>닫기</button></div>
    {document.change_request_reason && <p className="receipt-change-reason"><b>관리자 요청</b>{document.change_request_reason}</p>}
    {Number.isFinite(validation.lineItemDifference) && validation.lineItemDifference !== 0 && <p className="receipt-validation-warning">품목 합계와 영수증 총액의 차이 {money(validation.lineItemDifference)}를 확인해 주세요.</p>}
    {validation.issues?.some(issue => issue.code === 'line_item_count_mismatch') && <p className="receipt-validation-warning">원본과 인식된 품목 수를 확인해 주세요.</p>}
    <ReceiptSourceEvidence organizationId={organizationId} document={document} pages={detail.pages}/>
    {editable ? <form onSubmit={onConfirm}>
      <label>공급사<input name="merchantName" required defaultValue={extracted.merchantName || ''}/></label>
      <label>공급받는 회사<input name="recipientName" defaultValue={extracted.recipientName || ''} placeholder="미기재"/></label>
      <label>{dateLabel}<input name="transactionDate" type="date" required defaultValue={extracted.transactionDate || ''}/></label>
      <label>거래 합계<input name="totalAmount" type="number" min="1" step="1" required defaultValue={extracted.totalAmount ?? ''}/></label>
      <label>공급가액 합계<input name="supplyAmount" type="number" min="0" step="1" defaultValue={extracted.supplyAmount ?? ''} placeholder="미기재"/></label>
      <label>부가세 합계<input name="vatAmount" type="number" min="0" step="1" defaultValue={extracted.vatAmount ?? ''} placeholder="미기재"/></label>
      <label>부서·섹션<select name="costCenterId" required defaultValue={document.cost_center_id || ''}><option value="">선택</option>{centers.map(center => <option key={center.id} value={center.id}>{centerLabel(center, centers)}</option>)}</select></label>
      <label>결제수단<select name="paymentMethod" required defaultValue={document.payment_method || extracted.paymentMethod || ''}><option value="">선택</option><option value="corporate_card">법인카드</option><option value="personal_card">개인카드</option><option value="cash">현금</option><option value="bank_transfer">계좌이체</option><option value="other">기타</option></select></label>
      {!editLines && detail.lineItems?.length > 0 && <button type="button" className="outline" onClick={() => setEditLines(true)}>품목 수정</button>}
      <ReceiptLineItems lines={detail.lineItems} issues={extracted.fieldIssues} editable={editLines}/>
      <button className="cta" disabled={busy}>{busy ? '저장 중…' : '수정 내용 제출'}</button>
    </form> : hasResult && <>
      <dl className="receipt-result-values">
        {[
          ['공급사', extracted.merchantName], ['공급받는 회사', extracted.recipientName], [dateLabel, extracted.transactionDate],
          ['공급가액 합계', extracted.supplyAmount == null ? null : money(extracted.supplyAmount)],
          ['부가세 합계', extracted.vatAmount == null ? null : money(extracted.vatAmount)],
          ['거래 합계', extracted.totalAmount == null ? null : money(extracted.totalAmount)],
        ].map(([label, value]) => <div key={label}><dt>{label}</dt><dd>{value ?? '미기재'}</dd></div>)}
      </dl>
      <ReceiptLineItems lines={detail.lineItems} issues={extracted.fieldIssues}/>
    </>}
  </section>;
}

export default function EmployeeReceiptSubmission({ organizationId, employee }) {
  const [documents, setDocuments] = useState([]);
  const [reminders, setReminders] = useState([]);
  const [centers, setCenters] = useState([]);
  const [driveFiles, setDriveFiles] = useState([]);
  const [files, setFiles] = useState([]);
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState('');
  const [detail, setDetail] = useState(null);
  const previews = useMemo(() => files.map(photo => ({ ...photo, url: URL.createObjectURL(photo.file) })), [files]);
  const photoGroups = receiptPhotoGroups(previews);

  useEffect(() => () => previews.forEach(item => URL.revokeObjectURL(item.url)), [previews]);
  const refresh = async () => {
    if (!organizationId || !employee?.id) return;
    const [nextDocuments, nextReminders, nextCenters, nextDriveFiles] = await Promise.all([
      loadMyReceiptDocuments(organizationId),
      loadMyExpenseReceiptReminders(organizationId, employee.id),
      loadCostCenters(organizationId),
      loadDriveReceiptUploads(organizationId, { currentUserOnly: true }),
    ]);
    setDocuments(nextDocuments);
    setReminders(nextReminders);
    setCenters(nextCenters);
    setDriveFiles(nextDriveFiles);
  };
  useEffect(() => { refresh().catch(() => setMessage('영수증 제출 내역을 불러오지 못했습니다.')); }, [organizationId, employee?.id]);
  useEffect(() => {
    if (!documents.some(item => processing.has(item.processing_status))) return undefined;
    const timer = window.setInterval(() => refresh().catch(() => {}), 5000);
    return () => window.clearInterval(timer);
  }, [documents.map(item => `${item.id}:${item.processing_status}:${item.review_status}`).join('|')]);

  const defaultCenterId = centers.find(center => center.staff_category_id === employee?.categoryId)?.id || centers[0]?.id || '';
  const selectFiles = async event => {
    const selected = Array.from(event.currentTarget.files || []);
    event.currentTarget.value = '';
    try {
      const prepared = await prepareReceiptFiles(selected);
      if (!prepared.length) return;
      const issues = (await Promise.all(prepared.map(inspectReceiptImage))).flat();
      setFiles(prepared.map((file, index) => ({ file, id: index, joinPrevious: false })));
      setMessage(issues.length ? issues[0].message : '사진을 확인한 뒤 부서와 결제수단을 선택해 주세요.');
    } catch (error) {
      setFiles([]);
      setMessage(error.message || '영수증 사진을 준비하지 못했습니다.');
    }
  };
  const submit = async event => {
    event.preventDefault();
    if (!files.length) return setMessage('촬영한 영수증 또는 사진을 선택해 주세요.');
    const formElement = event.currentTarget;
    const form = new FormData(formElement);
    setBusy(true);
    setMessage('영수증 원본을 등록하고 분석 작업을 요청하고 있어요.');
    const submitted = [];
    const remaining = [];
    let duplicates = 0;
    try {
      for (const group of receiptPhotoGroups(files)) {
        const originals = group.map(photo => photo.file);
        try {
          const document = await createReceiptSubmission({
            organizationId, files: originals, costCenterId: form.get('costCenterId'),
            paymentMethod: form.get('paymentMethod'), staffId: employee.id,
            submissionReason: String(form.get('reason') || '').trim(), source: 'employee_web',
          });
          submitted.push({ document, originals });
        } catch (error) {
          if (error.code === 'duplicate_receipt') duplicates += 1;
          else remaining.push(group);
        }
      }
      setFiles(remaining.flat());
      if (!remaining.length) formElement.reset();
      await refresh().catch(() => {});
      const analysisNotices = new Map();
      for (const { document } of submitted) {
        let analysis;
        try { analysis = receiptRequestFeedback(await processReceiptDocument({ organizationId, documentId: document.id })); }
        catch (error) { analysis = receiptRequestFailure(error); }
        if (analysis.state !== 'started') {
          analysisNotices.set(analysis.message, (analysisNotices.get(analysis.message) || 0) + 1);
        }
      }
      const archive = await archiveFilesToDrive(organizationId, submitted.flatMap(item => item.originals));
      setDriveFiles(current => [...archive.uploaded, ...current.filter(item => !archive.uploaded.some(uploaded => uploaded.id === item.id))]);
      setMessage([
        `${submitted.length}건 접수 완료`,
        duplicates ? `${duplicates}건은 이미 접수된 영수증입니다.` : '',
        remaining.length ? `${remaining.length}건은 저장하지 못했습니다. 남은 사진을 다시 제출해 주세요.` : '',
        ...Array.from(analysisNotices, ([notice, count]) => `${count}건 · ${notice}`),
        archive.failed ? `Drive 백업 ${archive.failed}장 실패` : '',
      ].filter(Boolean).join(' · '));
      await refresh().catch(() => {});
    } catch {
      setMessage('영수증 처리 상태를 확인하지 못했습니다.');
      await refresh().catch(() => {});
    } finally {
      setBusy(false);
    }
  };
  const movePageEarlier = id => setFiles(current => {
    const index = current.findIndex(photo => photo.id === id);
    if (index < 1 || !current[index].joinPrevious) return current;
    const reordered = [...current];
    reordered[index - 1] = { ...current[index], joinPrevious: current[index - 1].joinPrevious };
    reordered[index] = { ...current[index - 1], joinPrevious: true };
    return reordered;
  });
  const retry = async document => {
    setBusy(true);
    setMessage('영수증 분석을 다시 요청하고 있어요.');
    try {
      const result = await processReceiptDocument({ organizationId, documentId: document.id });
      setMessage(receiptRequestFeedback(result).message);
    } catch (error) {
      setMessage(receiptRequestFailure(error).message);
    } finally {
      await refresh().catch(() => {});
      setBusy(false);
    }
  };
  const checkStatus = async () => {
    setBusy(true);
    try { await refresh(); setMessage('최근 제출의 처리 상태를 갱신했어요.'); }
    catch { setMessage('영수증 제출 내역을 불러오지 못했습니다.'); }
    finally { setBusy(false); }
  };
  const openDetail = async document => {
    setBusy(true);
    try { setDetail(await loadReceiptSubmission({ organizationId, documentId: document.id })); }
    catch { setMessage('인식 결과를 불러오지 못했습니다.'); }
    finally { setBusy(false); }
  };
  const confirm = async event => {
    event.preventDefault();
    const form = new FormData(event.currentTarget);
    setBusy(true);
    try {
      await confirmReceiptSubmission({ organizationId, documentId: detail.document.id, patch: readReceiptEdits(detail.document, detail.lineItems, form) });
      setDetail(null);
      setMessage('수정 내용을 저장했어요. 카드 내역을 다시 대조하고 있습니다.');
      await refresh();
    } catch (error) {
      setMessage(error.message || '수정 내용을 저장하지 못했습니다.');
    } finally {
      setBusy(false);
    }
  };
  const read = async reminder => {
    if (reminder.status === 'read') return;
    try {
      await markExpenseReceiptReminderRead(reminder.id);
      setReminders(items => items.map(item => item.id === reminder.id ? { ...item, status: 'read' } : item));
    } catch (error) {
      setMessage(error.message || '알림을 확인 처리하지 못했습니다.');
    }
  };

  if (!employee) return <section className="card full-card empty-schedule"><b>직원 연결이 필요해요.</b><span>관리자에게 현재 로그인 계정과 직원 정보를 연결해 달라고 요청해 주세요.</span></section>;
  return <>
    <div className="page-title"><div><p>촬영하고 필요한 값만 확인</p><h1>내 영수증</h1><span>원본 저장 후 Timefit AX 분석, 지출 생성과 카드 대조가 백그라운드에서 진행됩니다.</span></div></div>
    {reminders.some(item => item.status === 'sent') && <section className="receipt-reminder-panel"><div><b>제출하지 않은 영수증이 있어요</b><span>카드 사용 내역을 확인하고 해당 영수증을 촬영해 주세요.</span></div>{reminders.filter(item => item.status === 'sent').map(item => <button key={item.id} onClick={() => read(item)}><span>{item.message}</span><em>{item.reminder_number}차 알림 · 확인</em></button>)}</section>}
    {detail && <ReceiptCorrection key={detail.document.id} organizationId={organizationId} detail={detail} centers={centers} busy={busy} onClose={() => setDetail(null)} onConfirm={confirm}/>}
    <section className="card full-card employee-receipt-card">
      <div className="card-title"><div><h2>영수증 촬영·업로드</h2><p>네 모서리와 결제금액이 보이게 촬영해 주세요. 금융 원본과 Google Drive 백업을 함께 보관합니다.</p></div></div>
      <form onSubmit={submit}>
        <label className="receipt-camera-input"><input name="receipt" type="file" accept="image/jpeg,image/png,image/webp,image/heic,image/heif" capture="environment" multiple onChange={selectFiles} disabled={busy}/><strong>{files.length ? `${photoGroups.length}건 · 사진 ${files.length}장` : '카메라로 촬영 또는 사진 선택'}</strong><span>장당 최대 7MB로 자동 최적화 · 최대 20장</span></label>
        {previews.length > 0 && <div className="receipt-preview-strip">{photoGroups.flatMap((group, groupIndex) => group.map((item, pageIndex) => <figure key={item.id}>
          <img src={item.url} alt={`영수증 ${groupIndex + 1}번의 ${pageIndex + 1}페이지`}/>
          <figcaption>영수증 {groupIndex + 1} · {pageIndex + 1}쪽</figcaption>
          {item.id !== previews[0].id && <button type="button" className="outline" disabled={busy} onClick={() => setFiles(current => current.map(photo => photo.id === item.id ? { ...photo, joinPrevious: !photo.joinPrevious } : photo))}>{item.joinPrevious ? '별도 영수증으로 분리' : '앞 사진과 묶기'}</button>}
          {item.joinPrevious && <button type="button" className="outline" disabled={busy} onClick={() => movePageEarlier(item.id)}>앞쪽으로 이동</button>}
        </figure>))}<button type="button" className="outline" disabled={busy} onClick={() => setFiles([])}>다시 선택</button></div>}
        <div className="receipt-submit-fields"><label>부서·섹션<select name="costCenterId" required defaultValue={defaultCenterId} key={defaultCenterId}><option value="">선택</option>{centers.map(center => <option key={center.id} value={center.id}>{centerLabel(center, centers)}</option>)}</select></label><label>결제수단<select name="paymentMethod" required defaultValue="corporate_card"><option value="corporate_card">법인카드</option><option value="personal_card">개인카드</option><option value="cash">현금</option><option value="bank_transfer">계좌이체</option><option value="other">기타</option></select></label><label>지출 목적 <input name="reason" maxLength="200" placeholder="선택 · 예: 주방 식자재 구입"/></label></div>
        <button className="cta receipt-submit-button" disabled={busy || !files.length || !centers.length}>{busy ? '처리 요청 중…' : '영수증 제출'}</button>
      </form>
      {message && <p role="status" className={/못|필요|확인|낮|흐|어두|반사|실패/.test(message) ? 'receipt-submit-message error' : 'receipt-submit-message'}>{message}</p>}
      {driveFiles.length > 0 && <p className="receipt-drive-backup"><a href={driveFiles[0].webViewLink} target="_blank" rel="noreferrer">최근 Google Drive 원본 열기</a></p>}
    </section>
    <section className="card full-card"><div className="card-title"><div><h2>최근 제출</h2><p>확인이 필요한 영수증이 먼저 표시됩니다.</p></div><span className="count">{documents.length}</span></div>{documents.length ? <div className="employee-receipt-history">{[...documents].sort((a, b) => Number(['submitter_review', 'change_requested'].includes(b.review_status)) - Number(['submitter_review', 'change_requested'].includes(a.review_status)) || new Date(b.created_at) - new Date(a.created_at)).map(item => {
      const issue = item.processing_status === 'failed' ? receiptProcessingIssue(item.processing_error) : null;
      const [label, tone] = statusInfo(item, issue);
      const needsCorrection = ['submitter_review', 'change_requested'].includes(item.review_status);
      const canRetry = ['failed', 'uploaded'].includes(item.processing_status) && (!issue || issue.canRetry);
      return <article key={item.id} className={needsCorrection || canRetry || issue ? 'needs-action' : ''}><div><b>{item.extracted_data?.merchantName || item.title}</b><span>{new Date(item.created_at).toLocaleString('ko-KR')}{item.extracted_data?.totalAmount ? ` · ${money(item.extracted_data.totalAmount)}` : ''}{item.page_count > 1 ? ` · ${item.page_count}장` : ''}</span>{item.change_request_reason && <small>{item.change_request_reason}</small>}{issue && <small>{issue.message}</small>}</div><div className="receipt-history-actions"><em className={tone}>{label}</em>{item.processing_status === 'ready' && <button className="outline" disabled={busy} onClick={() => openDetail(item)}>{needsCorrection ? '내용 확인' : '추출 결과'}</button>}{item.processing_status === 'failed' && <button className="outline" disabled={busy} onClick={() => openDetail(item)}>원본 보기</button>}{canRetry && <button className="outline" disabled={busy} onClick={() => retry(item)}>분석 다시 요청</button>}{issue && !canRetry && <button className="outline" disabled={busy} onClick={checkStatus}>처리 상태 확인</button>}</div></article>;
    })}</div> : <div className="empty-schedule"><b>아직 제출한 영수증이 없어요.</b><span>결제 직후 촬영하면 누락 없이 처리할 수 있습니다.</span></div>}</section>
  </>;
}

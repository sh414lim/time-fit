import React, { useState } from 'react';
import { loadReceiptSubmission, openFinanceDocument } from '../../lib/supabase';

const labels = {
  document: '사진', merchantName: '공급사', recipientName: '공급받는 회사', transactionDate: '거래일',
  name: '품목명', quantity: '수량', unit: '단위', unitPrice: '단가', supplyAmount: '공급가액',
  vatAmount: '부가세', amount: '품목 합계', totalAmount: '거래 합계', lineItems: '품목 행',
};
const regions = { header: '문서 상단', items: '품목 표', totals: '합계 칸', page: '전체' };
const reasons = { unreadable: '글자가 잘 보이지 않음', ambiguous: '표기 확인', missing_page: '페이지 확인', multiple_documents: '영수증 분리 필요' };

export default function ReceiptSourceEvidence({ organizationId, document, pages = [] }) {
  const extracted = document.extracted_data || {};
  const issues = extracted.fieldIssues || [];
  const [original, setOriginal] = useState(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState('');
  const open = async (pageNumber = 1, region = 'page') => {
    setLoading(true);
    setError('');
    try {
      const available = pages.length || pageNumber === 1 ? pages : ((await loadReceiptSubmission({ organizationId, documentId: document.id })).pages || []);
      const source = available.find(page => page.page_number === pageNumber)?.storage_path || (pageNumber === 1 ? document.storage_path : null);
      if (!source) throw new Error('원본 페이지를 찾지 못했어요.');
      const rotation = extracted.receiptPages?.find(page => page.pageNumber === pageNumber)?.rotation || 0;
      setOriginal({ url: await openFinanceDocument(source), pageNumber, region, rotation });
    } catch (err) {
      setError(err.message || '원본을 불러오지 못했어요.');
    } finally { setLoading(false); }
  };

  return <div className="receipt-evidence">
    <div className="receipt-evidence-actions">
      {(pages.length ? pages : [{ page_number: 1 }]).map(page => <button key={page.page_number} type="button" className="outline" disabled={loading} onClick={() => open(page.page_number)}>원본 {page.page_number}쪽 보기</button>)}
      {issues.map((issue, index) => <button key={`${issue.field}-${issue.lineNumber}-${index}`} type="button" className="outline receipt-evidence-issue" disabled={loading} onClick={() => open(issue.pageNumber || 1, issue.region)}>
        {issue.lineNumber ? `${issue.lineNumber}번 ` : ''}{labels[issue.field] || '영수증'} · {reasons[issue.reason] || '확인 필요'}
      </button>)}
    </div>
    {error && <p role="alert">{error}</p>}
    {original && <figure>
      <figcaption>원본 {original.pageNumber}쪽 · {regions[original.region] || regions.page}</figcaption>
      <a href={original.url} target="_blank" rel="noreferrer" title="원본 전체 크기로 열기" className="receipt-evidence-image">
        <img src={original.url} style={{ transform: `rotate(${original.rotation}deg)` }} alt={`영수증 원본 ${original.pageNumber}쪽`}/>
      </a>
    </figure>}
  </div>;
}

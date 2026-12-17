import React from 'react';

const columns = [
  { label: '품목명', key: 'item_name_raw', field: 'itemNameRaw', sourceField: 'name' },
  { label: '수량', key: 'quantity', field: 'quantity', numeric: true },
  { label: '단위', key: 'unit', field: 'unit' },
  { label: '단가', key: 'unit_price', field: 'unitPrice', money: true },
  { label: '공급가액', key: 'supply_amount', field: 'supplyAmount', money: true },
  { label: '부가세', key: 'vat_amount', field: 'vatAmount', money: true },
  { label: '합계', key: 'line_amount', field: 'lineAmount', sourceField: 'amount', money: true },
];

const inputName = (line, column) => `receipt-item-${line.line_number}-${column.field}`;

export function readReceiptEdits(document, lines = [], form) {
  const fields = ['merchantName', 'recipientName', 'transactionDate', 'totalAmount', 'supplyAmount', 'vatAmount', 'costCenterId', 'paymentMethod'];
  const lineItems = lines.flatMap(line => {
    const entries = columns.filter(column => form.has(inputName(line, column)))
      .map(column => [column.field, form.get(inputName(line, column))]);
    return entries.length ? [{ lineNumber: line.line_number, ...Object.fromEntries(entries) }] : [];
  });
  return {
    ...Object.fromEntries(fields.filter(field => form.has(field)).map(field => [field, form.get(field)])),
    lineItems, revision: { processedAt: document.processed_at, confirmedAt: document.submitter_confirmed_at },
  };
}

export default function ReceiptLineItems({ lines, issues = [], editable = false }) {
  if (!lines?.length) return null;
  const marked = new Set(issues.filter(issue => issue.lineNumber).map(issue => `${issue.lineNumber}:${issue.field}`));
  return <div className="receipt-line-preview">
    <b>인식 품목 {lines.length}개</b>
    <div className="receipt-line-scroll" role="region" aria-label="인식 품목 상세" tabIndex={0}>
      <table className="receipt-line-table">
        <thead><tr>{columns.map(column => <th key={column.key} scope="col">{column.label}</th>)}</tr></thead>
        <tbody>{lines.map(line => <tr key={line.id || line.line_number}>{columns.map((column, index) => {
          const value = line[column.key] ?? (index === 0 ? line.item_name_normalized || line.raw_text : null);
          const needsCheck = marked.has(`${line.line_number}:${column.sourceField || column.field}`);
          const Cell = index === 0 ? 'th' : 'td';
          return <Cell key={column.key} scope={index === 0 ? 'row' : undefined}>
            {editable ? <input aria-label={`${line.line_number}번 ${column.label}`} name={inputName(line, column)} defaultValue={value ?? ''}
              type={column.numeric || column.money ? 'number' : 'text'} min={column.numeric || column.money ? 0 : undefined}
              step={column.numeric ? 'any' : column.money ? 1 : undefined}/>
              : value == null || value === '' ? (needsCheck ? '—' : '미기재') : column.money ? `${Number(value).toLocaleString('ko-KR')}원` : value}
            {needsCheck && <small className="receipt-value-attention">확인 필요</small>}
          </Cell>;
        })}</tr>)}</tbody>
      </table>
    </div>
  </div>;
}

import React from 'react';
import { chartNumber } from './chartRows.js';

export default function BreakdownBars({ title, description, items, unit = '건' }) {
  if (process.env.NEXT_PUBLIC_TIMEFIT_RENEWAL_UI !== '1') return null;
  const rows = items.map(item => ({ ...item, value: chartNumber(item.value) }));
  if (!rows.length || rows.every(row => row.value === null || row.value === 0)) return null;
  const max = Math.max(1, ...rows.map(row => row.value === null ? 0 : Math.abs(row.value)));
  return <section className="tf-breakdown" aria-label={title}>
    <h3>{title}</h3>
    <p>{description}</p>
    <ul>{rows.map(row => <li key={row.id}>
      <span>{row.label}</span>
      <i aria-hidden="true"><b style={{ width: (row.value === null ? 0 : Math.abs(row.value) / max * 100) + '%' }} /></i>
      <strong>{row.value === null ? '확인 불가' : row.value.toLocaleString('ko-KR') + unit}</strong>
    </li>)}</ul>
  </section>;
}

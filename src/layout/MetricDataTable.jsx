import React from 'react';

// The tables display the same source rows as their charts, never derived totals.
export default function MetricDataTable({ label, columns, rows, getKey }) {
  if (process.env.NEXT_PUBLIC_TIMEFIT_RENEWAL_UI !== '1' || !rows.length) return null;
  return <details className="tf-metric-details">
    <summary>{label}</summary>
    <div className="tf-table-scroll" role="region" tabIndex={0} aria-label={label}>
      <table>
        <caption className="sr-only">{label}</caption>
        <thead><tr>{columns.map(column => <th key={column.title} scope="col">{column.title}</th>)}</tr></thead>
        <tbody>{rows.map(row => <tr key={getKey(row)}>{columns.map((column, index) => {
          const value = column.read(row) ?? '집계 없음';
          return index === 0 ? <th key={column.title} scope="row">{value}</th> : <td key={column.title}>{value}</td>;
        })}</tr>)}</tbody>
      </table>
    </div>
  </details>;
}

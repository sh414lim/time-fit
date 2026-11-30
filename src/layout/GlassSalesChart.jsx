import React, { useId } from 'react';
import { comparisonChartGeometry } from './chartRows.js';

const compactAmount = value => new Intl.NumberFormat('ko-KR', { notation: 'compact', maximumFractionDigits: 1 }).format(value);
const coordinates = segment => segment.map(point => point.x + ',' + point.y).join(' ');

export default function GlassSalesChart({ rows, previousRows }) {
  const gradient = useId();
  const g = comparisonChartGeometry(rows.map(row => row.revenue), previousRows.map(row => row.revenue));
  if (!g.hasData) return <p className="ops-status">그래프로 표시할 매출 기록이 없습니다.</p>;
  const ticks = [...new Set([g.max, (g.max + g.min) / 2, 0, g.min])].sort((a, b) => b - a);
  return <svg className="tf-sales-glass-chart" viewBox="0 0 480 154" role="img"
    aria-label={previousRows.length ? '일별 완료 매출, 이번 기간과 직전 같은 요일 비교. 단위 원' : '일별 완료 매출. 단위 원'}>
    <defs><linearGradient id={gradient} x2="0" y2="1" gradientUnits="objectBoundingBox">
      <stop offset="0%" stopColor="#318df5" stopOpacity=".36"/><stop offset="100%" stopColor="#7774f4" stopOpacity=".02"/>
    </linearGradient></defs>
    {ticks.map(tick => <g key={tick}>
      <line x1={g.left} x2={g.right} y1={g.y(tick)} y2={g.y(tick)} className={tick === 0 ? 'tf-zero-line' : 'tf-grid-line'}/>
      <text x={g.left-6} y={g.y(tick)+4} textAnchor="end">{compactAmount(tick)}</text>
    </g>)}
    {g.current.map(seg => seg.length > 1 && <polygon key={seg[0].index} fill={'url(#'+gradient+')'}
      points={seg[0].x+','+g.zero+' '+coordinates(seg)+' '+seg.at(-1).x+','+g.zero}/>)}
    {[[g.previous, true], [g.current, false]].map(([segments, previous]) => <g key={String(previous)}>
      {segments.map(seg => <g key={seg[0].index}>
        {seg.length > 1 && <polyline className={previous ? 'tf-previous-line' : 'tf-current-line'} points={coordinates(seg)}/>}
        {seg.map(point => <circle key={point.index} className={'tf-marker'+(previous ? ' previous' : '')} cx={point.x} cy={point.y} r={previous ? 1.8 : 2.7}/>)}
      </g>)}
    </g>)}
    {rows.map((row,index) => <text className={index%2 && index !== rows.length-1 ? 'tf-tick-extra' : undefined} key={row.date}
      x={g.x(index)} y="149" textAnchor="middle">{row.date.slice(5).replace('-', '.')}</text>)}
  </svg>;
}

export function chartNumber(value) {
  if ((typeof value !== 'number' && typeof value !== 'string') || String(value).trim() === '') return null;
  const number = Number(value);
  return Number.isFinite(number) ? number : null;
}

// Signed bars preserve direction and leave missing data unplotted.
export function signedChartBars(rows, read) {
  const values = rows.map(row => chartNumber(read(row)));
  const max = Math.max(1, ...values.filter(value => value !== null).map(Math.abs));
  return values.map(value => value === null ? null : {
    negative: value < 0,
    height: Math.abs(value) / max * 50,
  });
}

// Both periods use one scale. Do not connect missing values or calculate new totals.
export function comparisonChartGeometry(current, previous = []) {
  const rows = current.map(chartNumber);
  const matched = rows.length > 0 && rows.length === previous.length ? previous.map(chartNumber) : [];
  const values = [...rows, ...matched].filter(value => value !== null);
  const min = Math.min(0, ...values);
  const max = Math.max(0, ...values) || (min === 0 ? 1 : 0);
  const left = 48, right = 459, top = 10, bottom = 128;
  const x = index => rows.length === 1 ? (left + right) / 2 : left + index / Math.max(1, rows.length - 1) * (right - left);
  const y = value => bottom - (value - min) / (max - min) * (bottom - top);
  const points = series => series.map((value, index) => value === null ? null : { index, x: x(index), y: y(value) });
  const segments = series => {
    const result = [];
    let latest = [];
    for (const point of points(series)) {
      if (point) { latest.push(point); }
      else if (latest.length) { result.push(latest); latest = []; }
    }
    if (latest.length) result.push(latest);
    return result;
  };
  return { left, right, x, y, zero: y(0), min, max, hasData: values.length > 0, current: segments(rows), previous: segments(matched) };
}

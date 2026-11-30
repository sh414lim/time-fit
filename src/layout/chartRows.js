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

import test from 'node:test';
import assert from 'node:assert/strict';
import { chartNumber, signedChartBars } from '../src/layout/chartRows.js';

test('financial display distinguishes a recorded zero from missing or invalid data', () => {
  for (const value of [null, undefined, '', ' ', false, Infinity, 'not recorded']) assert.equal(chartNumber(value), null);
  assert.equal(chartNumber(0), 0);
  assert.equal(chartNumber('12000'), 12000);
});
test('chart bars preserve magnitude, sign and missing observations on one scale', () => {
  assert.deepEqual(signedChartBars([400, -200, 0, null], value => value), [
    { negative: false, height: 50 },
    { negative: true, height: 25 },
    { negative: false, height: 0 },
    null,
  ]);
});

test('line chart keeps both periods on one signed axis and breaks missing values', async () => {
  const { comparisonChartGeometry } = await import('../src/layout/chartRows.js');
  const g = comparisonChartGeometry([-10, null, 30, 10], [20, 0, null, 15]);
  assert.deepEqual([g.min, g.max], [-10, 30]);
  assert.ok(g.zero < g.y(-10) && g.zero > g.y(30));
  assert.deepEqual(g.current.map(seg => seg.map(p => p.index)), [[0], [2, 3]]);
  assert.deepEqual(g.previous.map(seg => seg.map(p => p.index)), [[0, 1], [3]]);
  assert.equal(g.current[1][0].x, g.x(2));
  assert.equal(comparisonChartGeometry([null]).hasData, false);
  assert.equal(comparisonChartGeometry([0]).hasData, true);
});

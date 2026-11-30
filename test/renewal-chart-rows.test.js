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

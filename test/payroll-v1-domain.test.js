import { test } from 'node:test';
import assert from 'node:assert/strict';
import { day, validateVersions, versionOn } from '../server/payroll/domain.js';
test('policy and contract versions resolve by effective date without retroactive bleed', () => {
  const a={id:'a',approved:true,effectiveFrom:'2026-11-01',effectiveTo:'2026-11-14'};
  const b={id:'b',approved:true,effectiveFrom:'2026-11-15'};
  const list=validateVersions([b,a]);
  assert.equal(versionOn(list,'2026-11-14').id,'a');
  assert.equal(versionOn(list,'2026-11-15').id,'b');
  assert.throws(()=>validateVersions([a,{...b,effectiveFrom:'2026-11-14'}]),/OVERLAPPING/);
  assert.throws(()=>versionOn([{...b,approved:false}],'2026-11-15'),/MISSING/);
  assert.throws(()=>day('2026-02-29'),/INVALID_DATE/);
});

import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import { authContextEvent, readTabView, rememberTabView, webViewKey } from '../src/lib/webNavigationState.js';

const main = readFileSync(new URL('../src/main.jsx', import.meta.url), 'utf8');

test('visited web pages stay mounted when navigating between menus', () => {
  assert.match(main, /const \[visitedScreens, setVisitedScreens\] = useState/);
  assert.match(main, /new Set\(\[\.\.\.retainedScreenIds, active\]\)/);
  assert.match(main, /hidden=\{id !== active\}/);
  assert.match(main, /key=\{`\$\{mode\}:\$\{id\}`\}/);
});

test('preserved pages reset when the signed-in account or business changes', () => {
  assert.match(main, /const visitedScreenScope = `\$\{authContext\.session\?\.user\?\.id/);
  assert.match(main, /authContext\.membership\?\.organization_id \|\| "none"/);
  assert.match(main, /visitedScreenScopeRef\.current !== visitedScreenScope/);
});

test('session notifications on tab return keep the open workspace, but a new account reinitializes it', () => {
  assert.equal(authContextEvent('SIGNED_IN', 'staff-1', 'staff-1'), null);
  assert.equal(authContextEvent('TOKEN_REFRESHED', 'staff-1', 'staff-1'), null);
  assert.equal(authContextEvent('SIGNED_IN', 'staff-1', null), 'sign-in');
  assert.equal(authContextEvent('SIGNED_IN', 'staff-2', 'staff-1'), 'sign-in');
  assert.equal(authContextEvent('SIGNED_OUT', null, 'staff-1'), 'sign-out');
});

test('a reopened page remembers the selected screen only for the same account and business', () => {
  const values = new Map();
  const storage = { setItem: (key, value) => values.set(key, value), getItem: key => values.get(key) };
  const key = webViewKey('staff-1', 'store-1', 'screen:manager');
  rememberTabView(key, 'documents', storage);
  assert.equal(readTabView(key, storage), 'documents');
  assert.equal(readTabView(webViewKey('staff-1', 'store-2', 'screen:manager'), storage), null);
  assert.equal(readTabView(webViewKey('staff-2', 'store-1', 'screen:manager'), storage), null);
});

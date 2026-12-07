import test from 'node:test';
import assert from 'node:assert/strict';
import { createCostingReadHandler } from '../server/api/_costing-reads.js';
import { createCostingGateway } from '../server/domain/costing/rpcClient.js';
import apiRouter, { handlers } from '../pages/api/[...route].js';

const id = n => '00000000-0000-4000-8000-' + String(n).padStart(12, '0');
const org = id(10); const user = id(1); const location = id(30); const item = id(20);
const settings = (overrides = {}) => ({ organizationId: org, pilotApproved: true, stockWriteEnabled: true, posAutoEnabled: false,
  supplierSyncEnabled: false, supplierAutoConfirmEnabled: false, revision: '0', ...overrides });
const summary = (overrides = {}) => ({ organizationId: org, scope: 'authorized_locations', aggregation: 'per_item_location', asOf: '2026-12-07T09:00:00+00:00',
  items: [{ itemId: item, locationId: location, name: '치즈', code: 'CHEESE', locationName: '냉장고', baseUnit: 'g',
    quantityBasis: 'unknown_opening', bookQuantity: null, usableQuantity: null, knownRecordedDelta: '4000.00000000', excludedQuantity: '0',
    lastCountQuantity: null, lastCountedAt: null, revision: '9007199254740993', ledgerSequence: '42', qualityFlags: ['OPENING_UNKNOWN'] }],
  missingLocations: [{ itemId: item, locationId: location }], sourceWatermarks: [], ...overrides });
const res = () => ({ statusCode: 200, headers: {}, body: null,
  status(code) { this.statusCode = code; return this; }, setHeader(key, value) { this.headers[key] = value; }, json(body) { this.body = body; return this; } });
const req = (overrides = {}) => ({ method: 'GET', headers: { authorization: 'Bearer user-test-token' }, query: { organizationId: org }, ...overrides });

function setup(options = {}) {
  const calls = [];
  const gateway = createCostingGateway({ supabaseUrl: 'https://supabase.test', serviceKey: 'private-test-service-key',
    fetchImpl: async (url, input) => {
      calls.push({ url: new URL(url), input }); const path = new URL(url).pathname;
      let body; let status = 200;
      if (path === '/auth/v1/user') { body = options.invalidSession ? { message: 'invalid' } : { id: user }; status = options.invalidSession ? 401 : 200; }
      else if (path === '/rest/v1/timefit_user_organizations') body = [{ id: org, owner_id: options.ownerId || user }];
      else if (path === '/rest/v1/timefit_user_memberships') body = options.noMembership ? [] : [{ organization_id: org, user_id: user, role: options.role || 'employee' }];
      else if (path === '/rest/v1/timefit_user_management_accounts') body = options.account ? [options.account] : [];
      else if (path === '/rest/v1/rpc/timefit_food_module_settings') {
        body = options.settingsMissing ? { message: 'private SQL and private-test-service-key', code: 'PGRST202' } : (options.settings || settings());
        status = options.settingsMissing ? 404 : 200;
      } else if (path === '/rest/v1/rpc/timefit_food_stock_quantities') {
        body = options.rpcDenied ? { message: 'STOCK_SCOPE_FORBIDDEN', code: '42501' } : (options.summary || summary()); status = options.rpcDenied ? 403 : 200;
      } else throw new Error('Unexpected test request: ' + path);
      return new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } });
    } });
  return { calls, gateway, handler: createCostingReadHandler(options.kind || 'summary', { gatewayFactory: () => gateway }) };
}

test('real router registers only implemented costing reads and rejects unauthenticated requests', async () => {
  assert.equal(typeof handlers['costing/stock-summary'], 'function');
  assert.equal(typeof handlers['costing/module-settings'], 'function');
  assert.equal(handlers['costing/stock-receive'], undefined);
  const result = res();
  await apiRouter({ method: 'GET', query: { route: ['costing','stock-summary'], organizationId: org }, headers: {} }, result);
  assert.equal(result.statusCode, 401); assert.equal(result.body.code, 'SESSION_REQUIRED');
  assert.equal(result.headers['Cache-Control'], 'private, no-store');
});

test('unsupported methods and malformed scope do not call an upstream service', async () => {
  const { handler, calls } = setup();
  const method = res(); await handler(req({ method: 'POST' }), method);
  assert.equal(method.statusCode, 405); assert.equal(method.headers.Allow, 'GET');
  const scope = res(); await handler(req({ query: { organizationId: [org] } }), scope);
  assert.equal(scope.statusCode, 400);
  const injection = res(); await handler(req({ query: { organizationId: org, isOwner: 'true' } }), injection);
  assert.equal(injection.statusCode, 400); assert.equal(calls.length, 0);
});

test('user RPC preserves bearer identity, strict filters, unknown opening and bigint precision', async () => {
  const { handler, calls } = setup(); const result = res();
  await handler(req({ query: { organizationId: org, locationId: location, itemId: item } }), result);
  assert.equal(result.statusCode, 200);
  assert.equal(result.body.data.items[0].bookQuantity, null);
  assert.equal(result.body.data.items[0].knownRecordedDelta, '4000');
  assert.equal(result.body.data.items[0].revision, '9007199254740993');
  const rpcs = calls.filter(call => call.url.pathname.includes('/rpc/'));
  assert.equal(rpcs.length, 2);
  for (const call of rpcs) assert.equal(call.input.headers.Authorization, 'Bearer user-test-token');
  assert.deepEqual(JSON.parse(rpcs[1].input.body), { p_organization_id: org, p_location_id: location, p_item_id: item });
});

test('read projection strips sensitive fields from every scope of the upstream response', async () => {
  const raw = summary();
  raw.credentialRef = 'private-secret'; raw.unitCost = '15';
  raw.items[0].estimatedValue = '60000'; raw.items[0].rawSource = 'private-secret'; raw.items[0].unitCost = '15';
  raw.missingLocations[0].storagePath = 'private-secret';
  raw.sourceWatermarks.push({ source: 'POS', status: 'gap', unresolvedCount: 1, fullyProcessedThrough: null, lastSuccessAt: null, leaseToken: 'private-secret' });
  const { handler } = setup({ summary: raw }); const result = res(); await handler(req(), result);
  assert.equal(result.statusCode, 200);
  assert.doesNotMatch(JSON.stringify(result.body), /private-secret|unitCost|estimatedValue|storagePath|leaseToken/);
});

test('disabled module still shows safe settings but never loads quantities', async () => {
  const disabled = settings({ pilotApproved: false, stockWriteEnabled: false, secret: 'private-secret' });
  const a = setup({ settings: disabled }); const denied = res(); await a.handler(req(), denied);
  assert.equal(denied.statusCode, 403); assert.equal(denied.body.code, 'FEATURE_NOT_ENABLED');
  assert.ok(!a.calls.some(call => call.url.pathname.endsWith('stock_quantities')));
  const b = setup({ kind: 'settings', settings: disabled }); const allowed = res(); await b.handler(req(), allowed);
  assert.equal(allowed.statusCode, 200); assert.equal(allowed.body.data.pilotApproved, false);
  assert.doesNotMatch(JSON.stringify(allowed.body), /private-secret/);
});

test('suspended linked manager cannot fall back to legacy manager and accounts are not filtered to active', async () => {
  const a = setup({ ownerId: id(2), role: 'manager', account: { id: id(40), organization_id: org, user_id: user, status: 'suspended' } });
  const result = res(); await a.handler(req(), result);
  assert.equal(result.statusCode, 403); assert.equal(result.body.code, 'SCOPE_FORBIDDEN');
  assert.ok(a.calls.filter(call => call.url.pathname.endsWith('management_accounts')).every(call => !call.url.searchParams.has('status')));
  assert.ok(!a.calls.some(call => call.url.pathname.includes('/rpc/')));
});

test('ordinary employee can reach scoped RPC but location denial is respected', async () => {
  const employee = setup({ ownerId: id(2) }); const allowed = res(); await employee.handler(req(), allowed);
  assert.equal(allowed.statusCode, 200);
  const forbidden = setup({ ownerId: id(2), rpcDenied: true }); const denied = res(); await forbidden.handler(req(), denied);
  assert.equal(denied.statusCode, 403); assert.equal(denied.body.code, 'SCOPE_FORBIDDEN');
  const outsider = setup({ ownerId: id(2), noMembership: true }); const missing = res(); await outsider.handler(req(), missing);
  assert.equal(missing.statusCode, 403); assert.ok(!outsider.calls.some(call => call.url.pathname.includes('/rpc/')));
});

test('missing database functions, malformed upstream data and expired sessions fail safely', async () => {
  const missing = setup({ settingsMissing: true }); const unavailable = res(); await missing.handler(req(), unavailable);
  assert.equal(unavailable.statusCode, 503); assert.doesNotMatch(JSON.stringify(unavailable.body), /private SQL|private-test-service-key/);
  const malformed = summary(); malformed.items[0].knownRecordedDelta = 0;
  const bad = setup({ summary: malformed }); const invalid = res(); await bad.handler(req(), invalid);
  assert.equal(invalid.statusCode, 503); assert.equal(invalid.body.code, 'UPSTREAM_RESPONSE_INVALID');
  const expired = setup({ invalidSession: true }); const session = res(); await expired.handler(req(), session);
  assert.equal(session.statusCode, 401);
  const otherOrg = setup({ summary: summary({ organizationId: id(999) }) }); const mismatch = res(); await otherOrg.handler(req(), mismatch);
  assert.equal(mismatch.statusCode, 503);
});

test('gateway cannot use service authorization for a user read or arbitrary function names', async () => {
  const { gateway, calls } = setup();
  await assert.rejects(gateway.rpcAsUser({ userId: user, token: 'private-test-service-key' }, 'timefit_food_stock_quantities', {}), { code: 'SESSION_REQUIRED' });
  await assert.rejects(gateway.rpcAsUser({ userId: user, token: 'user-test-token' }, 'post_stock_operation', {}), { code: 'RPC_NOT_ALLOWED' });
  assert.equal(calls.length, 0);
});

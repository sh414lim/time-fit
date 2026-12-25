import { probeRegistryReceipt, validDedicatedReceiptOrigin, validLegacyRegistryOrigin } from '../../services/timefit-ax/receipt-envelope.mjs';

const ERROR = 'timefit_ax_registry_unavailable';
const fail = () => { throw new Error(ERROR); };
const LEASE_MS = 180_000;

const dedicated = env => env.TIMEFIT_AX_RECEIPT_ROUTE_MODE === 'registry';

export function receiptRegistryKey(env = process.env) {
  if (!dedicated(env)) return env.TIMEFIT_AX_TRANSPORT_KEY;
  try {
    const { transportKey } = JSON.parse(env.TIMEFIT_AX_RECEIPT_CONNECTION);
    if (typeof transportKey === 'string' && /^[A-Za-z0-9_-]{32,128}$/.test(transportKey)) return transportKey;
  } catch {
    // A dedicated route always uses the dedicated worker's existing key.
  }
  return undefined;
}

export function registryConfigured(env) {
  const stage = env.TIMEFIT_AX_REGISTRY_ENVIRONMENT;
  const suffix = env.TIMEFIT_AX_RECEIPT_REGISTRY_SUFFIX;
  const configured = dedicated(env)
    ? validDedicatedReceiptOrigin('https://receipt.' + suffix, suffix) &&
      (stage === 'staging' || suffix.endsWith('.ts.net'))
    : env.TIMEFIT_AX_ROUTE_MODE === 'registry';
  return configured &&
    (stage === 'production' || stage === 'staging') &&
    (!env.VERCEL_ENV || stage === (env.VERCEL_ENV === 'production' ? 'production' : 'staging')) &&
    /^https:\/\/[a-z0-9]{20}\.supabase\.co$/.test(env.SUPABASE_URL) &&
    Boolean(env.SUPABASE_SERVICE_ROLE_KEY) &&
    /^[A-Za-z0-9_+/.=-]{32,512}$/.test(receiptRegistryKey(env));
}

// Contract in timefit-ax-server/ops/registry_vercel/supabase/001_ax_ops.sql.
// A successful signed AX publication covers chat. Prove receipt ownership
// independently, including immediately before an encrypted dispatch.
export async function resolveReceiptRegistry(env = process.env, fetchImpl = fetch) {
  if (!registryConfigured(env)) fail();
  const stage = env.TIMEFIT_AX_REGISTRY_ENVIRONMENT;
  const key = env.SUPABASE_SERVICE_ROLE_KEY;
  try {
    // The STABLE RPC accepts GET; a saved-receipt check makes zero POSTs.
    const registryPath = dedicated(env)
      ? '/rest/v1/timefit_receipt_endpoints?environment=eq.' + stage + '&select=environment,base_url'
      : '/rest/v1/rpc/timefit_ax_endpoint?p_environment=' + stage;
    const response = await fetchImpl(env.SUPABASE_URL + registryPath, {
      method: 'GET', redirect: 'error', cache: 'no-store', signal: AbortSignal.timeout(5000),
      headers: {
        apikey: key, Accept: 'application/json',
        ...(key.startsWith('sb_secret_') ? {} : { Authorization: 'Bearer ' + key }),
      },
    });
    if (response.status !== 200) fail();
    const row = await response.json();
    if (dedicated(env)) {
      if (!Array.isArray(row) || row.length !== 1 || row[0]?.environment !== stage ||
          !validDedicatedReceiptOrigin(row[0]?.base_url, env.TIMEFIT_AX_RECEIPT_REGISTRY_SUFFIX) ||
          !await probeRegistryReceipt(row[0].base_url, receiptRegistryKey(env), fetchImpl)) fail();
      return row[0].base_url;
    }
    if (!row || row.available !== true || row.environment !== stage ||
        row.serviceKey !== 'timefit-ax' || row.websocketPath !== '/v1/chat/ws' || row.ttlSeconds !== 30 ||
        typeof row.generation !== 'string' || !/^[1-9][0-9]{0,18}$/.test(row.generation) ||
        BigInt(row.generation) > 9223372036854775807n ||
        typeof row.sourceCommit !== 'string' || !/^[0-9a-f]{40}$/.test(row.sourceCommit) ||
        typeof row.releaseId !== 'string' || !/^[A-Za-z0-9][A-Za-z0-9._-]{0,100}$/.test(row.releaseId) ||
        !validLegacyRegistryOrigin(row.baseUrl)) fail();
    const timestamp = value => typeof value === 'string' && /(?:Z|[+-]\d\d:\d\d)$/.test(value) ? Date.parse(value) : NaN;
    const start = timestamp(row.verifiedAt);
    const expires = timestamp(row.validUntil);
    const now = Date.now();
    if (!(start <= now + 5000 && now < expires && expires - start === LEASE_MS)) fail();
    if (!await probeRegistryReceipt(row.baseUrl, receiptRegistryKey(env), fetchImpl) ||
        Date.now() >= Math.min(expires, now + row.ttlSeconds * 1000)) fail();
    return row.baseUrl;
  } catch {
    // Neither the database response nor the old URL is a fallback target.
    fail();
  }
}

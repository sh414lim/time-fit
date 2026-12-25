import { probeRegistryReceipt, validRegistryOrigin } from '../../services/timefit-ax/receipt-envelope.mjs';

const ERROR = 'timefit_ax_registry_unavailable';
const fail = () => { throw new Error(ERROR); };
const LEASE_MS = 180_000;

export function registryConfigured(env) {
  const stage = env.TIMEFIT_AX_REGISTRY_ENVIRONMENT;
  return env.TIMEFIT_AX_ROUTE_MODE === 'registry' &&
    (stage === 'production' || stage === 'staging') &&
    (!env.VERCEL_ENV || stage === (env.VERCEL_ENV === 'production' ? 'production' : 'staging')) &&
    /^https:\/\/[a-z0-9]{20}\.supabase\.co$/.test(env.SUPABASE_URL) &&
    Boolean(env.SUPABASE_SERVICE_ROLE_KEY) &&
    /^[A-Za-z0-9_+/.=-]{32,512}$/.test(env.TIMEFIT_AX_TRANSPORT_KEY);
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
    const response = await fetchImpl(env.SUPABASE_URL + '/rest/v1/rpc/timefit_ax_endpoint?p_environment=' + stage, {
      method: 'GET', redirect: 'error', cache: 'no-store', signal: AbortSignal.timeout(5000),
      headers: {
        apikey: key, Accept: 'application/json',
        ...(key.startsWith('sb_secret_') ? {} : { Authorization: 'Bearer ' + key }),
      },
    });
    if (response.status !== 200) fail();
    const row = await response.json();
    if (!row || row.available !== true || row.environment !== stage ||
        row.serviceKey !== 'timefit-ax' || row.websocketPath !== '/v1/chat/ws' || row.ttlSeconds !== 30 ||
        typeof row.generation !== 'string' || !/^[1-9][0-9]{0,18}$/.test(row.generation) ||
        BigInt(row.generation) > 9223372036854775807n ||
        typeof row.sourceCommit !== 'string' || !/^[0-9a-f]{40}$/.test(row.sourceCommit) ||
        typeof row.releaseId !== 'string' || !/^[A-Za-z0-9][A-Za-z0-9._-]{0,100}$/.test(row.releaseId) ||
        !validRegistryOrigin(row.baseUrl)) fail();
    const timestamp = value => typeof value === 'string' && /(?:Z|[+-]\d\d:\d\d)$/.test(value) ? Date.parse(value) : NaN;
    const start = timestamp(row.verifiedAt);
    const expires = timestamp(row.validUntil);
    const now = Date.now();
    if (!(start <= now + 5000 && now < expires && expires - start === LEASE_MS)) fail();
    if (!await probeRegistryReceipt(row.baseUrl, env.TIMEFIT_AX_TRANSPORT_KEY, fetchImpl) ||
        Date.now() >= Math.min(expires, now + row.ttlSeconds * 1000)) fail();
    return row.baseUrl;
  } catch {
    // Neither the database response nor the old URL is a fallback target.
    fail();
  }
}

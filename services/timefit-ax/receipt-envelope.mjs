// Shared by the server-side web client and the Docker worker. A short-lived
// public hostname can be reassigned even between the probe and the POST.
import { createCipheriv, createDecipheriv, hkdfSync, randomBytes } from 'node:crypto';

const PATH = '/api/timefit/v1/receipt-sessions';
const MAX_REQUEST = 64 * 1024;
const MAX_RESPONSE = 1024 * 1024;
const VERSION = 'timefit-ax-receipt-v1';
const AGE_MS = 30_000;
const fail = () => { throw new Error('receipt_envelope_invalid'); };
const randomId = () => randomBytes(16).toString('hex');

const label = '[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?';
const legacyOrigin = new RegExp('^https://' + label + '\\.(?:ngrok-free\\.app|ngrok\\.app)$');
const receiptOrigin = new RegExp('^https://' + label + '\\.(trycloudflare\\.com|' + label + '\\.ts\\.net)$');

export function validLegacyRegistryOrigin(origin) {
  return typeof origin === 'string' && legacyOrigin.exec(origin)?.[0] === origin;
}

function receiptSuffix(origin) {
  const match = typeof origin === 'string' ? receiptOrigin.exec(origin) : null;
  return match && match[0] === origin ? match[1] : undefined;
}

export function validDedicatedReceiptOrigin(origin, suffix) {
  return typeof suffix === 'string' && receiptSuffix(origin) === suffix;
}

export function validRegistryOrigin(origin) {
  return validLegacyRegistryOrigin(origin) || Boolean(receiptSuffix(origin));
}

function keyFor(key, direction) {
  if (typeof key !== 'string' || key.length < 32 || key.trim() !== key) fail();
  return hkdfSync('sha256', key, VERSION, direction, 32);
}

function seal(key, context, value) {
  const iv = randomBytes(12);
  const cipher = createCipheriv('aes-256-gcm', key, iv);
  cipher.setAAD(Buffer.from(JSON.stringify(context)));
  return Buffer.concat([iv, cipher.update(JSON.stringify(value), 'utf8'), cipher.final(), cipher.getAuthTag()]).toString('base64url');
}

function open(key, context, sealed, limit) {
  if (typeof sealed !== 'string' || sealed.length > Math.ceil((limit + 28) * 4 / 3)) fail();
  const bytes = Buffer.from(sealed, 'base64url');
  if (bytes.length <= 28 || bytes.toString('base64url') !== sealed) fail();
  const decipher = createDecipheriv('aes-256-gcm', key, bytes.subarray(0, 12));
  decipher.setAAD(Buffer.from(JSON.stringify(context)));
  decipher.setAuthTag(bytes.subarray(-16));
  const raw = Buffer.concat([decipher.update(bytes.subarray(12, -16)), decipher.final()]);
  if (raw.length > limit) fail();
  return JSON.parse(raw.toString('utf8'));
}

// Reject exact request replays during the clock window. Business retries get
// fresh envelopes and keep the durable SQLite request id, including on restart.
export function createReceiptReceiver(key) {
  const seen = new Map();
  return ({ method, url, headers }, body) => {
    const origin = headers['x-timefit-ax-origin'];
    const header = headers['x-timefit-ax-envelope'];
    const get = method === 'GET';
    if (!validRegistryOrigin(origin) || headers['x-timefit-ax-key'] !== undefined ||
        (get ? !/^v1\.[A-Za-z0-9_-]+$/.test(header) : header !== 'v1')) fail();
    const sealed = get ? header.slice(3) : body?.sealed;
    const context = [VERSION, origin, method, url];
    const { at, payload } = open(keyFor(key, 'request'), context, sealed, MAX_REQUEST + 64);
    const now = Date.now();
    const nonce = sealed.slice(0, 16);
    if (!Number.isSafeInteger(at) || at > now + 5000 || at <= now - AGE_MS ||
        !payload || typeof payload !== 'object' || Array.isArray(payload) ||
        Buffer.byteLength(JSON.stringify(payload)) > MAX_REQUEST) fail();
    if (get && (!/^(?:probe|lookup)-[0-9a-f]{32}$/.test(url.slice(PATH.length + 1)) ||
        typeof payload.requestId !== 'string' || !/^[A-Za-z0-9:_-]{8,200}$/.test(payload.requestId))) fail();
    for (const [id, expiresAt] of seen) if (expiresAt <= now) seen.delete(id);
    if (seen.has(nonce) || seen.size >= 2048) fail();
    seen.set(nonce, at + AGE_MS);
    return {
      payload,
      reply: (status, result) => ({ sealed: seal(keyFor(key, 'response'), [...context, nonce, status], result) }),
    };
  };
}

async function readSealed(response) {
  // Bound the body before JSON parsing, including chunked or compressed errors.
  const limit = Math.ceil((MAX_RESPONSE + 28) * 4 / 3) + 32;
  const chunks = [];
  let size = 0;
  for await (const chunk of response.body) {
    size += chunk.byteLength;
    if (size > limit) fail();
    chunks.push(chunk);
  }
  return JSON.parse(Buffer.concat(chunks).toString('utf8'))?.sealed;
}

export async function fetchRegistryReceipt(baseUrl, key, {
  payload, lookup = false, probe = false, fetchImpl = fetch, timeout = 10000,
}) {
  if (!validRegistryOrigin(baseUrl)) fail();
  const method = lookup ? 'GET' : 'POST';
  const path = lookup ? PATH + '/' + (probe ? 'probe-' : 'lookup-') + randomId() : PATH;
  const context = [VERSION, baseUrl, method, path];
  const sealed = seal(keyFor(key, 'request'), context, { at: Date.now(), payload });
  const response = await fetchImpl(baseUrl + path, {
    method, redirect: 'error', cache: 'no-store', signal: AbortSignal.timeout(timeout),
    headers: {
      'X-Timefit-Ax-Origin': baseUrl, 'X-Timefit-Ax-Envelope': lookup ? 'v1.' + sealed : 'v1',
      'ngrok-skip-browser-warning': '1', 'Content-Type': 'application/json',
    },
    body: lookup ? undefined : JSON.stringify({ sealed }),
  });
  const result = open(keyFor(key, 'response'), [...context, sealed.slice(0, 16), response.status],
    await readSealed(response), MAX_RESPONSE);
  return Response.json(result, { status: response.status });
}

// Read-only proof for the Mac publisher and for web requests. No real request
// identifier is sent, no image is retrieved and a bare 404 is insufficient.
export async function probeRegistryReceipt(baseUrl, transportKey, fetchImpl = fetch) {
  try {
    if (!validRegistryOrigin(baseUrl)) return false;
    const requestId = 'probe-' + randomId();
    const response = await fetchImpl(baseUrl + PATH + '/' + requestId, {
      method: 'GET', redirect: 'error', cache: 'no-store',
      headers: { 'ngrok-skip-browser-warning': '1' }, signal: AbortSignal.timeout(4000),
    });
    await response.body?.cancel();
    if (response.status !== 401) return false;
    const proof = await fetchRegistryReceipt(baseUrl, transportKey, {
      payload: { requestId }, lookup: true, probe: true, fetchImpl, timeout: 4000,
    });
    const payload = await proof.json();
    return proof.status === 404 && payload?.state === 'FAILED' && payload?.errorCode === 'not_found';
  } catch {
    return false;
  }
}

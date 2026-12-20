import { createHash, randomUUID, timingSafeEqual } from 'node:crypto';
import dns from 'node:dns/promises';
import http from 'node:http';
import https from 'node:https';
import net from 'node:net';
import { pathToFileURL } from 'node:url';
import { analyzeWithLlm, analyzeWithCodex } from './receipt-llm.mjs';
import { prepareReceiptFrames } from './receipt-images.mjs';
import { createReceiptReceiver } from './receipt-envelope.mjs';
import { createSqliteIdempotencyStore } from './sqlite-idempotency.mjs';

const MAX_BODY_BYTES = 64 * 1024;
const MAX_IMAGE_BYTES = 10 * 1024 * 1024;
const MAX_RECEIPT_BYTES = 32 * 1024 * 1024;
const MAX_IMAGES = 20;
const REQUEST_DEADLINE_MS = 50_000;
const MAX_CACHE_ENTRIES = 500;
const IDEMPOTENCY_COLLECTION = 'timefit_ax_idempotency';
const IDEMPOTENCY_LEASE_MS = 2 * 60 * 1000;
const IDEMPOTENCY_TTL_MS = 24 * 60 * 60 * 1000;
const RECEIPT_SESSIONS_PATH = '/api/timefit/v1/receipt-sessions';
const RECEIPT_LOOKUP_PREFIX = RECEIPT_SESSIONS_PATH + '/';
const REQUEST_ID = /^[A-Za-z0-9:_-]{8,200}$/;
const IMAGE_TYPES = new Set(['image/jpeg', 'image/png', 'image/webp', 'image/gif', 'image/tiff', 'application/pdf']);

const json = (res, status, body) => {
  const data = JSON.stringify(res.sealReceipt ? res.sealReceipt(status, body) : body);
  res.writeHead(status, { 'Content-Type': 'application/json; charset=utf-8', 'Content-Length': Buffer.byteLength(data), 'Cache-Control': 'no-store' });
  res.end(data);
};

const safeEqual = (actual, expected) => {
  const left = Buffer.from(String(actual || ''));
  const right = Buffer.from(String(expected || ''));
  return left.length === right.length && timingSafeEqual(left, right);
};

const privateIp = address => {
  if (!net.isIP(address)) return true;
  if (address === '::1' || address === '::' || address.startsWith('fe80:') || address.startsWith('fc') || address.startsWith('fd')) return true;
  if (net.isIPv4(address)) {
    const [a, b] = address.split('.').map(Number);
    return a === 10 || a === 127 || a === 0 || (a === 169 && b === 254) || (a === 172 && b >= 16 && b <= 31) || (a === 192 && b === 168) || a >= 224;
  }
  return address.startsWith('::ffff:') && privateIp(address.slice(7));
};

const readBody = (req, limit = MAX_BODY_BYTES) => new Promise((resolve, reject) => {
  const chunks = [];
  let size = 0;
  req.on('data', chunk => {
    size += chunk.length;
    if (size > limit) {
      reject(Object.assign(new Error('request_too_large'), { status: 413 }));
      req.destroy();
      return;
    }
    chunks.push(chunk);
  });
  req.on('end', () => {
    try { resolve(JSON.parse(Buffer.concat(chunks).toString('utf8') || '{}')); }
    catch { reject(Object.assign(new Error('invalid_json'), { status: 400 })); }
  });
  req.on('error', reject);
});

export function validateReceiptRequest(body) {
  const requestId = String(body?.requestId || '');
  const organizationId = String(body?.organizationId || '');
  const documentId = String(body?.documentId || '');
  const imageUrls = Array.isArray(body?.imageUrls) ? body.imageUrls.map(value => String(value || '')) : [];
  if (!REQUEST_ID.test(requestId)) throw Object.assign(new Error('invalid_request_id'), { status: 400 });
  if (!organizationId || organizationId.length > 200 || !documentId || documentId.length > 200) throw Object.assign(new Error('invalid_document'), { status: 400 });
  if (!imageUrls.length || imageUrls.length > MAX_IMAGES) throw Object.assign(new Error('invalid_images'), { status: 400 });
  for (const value of imageUrls) {
    if (!value || value.length > 4096) throw Object.assign(new Error('invalid_image_url'), { status: 400 });
    let parsed;
    try { parsed = new URL(value); } catch { throw Object.assign(new Error('invalid_image_url'), { status: 400 }); }
    if (parsed.protocol !== 'https:' || parsed.username || parsed.password || parsed.hash) throw Object.assign(new Error('invalid_image_url'), { status: 400 });
  }
  return { requestId, organizationId, documentId, imageUrls };
}

async function publicAddresses(hostname) {
  const addresses = await dns.lookup(hostname, { all: true, verbatim: true });
  if (!addresses.length || addresses.some(item => privateIp(item.address))) throw Object.assign(new Error('image_host_not_public'), { status: 400 });
  return addresses;
}

export async function downloadImage(value, { signal } = {}) {
  const url = new URL(value);
  const addresses = await publicAddresses(url.hostname);
  signal?.throwIfAborted();
  const allowed = new Set(addresses.map(item => item.address));
  return new Promise((resolve, reject) => {
    const agent = new https.Agent({
      keepAlive: false,
      lookup: (hostname, options, callback) => {
        dns.lookup(hostname, { all: true, verbatim: true }).then(current => {
          if (!current.length || current.some(item => privateIp(item.address) || !allowed.has(item.address))) return callback(Object.assign(new Error('image_dns_changed'), { status: 400 }));
          if (options?.all) callback(null, current);
          else callback(null, current[0].address, current[0].family);
        }, callback);
      },
    });
    const request = https.request(url, { method: 'GET', agent, signal, timeout: 12_000, headers: { Accept: 'image/*,application/pdf;q=0.5', 'User-Agent': 'Timefit-AX/1.0' } }, response => {
      const status = Number(response.statusCode || 0);
      if (status >= 300 && status < 400) { response.resume(); return reject(Object.assign(new Error('image_redirect_rejected'), { status: 400 })); }
      if (status !== 200) { response.resume(); return reject(Object.assign(new Error(`image_download_${status}`), { status: 422 })); }
      const contentType = String(response.headers['content-type'] || '').split(';')[0].toLowerCase();
      if (!IMAGE_TYPES.has(contentType)) { response.resume(); return reject(Object.assign(new Error('image_content_type_rejected'), { status: 415 })); }
      const declared = Number(response.headers['content-length'] || 0);
      if (declared > MAX_IMAGE_BYTES) { response.resume(); return reject(Object.assign(new Error('image_too_large'), { status: 413 })); }
      const chunks = [];
      let size = 0;
      response.on('data', chunk => {
        size += chunk.length;
        if (size > MAX_IMAGE_BYTES) return response.destroy(Object.assign(new Error('image_too_large'), { status: 413 }));
        chunks.push(chunk);
      });
      response.on('end', () => resolve({ content: Buffer.concat(chunks), contentType }));
      response.on('error', reject);
    });
    request.on('timeout', () => request.destroy(Object.assign(new Error('image_download_timeout'), { status: 504 })));
    request.on('error', reject);
    request.end();
  });
}

let accessTokenCache = null;

async function metadataAccessToken() {
  if (accessTokenCache?.expiresAt > Date.now() + 60_000) return accessTokenCache.value;
  const response = await fetch('http://metadata.google.internal/computeMetadata/v1/instance/service-accounts/default/token', {
    headers: { 'Metadata-Flavor': 'Google' }, signal: AbortSignal.timeout(5_000),
  });
  if (!response.ok) throw Object.assign(new Error('google_auth_unavailable'), { status: 503 });
  const body = await response.json();
  if (!body.access_token) throw Object.assign(new Error('google_auth_unavailable'), { status: 503 });
  accessTokenCache = { value: body.access_token, expiresAt: Date.now() + Math.max(60, Number(body.expires_in || 300)) * 1000 };
  return body.access_token;
}

export async function visionAnnotations(images) {
  const token = await metadataAccessToken();
  const response = await fetch('https://vision.googleapis.com/v1/images:annotate', {
    method: 'POST',
    headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json', 'X-Goog-User-Project': process.env.GOOGLE_CLOUD_PROJECT || 'team-bro' },
    body: JSON.stringify({ requests: images.map(image => ({ image: { content: image.content.toString('base64') }, features: [{ type: 'DOCUMENT_TEXT_DETECTION' }] })) }),
    signal: AbortSignal.timeout(45_000),
  });
  const body = await response.json().catch(() => ({}));
  if (!response.ok) throw Object.assign(new Error(body.error?.message || `google_vision_${response.status}`), { status: 502 });
  if (body.responses?.some(item => item.error)) throw Object.assign(new Error(body.responses.find(item => item.error)?.error?.message || 'google_vision_failed'), { status: 502 });
  return body.responses || [];
}

const numberValue = value => {
  const cleaned = String(value || '').replace(/[^0-9.-]/g, '').replace(/[,.](?=\d{3}(?:\D|$))/g, '');
  const number = Number(cleaned);
  return Number.isFinite(number) ? number : null;
};

const RECEIPT_METADATA_LINE = /^(?:영수증|매출전표|거래\s*명세서|사업자|business(?:\s+registration)?\s*(?:no\.?|number)|대표|전화|주소|date(?:\s|:|$)|time(?:\s|:|$)|승인번호|승인\s*no\.?|approval\s*(?:no\.?|number)|카드번호|카드|card(?:\s*(?:no\.?|number))?|결제금액|받을금액|총\s*금액|총액|합\s*계|total(?:\s*amount)?|amount(?:\s|:|$))/i;
const TOTAL_LABEL_LINE = /^(?:총\s*금액|총액|합\s*계|total(?:\s*amount)?)\s*[:：]?$/i;
const MONEY_LINE = /^(?:KRW\s*)?[₩￦]?\s*([0-9][0-9,.]*)\s*(?:원|KRW)?$/i;

const receiptLineItems = lines => {
  const items = [];
  const totalLabelIndex = lines.findIndex(line => TOTAL_LABEL_LINE.test(line));
  const headerEnd = totalLabelIndex >= 0 ? totalLabelIndex : lines.length;
  let itemStart = 0;
  for (let index = 0; index < headerEnd; index += 1) {
    if (RECEIPT_METADATA_LINE.test(lines[index])) itemStart = index + 1;
  }
  const append = (name, amount, rawText) => {
    const normalizedName = String(name || '').replace(/\s+/g, ' ').trim();
    const normalizedAmount = numberValue(amount);
    if (!normalizedName || normalizedName.length > 120 || !/[가-힣A-Za-z]/.test(normalizedName) || RECEIPT_METADATA_LINE.test(normalizedName)) return;
    if (!Number.isFinite(normalizedAmount) || normalizedAmount <= 0) return;
    items.push({ name: normalizedName, quantity: null, unitPrice: null, amount: normalizedAmount, confidence: 0.68, rawText });
  };
  for (let index = itemStart; index < lines.length; index += 1) {
    if (totalLabelIndex >= 0 && index >= totalLabelIndex) break;
    const line = lines[index];
    if (RECEIPT_METADATA_LINE.test(line)) continue;
    const inline = line.match(/^(.+?[가-힣A-Za-z][^\n]*?)\s+(?:KRW\s*)?[₩￦]?\s*([0-9][0-9,.]*)\s*(?:원|KRW)?$/i);
    if (inline) {
      append(inline[1], inline[2], line);
      continue;
    }
    const next = lines[index + 1];
    const adjacentAmount = next?.match(MONEY_LINE);
    if (adjacentAmount) {
      append(line, adjacentAmount[1], `${line} ${next}`);
      if (items.at(-1)?.rawText === `${line} ${next}`) index += 1;
    }
  }
  if (!items.length) {
    if (totalLabelIndex > 0) {
      const names = lines.slice(itemStart, totalLabelIndex).filter(line => !RECEIPT_METADATA_LINE.test(line) && /[가-힣A-Za-z]/.test(line));
      const amounts = lines.slice(totalLabelIndex + 1).map(line => line.match(MONEY_LINE)?.[1]).filter(Boolean);
      names.forEach((name, index) => append(name, amounts[index], `${name} ${amounts[index] || ''}`.trim()));
    }
  }
  return items.map(({ rawText, ...item }) => item);
};

export function parseReceiptText(rawText) {
  const text = String(rawText || '');
  const lines = text.split(/\r?\n/).map(line => line.trim()).filter(Boolean);
  const dateMatch = text.match(/(20\d{2})[.\/-]\s*(\d{1,2})[.\/-]\s*(\d{1,2})/);
  const timeMatch = text.match(/(?:^|\s)([01]?\d|2[0-3]):([0-5]\d)(?::[0-5]\d)?(?:\s|$)/m);
  const business = text.match(/(?:사업자(?:등록)?번호|사업자|business(?:\s+registration)?\s*(?:no\.?|number))\s*[:：]?\s*(\d{3})[- ]?(\d{2})[- ]?(\d{5})/i);
  const approval = text.match(/(?:승인번호|승인\s*No\.?|approval\s*(?:no\.?|number))\s*[:：]?\s*([0-9A-Za-z-]{4,})/i);
  const card = text.match(/(?:카드번호|카드|card(?:\s*(?:no\.?|number))?)\s*[:：]?\s*(?:[*Xx#-]+\s*)?(\d{4})(?!\d)/i);
  const labelled = [...text.matchAll(/(?:금일\s*매출액|결제금액|받을금액|총\s*금액|총액|합\s*계|total(?:\s*amount)?|amount)\s*[:：]?\s*(?:KRW\s*)?[₩￦]?\s*([0-9][0-9,.]*)/gi)].map(match => numberValue(match[1])).filter(value => Number.isFinite(value) && value > 0);
  const currency = [...text.matchAll(/[₩￦]\s*([0-9][0-9,.]*)/g)].map(match => numberValue(match[1])).filter(value => Number.isFinite(value) && value > 0);
  const looseAmounts = lines.map(line => line.match(MONEY_LINE)?.[1]).map(numberValue).filter(value => Number.isFinite(value) && value > 0);
  const totalAmount = labelled.at(-1) || (currency.length ? Math.max(...currency) : null) || looseAmounts.at(-1) || null;
  const merchantName = lines.find(line => !RECEIPT_METADATA_LINE.test(line) && /[가-힣A-Za-z]/.test(line)) || null;
  const transactionDate = dateMatch ? `${dateMatch[1]}-${dateMatch[2].padStart(2, '0')}-${dateMatch[3].padStart(2, '0')}` : null;
  const missing = [!merchantName && 'merchant_name', !transactionDate && 'transaction_date', !totalAmount && 'total_amount'].filter(Boolean);
  return {
    documentType: 'receipt', merchantName,
    merchantBusinessNumber: business ? `${business[1]}-${business[2]}-${business[3]}` : null,
    transactionDate, transactionTime: timeMatch ? `${timeMatch[1].padStart(2, '0')}:${timeMatch[2]}` : null,
    totalAmount, supplyAmount: null, vatAmount: null,
    approvalNumber: approval?.[1] || null, cardLast4: card?.[1] || null,
    currency: 'KRW', paymentMethod: card ? 'corporate_card' : null,
    rawText: text.slice(0, 100_000), lineItems: receiptLineItems(lines),
    confidence: missing.length ? 0.58 : 0.86,
    fieldConfidence: { merchantName: merchantName ? 0.72 : 0, transactionDate: transactionDate ? 0.9 : 0, totalAmount: totalAmount ? 0.85 : 0 },
    warnings: missing.map(field => `missing_${field}`),
  };
}

async function downloadReceiptImages(imageUrls, { signal, maxBytes = Infinity } = {}) {
  const images = [];
  let size = 0;
  for (const value of imageUrls) {
    const image = await downloadImage(value, { signal });
    size += image.content.length;
    if (size > maxBytes) throw Object.assign(new Error('receipt_images_too_large'), { status: 413 });
    images.push(image);
  }
  return images;
}

async function analyzePreparedReceiptImages(images, { signal } = {}) {
  const backend = process.env.TIMEFIT_AX_LLM_BACKEND || 'openai';
  if (!['openai','codex'].includes(backend)) throw new Error('receipt_llm_backend_invalid');
  return backend === 'codex' ? analyzeWithCodex(images, { signal }) : analyzeWithLlm(images, { signal });
}

function originalImageDigest(images) {
  const digest = createHash('sha256');
  for (const image of images) digest.update(image.content);
  return digest.digest('hex');
}

export async function analyzeReceiptImages(imageUrls) {
  const images = await downloadReceiptImages(imageUrls, { maxBytes: MAX_RECEIPT_BYTES });
  const prepared = await prepareReceiptFrames(images);
  return { ...await analyzePreparedReceiptImages(prepared.frames), imageContentSha256: originalImageDigest(images), receiptPages: prepared.pages };
}

function contentFingerprint(input, images) {
  const pages = images.map(({ content, contentType }) => [contentType, createHash('sha256').update(content).digest('hex')]);
  return createHash('sha256').update(JSON.stringify([input.organizationId, input.documentId, pages])).digest('hex');
}

export function createMemoryIdempotencyStore() {
  const cache = new Map();
  const pending = new Map();
  const remember = (key, value) => {
    cache.set(key, value);
    if (cache.size > MAX_CACHE_ENTRIES) cache.delete(cache.keys().next().value);
  };
  return {
    async lookup(requestId) {
      const known = cache.get(requestId);
      if (known) return { state: 'cached', payload: known.payload };
      return { state: pending.has(requestId) ? 'pending' : 'missing' };
    },
    async claim({ requestId, fingerprint }) {
      const known = cache.get(requestId);
      if (known?.fingerprint !== undefined && known.fingerprint !== fingerprint) return { state: 'conflict' };
      if (known) return { state: 'cached', payload: known.payload };
      if (pending.has(requestId)) return { state: 'pending' };
      const owner = randomUUID();
      pending.set(requestId, { fingerprint, owner });
      return { state: 'claimed', owner };
    },
    async complete({ requestId, fingerprint, owner, payload }) {
      const active = pending.get(requestId);
      if (!active || active.fingerprint !== fingerprint || active.owner !== owner) throw Object.assign(new Error('idempotency_claim_lost'), { status: 503 });
      remember(requestId, { fingerprint, payload });
      pending.delete(requestId);
    },
    async release({ requestId, owner }) {
      if (pending.get(requestId)?.owner === owner) pending.delete(requestId);
    },
  };
}

const firestoreValue = (fields, name) => {
  const value = fields?.[name];
  return value?.stringValue ?? value?.timestampValue ?? null;
};

export function createFirestoreIdempotencyStore({
  projectId = process.env.GOOGLE_CLOUD_PROJECT || 'team-bro',
  tokenProvider = metadataAccessToken,
  fetchImpl = fetch,
  now = () => Date.now(),
} = {}) {
  const documentsUrl = `https://firestore.googleapis.com/v1/projects/${encodeURIComponent(projectId)}/databases/(default)/documents/${IDEMPOTENCY_COLLECTION}`;
  const call = async (url, options = {}) => {
    const token = await tokenProvider();
    const response = await fetchImpl(url, {
      ...options,
      headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json', ...(options.headers || {}) },
      signal: options.signal || AbortSignal.timeout(8_000),
    });
    const text = await response.text();
    let body = {};
    try { body = text ? JSON.parse(text) : {}; } catch { body = {}; }
    return { response, body };
  };
  const unavailable = code => Object.assign(new Error(code), { status: 503 });
  const documentUrl = requestId => `${documentsUrl}/${createHash('sha256').update(requestId).digest('hex')}`;
  const cachedResult = fields => {
    try { return { state: 'cached', payload: JSON.parse(firestoreValue(fields, 'payloadJson') || '') }; }
    catch { throw unavailable('idempotency_store_payload_invalid'); }
  };
  const pendingDocument = ({ requestId, fingerprint, owner }) => ({
    fields: {
      requestId: { stringValue: requestId }, fingerprint: { stringValue: fingerprint }, owner: { stringValue: owner }, state: { stringValue: 'PENDING' },
      leaseExpiresAt: { timestampValue: new Date(now() + IDEMPOTENCY_LEASE_MS).toISOString() },
      expireAt: { timestampValue: new Date(now() + IDEMPOTENCY_TTL_MS).toISOString() },
    },
  });

  const claim = async ({ requestId, fingerprint }, retry = true) => {
    const owner = randomUUID();
    const id = createHash('sha256').update(requestId).digest('hex');
    const created = await call(`${documentsUrl}?documentId=${id}`, { method: 'POST', body: JSON.stringify(pendingDocument({ requestId, fingerprint, owner })) });
    if (created.response.status === 200) return { state: 'claimed', owner, updateTime: created.body.updateTime };
    if (created.response.status !== 409) throw unavailable(`idempotency_store_create_${created.response.status}`);

    const existing = await call(documentUrl(requestId));
    if (!existing.response.ok) throw unavailable(`idempotency_store_read_${existing.response.status}`);
    const fields = existing.body.fields || {};
    if (firestoreValue(fields, 'fingerprint') !== fingerprint) return { state: 'conflict' };
    const state = firestoreValue(fields, 'state');
    if (state === 'SUCCEEDED') return cachedResult(fields);
    const leaseExpiresAt = Date.parse(firestoreValue(fields, 'leaseExpiresAt') || '');
    if (state === 'PENDING' && Number.isFinite(leaseExpiresAt) && leaseExpiresAt > now()) return { state: 'pending' };
    if (!retry || !existing.body.updateTime) throw unavailable('idempotency_store_stale_claim');

    const removed = await call(`${documentUrl(requestId)}?currentDocument.updateTime=${encodeURIComponent(existing.body.updateTime)}`, { method: 'DELETE' });
    if (![200, 404].includes(removed.response.status)) return { state: 'pending' };
    return claim({ requestId, fingerprint }, false);
  };

  return {
    claim,
    async lookup(requestId) {
      const existing = await call(documentUrl(requestId));
      if (existing.response.status === 404) return { state: 'missing' };
      if (!existing.response.ok) throw unavailable(`idempotency_store_read_${existing.response.status}`);
      const fields = existing.body.fields || {};
      const state = firestoreValue(fields, 'state');
      if (state === 'SUCCEEDED') return cachedResult(fields);
      const leaseExpiresAt = Date.parse(firestoreValue(fields, 'leaseExpiresAt') || '');
      return { state: state === 'PENDING' && leaseExpiresAt > now() ? 'pending' : 'unknown' };
    },
    async complete({ requestId, owner, updateTime, payload }) {
      const query = new URLSearchParams();
      for (const field of ['state', 'payloadJson', 'expireAt']) query.append('updateMask.fieldPaths', field);
      query.set('currentDocument.updateTime', updateTime);
      const completed = await call(`${documentUrl(requestId)}?${query}`, {
        method: 'PATCH',
        body: JSON.stringify({ fields: {
          state: { stringValue: 'SUCCEEDED' }, payloadJson: { stringValue: JSON.stringify(payload) },
          expireAt: { timestampValue: new Date(now() + IDEMPOTENCY_TTL_MS).toISOString() },
        } }),
      });
      if (!completed.response.ok || firestoreValue(completed.body.fields, 'state') !== 'SUCCEEDED') throw unavailable(`idempotency_store_complete_${completed.response.status}`);
      if (firestoreValue(completed.body.fields, 'payloadJson') !== JSON.stringify(payload)) throw unavailable('idempotency_store_complete_invalid');
      if (firestoreValue(completed.body.fields, 'owner') && firestoreValue(completed.body.fields, 'owner') !== owner) throw unavailable('idempotency_claim_lost');
    },
    async release({ requestId, updateTime }) {
      if (!updateTime) return;
      const removed = await call(`${documentUrl(requestId)}?currentDocument.updateTime=${encodeURIComponent(updateTime)}`, { method: 'DELETE' });
      if (![200, 404, 409].includes(removed.response.status)) throw unavailable(`idempotency_store_release_${removed.response.status}`);
    },
  };
}

function defaultIdempotencyStore() {
  switch (process.env.TIMEFIT_AX_IDEMPOTENCY_BACKEND || 'memory') {
    case 'firestore': return createFirestoreIdempotencyStore();
    case 'sqlite': return createSqliteIdempotencyStore(process.env.TIMEFIT_AX_SQLITE_PATH);
    case 'memory': return createMemoryIdempotencyStore();
    default: throw new Error('timefit_ax_idempotency_backend_invalid');
  }
}

async function lookupReceipt(res, idempotencyStore, id) {
  let requestId;
  try { requestId = decodeURIComponent(id); }
  catch { return json(res, 400, { state: 'FAILED', errorCode: 'invalid_request_id' }); }
  if (!REQUEST_ID.test(requestId)) return json(res, 400, { state: 'FAILED', errorCode: 'invalid_request_id' });
  try {
    const result = await idempotencyStore.lookup(requestId);
    switch (result.state) {
      case 'cached': return json(res, 200, result.payload);
      case 'missing': return json(res, 404, { state: 'FAILED', errorCode: 'not_found' });
      case 'pending': return json(res, 409, { state: 'FAILED', errorCode: 'request_in_progress' });
      case 'unknown': return json(res, 503, { state: 'FAILED', errorCode: 'receipt_outcome_unknown' });
    }
  } catch {
    console.error('timefit_ax_lookup_failed');
  }
  return json(res, 503, { state: 'FAILED', errorCode: 'receipt_lookup_unavailable' });
}

export function createTimefitAxServer({
  transportKey = process.env.TIMEFIT_AX_TRANSPORT_KEY,
  imageOrigin = process.env.TIMEFIT_AX_IMAGE_ORIGIN,
  analyzeImages = analyzeReceiptImages,
  prepareImages = downloadReceiptImages,
  prepareFrames = prepareReceiptFrames,
  analyzePrepared = analyzePreparedReceiptImages,
  idempotencyStore = defaultIdempotencyStore(),
} = {}) {
  if (!transportKey || transportKey.length < 32) throw new Error('TIMEFIT_AX_TRANSPORT_KEY must contain at least 32 characters');
  if (imageOrigin && (!imageOrigin.startsWith('https://') || new URL(imageOrigin).origin !== imageOrigin)) throw new Error('timefit_ax_image_origin_invalid');
  const receive = createReceiptReceiver(transportKey);
  const durable = typeof idempotencyStore.beginDispatch === 'function';
  let busy = false;
  let closeWhenIdle = false;
  const server = http.createServer(durable ? { requestTimeout: 10_000, connectionsCheckingInterval: 1000 } : {}, async (req, res) => {
    if (req.method === 'GET' && (req.url === '/health' || req.url === '/healthz')) return json(res, 200, { ok: true, service: 'timefit-ax', provider: (process.env.TIMEFIT_AX_LLM_BACKEND || 'openai') === 'codex' ? 'codex_image' : 'openai_image' });
    const isLookup = req.method === 'GET' && req.url.startsWith(RECEIPT_LOOKUP_PREFIX);
    const isAnalysis = req.method === 'POST' && req.url === RECEIPT_SESSIONS_PATH;
    if (!isLookup && !isAnalysis) return json(res, 404, { state: 'FAILED', errorCode: 'not_found' });
    let sealedInput;
    if (req.headers['x-timefit-ax-envelope'] !== undefined || req.headers['x-timefit-ax-origin'] !== undefined) {
      try {
        const result = receive(req, isAnalysis ? await readBody(req, 88 * 1024) : null);
        sealedInput = result.payload;
        res.sealReceipt = result.reply;
      } catch {
        return json(res, 401, { state: 'FAILED', errorCode: 'unauthorized' });
      }
    } else if (!safeEqual(req.headers['x-timefit-ax-key'], transportKey)) {
      return json(res, 401, { state: 'FAILED', errorCode: 'unauthorized' });
    }
    if (isLookup) return lookupReceipt(res, idempotencyStore, sealedInput?.requestId ?? req.url.slice(RECEIPT_LOOKUP_PREFIX.length));
    if (durable && busy) return json(res, 503, { state: 'FAILED', errorCode: 'receipt_worker_busy' });
    if (durable) busy = true;
    const signal = durable ? AbortSignal.timeout(REQUEST_DEADLINE_MS) : undefined;
    let claim;
    let input;
    let fingerprint;
    let dispatched = false;
    try {
      input = validateReceiptRequest(sealedInput ?? await readBody(req));
      if (imageOrigin && input.imageUrls.some(value => {
        const url = new URL(value);
        return url.origin !== imageOrigin || !url.pathname.startsWith('/storage/v1/object/sign/timefit-finance-documents/');
      })) throw Object.assign(new Error('image_origin_not_allowed'), { status: 400 });
      const images = durable ? await prepareImages(input.imageUrls, { signal, maxBytes: MAX_RECEIPT_BYTES }) : null;
      if (images?.some(image => !['image/jpeg', 'image/png', 'image/webp', 'image/gif'].includes(image.contentType))) {
        throw Object.assign(new Error('receipt_llm_image_type_unsupported'), { status: 415 });
      }
      fingerprint = durable ? contentFingerprint(input, images) : createHash('sha256').update(JSON.stringify(input)).digest('hex');
      claim = await idempotencyStore.claim({ requestId: input.requestId, fingerprint });
      if (claim.state === 'conflict') return json(res, 409, { state: 'FAILED', errorCode: 'request_id_conflict' });
      if (claim.state === 'cached') return json(res, 200, claim.payload);
      if (claim.state === 'pending') return json(res, 409, { state: 'FAILED', errorCode: 'request_in_progress' });
      if (claim.state === 'unknown') return json(res, 503, { state: 'FAILED', errorCode: 'receipt_outcome_unknown' });
      if (claim.state !== 'claimed') throw Object.assign(new Error('idempotency_store_invalid'), { status: 503 });
      const prepared = durable ? await prepareFrames(images, { signal }) : null;
      if (durable) {
        signal.throwIfAborted();
        await idempotencyStore.beginDispatch({ requestId: input.requestId, owner: claim.owner });
        dispatched = true;
        console.info('timefit_ax_dispatched', { requestId: input.requestId });
      }
      const result = prepared ? await analyzePrepared(prepared.frames, { signal }) : await analyzeImages(input.imageUrls);
      const payload = {
        requestId: input.requestId, state: 'SUCCEEDED', extraction: result.extraction,
        imageContentSha256: durable ? originalImageDigest(images) : result.imageContentSha256,
        receiptPages: prepared?.pages || result.receiptPages, promptVersion: result.promptVersion,
        provider: result.provider, model: result.model,
      };
      await idempotencyStore.complete({ requestId: input.requestId, fingerprint, owner: claim.owner, updateTime: claim.updateTime, payload });
      console.info('timefit_ax_succeeded', { requestId: input.requestId });
      return json(res, 200, payload);
    } catch (error) {
      if (claim?.state === 'claimed' && input?.requestId) {
        try { await idempotencyStore.release({ requestId: input.requestId, fingerprint, owner: claim.owner, updateTime: claim.updateTime }); }
        catch { console.error('timefit_ax_idempotency_release_failed', { requestId: input.requestId }); }
      }
      const status = dispatched ? 503 : Number(error.status || 500);
      const message = String(error.message || 'analysis_failed');
      const code = dispatched ? 'receipt_outcome_unknown' : /^[a-z0-9_]{1,120}$/.test(message) ? message : 'analysis_failed';
      console.error('timefit_ax_failed', { status, code });
      return json(res, status >= 400 && status <= 599 ? status : 500, { state: 'FAILED', errorCode: code, error: status >= 500 ? '영수증 분석을 완료하지 못했습니다.' : code });
    } finally {
      if (durable) {
        busy = false;
        if (closeWhenIdle) idempotencyStore.close();
      }
    }
  });
  if (idempotencyStore.close) {
    server.once('close', () => {
      if (busy) closeWhenIdle = true;
      else idempotencyStore.close();
    });
  }
  return server;
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const port = Number(process.env.PORT || 8080);
  if (process.env.TIMEFIT_AX_IDEMPOTENCY_BACKEND === 'sqlite') {
    process.umask(0o077);
    if (!process.env.TIMEFIT_AX_IMAGE_ORIGIN) throw new Error('timefit_ax_image_origin_required');
    if ((process.env.TIMEFIT_AX_LLM_BACKEND || 'openai') === 'openai' && (!process.env.LLM_API_KEY || !process.env.LLM_MODEL)) throw new Error('receipt_llm_not_configured');
  }
  const server = createTimefitAxServer().listen(port, '0.0.0.0', () => console.info('timefit_ax_listening', { port }));
  process.once('SIGTERM', () => { server.close(); });
}

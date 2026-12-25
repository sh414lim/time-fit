import { isIP } from 'node:net';
import { randomUUID } from 'node:crypto';
import { fetchRegistryReceipt } from '../../services/timefit-ax/receipt-envelope.mjs';
import { receiptRegistryKey, registryConfigured, resolveReceiptRegistry } from './_receipt-registry.js';
import { serviceHeaders } from './_finance-server.js';
import { validateReceiptExtraction } from './_receipt-llm.js';

const STORAGE_BUCKET = 'timefit-finance-documents';
const LOOPBACK_HOSTS = new Set(['127.0.0.1', 'localhost', '[::1]', '::1']);
const MAX_AX_RESPONSE_BYTES = 1024 * 1024;
const REQUEST_ID_PATTERN = /^[A-Za-z0-9:_-]{1,100}$/;
const FIELD_ISSUE_FIELDS = new Set(['document', 'merchantName', 'recipientName', 'transactionDate', 'totalAmount', 'supplyAmount', 'vatAmount', 'lineItems', 'name', 'quantity', 'unit', 'unitPrice', 'amount']);
const FIELD_ISSUE_REASONS = new Set(['unreadable', 'ambiguous', 'missing_page', 'multiple_documents']);
const FIELD_ISSUE_REGIONS = new Set(['header', 'items', 'totals', 'page']);
const hostList = value => new Set(String(value || '').split(',').map(item => item.trim().toLowerCase()).filter(Boolean));
const isObject = value => value !== null && typeof value === 'object' && !Array.isArray(value);

export const RECEIPT_OUTCOME_UNKNOWN = 'receipt_outcome_unknown';
export const RECEIPT_OUTCOME_UNKNOWN_MESSAGE = '분석 결과를 확인하는 중입니다. 같은 영수증을 다시 분석하기 전에 관리자에게 확인을 요청해 주세요.';

export function isUnconfirmedReceiptOutcome(value) {
  // Older web releases stored the response parsing error after dispatch.
  return [RECEIPT_OUTCOME_UNKNOWN, RECEIPT_OUTCOME_UNKNOWN_MESSAGE, 'timefit_ax_response_invalid', 'timefit_ax_response_too_large'].includes(value);
}

function isPrivateIp(hostname) {
  const host = hostname.replace(/^\[|\]$/g, '');
  if (!isIP(host)) return false;
  if (host === '::1' || host === '0:0:0:0:0:0:0:1') return true;
  if (host.includes(':')) return /^(fc|fd|fe8|fe9|fea|feb)/i.test(host);
  const [a, b] = host.split('.').map(Number);
  return a === 10 || a === 127 || a === 0 || (a === 169 && b === 254) || (a === 172 && b >= 16 && b <= 31) || (a === 192 && b === 168);
}

export function axBaseUrl({ value = process.env.TIMEFIT_AX_URL, nodeEnv = process.env.NODE_ENV, allowedHosts = process.env.TIMEFIT_AX_ALLOWED_HOSTS } = {}) {
  const raw = String(value || (nodeEnv === 'production' ? '' : 'http://127.0.0.1:8351')).trim().replace(/\/$/, '');
  if (!raw) throw new Error('timefit_ax_url_required');
  const url = new URL(raw);
  const loopback = LOOPBACK_HOSTS.has(url.hostname);
  if (url.username || url.password || url.search || url.hash) throw new Error('timefit_ax_url_invalid');
  if (loopback) {
    if (nodeEnv === 'production' || url.protocol !== 'http:') throw new Error('timefit_ax_loopback_development_only');
  } else {
    if (url.protocol !== 'https:' || isPrivateIp(url.hostname)) throw new Error('timefit_ax_https_required');
    const hosts = hostList(allowedHosts);
    if (!hosts.size || !hosts.has(url.hostname.toLowerCase())) throw new Error('timefit_ax_host_not_allowed');
  }
  return url.toString().replace(/\/$/, '');
}

export function timefitAxRouteMode(env = process.env) {
  if (env.TIMEFIT_AX_RECEIPT_ROUTE_MODE === 'registry') return 'registry';
  return env.TIMEFIT_AX_RECEIPT_CONNECTION !== undefined ? 'static' : (env.TIMEFIT_AX_ROUTE_MODE ?? 'static');
}

export const resolveTimefitAxUrl = () => resolveTimefitAxConnection().baseUrl;

export function resolveTimefitAxConnection(env = process.env, nodeEnv = env.NODE_ENV) {
  if (timefitAxRouteMode(env) !== 'static') throw new Error('timefit_ax_static_route_disabled');
  if (env.TIMEFIT_AX_RECEIPT_CONNECTION === undefined) {
    return {
      baseUrl: axBaseUrl({ value: env.TIMEFIT_AX_URL ?? '', allowedHosts: env.TIMEFIT_AX_ALLOWED_HOSTS ?? '', nodeEnv }),
      transportKey: env.TIMEFIT_AX_TRANSPORT_KEY,
    };
  }

  // Keep the dedicated origin and its credential together. A broken override
  // must fail before a receipt or key can be sent to the old worker.
  try {
    const { origin, transportKey } = JSON.parse(env.TIMEFIT_AX_RECEIPT_CONNECTION);
    const url = new URL(origin);
    if (origin !== url.origin || url.protocol !== 'https:' || url.port ||
        !url.hostname.includes('.') || isIP(url.hostname) ||
        /\.(?:local|localhost)\.?$/.test(url.hostname) ||
        typeof transportKey !== 'string' || !/^[A-Za-z0-9_-]{32,128}$/.test(transportKey)) {
      throw new Error('invalid_connection');
    }
    return { baseUrl: url.origin, transportKey };
  } catch {
    throw new Error('timefit_ax_receipt_connection_invalid');
  }
}

export function normalizeImageUrls(input, { nodeEnv = process.env.NODE_ENV } = {}) {
  const values = Array.isArray(input?.imageUrls) ? input.imageUrls : input?.imageUrl ? [input.imageUrl] : [];
  if (!values.length || values.length > 20) throw new Error('receipt_image_urls_invalid');
  return values.map(value => {
    const raw = String(value || '').trim();
    if (!raw || raw.length > 4096) throw new Error('receipt_image_url_invalid');
    let url;
    try { url = new URL(raw); } catch { throw new Error('receipt_image_url_invalid'); }
    const loopback = LOOPBACK_HOSTS.has(url.hostname);
    if (url.username || url.password || url.hash || (url.protocol !== 'https:' && !(nodeEnv !== 'production' && loopback && url.protocol === 'http:')) || (!loopback && isPrivateIp(url.hostname))) throw new Error('receipt_image_url_unsafe');
    return url.toString();
  });
}

export function normalizedRequestId(value, documentId) {
  const requestId = String(value || `receipt:${documentId}:${randomUUID()}`);
  if (!REQUEST_ID_PATTERN.test(requestId)) throw new Error('timefit_ax_request_id_invalid');
  return requestId;
}

export function axTimeout(value = process.env.TIMEFIT_AX_REQUEST_TIMEOUT_MS) {
  const timeout = Number(value || 55000);
  if (!Number.isInteger(timeout) || timeout < 1000 || timeout > 55000) throw new Error('timefit_ax_timeout_invalid');
  return timeout;
}

export function timefitAxConfigured(env = process.env) {
  if (timefitAxRouteMode(env) !== 'static') return registryConfigured(env);
  if (env.TIMEFIT_AX_RECEIPT_CONNECTION === undefined) {
    return Boolean(env.TIMEFIT_AX_URL && env.TIMEFIT_AX_ALLOWED_HOSTS && env.TIMEFIT_AX_TRANSPORT_KEY?.length >= 32);
  }
  try {
    resolveTimefitAxConnection(env);
    return true;
  } catch {
    return false;
  }
}

function encodedStoragePath(path) {
  const value = String(path || '').replace(/^\/+/, '');
  if (!value || value.split('/').some(part => !part || part === '.' || part === '..')) throw new Error('timefit_ax_storage_path_invalid');
  return value.split('/').map(encodeURIComponent).join('/');
}

function absoluteSignedUrl(value) {
  const signed = String(value || '');
  if (!signed) throw new Error('timefit_ax_signed_url_missing');
  if (/^https:\/\//i.test(signed)) return signed;
  const path = signed.startsWith('/storage/v1/') ? signed : signed.startsWith('/object/') ? `/storage/v1${signed}` : `/storage/v1/${signed.replace(/^\/+/, '')}`;
  return new URL(path, `${process.env.SUPABASE_URL}/`).toString();
}

export async function createTimefitAxSignedUrl(storagePath, expiresIn = 600) {
  const response = await fetch(`${process.env.SUPABASE_URL}/storage/v1/object/sign/${STORAGE_BUCKET}/${encodedStoragePath(storagePath)}`, {
    method: 'POST',
    headers: serviceHeaders(), redirect: 'error',
    body: JSON.stringify({ expiresIn }),
  });
  const payload = await response.json().catch(() => ({}));
  if (!response.ok) throw new Error(`timefit_ax_sign_${response.status}`);
  return absoluteSignedUrl(payload.signedURL || payload.signedUrl);
}

export function normalizeTimefitAxExtraction(value = {}, provider = 'unknown', metadata = {}) {
  const confidence = Math.max(0, Math.min(1, Number(value.confidence) || 0));
  const normalized = validateReceiptExtraction({
    merchantName: value.merchantName,
    recipientName: value.recipientName,
    transactionDate: value.transactionDate,
    transactionTime: value.transactionTime,
    totalAmount: value.totalAmount,
    supplyAmount: value.supplyAmount,
    vatAmount: value.vatAmount,
    taxFreeAmount: null,
    merchantBusinessNumber: value.merchantBusinessNumber,
    approvalNumber: value.approvalNumber,
    cardLast4: value.cardLast4,
    paymentMethod: null,
    category: null,
    confidence,
    fieldConfidence: {
      merchantName: confidence,
      transactionDate: confidence,
      totalAmount: confidence,
      paymentMethod: 0,
    },
    lineItems: (Array.isArray(value.lineItems) ? value.lineItems : []).map(item => ({
      rawText: String(item?.name || ''),
      itemName: item?.name,
      quantity: item?.quantity,
      unit: item?.unit,
      unitPrice: item?.unitPrice,
      discountAmount: 0,
      supplyAmount: item?.supplyAmount,
      vatAmount: item?.vatAmount,
      lineAmount: item?.amount,
      taxType: 'unknown',
      confidence,
    })),
  }, { imageSource: true });
  return {
    ...normalized,
    documentType: value.documentType || 'unknown',
    currency: value.currency || 'UNKNOWN',
    fieldConfidence: Array.isArray(value.fieldIssues) ? {} : normalized.fieldConfidence,
    transactionDateKind: ['transaction', 'shipment', 'issue', 'payment'].includes(value.transactionDateKind) ? value.transactionDateKind : null,
    totalAdjustmentAmount: Number.isSafeInteger(value.totalAdjustmentAmount) ? value.totalAdjustmentAmount : null,
    printedItemCount: Number.isSafeInteger(value.printedItemCount) && value.printedItemCount >= 0 ? value.printedItemCount : null,
    fieldIssues: (Array.isArray(value.fieldIssues) ? value.fieldIssues : []).slice(0, 30).flatMap(issue => {
      if (!FIELD_ISSUE_FIELDS.has(issue?.field) || !FIELD_ISSUE_REASONS.has(issue.reason)) return [];
      return [{
        field: issue.field, reason: issue.reason,
        pageNumber: Number.isInteger(issue.pageNumber) && issue.pageNumber >= 1 && issue.pageNumber <= 20 ? issue.pageNumber : null,
        region: FIELD_ISSUE_REGIONS.has(issue.region) ? issue.region : 'page',
        lineNumber: Number.isInteger(issue.lineNumber) && issue.lineNumber >= 1 && issue.lineNumber <= 200 ? issue.lineNumber : null,
      }];
    }),
    receiptPages: (Array.isArray(metadata.receiptPages) ? metadata.receiptPages : []).slice(0, 20).filter(page =>
      Number.isInteger(page?.pageNumber) && page.pageNumber >= 1 && page.pageNumber <= 20 && [0, 90, 180, 270].includes(page.rotation))
      .map(({ pageNumber, rotation }) => ({ pageNumber, rotation })),
    promptVersion: typeof metadata.promptVersion === 'string' ? metadata.promptVersion.slice(0, 60) : null,
    warnings: Array.isArray(value.warnings) ? value.warnings.map(item => String(item)).slice(0, 20) : [],
    extractionProvider: provider === 'openai_image' ? 'timefit_ax_openai_image' : provider === 'codex_image' ? 'timefit_ax_codex' : 'timefit_ax_unknown',
  };
}

async function readAxPayload(response) {
  const declared = Number(response.headers.get('content-length') || 0);
  if (declared > MAX_AX_RESPONSE_BYTES) throw new Error('timefit_ax_response_too_large');
  const text = await response.text();
  if (Buffer.byteLength(text, 'utf8') > MAX_AX_RESPONSE_BYTES) throw new Error('timefit_ax_response_too_large');
  const payload = JSON.parse(text);
  if (!isObject(payload)) throw new Error('timefit_ax_response_invalid');
  return payload;
}

export async function extractReceiptWithTimefitAx({ organizationId, documentId, runId, requestId: suppliedRequestId, storagePaths }) {
  if (!timefitAxConfigured()) throw new Error('timefit_ax_not_configured');
  if (!Array.isArray(storagePaths) || !storagePaths.length || storagePaths.length > 20) throw new Error('timefit_ax_images_invalid');
  const imageUrls = [];
  for (const storagePath of storagePaths) imageUrls.push(await createTimefitAxSignedUrl(storagePath));
  const requestId = normalizedRequestId(suppliedRequestId || `receipt:${documentId}:${runId}`, documentId);
  const timeout = axTimeout();
  const durable = process.env.TIMEFIT_AX_DURABLE_RECEIPTS === '1';
  const registry = timefitAxRouteMode() === 'registry';
  const { baseUrl, transportKey } = registry
    ? { baseUrl: await resolveReceiptRegistry(), transportKey: receiptRegistryKey() }
    : resolveTimefitAxConnection();
  const input = { requestId, organizationId, documentId, imageUrls };
  let response;
  try {
    response = registry ? await fetchRegistryReceipt(baseUrl, transportKey, {
      payload: input, timeout,
    }) : await fetch(`${baseUrl}/api/timefit/v1/receipt-sessions`, {
      method: 'POST', redirect: 'error',
      headers: { 'Content-Type': 'application/json', 'X-Timefit-Ax-Key': transportKey },
      body: JSON.stringify(input),
      signal: AbortSignal.timeout(timeout),
    });
  } catch (error) {
    throw new Error(durable ? 'receipt_transport_interrupted' : RECEIPT_OUTCOME_UNKNOWN, { cause: error });
  }
  let payload;
  try {
    payload = await readAxPayload(response);
  } catch (error) {
    // A gateway error or an unusable success response cannot establish whether AX processed the image.
    const code = response.ok || response.status >= 500 ? RECEIPT_OUTCOME_UNKNOWN : `timefit_ax_${response.status}`;
    throw new Error(code, { cause: error });
  }
  if (!response.ok || payload.state !== 'SUCCEEDED' || !isObject(payload.extraction)) {
    if (['receipt_worker_busy', 'request_in_progress', RECEIPT_OUTCOME_UNKNOWN].includes(payload.errorCode)) throw new Error(payload.errorCode);
    if (response.ok || (response.status >= 500 && payload.state !== 'FAILED')) throw new Error(RECEIPT_OUTCOME_UNKNOWN);
    if (durable && response.status >= 500) throw new Error('receipt_transport_interrupted');
    throw new Error(String(payload.errorCode || payload.error || `timefit_ax_${response.status}`).slice(0, 300));
  }
  if (!['openai_image', 'codex_image'].includes(payload.provider) || typeof payload.model !== 'string' || !payload.model.trim()) throw new Error('timefit_ax_image_llm_required');
  if (payload.requestId !== requestId) throw new Error(RECEIPT_OUTCOME_UNKNOWN);
  return {
    requestId,
    rawText: String(payload.extraction.rawText || ''),
    extracted: normalizeTimefitAxExtraction(payload.extraction, payload.provider, payload),
    imageContentSha256: payload.imageContentSha256 || null,
    model: payload.model,
  };
}

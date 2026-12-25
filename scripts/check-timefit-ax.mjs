import { randomUUID } from 'node:crypto';
import { pathToFileURL } from 'node:url';
import { fetchRegistryReceipt } from '../services/timefit-ax/receipt-envelope.mjs';
import { receiptRegistryKey, resolveReceiptRegistry } from '../server/api/_receipt-registry.js';
import { resolveTimefitAxConnection, timefitAxRouteMode } from '../server/api/_timefit-ax.js';

function fixedReceiptGet(baseUrl, requestId, headers, fetchImpl) {
  const url = `${baseUrl}/api/timefit/v1/receipt-sessions/${encodeURIComponent(requestId)}`;
  return fetchImpl(url, { method: 'GET', headers, redirect: 'error', signal: AbortSignal.timeout(10000) });
}

// The database lookup uses a read-only RPC. Only GET probes reach the worker.
export async function checkTimefitAx({ env = process.env, fetchImpl = fetch } = {}) {
  if (timefitAxRouteMode(env) !== 'static') {
    try {
      await resolveReceiptRegistry(env, fetchImpl);
      return { ok: true, code: 'TRANSPORT_OK', message: 'DB 주소와 영수증 서버 인증을 확인했습니다. 실제 영수증은 분석하지 않았습니다.' };
    } catch {
      return { ok: false, code: 'REGISTRY_UNAVAILABLE', message: 'DB에 등록된 HTTPS 주소와 영수증 서버 인증을 확인하세요.' };
    }
  }
  let connection;
  try {
    connection = resolveTimefitAxConnection(env, 'production');
  } catch {
    return { ok: false, code: 'CONFIG_URL', message: '운영 HTTPS 주소와 정확한 허용 호스트를 확인하세요.' };
  }
  const { baseUrl, transportKey: key } = connection;
  if (!key || key.trim().length < 32 || key !== key.trim()) {
    return { ok: false, code: 'CONFIG_KEY', message: '앞뒤 공백 없는 32자 이상의 AX 공유키가 필요합니다.' };
  }
  const id = `healthcheck-${randomUUID()}`;
  const request = async headers => {
    const response = await fixedReceiptGet(baseUrl, id, headers, fetchImpl);
    await response.body?.cancel();
    return response.status;
  };
  try {
    const unauthenticated = await request({});
    if (unauthenticated !== 401) return { ok: false, code: 'AUTH_GUARD', status: unauthenticated, message: 'AX 경로 또는 인증 차단을 확인하세요. 무인증 요청은 401이어야 합니다.' };
    const authenticated = await request({ 'X-Timefit-Ax-Key': key });
    if (authenticated !== 404) return { ok: false, code: 'AUTHENTICATED_LOOKUP', status: authenticated, message: '공유키 일치 여부와 AX 서버 상태를 확인하세요. 신규 점검 ID 조회는 404이어야 합니다.' };
    return { ok: true, code: 'TRANSPORT_OK', message: 'HTTPS 연결과 공유키 인증 확인. 새 영수증 분석·운영 웹 연결은 별도 검증이 필요합니다.' };
  } catch {
    // Do not print exceptions: URLs, proxy responses or credentials may be included.
    return { ok: false, code: 'NETWORK', message: 'AX 연결 실패: 터널·서버 실행 상태와 주소 변경 여부를 확인하세요. 리다이렉트는 허용하지 않습니다.' };
  }
}

// No submit on 404 or 503. Firestore records may be absent from the new
// SQLite volume. Only a confirmed lookup is counted; never print the payload.
export async function checkSavedReceipt(requestId, { env = process.env, fetchImpl = fetch } = {}) {
  if (typeof requestId !== 'string' || !/^[A-Za-z0-9:_-]{8,200}$/.test(requestId)) {
    return { ok: false, code: 'INVALID_REQUEST_ID' };
  }
  try {
    let response;
    if (timefitAxRouteMode(env) === 'registry') {
      const baseUrl = await resolveReceiptRegistry(env, fetchImpl);
      response = await fetchRegistryReceipt(baseUrl, receiptRegistryKey(env), {
        lookup: true, payload: { requestId }, fetchImpl,
      });
    } else {
      const { baseUrl, transportKey } = resolveTimefitAxConnection(env, 'production');
      if (!transportKey || transportKey.trim().length < 32 || transportKey !== transportKey.trim()) {
        return { ok: false, code: 'SAVED_RECEIPT_UNCONFIRMED' };
      }
      response = await fixedReceiptGet(baseUrl, requestId, { 'X-Timefit-Ax-Key': transportKey }, fetchImpl);
    }
    const data = await response.json();
    if (response.status === 200 && data?.state === 'SUCCEEDED' &&
        data.requestId === requestId && data.extraction && typeof data.extraction === 'object') {
      return { ok: true, code: 'SAVED_RECEIPT_FOUND' };
    }
    if (response.status === 404 && data?.errorCode === 'not_found') return { ok: false, code: 'SAVED_RECEIPT_MISSING' };
  } catch {
    // Unavailable and unverified results both require operator review.
  }
  return { ok: false, code: 'SAVED_RECEIPT_UNCONFIRMED' };
}

async function run() {
  if (process.argv.length === 2) return checkTimefitAx();
  const invalid = { ok: false, code: 'READ_ONE_ID_FROM_PRIVATE_STDIN' };
  if (process.argv.length !== 3 || process.argv[2] !== '--lookup' || process.stdin.isTTY) return invalid;
  try {
    let data = '';
    for await (const chunk of process.stdin) {
      data += chunk;
      if (data.length > 202) return invalid;
    }
    return checkSavedReceipt(data.replace(/\r?\n$/, ''));
  } catch {
    return invalid;
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const result = await run();
  console.log(JSON.stringify(result, null, 2));
  process.exitCode = result.ok ? 0 : 1;
}

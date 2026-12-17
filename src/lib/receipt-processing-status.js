const unknown = {
  state: 'unknown',
  title: '분석 결과 확인 필요',
  message: '분석 결과를 확인하는 중입니다. 관리자에게 확인을 요청해 주세요.',
};
const existing = {
  state: 'existing',
  title: '기존 분석 완료',
  message: '이미 분석된 영수증입니다. 기존 결과를 확인해 주세요.',
};
const pending = {
  state: 'pending',
  title: '기존 분석 진행 중',
  message: '기존 분석 요청을 처리 중입니다. 처리 상태는 자동으로 갱신됩니다.',
};
const started = {
  state: 'started',
  title: '분석 요청 접수 완료',
  message: '분석을 다시 요청했습니다. 처리 상태는 자동으로 갱신됩니다.',
};
const unconfirmed = {
  state: 'unconfirmed',
  title: '분석 요청 상태 확인 필요',
  message: '분석 요청 상태를 확인하지 못했습니다. 목록에서 처리 상태를 확인해 주세요.',
};
const connection = {
  state: 'connection',
  title: '분석 서버 연결 실패',
  message: '분석 서버에 연결하지 못했습니다. 잠시 후 목록에서 처리 상태를 확인해 주세요.',
  canRetry: true,
};
const legacyResponse = {
  state: 'connection',
  title: '분석 서버 응답 오류',
  message: '분석 서버의 응답을 확인하지 못했습니다. 관리자에게 분석 결과 확인을 요청해 주세요.',
};
const retryLimit = {
  state: 'failed',
  title: '분석 재요청 한도 도달',
  message: '자동 재분석 횟수를 초과했습니다. 관리자에게 확인을 요청해 주세요.',
};
const failed = {
  state: 'failed',
  title: '분석 요청 실패',
  message: '분석을 요청하지 못했습니다. 목록에서 영수증을 다시 확인해 주세요.',
  canRetry: true,
};

export function receiptProcessingIssue(error) {
  const code = typeof error === 'string' ? error : error?.code || error?.message;
  if (typeof code !== 'string') return null;
  if (['receipt_outcome_unknown', 'receipt_transport_interrupted', 'request_in_progress'].includes(code) ||
      code.startsWith('분석 결과를 확인하는 중입니다.')) return unknown;
  if (['timefit_ax_response_invalid', 'timefit_ax_response_too_large'].includes(code)) return legacyResponse;
  if (['receipt_retry_limit', retryLimit.message, '자동 분석 재시도 횟수를 초과했습니다.'].includes(code)) return retryLimit;
  return null;
}

export function receiptRequestFailure(error) {
  const issue = receiptProcessingIssue(error);
  if (issue) return issue;
  if (error?.code === 'receipt_processing') return pending;
  if (error?.status === 401 || error?.message === '로그인이 필요합니다.') {
    return { ...failed, message: '로그인한 뒤 영수증의 처리 상태를 확인해 주세요.' };
  }
  if (error?.status === 403) {
    return { ...failed, canRetry: false, message: '이 영수증의 분석을 요청할 권한이 없습니다.' };
  }
  if (error?.status >= 500 || error instanceof TypeError || error?.name === 'AbortError' ||
      error?.message === 'card_connection_timeout') return connection;
  return failed;
}

export function receiptRequestFeedback(result) {
  if (result?.outcomeUnknown === true) return unknown;
  if (result?.ok === false) return unconfirmed;
  if (result?.status === 'succeeded') return existing;
  if (['queued', 'processing'].includes(result?.status)) return result.duplicateRequest ? pending : started;
  return unconfirmed;
}

export function receiptRetryNotice(result) {
  return receiptRequestFeedback(result).message;
}

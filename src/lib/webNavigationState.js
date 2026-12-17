export function rememberTabView(key, value, storage) {
  if (!key) return;
  try {
    (storage || globalThis.sessionStorage)?.setItem(key, value);
  } catch {
    // The app can still navigate when storage is unavailable.
  }
}

export function readTabView(key, storage) {
  if (!key) return null;
  try {
    return (storage || globalThis.sessionStorage)?.getItem(key) ?? null;
  } catch {
    return null;
  }
}

export function webViewKey(accountId, organizationId, view) {
  return accountId ? `timefit:web-view:${accountId}:${organizationId || 'none'}:${view}` : null;
}

export function readTabDate(key) {
  const date = readTabView(key);
  return /^\d{4}-\d{2}-\d{2}$/.test(date || '') && Number.isFinite(Date.parse(date)) ? date : null;
}

export function authContextEvent(event, sessionUserId, currentUserId) {
  if (event === 'SIGNED_OUT') return 'sign-out';
  if (event === 'SIGNED_IN' && sessionUserId && sessionUserId !== currentUserId) return 'sign-in';
  return null;
}

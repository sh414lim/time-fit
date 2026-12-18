import { granterConfigured, granterRequest } from './_granter.js';
import { authorizeFinance, financeError, methodNotAllowed } from './_finance-server.js';
import { loadActiveGranterSyncRun, loadLatestGranterAnalytics, persistInlineGranterAnalytics } from './_granter-sync-store.js';

const DATE_PATTERN = /^\d{4}-\d{2}-\d{2}$/;
const TRANSACTION_LIMIT = 4000;
const FALLBACK_HISTORY_START = '2018-01-01';
const REQUEST_GAP_MS = 350;
const PERIOD_REQUEST_TIMEOUT_MS = 8000;
const PERIOD_BUDGET_MS = 26000;
const MAX_WINDOW_DAYS = 366;
const MERCHANT_WINDOW_DAYS = 93;
const DAY_MS = 86400000;
const delay = ms => new Promise(resolve => setTimeout(resolve, ms));

export const GRANTER_FINANCE_TICKET_TYPES = Object.freeze([
  'EXPENSE_TICKET',
  'BANK_TRANSACTION_TICKET',
  'TAX_INVOICE_TICKET',
  'CASH_RECEIPT_TICKET',
  'MANUAL_TRANSACTION_TICKET',
  'MERCHANT_CARD_TRANSACTION_TICKET',
  'MERCHANT_CARD_SETTLEMENT_DETAIL_TICKET',
  'ECOMMERCE_SETTLEMENT_DETAIL_TICKET',
  'ECOMMERCE_SALES_DETAIL_TICKET',
  'SOCIAL_INSURANCE_PREMIUM_TICKET',
  'PG_SETTLEMENT_DETAIL_TICKET',
  'PG_TRANSACTION_TICKET',
]);

export const GRANTER_TICKET_LABELS = Object.freeze({
  EXPENSE_TICKET: '법인카드',
  BANK_TRANSACTION_TICKET: '통장',
  TAX_INVOICE_TICKET: '세금계산서',
  CASH_RECEIPT_TICKET: '현금영수증',
  MANUAL_TRANSACTION_TICKET: '수기전표',
  MERCHANT_CARD_TRANSACTION_TICKET: '가맹점 카드매출',
  MERCHANT_CARD_SETTLEMENT_DETAIL_TICKET: '가맹점 정산',
  ECOMMERCE_SETTLEMENT_DETAIL_TICKET: '이커머스 정산',
  ECOMMERCE_SALES_DETAIL_TICKET: '이커머스 매출',
  SOCIAL_INSURANCE_PREMIUM_TICKET: '사회보험료',
  PG_SETTLEMENT_DETAIL_TICKET: 'PG 정산',
  PG_TRANSACTION_TICKET: 'PG 거래',
});

const ASSET_TYPES = Object.freeze([
  'CARD',
  'BANK_ACCOUNT',
  'HOME_TAX_ACCOUNT',
  'SOCIAL_INSURANCE_ACCOUNT',
  'PG',
  'ECOMMERCE',
  'MERCHANT_GROUP',
]);

const number = value => {
  const parsed = Number(value);
  return Number.isFinite(parsed) ? Math.abs(Math.round(parsed)) : 0;
};
const dateKey = value => String(value || '').slice(0, 10);
const monthKey = value => dateKey(value).slice(0, 7);
const text = (...values) => values.map(value => String(value || '').trim()).find(Boolean) || '';
function payloadRows(value) {
  if (Array.isArray(value)) return value;
  if (Array.isArray(value?.items)) return value.items;
  if (Array.isArray(value?.data)) return value.data;
  return null;
}

const registrationNumber = value => {
  const digits = String(value || '').replace(/\D/g, '');
  return digits.length >= 10 ? digits : '';
};

export function todayInSeoul(now = new Date()) {
  const parts = new Intl.DateTimeFormat('en-CA', {
    timeZone: 'Asia/Seoul',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  }).formatToParts(now);
  const value = Object.fromEntries(parts.map(part => [part.type, part.value]));
  return `${value.year}-${value.month}-${value.day}`;
}

function dateWindows(from, to, days) {
  const windows = [];
  let cursor = new Date(`${from}T00:00:00Z`);
  const end = new Date(`${to}T00:00:00Z`);
  while (cursor <= end) {
    const windowEnd = new Date(Math.min(end.getTime(), cursor.getTime() + (days - 1) * DAY_MS));
    windows.push({ startDate: cursor.toISOString().slice(0, 10), endDate: windowEnd.toISOString().slice(0, 10) });
    cursor = new Date(windowEnd.getTime() + DAY_MS);
  }
  return windows;
}

function trendStart(from, months = 6) {
  const [year, month] = String(from).slice(0, 7).split('-').map(Number);
  const date = new Date(Date.UTC(year, month - months, 1));
  return date.toISOString().slice(0, 10);
}

function nestedAsset(ticket = {}) {
  return ticket.asset
    || ticket.cardUsage?.card
    || ticket.purchaseUsage?.card
    || ticket.bankTransaction?.asset
    || ticket.merchantCardTransaction?.asset
    || ticket.merchantPurchaseTransaction?.asset
    || ticket.merchantSettlementDetail?.asset
    || ticket.pgTransaction?.asset
    || ticket.pgSettlementDetail?.asset
    || ticket.ecommerceSalesDetail?.asset
    || ticket.ecommerceSettlementDetail?.asset
    || null;
}

export function normalizeGranterFinanceTicket(ticket = {}, requestedType, assetsById = new Map(), contactsById = new Map()) {
  const id = Number(ticket.id);
  const ticketType = requestedType || ticket.ticketType;
  const rawAmount = ticket.amount
    ?? ticket.purchaseUsage?.amount
    ?? ticket.cardUsage?.amount
    ?? ticket.bankTransaction?.amount
    ?? ticket.taxInvoice?.totalAmount
    ?? ticket.cashReceipt?.totalAmount;
  const occurredAt = text(
    ticket.transactAt,
    ticket.purchaseUsage?.purchaseDate,
    ticket.purchaseUsage?.paymentDate,
    ticket.cardUsage?.paymentDate,
    ticket.createdAt,
  );
  if (!Number.isInteger(id) || id <= 0 || rawAmount == null || rawAmount === '' || !Number.isFinite(Number(rawAmount))
    || !DATE_PATTERN.test(dateKey(occurredAt))) return null;
  const amount = number(rawAmount);

  const rawDirection = String(ticket.transactionType || ticket.bankTransaction?.transactionType || 'OUT').toUpperCase();
  const direction = rawDirection === 'IN' ? 'in' : 'out';
  const rawAsset = nestedAsset(ticket);
  const assetId = Number(ticket.assetId || rawAsset?.id) || null;
  const referenceAsset = assetId ? assetsById.get(String(assetId)) : null;
  const assetName = text(
    referenceAsset?.name,
    rawAsset?.nickname,
    rawAsset?.name,
    rawAsset?.organizationName,
    ticket.assetName,
    '자산 미확인',
  );
  const category = ticket.expenseCategory;
  const rawContact = ticket.contact;
  const contactId = Number(rawContact?.id || ticket.contactId) || null;
  const referenceContact = contactId ? contactsById.get(String(contactId)) : null;
  const contactName = typeof rawContact === 'string'
    ? rawContact
    : text(rawContact?.name, rawContact?.companyName, referenceContact?.companyName, referenceContact?.name, ticket.contactName, '거래처 미확인');
  const taxInvoice = ticket.taxInvoice || ticket.taxInvoiceTicket || {};
  const cashReceipt = ticket.cashReceipt || ticket.cashReceiptTicket || {};
  const businessNumber = registrationNumber(
    rawContact?.registrationNumber
    || referenceContact?.registrationNumber
    || ticket.purchaseUsage?.storeCorporateNumber
    || ticket.cardUsage?.storeCorporateNumber
    || taxInvoice.supplier?.registrationNumber
    || taxInvoice.contractor?.registrationNumber
    || cashReceipt.supplier?.registrationNumber
    || cashReceipt.contractor?.registrationNumber
    || ticket.registrationNumber,
  );
  const tags = (Array.isArray(ticket.ticketTags) ? ticket.ticketTags : []).map(tag => ({
    id: Number(tag.id) || null,
    name: text(tag.name, '이름 없는 태그'),
    group: text(tag.ticketTagGroup?.name, tag.group, '그룹 없음'),
  }));

  return {
    id: `${ticketType}:${id}`,
    ticketId: id,
    ticketType,
    ticketTypeLabel: GRANTER_TICKET_LABELS[ticketType] || ticketType,
    occurredAt,
    date: dateKey(occurredAt),
    month: monthKey(occurredAt),
    amount,
    direction,
    content: text(ticket.content, ticket.description, ticket.cardUsage?.storeName, ticket.purchaseUsage?.storeName, '내용 미확인'),
    description: text(ticket.description),
    categoryId: Number(category?.id || ticket.expenseCategoryId) || null,
    category: text(category?.name, ticket.expenseCategoryName, '미분류'),
    categorySeries: text(category?.subInfo, '계열 미분류'),
    tags,
    assetId,
    asset: assetName,
    assetType: text(referenceAsset?.assetType, rawAsset?.assetType, 'UNKNOWN'),
    contactId,
    contact: contactName,
    businessNumber,
    supplierBusinessNumber: registrationNumber(taxInvoice.supplier?.registrationNumber),
    contractorBusinessNumber: registrationNumber(taxInvoice.contractor?.registrationNumber),
    isIncluded: ticket.isIncluded !== false,
    isClassified: Boolean(category?.id || ticket.expenseCategoryId),
    attachmentCount: Number(ticket.attachmentCount || 0),
    commentCount: Number(ticket.commentCount || ticket.messageCount || 0),
    referenceCount: Array.isArray(ticket.ticketReferences) ? ticket.ticketReferences.length : Number(ticket.connectionCount || 0),
  };
}

function emptyGroup(key, label) {
  return { key: String(key), label, count: 0, inAmount: 0, outAmount: 0, netAmount: 0 };
}

function addToGroup(group, row) {
  group.count += 1;
  if (row.direction === 'in') group.inAmount += row.amount;
  else group.outAmount += row.amount;
  group.netAmount = group.inAmount - group.outAmount;
}

export function groupGranterFinanceRows(rows = [], dimension) {
  const groups = new Map();
  const add = (key, label, row) => {
    const safeKey = String(key || label || 'unknown');
    const group = groups.get(safeKey) || emptyGroup(safeKey, label || '미확인');
    addToGroup(group, row);
    groups.set(safeKey, group);
  };
  rows.filter(row => row.isIncluded).forEach(row => {
    if (dimension === 'category') add(row.categoryId || 'uncategorized', row.category, row);
    else if (dimension === 'categorySeries') add(row.categorySeries, row.categorySeries, row);
    else if (dimension === 'asset') add(row.assetId || row.asset, row.asset, row);
    else if (dimension === 'contact') add(row.contactId || row.contact, row.contact, row);
    else if (dimension === 'businessNumber') add(row.businessNumber || 'unknown', row.businessNumber || '사업자번호 미확인', row);
    else if (dimension === 'ticketType') add(row.ticketType, row.ticketTypeLabel, row);
    else if (dimension === 'month') add(row.month, row.month, row);
    else if (dimension === 'day') add(row.date, row.date, row);
    else if (dimension === 'direction') add(row.direction, row.direction === 'in' ? '입금·수입' : '출금·지출', row);
    else if (dimension === 'tag') {
      if (!row.tags.length) add('untagged', '태그 없음', row);
      else row.tags.forEach(tag => add(tag.id || tag.name, tag.name, row));
    }
  });
  return [...groups.values()].sort(sortGroups);
}

export function summarizeGranterFinanceRows(rows = []) {
  const included = rows.filter(row => row.isIncluded);
  const inAmount = included.filter(row => row.direction === 'in').reduce((sum, row) => sum + row.amount, 0);
  const outAmount = included.filter(row => row.direction === 'out').reduce((sum, row) => sum + row.amount, 0);
  return {
    sourceCount: rows.length,
    includedCount: included.length,
    excludedCount: rows.length - included.length,
    classifiedCount: included.filter(row => row.isClassified).length,
    unclassifiedCount: included.filter(row => !row.isClassified).length,
    connectedCount: included.filter(row => row.referenceCount > 0).length,
    attachmentCount: included.reduce((sum, row) => sum + row.attachmentCount, 0),
    inAmount,
    outAmount,
    netAmount: inAmount - outAmount,
  };
}

export async function settleGranterRequests(tasks, { gapMs = REQUEST_GAP_MS, wait = ms => new Promise(resolve => setTimeout(resolve, ms)) } = {}) {
  const results = [];
  for (let index = 0; index < tasks.length; index += 1) {
    try { results.push({ status: 'fulfilled', value: await tasks[index]() }); }
    catch (reason) { results.push({ status: 'rejected', reason }); }
    if (gapMs > 0 && index < tasks.length - 1) await wait(gapMs);
  }
  return results;
}

function deadlineExceeded() {
  const error = new Error('granter_progressive_sync_deadline_exceeded');
  error.name = 'TimeoutError';
  error.status = 504;
  return error;
}

export function granterRetryDelay(error, attempt = 0) {
  if (error?.status === 429) return Math.max(REQUEST_GAP_MS, error.retryAfterMs ?? 60000);
  if (Number(error?.status) >= 500 || ['TimeoutError', 'AbortError'].includes(error?.name)) return 1000 * (2 ** attempt);
  return 0;
}

export function createGranterAnalyticsRequest({
  budgetMs, timeoutMs, attempts, request = granterRequest, wait = delay, now = Date.now,
}) {
  const deadlineAt = now() + budgetMs;
  let nextRequestAt = 0;
  let rateLimitError = null;
  return async (path, options) => {
    for (let attempt = 0; ; attempt += 1) {
      const waitMs = Math.max(0, nextRequestAt - now());
      if (waitMs >= deadlineAt - now()) throw rateLimitError || deadlineExceeded();
      if (waitMs) await wait(waitMs);
      rateLimitError = null;
      try {
        const remainingMs = deadlineAt - now();
        if (remainingMs <= 0) throw deadlineExceeded();
        return await request(path, { ...options, timeoutMs: Math.min(timeoutMs, remainingMs) });
      } catch (error) {
        const retryMs = granterRetryDelay(error, attempt);
        nextRequestAt = now() + retryMs;
        if (error?.status === 429) {
          error.retryAt = nextRequestAt;
          rateLimitError = error;
        }
        if (!retryMs || attempt + 1 >= attempts || retryMs >= deadlineAt - now()) throw error;
      } finally {
        nextRequestAt = Math.max(nextRequestAt, now() + REQUEST_GAP_MS);
      }
    }
  };
}

export function granterAttemptsForScope(scope) {
  return scope === 'period' ? 1 : 2;
}

export function granterBudgetForScope(scope, { background = false } = {}) {
  if (scope === 'period' && background) return { budgetMs: 110000, timeoutMs: 15000 };
  return scope === 'period'
    ? { budgetMs: PERIOD_BUDGET_MS, timeoutMs: PERIOD_REQUEST_TIMEOUT_MS }
    : { budgetMs: 110000, timeoutMs: 30000 };
}

async function loadAssets(request) {
  const settled = await settleGranterRequests(ASSET_TYPES.map(assetType => async () => {
    const result = await request('/api/public-docs/assets', { method: 'POST', body: { assetType } });
    return { rows: payloadRows(result.payload) || [], revision: result.revision };
  }), { gapMs: 0 });
  const assets = [];
  const warnings = [];
  let revision = null;
  settled.forEach((result, index) => {
    const assetType = ASSET_TYPES[index];
    if (result.status === 'fulfilled') {
      revision ||= result.value.revision;
      result.value.rows.forEach(asset => assets.push({
        id: asset.id,
        assetType: asset.assetType || assetType,
        name: asset.name || asset.nickname || asset.organizationName || '자산',
        organizationName: asset.organizationName || null,
        maskedNumber: asset.maskedNumber || (asset.number ? '•••• ' + String(asset.number).replace(/\D/g, '').slice(-4) : null),
        isActive: asset.isActive !== false,
        startDate: asset.startDate,
        createdAt: asset.createdAt,
      }));
    } else warnings.push('asset:' + assetType);
  });
  const retryAt = Math.max(0, ...settled.map(result => result.reason?.retryAt || 0));
  return { assets, warnings, revision, retryAt };
}

export async function loadGranterFinanceReferences(request) {
  const [workspaceResult, subscriptionResult, categoriesResult, tagsResult, contactsResult, assetResult] = await settleGranterRequests([
    () => request('/api/public-docs/workspace-profile'),
    () => request('/api/public-docs/subscription'),
    () => request('/api/public-docs/categories'),
    () => request('/api/public-docs/ticket-tags'),
    () => request('/api/public-docs/contacts'),
    () => loadAssets(request),
  ], { gapMs: 0 });
  const authorizationFailure = [workspaceResult, subscriptionResult, categoriesResult, tagsResult, contactsResult]
    .find(result => result.status === 'rejected' && [401, 403].includes(Number(result.reason?.status)));
  if (authorizationFailure) throw authorizationFailure.reason;
  const { assets = [], warnings = ['assets'], revision, retryAt = 0 } = assetResult.value || {};
  const value = (result, key, fallback) => {
    if (result.status === 'fulfilled') return result.value.payload || fallback;
    warnings.push(key);
    return fallback;
  };
  const workspace = value(workspaceResult, 'workspace', {});
  const subscription = value(subscriptionResult, 'subscription', {});
  const categories = payloadRows(value(categoriesResult, 'categories', [])) || [];
  const tags = payloadRows(value(tagsResult, 'tags', [])) || [];
  const contacts = payloadRows(value(contactsResult, 'contacts', [])) || [];
  const historyStart = [
    process.env.GRANTER_HISTORY_START_DATE,
    workspace.createdAt,
    workspace.startDate,
    ...assets.flatMap(asset => [asset.startDate, asset.createdAt]),
  ].map(dateKey).filter(date => DATE_PATTERN.test(date)).sort()[0] || FALLBACK_HISTORY_START;
  return {
    workspace: { id: workspace.workspaceId || workspace.id || null, name: workspace.companyName || workspace.name || 'Granter 워크스페이스' },
    subscription: { status: subscription.status || subscription.subscriptionStatus || 'UNKNOWN', plan: subscription.planName || subscription.plan || null },
    categories: categories.map(category => ({ subInfo: category.subInfo })),
    tags: tags.filter(tag => tag.isHidden !== true).map(tag => ({ id: tag.id, name: tag.name, group: tag.ticketTagGroup?.name || tag.group || null })),
    contacts: contacts.map(contact => ({
      id: contact.id,
      name: contact.companyName || contact.name || '거래처',
      registrationNumber: registrationNumber(contact.registrationNumber),
    })),
    assets: assets.map(({ startDate, createdAt, ...asset }) => asset),
    historyStart,
    retryAfterMs: Math.max(0, Math.max(retryAt, ...[workspaceResult, subscriptionResult, categoriesResult, tagsResult, contactsResult]
      .map(result => result.reason?.retryAt || 0)) - Date.now()),
    revision: revision || workspaceResult.value?.revision || null,
    warnings,
  };
}

export function granterAnalyticsRange({ from, to, scope }, references) {
  const trendFrom = scope === 'all' ? references.historyStart : trendStart(from);
  return { from: scope === 'all' ? trendFrom : from, to, trendFrom };
}

export async function collectGranterFinanceSource({ ticketType, range, references, request }) {
  const windowDays = ticketType.startsWith('MERCHANT_CARD_') ? MERCHANT_WINDOW_DAYS : MAX_WINDOW_DAYS;
  const windows = dateWindows(range.trendFrom, range.to, windowDays);
  const assets = new Map(references.assets.map(asset => [String(asset.id), asset]));
  const contacts = new Map(references.contacts.map(contact => [String(contact.id), contact]));
  const rows = new Map();
  let revision = null;
  while (windows.length) {
    const window = windows.shift();
    let result;
    try {
      result = await request('/api/public-docs/tickets', { method: 'POST', body: { ticketType, ...window } });
    } catch (error) {
      const oversized = error?.message === 'granter_response_too_large' || error?.status === 413;
      if (!oversized || window.startDate === window.endDate) throw error;
      const length = (Date.parse(window.endDate) - Date.parse(window.startDate)) / DAY_MS + 1;
      windows.unshift(...dateWindows(window.startDate, window.endDate, Math.ceil(length / 2)));
      continue;
    }
    const tickets = payloadRows(result.payload);
    if (!tickets) throw new Error('granter_tickets_invalid');
    revision ||= result.revision;
    for (const ticket of tickets) {
      const row = normalizeGranterFinanceTicket(ticket, ticketType, assets, contacts);
      if (!row) throw new Error('granter_ticket_invalid');
      if (row.date >= range.trendFrom && row.date <= range.to) rows.set(row.id, row);
    }
  }
  return { ticketType, revision, rows: [...rows.values()] };
}

export function failedGranterSource(ticketType, error) {
  const statusCode = ['TimeoutError', 'AbortError'].includes(error?.name) ? 504 : Number(error?.status) || null;
  const reasons = {
    400: '연동 자산 확인',
    401: 'API 키·권한 확인',
    403: 'API 키·권한 확인',
    413: '조회량 제한',
    429: '요청 제한 · 다시 시도',
    504: '응답 지연 · 다시 시도',
  };
  const reason = error?.message === 'granter_response_too_large' ? '조회량 제한' : reasons[statusCode] || '연동 확인';
  return { ticketType, label: GRANTER_TICKET_LABELS[ticketType], status: 'failed', count: 0, statusCode, reason };
}

const groupDimensions = {
  categories: 'category', categorySeries: 'categorySeries', tags: 'tag',
  assets: 'asset', contacts: 'contact', businessNumbers: 'businessNumber',
  ticketTypes: 'ticketType', directions: 'direction', days: 'day', months: 'month',
};

const newestFirst = (a, b) => b.occurredAt.localeCompare(a.occurredAt);
const sortGroups = (a, b) => Math.max(b.inAmount, b.outAmount) - Math.max(a.inAmount, a.outAmount) || b.count - a.count;

export function summarizeGranterSource({ ticketType, rows }, range) {
  const selectedRows = rows.filter(row => row.date >= range.from).sort(newestFirst);
  const sourceStatus = { ticketType, label: GRANTER_TICKET_LABELS[ticketType], status: 'loaded', count: selectedRows.length };
  return {
    sourceStatus,
    summary: summarizeGranterFinanceRows(selectedRows),
    groups: Object.fromEntries(Object.entries(groupDimensions).map(([key, dimension]) => [
      key, groupGranterFinanceRows(key === 'months' ? rows : selectedRows, dimension),
    ])),
    transactions: selectedRows.slice(0, TRANSACTION_LIMIT),
    taxInvoices: ticketType === 'TAX_INVOICE_TICKET' ? selectedRows : [],
  };
}

function combineGroups(sources, key) {
  const groups = new Map();
  for (const source of sources) {
    for (const row of source.groups[key]) {
      const group = groups.get(row.key) || emptyGroup(row.key, row.label);
      group.count += row.count;
      group.inAmount += row.inAmount;
      group.outAmount += row.outAmount;
      group.netAmount += row.netAmount;
      groups.set(row.key, group);
    }
  }
  return [...groups.values()].sort(key === 'days' || key === 'months' ? (a, b) => a.key.localeCompare(b.key) : sortGroups);
}

function countBy(rows, labelFor, key) {
  const counts = new Map();
  for (const row of rows) {
    const label = labelFor(row);
    counts.set(label, (counts.get(label) || 0) + 1);
  }
  return [...counts].map(([label, count]) => ({ [key]: label, count })).sort((a, b) => b.count - a.count);
}

export function assembleGranterFinanceAnalytics({ scope, range, references, sourceStatus, sources, revision }) {
  const { workspace, subscription, categories, tags, contacts, assets } = references;
  const warnings = [...references.warnings, ...sourceStatus.filter(item => item.status === 'failed').map(item => 'ticket:' + item.ticketType)];
  const summary = summarizeGranterFinanceRows([]);
  for (const source of sources) {
    for (const key of Object.keys(summary)) summary[key] += source.summary[key];
  }

  return {
    ok: true,
    configured: true,
    scope,
    range,
    workspace,
    subscription,
    apiRevision: references.revision || revision || null,
    generatedAt: new Date().toISOString(),
    warnings,
    summary,
    groups: Object.fromEntries(Object.keys(groupDimensions).map(key => [key, combineGroups(sources, key)])),
    references: {
      accountingCategoryCount: categories.length,
      accountingCategorySeries: countBy(categories, row => row.subInfo || '계열 미분류', 'name'),
      tags,
      contactCount: contacts.length,
      contacts,
      assets,
      assetTypes: countBy(assets, row => row.assetType || 'UNKNOWN', 'assetType'),
    },
    sourceStatus,
    partial: warnings.length > 0,
    retryableSourceTypes: sourceStatus
      .filter(item => item.status === 'failed' && (item.statusCode === 429 || Number(item.statusCode) >= 500))
      .map(item => item.ticketType),
    transactions: sources.flatMap(source => source.transactions).sort(newestFirst).slice(0, TRANSACTION_LIMIT),
    transactionsTruncated: summary.sourceCount > TRANSACTION_LIMIT,
    taxInvoices: sources.flatMap(source => source.taxInvoices),
    tagsMayOverlap: true,
  };
}

export async function buildAnalytics({ from, to, scope }) {
  const request = createGranterAnalyticsRequest({ ...granterBudgetForScope(scope), attempts: granterAttemptsForScope(scope) });
  const references = await loadGranterFinanceReferences(request);
  const range = granterAnalyticsRange({ from, to, scope }, references);
  const sources = [];
  const sourceStatus = [];
  let revision = null;
  for (const ticketType of GRANTER_FINANCE_TICKET_TYPES) {
    try {
      const collected = await collectGranterFinanceSource({ ticketType, range, references, request });
      revision ||= collected.revision;
      const source = summarizeGranterSource(collected, range);
      sources.push(source);
      sourceStatus.push(source.sourceStatus);
    } catch (error) {
      if ([401, 403].includes(Number(error?.status))) throw error;
      sourceStatus.push(failedGranterSource(ticketType, error));
    }
  }
  return assembleGranterFinanceAnalytics({ scope, range, references, sourceStatus, sources, revision });
}

export default async function handler(req, res) {
  if (req.method !== 'GET') return methodNotAllowed(res);
  res.setHeader('Cache-Control', 'private, no-store');
  const { organizationId, from, to } = req.query || {};
  const scope = req.query?.scope === 'all' ? 'all' : 'period';
  const forceRefresh = req.query?.refresh === '1';
  if (!DATE_PATTERN.test(from || '') || !DATE_PATTERN.test(to || '') || from > to) return res.status(400).json({ ok: false, error: '조회 기간을 확인해 주세요.' });
  const effectiveTo = scope === 'all' ? todayInSeoul() : to;
  const auth = await authorizeFinance(req, organizationId, { permissionsAny: ['finance.view', 'expense.manage', 'expense.card.manage'] });
  if (!auth) return res.status(req.headers.authorization ? 403 : 401).json({ ok: false, error: '재무 조회 권한이 필요합니다.' });
  if (!granterConfigured()) return res.status(200).json({ ok: true, configured: false, error: 'Granter API 키가 설정되지 않았습니다.' });

  if (!forceRefresh) {
    try {
      const persisted = await loadLatestGranterAnalytics({ organizationId, scope, from, to: effectiveTo });
      if (persisted) return res.status(200).json(persisted);
      const activeSyncRun = await loadActiveGranterSyncRun({ organizationId, scope, from, to: effectiveTo });
      return res.status(200).json({ ok: true, configured: true, syncRequired: true, activeSyncRun, scope, range: { from, to: effectiveTo } });
    } catch (error) {
      return financeError(res, error, '저장된 그랜터 장부를 불러오지 못했습니다.');
    }
  }
  if (scope === 'all') {
    const activeSyncRun = await loadActiveGranterSyncRun({ organizationId, scope, from, to: effectiveTo }).catch(() => null);
    return res.status(200).json({ ok: true, configured: true, syncRequired: true, activeSyncRun, scope, range: { from, to: effectiveTo } });
  }
  try {
    const payload = await buildAnalytics({ from, to: effectiveTo, scope });
    await persistInlineGranterAnalytics({ organizationId, userId: auth.user.id, scope, from, to: effectiveTo, payload }).catch(error => {
      console.warn('Granter inline snapshot persistence failed', { message: error?.message, status: error?.status });
    });
    return res.status(200).json(payload);
  } catch (error) {
    return financeError(res, error, 'Granter 재무 데이터를 불러오지 못했습니다.');
  }
}

import { CostingError, normalizeDecimal, parseRevision } from '../../../shared/costing/decimal.js';
import { BASE_UNITS } from '../../../shared/costing/unitCost.js';
import { uuid } from './contracts.js';

const QUALITY = new Set(['OPENING_UNKNOWN','NEGATIVE_BALANCE','HELD_QUANTITY','EXPIRED_QUANTITY','TRACKING_PAUSED','SOURCE_INCOMPLETE_OR_UNCONFIGURED']);
const text = (value, limit) => {
  if (typeof value !== 'string' || value.length > limit) throw new Error('invalid_text');
  return value;
};
function timestamp(value) {
  if (typeof value !== 'string' || !/^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d(?:\.\d{1,6})?(?:Z|[+-]\d\d:\d\d)$/.test(value) || !Number.isFinite(Date.parse(value))) throw new Error('invalid_timestamp');
  return value;
}
const optionalQuantity = value => value === null ? null : normalizeDecimal(value, 'quantity');

export function stockSummaryDto(raw, organizationId) {
  try {
    if (!raw || raw.organizationId !== organizationId || raw.scope !== 'authorized_locations' || raw.aggregation !== 'per_item_location' || !Array.isArray(raw.items) || !Array.isArray(raw.missingLocations) || !Array.isArray(raw.sourceWatermarks)) throw new Error('invalid_summary');
    return {
      organizationId: uuid(organizationId), scope: raw.scope, aggregation: raw.aggregation, asOf: timestamp(raw.asOf),
      items: raw.items.map(item => {
        if (!BASE_UNITS.includes(item.baseUnit) || !['unknown_opening','ledger_estimate'].includes(item.quantityBasis) || !Array.isArray(item.qualityFlags) || item.qualityFlags.some(flag => !QUALITY.has(flag))) throw new Error('invalid_item');
        if ((item.quantityBasis === 'unknown_opening') !== (item.bookQuantity === null) || (item.bookQuantity === null) !== (item.usableQuantity === null)) throw new Error('invalid_opening_state');
        return { itemId: uuid(item.itemId), locationId: uuid(item.locationId), name: text(item.name, 200), code: text(item.code, 64),
          locationName: text(item.locationName, 200), baseUnit: item.baseUnit, quantityBasis: item.quantityBasis,
          bookQuantity: optionalQuantity(item.bookQuantity), usableQuantity: optionalQuantity(item.usableQuantity),
          knownRecordedDelta: normalizeDecimal(item.knownRecordedDelta), excludedQuantity: normalizeDecimal(item.excludedQuantity, 'quantity', { nonnegative: true }),
          safetyQuantity: item.safetyQuantity == null ? null : normalizeDecimal(item.safetyQuantity,'quantity',{ nonnegative:true }),
          lastCountQuantity: item.lastCountQuantity === null ? null : normalizeDecimal(item.lastCountQuantity, 'quantity', { nonnegative: true }),
          lastCountedAt: item.lastCountedAt === null ? null : timestamp(item.lastCountedAt),
          revision: parseRevision(item.revision), ledgerSequence: parseRevision(item.ledgerSequence), qualityFlags: [...item.qualityFlags] };
      }),
      missingLocations: raw.missingLocations.map(row => ({ itemId: uuid(row.itemId), locationId: uuid(row.locationId) })),
      sourceWatermarks: raw.sourceWatermarks.map(row => {
        if (!['healthy','delayed','gap','disabled'].includes(row.status) || !Number.isSafeInteger(row.unresolvedCount) || row.unresolvedCount < 0) throw new Error('invalid_watermark');
        return { source: text(row.source, 100), status: row.status, unresolvedCount: row.unresolvedCount,
          fullyProcessedThrough: row.fullyProcessedThrough === null ? null : timestamp(row.fullyProcessedThrough),
          lastSuccessAt: row.lastSuccessAt === null ? null : timestamp(row.lastSuccessAt) };
      }),
    };
  } catch { throw new CostingError('UPSTREAM_RESPONSE_INVALID', '재고 응답을 확인할 수 없습니다. 잠시 후 다시 조회해 주세요.'); }
}

export function moduleSettingsDto(raw, organizationId) {
  if (!raw || raw.organizationId !== organizationId || ['pilotApproved','stockWriteEnabled','posAutoEnabled','supplierSyncEnabled','supplierAutoConfirmEnabled'].some(key => typeof raw[key] !== 'boolean')) {
    throw new CostingError('UPSTREAM_RESPONSE_INVALID', '기능 설정을 확인할 수 없습니다.');
  }
  try { parseRevision(raw.revision); }
  catch { throw new CostingError('UPSTREAM_RESPONSE_INVALID', '기능 설정을 확인할 수 없습니다.'); }
  return Object.fromEntries(['organizationId','pilotApproved','stockWriteEnabled','posAutoEnabled','supplierSyncEnabled','supplierAutoConfirmEnabled','revision'].map(key => [key, raw[key]]));
}

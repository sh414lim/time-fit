import { normalizeDecimal, parseDecimal, parseRevision } from '../../../shared/costing/decimal.js';

export function canEstimateMenu(context) {
  if (!context?.session?.user?.id || !context.membership?.organization_id) return false;
  const ownerId = context.membership.timefit_user_organizations?.owner_id;
  if (ownerId === context.session.user.id) return true;
  if (context.managementAccount && context.managementAccount.status !== 'active') return false;
  if (ownerId) return ownerId === context.session.user.id || (!context.managementAccount && context.membership.role === 'manager')
    || context.managementAccount?.permissions?.includes('cost.view') === true;
  return Boolean(context.isOrganizationOwner || (!context.managementAccount && context.membership.role === 'manager') || context.managementAccount?.permissions?.includes('cost.view'));
}

// Navigation is a convenience. Server RPCs independently enforce the real role.
export function canSeeCostingNavigation(context) {
  return canEstimateMenu(context) || Boolean(context?.session?.user?.id && context.membership?.organization_id
    && context.managementAccount?.status === 'active' && context.managementAccount.permissions?.includes('stock.view'));
}

export function canManageCosting(context) {
  if(!context?.session?.user?.id||!context.membership?.organization_id)return false;
  const owner=context.membership.timefit_user_organizations?.owner_id;
  if(owner===context.session.user.id)return true;
  if(context.managementAccount)return false;
  return context.membership.role==='manager'||(!owner&&context.isOrganizationOwner===true);
}

const FLAGS = new Set(['OPENING_UNKNOWN','NEGATIVE_BALANCE','HELD_QUANTITY','EXPIRED_QUANTITY','TRACKING_PAUSED','SOURCE_INCOMPLETE_OR_UNCONFIGURED']);
const UUID = /^[a-f\d]{8}(?:-[a-f\d]{4}){3}-[a-f\d]{12}$/i;
const id = value => { if (typeof value !== 'string' || !UUID.test(value)) throw new Error('invalid_id'); return value; };
const text = (value, max) => { if (typeof value !== 'string' || value.length > max) throw new Error('invalid_text'); return value; };
const time = value => { if (typeof value !== 'string' || !Number.isFinite(Date.parse(value))) throw new Error('invalid_time'); return value; };

export function projectWorkspaceStock(raw, organizationId) {
  if (!raw || raw.organizationId !== organizationId || raw.scope !== 'authorized_locations' || raw.aggregation !== 'per_item_location'
    || !Array.isArray(raw.items) || raw.items.length > 5000 || !Array.isArray(raw.missingLocations) || !Array.isArray(raw.sourceWatermarks)) throw new Error('invalid_stock_response');
  return {
    organizationId: id(organizationId), asOf: time(raw.asOf),
    items: raw.items.map(row => {
      if (!['g','mL','ea','portion','set'].includes(row.baseUnit) || !['unknown_opening','ledger_estimate'].includes(row.quantityBasis)
        || (row.quantityBasis === 'unknown_opening') !== (row.bookQuantity === null) || (row.bookQuantity === null) !== (row.usableQuantity === null)
        || !Array.isArray(row.qualityFlags) || row.qualityFlags.some(flag => !FLAGS.has(flag))) throw new Error('invalid_stock_row');
      return { itemId: id(row.itemId), locationId: id(row.locationId), name: text(row.name,200), locationName: text(row.locationName,200), baseUnit: row.baseUnit,
        quantityBasis: row.quantityBasis, bookQuantity: row.bookQuantity === null ? null : normalizeDecimal(row.bookQuantity),
        usableQuantity: row.usableQuantity === null ? null : normalizeDecimal(row.usableQuantity), excludedQuantity: normalizeDecimal(row.excludedQuantity,'quantity',{ nonnegative:true }),
        safetyQuantity: row.safetyQuantity == null ? null : normalizeDecimal(row.safetyQuantity,'quantity',{ nonnegative:true }),
        lastCountedAt: row.lastCountedAt === null ? null : time(row.lastCountedAt), revision: parseRevision(row.revision), qualityFlags: [...row.qualityFlags] };
    }),
    missingCount: raw.missingLocations.length,
    sources: raw.sourceWatermarks.map(row => {
      if (!['healthy','delayed','gap','disabled'].includes(row.status) || !Number.isSafeInteger(row.unresolvedCount) || row.unresolvedCount < 0) throw new Error('invalid_source');
      return { source: text(row.source,100), status: row.status, unresolvedCount: row.unresolvedCount };
    }),
  };
}

export function createWorkspaceStockLoader({ api, enabled = false, onChange }) {
  let generation = 0; let disposed = false;
  return {
    async refresh(organizationId) {
      const current = ++generation;
      const publish = state => { if (!disposed && current === generation) onChange({ ...state, organizationId }); };
      if (disposed) return;
      if (!organizationId) return publish({ kind:'no_organization' });
      if (!enabled) return publish({ kind:'not_enabled', reason:'release' });
      publish({ kind:'loading' });
      try {
        const { data: settings } = await api.getModuleSettings(organizationId);
        if (disposed || current !== generation) return;
        if (settings?.organizationId !== organizationId || typeof settings.pilotApproved !== 'boolean') throw new Error('invalid_module_response');
        if (!settings.pilotApproved) return publish({ kind:'not_enabled', reason:'pilot' });
        const response = await api.getSummary(organizationId);
        if (disposed || current !== generation) return;
        const data = projectWorkspaceStock(response.data,organizationId);
        publish({ kind:data.items.length ? 'ready' : 'empty', data });
      } catch (error) {
        const kind = error.code === 'SESSION_REQUIRED' ? 'signed_out' : error.code === 'SCOPE_FORBIDDEN' ? 'forbidden'
          : error.code === 'FEATURE_NOT_ENABLED' ? 'not_enabled' : 'unavailable';
        publish({ kind });
      }
    },
    dispose() { disposed = true; generation += 1; },
  };
}

export function displayDecimal(value) {
  if (value === null || value === undefined) return '미확인';
  const [whole,decimal] = String(value).split('.');
  return whole.replace(/\B(?=(\d{3})+(?!\d))/g,',') + (decimal ? '.' + decimal : '');
}

// Quantity comparisons retain PostgreSQL's eight decimal places, including
// fractional digits lost by Number. Unknown opening is never 0.
export function stockRowState(row) {
  if (row.quantityBasis==='unknown_opening' || row.bookQuantity===null || row.usableQuantity===null) return 'unknown';
  if (row.qualityFlags?.includes('TRACKING_PAUSED')) return 'paused';
  const book=parseDecimal(row.bookQuantity),usable=parseDecimal(row.usableQuantity);
  if (book<0n || usable<0n) return 'negative';
  if (usable===0n) return 'out';
  if (row.safetyQuantity!=null && usable<parseDecimal(row.safetyQuantity,{ nonnegative:true })) return 'low';
  return 'available';
}

export function filterWorkspaceStock(items,{ search='',locationId='',status='all' }={}) {
  if (!['all','low','unknown','negative'].includes(status)) throw new TypeError('Invalid stock filter');
  const query=search.trim().toLocaleLowerCase('ko-KR');
  return items.filter(row=>{
    if (locationId && row.locationId!==locationId) return false;
    if (!row.name.toLocaleLowerCase('ko-KR').includes(query)) return false;
    const state=stockRowState(row);
    return status==='all' || (status==='low'?['low','out'].includes(state):state===status);
  });
}

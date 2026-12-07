import { CostingError } from '../../../shared/costing/decimal.js';

export function bearerToken(req) {
  const value = req?.headers?.authorization;
  const match = typeof value === 'string' && value.length <= 16384 && /^Bearer ([^\s]+)$/i.exec(value);
  if (!match) throw new CostingError('SESSION_REQUIRED', '로그인이 필요합니다.');
  return match[1];
}

// Only call with records loaded from the authenticated server/DB boundary.
// Client-supplied role/isOwner/permissions are never inputs to this function.
export function organizationAccess({ userId, organizationId, organization, membership, managementAccount, permissions = [] }) {
  const forbidden = () => { throw new CostingError('SCOPE_FORBIDDEN', '이 사업장의 업무 권한이 없습니다.'); };
  if (!userId || !organization || organization.id !== organizationId) return forbidden();
  if (membership && (membership.user_id !== userId || membership.organization_id !== organizationId || !['manager','employee'].includes(membership.role))) return forbidden();
  if (managementAccount && (managementAccount.user_id !== userId || managementAccount.organization_id !== organizationId)) return forbidden();
  const owner = organization.owner_id === userId;
  if (!owner && !membership) return forbidden();
  const legacyAdmin = !managementAccount && membership?.role === 'manager';
  if (!owner && managementAccount && managementAccount.status !== 'active') return forbidden();
  return Object.freeze({
    userId, organizationId, isOrganizationAdmin: owner || legacyAdmin,
    role: owner ? 'owner' : legacyAdmin ? 'legacy_manager' : managementAccount ? 'delegated' : 'employee',
    managementAccountId: managementAccount?.id || null,
    permissions: Object.freeze(managementAccount ? permissions.filter(p => p.management_account_id === managementAccount.id && p.allowed === true).map(p => p.permission_code) : []),
  });
}

export function hasPermission(access, permission) {
  return Boolean(access?.isOrganizationAdmin || access?.permissions?.includes(permission));
}

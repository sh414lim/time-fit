// Keep the unfinished implementation off by default. Opt-in requires both flags,
// so an accidentally set general flag cannot target every organization.
export const payrollEnabled = () => process.env.TIMEFIT_PAYROLL_V1_ENABLED==='1' &&
  payrollPilotId()!==null;
export function payrollPilotId() {
  const id=process.env.TIMEFIT_PAYROLL_V1_PILOT_ORG?.toLowerCase();
  return typeof id==='string'&&/^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/.test(id)?id:null;
}
export const isPayrollPilot = org => typeof org==='string'&&org.toLowerCase()===payrollPilotId();

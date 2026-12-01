import {finalizedPayrollHandler} from '../payroll/finalizedRead.js';
import {transitionHandler} from '../payroll/transition.js';
import {ownPayslipsHandler} from '../payroll/ownPayslips.js';
import {registerExportHandler} from '../payroll/output.js';
import {policyHandler} from '../payroll/policy.js';
export const payrollRoutes = {
  'payroll/finalized': finalizedPayrollHandler(),
  'payroll/policies': policyHandler(),
  'payroll/transition': transitionHandler(),
  'me/payslips': ownPayslipsHandler(),
  'payroll/register.xlsx': registerExportHandler(),
};

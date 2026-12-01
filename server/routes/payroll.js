import {transitionHandler} from '../payroll/transition.js';
import {ownPayslipsHandler} from '../payroll/ownPayslips.js';
import {registerExportHandler} from '../payroll/output.js';
export const payrollRoutes = {
  'payroll/transition': transitionHandler(),
  'me/payslips': ownPayslipsHandler(),
  'payroll/register.xlsx': registerExportHandler(),
};

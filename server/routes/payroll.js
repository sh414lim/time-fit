import {transitionHandler} from '../payroll/transition.js';
import {ownPayslipsHandler} from '../payroll/ownPayslips.js';
export const payrollRoutes = {
  'payroll/transition': transitionHandler(),
  'me/payslips': ownPayslipsHandler(),
};

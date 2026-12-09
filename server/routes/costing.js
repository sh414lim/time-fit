import stockSummary from '../api/costing-stock-summary.js';
import moduleSettings from '../api/costing-module-settings.js';
import admin from '../api/costing-admin.js';

// Only implemented reads and scoped administrator commands are registered.
export const costingRoutes = Object.freeze({
  'costing/module-settings': moduleSettings,
  'costing/stock-summary': stockSummary,
  'costing/admin': admin,
});

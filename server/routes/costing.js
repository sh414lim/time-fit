import stockSummary from '../api/costing-stock-summary.js';
import moduleSettings from '../api/costing-module-settings.js';
import salesUsage from '../api/costing-sales-usage.js';
import image from '../api/costing-image.js';
import admin from '../api/costing-admin.js';
import welstory from '../api/costing-welstory.js';

// Only implemented reads and scoped administrator commands are registered.
export const costingRoutes = Object.freeze({
  'costing/module-settings': moduleSettings,
  'costing/stock-summary': stockSummary,
  'costing/admin': admin,
  'costing/image': image,
  'costing/sales-usage': salesUsage,
  'costing/welstory': welstory,
});

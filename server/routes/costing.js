import stockSummary from '../api/costing-stock-summary.js';
import moduleSettings from '../api/costing-module-settings.js';
import testMenuEstimates from '../api/costing-test-menu-estimates.js';

// Only implemented reads are registered. Planned write/worker routes stay shut.
export const costingRoutes = Object.freeze({
  'costing/module-settings': moduleSettings,
  'costing/stock-summary': stockSummary,
  'costing/test-menu-estimates': testMenuEstimates,
});

import procurement0 from '../api/costing-procurement-daily.js';
import procurement1 from '../api/costing-procurement-detail.js';
import procurement2 from '../api/costing-procurement-stock.js';
import procurement3 from '../api/costing-price-history.js';
import procurement4 from '../api/costing-supplier-sync-settings.js';
import procurement5 from '../api/costing-supplier-sync.js';
import procurement6 from '../api/costing-receipt-inspections.js';
import procurement7 from '../api/costing-price-confirmations.js';
import supplierWorker from '../api/costing-supplier-worker.js';
import stockSummary from '../api/costing-stock-summary.js';
import moduleSettings from '../api/costing-module-settings.js';
import salesUsage from '../api/costing-sales-usage.js';
import image from '../api/costing-image.js';
import admin from '../api/costing-admin.js';
import welstory from '../api/costing-welstory.js';

// Only implemented reads and scoped administrator commands are registered.
export const costingRoutes = Object.freeze({
  'costing/procurement-daily': procurement0,
  'costing/procurement-detail': procurement1,
  'costing/procurement-stock': procurement2,
  'costing/price-history': procurement3,
  'costing/supplier-sync-settings': procurement4,
  'costing/supplier-sync': procurement5,
  'costing/receipt-inspections': procurement6,
  'costing/price-confirmations': procurement7,
  'costing/supplier-worker': supplierWorker,
  'costing/module-settings': moduleSettings,
  'costing/stock-summary': stockSummary,
  'costing/admin': admin,
  'costing/image': image,
  'costing/sales-usage': salesUsage,
  'costing/welstory': welstory,
});

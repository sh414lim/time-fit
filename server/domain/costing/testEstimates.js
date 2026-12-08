import { CostingError, normalizeDecimal, fromDecimal } from '../../../shared/costing/decimal.js';
import { quoteManualMenu } from '../../../shared/costing/menuQuote.js';
import { uuid } from './contracts.js';

const units = new Set(['g','mL','ea']);
const boundedText = (value,max) => {
  if (typeof value !== 'string' || !value.trim() || value.length>max) throw new Error('invalid_text');
  return value;
};

// Only explicit synthetic runs are exposed. Recalculate before returning any
// inputs, so incomplete or inconsistent snapshots cannot look like valid costs.
export function testMenuEstimatesDto(raw,organizationId) {
  try {
    if (!raw || raw.organizationId!==organizationId || raw.testOnly!==true || !Array.isArray(raw.menus) || raw.menus.length>100) throw new Error('invalid_estimates');
    const menus=raw.menus.map(menu=>{
      if (menu.testOnly!==true || !['dine_in','takeout','delivery'].includes(menu.channel) || !Array.isArray(menu.lines) || !menu.lines.length || menu.lines.length>100) throw new Error('invalid_menu');
      const lines=menu.lines.map(line=>{
        if (!units.has(line.baseUnit) || !units.has(line.purchaseUnit) || !units.has(line.unit) || !['AP','EP'].includes(line.quantityBasis)) throw new Error('invalid_line');
        const yieldValue=fromDecimal(line.yieldPercent,'quantity',{ positive:true });
        if(yieldValue.n>100n*yieldValue.d)throw new Error('invalid_yield');
        return { id:uuid(line.id),name:boundedText(line.name,120),
          purchaseAmount:normalizeDecimal(line.purchaseAmount,'amount',{ nonnegative:true }),
          purchaseQuantity:normalizeDecimal(line.purchaseQuantity,'quantity',{ positive:true }),purchaseUnit:line.purchaseUnit,baseUnit:line.baseUnit,
          quantity:normalizeDecimal(line.quantity,'quantity',{ positive:true }),unit:line.unit,quantityBasis:line.quantityBasis,
          yieldPercent:normalizeDecimal(line.yieldPercent,'quantity',{ positive:true }),
          densityGPerMl:line.densityGPerMl===null?'':normalizeDecimal(line.densityGPerMl,'quantity',{ positive:true }),
          gramsPerEach:line.gramsPerEach===null?'':normalizeDecimal(line.gramsPerEach,'quantity',{ positive:true }) };
      });
      const result={ recipeVersionId:uuid(menu.recipeVersionId),name:boundedText(menu.name,120),testOnly:true,channel:menu.channel,
        sellingPrice:normalizeDecimal(menu.sellingPrice,'amount',{ nonnegative:true }),portions:normalizeDecimal(menu.portions,'quantity',{ positive:true }),
        taxBasis:'unknown',expectedCost:normalizeDecimal(menu.expectedCost,'amount',{ nonnegative:true }),lines };
      const quote=quoteManualMenu(result);
      if (quote.status!=='complete' || normalizeDecimal(quote.batchCost,'amount')!==result.expectedCost) throw new Error('snapshot_mismatch');
      return result;
    });
    return { organizationId:uuid(organizationId),testOnly:true,menus };
  } catch { throw new CostingError('UPSTREAM_RESPONSE_INVALID','등록된 테스트 메뉴를 확인할 수 없습니다.'); }
}

import { CostingError,add,divide,divideHalfUp,displayKrw,formatDecimal,fraction,fromDecimal,multiply,serializeFraction } from './decimal.js';
import { requiredApFraction } from './unitCost.js';

export function quoteCatalogItem(catalog,itemId){
  const items=new Map(catalog.items.map(i=>[i.id,i])),recipes=new Map(catalog.recipeVersions.map(r=>[r.id,r])),item=items.get(itemId);const bases=new Set();
  const walk=(id,path=[])=>{
    const r=recipes.get(id);if(!r||r.status!=='published'||!r.lines.length)return {cost:null,issues:['RECIPE_MISSING'],lines:[]};
    if(path.includes(r.itemId)||path.length>=16)return {cost:null,issues:['RECIPE_CYCLE'],lines:[]};
    let total=fraction(0n);const issues=[],lines=[];
    for(const l of r.lines){
      const ingredient=items.get(l.itemId);let cost=null,problem=null;
      try{
        if(!ingredient)problem='ITEM_MISSING';
        else if(l.childRecipeVersionId){
          const child=walk(l.childRecipeVersionId,[...path,r.itemId]);
          if(child.cost===null)problem=child.issues[0]||'RECIPE_MISSING';
          else {const cr=recipes.get(l.childRecipeVersionId);if(l.unit!==cr.outputUnit)throw new CostingError('UNIT_INVALID','');cost=multiply(divide(child.cost,fromDecimal(cr.outputQuantity,'quantity',{positive:true})),fromDecimal(l.quantity,'quantity',{positive:true}));}
        }else if(!l.itemVersion)problem='ITEM_VERSION_MISSING';
        else if(!ingredient.price)problem='PRICE_MISSING';
        else{
          const ap=requiredApFraction({quantity:l.quantity,unit:l.unit,baseUnit:ingredient.baseUnit,quantityBasis:l.quantityBasis,edibleYield:l.itemVersion.edibleYield,itemVersion:l.itemVersion});
          cost=multiply(divide(fromDecimal(ingredient.price.amount,'amount',{nonnegative:true}),fromDecimal(ingredient.price.quantity,'quantity',{positive:true})),ap);bases.add(ingredient.price.taxBasis);
        }
      }catch(e){if(!(e instanceof CostingError))throw e;problem=e.code;}
      if(problem)issues.push(problem);else total=add(total,cost);
      lines.push({itemId:l.itemId,name:ingredient?.name||'연결 확인 필요',displayKrw:cost?displayKrw(cost):null,issue:problem});
    }
    return {cost:issues.length?null:total,issues,lines};
  };
  try{
    if(!item)return {status:'incomplete',portionDisplayKrw:null,batchDisplayKrw:null,costRatePercent:null,issues:['ITEM_MISSING'],lines:[]};
    const result=walk(item.recipeVersionId),recipe=recipes.get(item.recipeVersionId);
    const portion=result.cost===null?null:divide(result.cost,fromDecimal(recipe.outputQuantity,'quantity',{positive:true}));let rate=null,rateIssue=null;
    if(!portion)rateIssue='COST_INCOMPLETE';else if(!item.sale)rateIssue='SELLING_PRICE_MISSING';else{
      let price=fromDecimal(item.sale.grossPrice,'amount',{nonnegative:true});
      if(price.n===0n)rateIssue='FREE_MENU';
      else if(bases.size!==1)rateIssue='TAX_BASIS_MIXED';
      else if(bases.has('net')){
        if(item.sale.taxType==='unknown'||item.sale.vatRate===null)rateIssue='TAX_BASIS_UNKNOWN';
        else price=divide(price,add(fraction(1n),fromDecimal(item.sale.vatRate,'ratio',{nonnegative:true})));
      }
      if(!rateIssue)rate=formatDecimal(divideHalfUp(portion.n*price.d*10000n,portion.d*price.n),2);
    }
    return {status:portion?'complete':'incomplete',portionCost:portion?serializeFraction(portion,'calculation',{rounding:'half_up'}):null,portionDisplayKrw:portion?displayKrw(portion):null,batchDisplayKrw:result.cost?displayKrw(result.cost):null,costRatePercent:rate,rateIssue,taxBasis:bases.size===1?[...bases][0]:null,issues:result.issues,lines:result.lines};
  }catch(e){if(!(e instanceof CostingError))throw e;return {status:'blocked',portionDisplayKrw:null,batchDisplayKrw:null,costRatePercent:null,issues:[e.code],lines:[]};}
}

import { CostingError,add,divide,displayKrw,fraction,fromDecimal,multiply,serializeFraction } from './decimal.js';
import { requiredApFraction } from './unitCost.js';

export function salesRange(from,to){
  const day=s=>typeof s==='string'&&/^20\d\d-\d\d-\d\d$/.test(s)&&Number.isFinite(Date.parse(s+'T00:00:00Z'))&&new Date(s+'T00:00:00Z').toISOString().slice(0,10)===s;
  if(!day(from)||!day(to)||to<from||(Date.parse(to)-Date.parse(from))/86400000>30)throw new CostingError('INVALID_INPUT','판매 기간은 최대 31일로 선택해 주세요.');
  return {from,to};
}
// Theoretical usage only; this function never posts a stock operation.
export function calculateSalesUsage(catalog,itemId,soldQuantity,openingByItem={}){
  const items=new Map(catalog.items.map(i=>[i.id,i])),recipes=new Map(catalog.recipeVersions.map(r=>[r.id,r])),used=new Map(),issues=[];
  const sold=fromDecimal(soldQuantity,'quantity',{nonnegative:true});
  const walk=(recipeId,count,path=[])=>{
    const r=recipes.get(recipeId);if(!r||r.status!=='published'||!r.lines.length){issues.push('RECIPE_MISSING');return;}
    if(path.includes(r.itemId)||path.length>=16){issues.push('RECIPE_CYCLE');return;}
    const times=divide(count,fromDecimal(r.outputQuantity,'quantity',{positive:true}));
    for(const line of r.lines){
      const item=items.get(line.itemId);if(!item){issues.push('ITEM_MISSING');continue;}
      try{
        if(line.childRecipeVersionId){const child=recipes.get(line.childRecipeVersionId);if(!child||line.unit!==child.outputUnit)throw new CostingError('UNIT_INVALID','');walk(child.id,multiply(fromDecimal(line.quantity,'quantity',{positive:true}),times),[...path,r.itemId]);}
        else{if(!line.itemVersion)throw new CostingError('ITEM_VERSION_MISSING','');const ap=multiply(requiredApFraction({quantity:line.quantity,unit:line.unit,baseUnit:item.baseUnit,quantityBasis:line.quantityBasis,edibleYield:line.itemVersion.edibleYield,itemVersion:line.itemVersion}),times);used.set(item.id,add(used.get(item.id)||fraction(0n),ap));}
      }catch(e){if(!(e instanceof CostingError))throw e;issues.push(e.code);}
    }
  };
  const menu=items.get(itemId);walk(menu?.recipeVersionId,sold);
  let total=fraction(0n),priceComplete=true;
  const rows=[...used].map(([id,quantity])=>{
    const item=items.get(id);let cost=null,remaining=null;
    if(item.price){cost=multiply(quantity,divide(fromDecimal(item.price.amount,'amount',{nonnegative:true}),fromDecimal(item.price.quantity,'quantity',{positive:true})));total=add(total,cost);}else priceComplete=false;
    const opening=openingByItem[id];if(opening!=null&&opening!==''){const initial=fromDecimal(opening,'quantity',{nonnegative:true});remaining=add(initial,multiply(quantity,fraction(-1n)));}
    return {itemId:id,name:item.name,baseUnit:item.baseUnit,usage:serializeFraction(quantity,'quantity',{rounding:'half_up'}),costKrw:cost?displayKrw(cost):null,remaining:remaining?serializeFraction(remaining,'quantity',{rounding:'half_up'}):null,insufficient:remaining?remaining.n<0n:null};
  });
  return {status:issues.length?'blocked':priceComplete?'complete':'incomplete',issues:[...new Set(issues)],rows,totalCostKrw:!issues.length&&priceComplete?displayKrw(total):null,soldQuantity};
}
export function demoUsageRows(){return [
  {id:'demo-pasta',name:'스파게티면',baseUnit:'g',amount:'4000',purchaseQuantity:'1000',quantity:'100',quantityBasis:'AP',yieldPercent:'100',opening:'10000'},
  {id:'demo-tomato',name:'토마토',baseUnit:'g',amount:'8000',purchaseQuantity:'1000',quantity:'200',quantityBasis:'EP',yieldPercent:'80',opening:'15000'},
  {id:'demo-oil',name:'올리브유',baseUnit:'mL',amount:'15000',purchaseQuantity:'1000',quantity:'10',quantityBasis:'AP',yieldPercent:'100',opening:'3000'},
];}
export function usageScenario(menu,rows){
  for(const r of rows){const yieldAmount=fromDecimal(r.yieldPercent,'quantity',{positive:true});if(yieldAmount.n>yieldAmount.d*100n)throw new CostingError('YIELD_INVALID','수율은 100% 이하여야 합니다.');}
  const items=rows.map(r=>({id:r.id,name:r.name||'계산용 재료',kind:'raw',baseUnit:r.baseUnit,price:r.amount===''||r.purchaseQuantity===''?null:{amount:r.amount,quantity:r.purchaseQuantity,taxBasis:'gross'}}));
  const recipe={id:'usage-scenario',itemId:menu.id,status:'published',outputQuantity:'1',outputUnit:menu.baseUnit,lines:rows.map(r=>({itemId:r.id,quantity:r.quantity,unit:r.baseUnit,quantityBasis:r.quantityBasis,itemVersion:{edibleYield:serializeFraction(divide(fromDecimal(r.yieldPercent,'quantity',{positive:true}),fraction(100n)),'ratio'),densityGPerMl:null,gramsPerEach:null},childRecipeVersionId:null}))};
  return {items:[...items,{...menu,recipeVersionId:recipe.id}],recipeVersions:[recipe]};
}

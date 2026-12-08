import test from 'node:test';
import assert from 'node:assert/strict';
import { quoteManualMenu } from '../shared/costing/menuQuote.js';
import { normalizeManualMoneyInput } from '../src/features/costing/manualInput.js';

const line = patch => ({ id:'a',name:'토마토',purchaseAmount:'30000',purchaseQuantity:'2',purchaseUnit:'kg',baseUnit:'g',quantity:'120',unit:'g',quantityBasis:'EP',yieldPercent:'80',...patch });
test('manual menu quote applies yield once and computes per-portion cost on an explicit tax basis',()=>{
  const quote=quoteManualMenu({ lines:[line()],portions:'2',sellingPrice:'10000',taxBasis:'net' });
  assert.equal(quote.batchCost,'2250');assert.equal(quote.portionCost,'1125');assert.equal(quote.costRatePercent,'11.25');assert.equal(quote.lines[0].requiredAp,'150');
  assert.equal(quote.writesStock,false);assert.equal(quote.estimateOnly,true);
  assert.equal(quoteManualMenu({ lines:[line({ quantityBasis:'AP' })] }).batchCost,'1800');
});
test('partial input stays unknown while explicitly free ingredients cost zero',()=>{
  const missing=quoteManualMenu({ lines:[line(),line({ id:'b',purchaseAmount:'' })] });
  assert.equal(missing.batchCost,null);assert.equal(missing.portionDisplayKrw,null);assert.equal(missing.completedLines,1);
  assert.equal(quoteManualMenu({ lines:[line({ purchaseAmount:'0' })] }).batchCost,'0');
});
test('repeating fractions sum before the final money display',()=>{
  const quote=quoteManualMenu({ lines:['a','b','c'].map(id=>line({ id,purchaseAmount:'1',purchaseQuantity:'3',purchaseUnit:'g',quantity:'1',quantityBasis:'AP' })) });
  assert.equal(quote.batchCost,'1');assert.equal(quote.batchDisplayKrw,'1');assert.deepEqual(quote.lines.map(row=>row.displayKrw),['0','0','0']);
});
test('manual quote converts mass/volume only with ingredient-specific density',()=>{
  const input=line({ purchaseUnit:'L',purchaseQuantity:'1',baseUnit:'mL',quantityBasis:'AP',densityGPerMl:'0.8' });
  assert.equal(quoteManualMenu({ lines:[input] }).batchCost,'4500');
  const missing=quoteManualMenu({ lines:[{ ...input,densityGPerMl:'' }] });
  assert.equal(missing.status,'blocked');assert.equal(missing.lines[0].issues[0],'UNIT_CONVERSION_MISSING');assert.equal(missing.batchCost,null);
});
test('each and mass conversion requires measured mass and preserves exact quantities',()=>{
  const input=line({ purchaseQuantity:'10',purchaseUnit:'ea',baseUnit:'ea',quantityBasis:'AP',gramsPerEach:'60' });
  assert.equal(quoteManualMenu({ lines:[input] }).batchCost,'6000');
  assert.equal(quoteManualMenu({ lines:[{ ...input,gramsPerEach:'' }] }).batchCost,null);
});
test('missing selling price or tax basis does not invent a cost rate',()=>{
  assert.equal(quoteManualMenu({ lines:[line()],sellingPrice:'10000' }).costRatePercent,null);
  assert.equal(quoteManualMenu({ lines:[line()],taxBasis:'gross' }).rateIssue,'SELLING_PRICE_MISSING');
  const zero=quoteManualMenu({ lines:[line()],sellingPrice:'0',taxBasis:'net' });
  assert.equal(zero.costRatePercent,null);assert.equal(zero.batchCost,'2250');assert.equal(zero.priceIssue,null);assert.equal(zero.rateIssue,'FREE_MENU');assert.equal(zero.status,'complete');
});
test('invalid yield, unsafe numeric inputs and invalid portions fail without a plausible total',()=>{
  for(const patch of [{ yieldPercent:'101' },{ yieldPercent:'0' },{ purchaseAmount:30000 },{ purchaseQuantity:'-2' },{ quantity:'NaN' }]) {
    const quote=quoteManualMenu({ lines:[line(patch)] });assert.equal(quote.status,'blocked');assert.equal(quote.portionCost,null);
  }
  const zero=quoteManualMenu({ lines:[line()],portions:'0' });assert.equal(zero.portionCost,null);assert.equal(zero.portionIssue,'DECIMAL_RANGE');
});
test('values beyond JS safe integers retain their exact decimal representation',()=>{
  const quote=quoteManualMenu({ lines:[line({ purchaseAmount:'9007199254740993',purchaseQuantity:'1',purchaseUnit:'g',quantity:'1',quantityBasis:'AP' })] });
  assert.equal(quote.batchCost,'9007199254740993');assert.equal(quote.batchDisplayKrw,'9007199254740993');
});
test('menu quote caps its input and rejects an empty recipe',()=>{
  for(const lines of [[],null,Array.from({ length:101 },()=>line())])assert.throws(()=>quoteManualMenu({ lines }),{ code:'QUOTE_LINES_INVALID' });
});
test('an unrepresentable aggregate raises a bounded error instead of rounding into a valid total',()=>{
  const huge=line({ purchaseAmount:'9999999999999999',purchaseQuantity:'0.00000001',purchaseUnit:'g',quantity:'0.0001',quantityBasis:'AP' });
  assert.throws(()=>quoteManualMenu({ lines:[huge,huge] }),{ code:'DECIMAL_OVERFLOW' });
});
test('manual monetary paste supports correctly grouped commas without floating point conversion',()=>{
  const quote=quoteManualMenu({
    lines:[line({ purchaseAmount:normalizeManualMoneyInput('30,000') })],
    portions:'2',sellingPrice:normalizeManualMoneyInput('10,000'),taxBasis:'net',
  });
  assert.equal(quote.batchDisplayKrw,'2250');assert.equal(quote.portionDisplayKrw,'1125');assert.equal(quote.costRatePercent,'11.25');
  assert.equal(normalizeManualMoneyInput(' 20,000.2500 '),'20000.2500');
  const huge=quoteManualMenu({ lines:[line({ purchaseAmount:normalizeManualMoneyInput('9,007,199,254,740,993'),purchaseQuantity:'1',purchaseUnit:'g',quantity:'1',quantityBasis:'AP' })] });
  assert.equal(huge.batchCost,'9007199254740993');
});
test('malformed or ambiguous monetary paste stays invalid and cannot silently change magnitude',()=>{
  for(const raw of ['30,00','3,,000','30,000원','1.000,00','1,234,56','1234,567','0,100']) {
    const quote=quoteManualMenu({ lines:[line({ purchaseAmount:normalizeManualMoneyInput(raw) })] });
    assert.equal(quote.batchCost,null,raw);assert.equal(quote.lines[0].issues[0],'DECIMAL_INVALID',raw);
  }
  assert.equal(quoteManualMenu({ lines:[line({ purchaseAmount:normalizeManualMoneyInput('-30,000') })] }).batchCost,null);
  assert.equal(quoteManualMenu({ lines:[line({ purchaseAmount:normalizeManualMoneyInput('0') })] }).batchCost,'0');
  assert.equal(quoteManualMenu({ lines:[line({ purchaseAmount:normalizeManualMoneyInput('') })] }).batchCost,null);
});

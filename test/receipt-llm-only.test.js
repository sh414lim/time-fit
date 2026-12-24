import test from 'node:test';
import assert from 'node:assert/strict';
import {analyzeWithLlm,validateLlmResult} from '../services/timefit-ax/receipt-llm.mjs';
import {latestReceiptLines,loadLatestReceiptLines} from '../server/domain/receipt-latest.js';
import {receiptValidation} from '../server/domain/receipt-validation.js';
import {confirmReceiptFields,restoreReceiptConfirmation} from '../server/domain/receipt-confirmation.js';
import {normalizeTimefitAxExtraction,extractReceiptWithTimefitAx} from '../server/api/_timefit-ax.js';
import {processReceiptRun,receiptRetryBlocker} from '../server/api/receipt-process.js';

const receipt={documentType:'invoice',merchantName:'테스트 공급자',recipientName:null,merchantBusinessNumber:null,transactionDate:'2026-10-01',transactionDateKind:'transaction',transactionTime:null,totalAmount:60150,supplyAmount:null,vatAmount:null,totalAdjustmentAmount:null,approvalNumber:null,cardLast4:null,currency:'KRW',rawText:'test',printedItemCount:null,fieldIssues:[],confidence:0.9,warnings:[],lineItems:[
  {name:'알감자',quantity:2,unitPrice:1800,amount:3600},
  {name:'토마토',quantity:4,unitPrice:10500,amount:42000},
  {name:'양상추',quantity:2,unitPrice:2200,amount:4400},
  {name:'적근대',quantity:0.5,unitPrice:9800,amount:4900},
  {name:'치커리',quantity:0.5,unitPrice:4500,amount:2250},
  {name:'적양파',quantity:2,unitPrice:1500,amount:3000},
].map(item => ({ ...item, unit:null, supplyAmount:null, vatAmount:null }))};
test('image extraction uses a strict schema and disables response storage',async()=>{
  let request;
  const frames = [
    {content:Buffer.from('image-fixture'),contentType:'image/jpeg',pageNumber:1,region:'full'},
    {content:Buffer.from('image-detail'),contentType:'image/jpeg',pageNumber:1,region:'upper_right'},
  ];
  const result=await analyzeWithLlm(frames,{apiKey:'test',model:'configured-model',fetchImpl:async(url,opts)=>{
    assert.equal(url,'https://api.openai.com/v1/responses');request=JSON.parse(opts.body);
    return Response.json({status:'completed',model:'actual-model',output:[{content:[{type:'output_text',text:JSON.stringify(receipt)}]}]});
  }});
  assert.equal(request.input[0].content[0].type,'input_image');
  assert.deepEqual(request.input[0].content.map(part => part.type), ['input_image', 'input_image']);
  assert.match(request.input[0].content[0].image_url,/^data:image\/jpeg;base64,/);
  assert.match(request.instructions,/2번째 이미지 · 1페이지 · 동일 페이지 오른쪽 상호 칸 확대/);
  assert.match(request.instructions,/값은 null로 두고 fieldIssues에 필드, 페이지, 표 내 위치, 품목 순번과 이유/);
  assert.equal(request.store,false);assert.equal(request.text.format.strict,true);
  assert.equal(result.provider,'openai_image');assert.equal(result.model,'actual-model');
  assert.equal(result.promptVersion,'receipt-image-v3.7');
});

test('an available company name reading accompanies the source image as comparison data', async () => {
  const frames = [
    { content: Buffer.from('full-view'), contentType: 'image/jpeg', pageNumber: 1, region: 'full' },
    { content: Buffer.from('header-view'), contentType: 'image/jpeg', pageNumber: 1, region: 'upper_right',
      recipientNameCandidate: '주식회사테스트상호' },
  ];
  await analyzeWithLlm(frames, { apiKey: 'test', model: 'test', fetchImpl: async (url, options) => {
    const request = JSON.parse(options.body);
    assert.match(request.instructions, /공급받는자 상호 칸을 직접 확인/);
    assert.match(request.instructions, /상호와 각 품목명을 글자 단위로 다시 판독/);
    assert.match(request.instructions, /초성의 획 수.*중성의 가로획 유무/);
    assert.match(request.instructions, /모음의 세로획 왼쪽에 붙은 짧은 가로획/);
    assert.ok(!request.instructions.includes('주식회사테스트상호'));
    const { content } = request.input[0];
    assert.deepEqual(content.map(part => part.type), ['input_image', 'input_image', 'input_text']);
    assert.deepEqual(JSON.parse(content[2].text), { recipientNameCandidate: '주식회사테스트상호', imageNumber: 2 });
    return Response.json({ status: 'completed', output: [{ content: [{ type: 'output_text', text: JSON.stringify(receipt) }] }] });
  } });
});
test('missing configuration, incomplete output, refusal and malformed schema fail closed',async()=>{
  await assert.rejects(analyzeWithLlm([],{apiKey:'',model:''}),/not_configured/);
  for(const body of [{status:'incomplete'}, {status:'completed',output:[{content:[{type:'refusal'}]}]}, {status:'completed',output:[{content:[{type:'output_text',text:'{}'}]}]}]){
    await assert.rejects(analyzeWithLlm([{content:Buffer.from('x'),contentType:'image/png'}],{apiKey:'x',model:'x',fetchImpl:async()=>Response.json(body)}),/receipt_llm/);
  }
  assert.throws(()=>validateLlmResult({...receipt,totalAmount:'60150'}),/invalid_result/);
});
test('six invoice rows preserve decimals and unknown tax does not create an error',()=>{
  const n=normalizeTimefitAxExtraction(receipt,'codex_image');const v=receiptValidation(n);
  assert.equal(v.lineItemTotal,60150);assert.equal(v.validForManagerReview,true);
  assert.equal(v.issues.some(i=>i.code==='tax_total_mismatch'),false);
  assert.equal(n.lineItems[3].quantity,0.5);
});
test('taxable and exempt lines preserve their breakdown and pass review validation', () => {
  const original = {
    ...receipt, recipientName: '테스트 공급받는 회사', supplyAmount: 30140, vatAmount: 2877, totalAmount: 33017,
    lineItems: [
      { name: '로즈마리 10G/PAC', quantity: 1, unit: 'PAC', unitPrice: 1370, supplyAmount: 1370, vatAmount: 0, amount: 1370 },
      { name: '뱅쇼 1KG/EA', quantity: 1, unit: 'EA', unitPrice: 28770, supplyAmount: 28770, vatAmount: 2877, amount: 31647 },
    ],
  };
  const result = normalizeTimefitAxExtraction(validateLlmResult(original), 'codex_image');
  assert.equal(result.merchantName, receipt.merchantName);
  assert.equal(result.recipientName, original.recipientName);
  assert.deepEqual(result.lineItems.map(item => [item.itemNameRaw, item.quantity, item.unit, item.supplyAmount, item.vatAmount, item.lineAmount]), [
    ['로즈마리 10G/PAC', 1, 'PAC', 1370, 0, 1370],
    ['뱅쇼 1KG/EA', 1, 'EA', 28770, 2877, 31647],
  ]);
  const valid = receiptValidation(result);
  assert.equal(valid.validForManagerReview, true);
  assert.equal(valid.requiresSubmitterReview, false);
  assert.equal(receiptValidation({ ...result, lineItems: [result.lineItems[0], { ...result.lineItems[1], unitPrice: 31647 }] }).requiresSubmitterReview, false);

  const incorrect = { ...result, lineItems: [result.lineItems[0], { ...result.lineItems[1], vatAmount: 2800 }] };
  const invalid = receiptValidation(incorrect);
  assert.equal(invalid.validForManagerReview, false);
  assert.equal(invalid.requiresSubmitterReview, true);
  assert.ok(invalid.issues.some(issue => issue.code === 'line_item_tax_mismatch' && issue.lineNumber === 2));
});

test('all AX merchandise rows keep their full names through normalization', () => {
  const lineItems = Array.from({ length: 200 }, (_, index) => ({
    ...receipt.lineItems[0], name: `상품 ${index + 1} ${'긴 규격 설명 '.repeat(30)}`.trim(),
  }));
  const result = normalizeTimefitAxExtraction({ ...receipt, lineItems }, 'codex_image');
  assert.deepEqual(result.lineItems.map(item => item.itemNameRaw), lineItems.map(item => item.name));
});

test('text evidence and a missing merchandise row are distinct from matching amounts', () => {
  const issue = { field: 'recipientName', reason: 'unreadable', pageNumber: 1, region: 'header', lineNumber: null };
  const n = normalizeTimefitAxExtraction({ ...receipt, printedItemCount: 7, fieldIssues: [issue] }, 'codex_image');
  const validation = receiptValidation(n);
  assert.equal(validation.amountStatus, 'matched');
  assert.equal(validation.requiresSubmitterReview, true);
  assert.ok(validation.issues.some(issue => issue.code === 'line_item_count_mismatch'));
  assert.ok(validation.issues.some(issue => issue.code === 'receipt_field_confirmation' && issue.field === 'recipientName'));
  const blank = { name: null, quantity: null, unit: null, unitPrice: null, supplyAmount: null, vatAmount: null, amount: null };
  const result = normalizeTimefitAxExtraction({ ...receipt, lineItems: [...receipt.lineItems, blank] }, 'codex_image');
  assert.equal(result.lineItems.length, 7);
  assert.ok(receiptValidation(result).issues.some(issue => issue.code === 'line_item_name_missing' && issue.lineNumber === 7));
  const scanned = normalizeTimefitAxExtraction({ ...receipt, confidence: 0.65 }, 'codex_image');
  assert.equal(receiptValidation(scanned).requiresSubmitterReview, false);
});

test('AX preserves printed amounts for validation and reconciles an explicit document adjustment', () => {
  const adjusted = normalizeTimefitAxExtraction({ ...receipt, totalAmount: 60000, totalAdjustmentAmount: -150, supplyAmount: 60150, vatAmount: 0 }, 'codex_image');
  assert.equal(receiptValidation(adjusted).requiresSubmitterReview, false);
  const invalid = normalizeTimefitAxExtraction({ ...receipt, supplyAmount: 50000, vatAmount: 10000 }, 'codex_image');
  assert.equal(invalid.vatAmount, 10000);
  assert.ok(receiptValidation(invalid).issues.some(issue => issue.code === 'tax_total_mismatch'));
});

test('manual corrections follow the same receipt hash and keep their financial review', () => {
  const original = { ...normalizeTimefitAxExtraction(receipt, 'codex_image'), imageContentSha256: 'unchanged' };
  const confirmed = confirmReceiptFields(original, { recipientName: '받는 회사', lineItems: [{ lineNumber: 1, itemNameRaw: '알감자 특품' }] });
  const restored = restoreReceiptConfirmation(original, confirmed);
  assert.equal(restored.recipientName, '받는 회사');
  assert.equal(restored.lineItems[0].itemNameRaw, '알감자 특품');
  assert.equal(receiptValidation(restored).requiresSubmitterReview, false);
  assert.equal(restoreReceiptConfirmation({ ...original, imageContentSha256: 'different' }, confirmed).recipientName, null);
  const short = restoreReceiptConfirmation({ ...original, lineItems: original.lineItems.slice(1) }, confirmed);
  assert.ok(receiptValidation(short).issues.some(issue => issue.code === 'receipt_field_confirmation' && issue.field === 'lineItems'));
});

test('actual incident pattern is blocked; unknown values are not zero',()=>{
  const n=normalizeTimefitAxExtraction({...receipt,totalAmount:7401385,lineItems:[{name:'알감자',quantity:null,unitPrice:null,amount:3},{name:'적양파',quantity:null,unitPrice:null,amount:7}]},'codex_image');
  assert.equal(n.lineItems[0].quantity,null);
  assert.equal(receiptValidation(n).validForManagerReview,false);
});
test('reanalysis selects latest rows even when latest analysis has no items',()=>{
  const extractions=[{id:'old',document_id:'doc',created_at:'2026-10-01'},{id:'new',document_id:'doc',created_at:'2026-10-02'}];
  const lines=[{document_id:'doc',extraction_id:'old'},{document_id:'doc',extraction_id:'new'}];
  assert.deepEqual(latestReceiptLines(lines,extractions),[lines[1]]);
  assert.deepEqual(latestReceiptLines([lines[0]],extractions),[]);
});
test('DB query filters by extraction ID before loading line items',async()=>{
  const queries=[];
  const rows=await loadLatestReceiptLines('doc',async q=>{
    queries.push(q);
    return queries.length===1
      ? [{id:'latest',normalized_header:{lineItems:[{lineNumber:2,supplyAmount:1370,vatAmount:0}]}}]
      : [{extraction_id:'latest',line_number:2,line_amount:1370}];
  });
  assert.match(queries[0],/order=created_at.desc,id.desc&limit=1/);
  assert.match(queries[1],/extraction_id=eq.latest/);assert.equal(rows.length,1);
  assert.equal(rows[0].supply_amount,1370);
  assert.equal(rows[0].vat_amount,0);
});
function configure(t){
  const old={...process.env};
  Object.assign(process.env,{SUPABASE_URL:'https://db.test',SUPABASE_SERVICE_ROLE_KEY:'test',TIMEFIT_AX_URL:'https://ax.test',TIMEFIT_AX_ALLOWED_HOSTS:'ax.test',TIMEFIT_AX_TRANSPORT_KEY:'a'.repeat(32)});
  t.after(()=>{for(const k of ['SUPABASE_URL','SUPABASE_SERVICE_ROLE_KEY','TIMEFIT_AX_URL','TIMEFIT_AX_ALLOWED_HOSTS','TIMEFIT_AX_TRANSPORT_KEY']){if(old[k]===undefined)delete process.env[k];else process.env[k]=old[k];}});
}
test('a legacy AX result is rejected even when its status is SUCCEEDED',async t=>{
  configure(t);
  t.mock.method(globalThis,'fetch',async url=>String(url).includes('/storage/')?Response.json({signedURL:'https://images.test/a.jpg'}):Response.json({state:'SUCCEEDED',model:'google-cloud-vision-document-text-detection',extraction:receipt}));
  await assert.rejects(extractReceiptWithTimefitAx({organizationId:'org',documentId:'doc',runId:'run',storagePaths:['a.jpg']}),/image_llm_required/);
});
test('AX failure records failure without calling Vision or creating expenses',async t=>{
  configure(t);const calls=[];
  t.mock.method(globalThis,'fetch',async(url,options={})=>{
    const value=String(url);calls.push({value,options});
    if(value.startsWith('https://ax.test'))throw Error('test_ax_unavailable');
    if(!value.startsWith('https://db.test'))throw Error('unexpected_external_call');
    if(value.includes('/storage/'))return Response.json({signedURL:'https://images.test/a.jpg'});
    if(value.includes('finance_documents?')&&!options.method)return Response.json([{id:'doc',organization_id:'org',mime_type:'image/jpeg',storage_path:'a.jpg'}]);
    return Response.json([]);
  });
  assert.deepEqual(await processReceiptRun({organizationId:'org',documentId:'doc',runId:'run'}),{outcomeUnknown:true});
  assert.equal(calls.some(c=>c.value.includes('vision.googleapis.com')),false);
  assert.equal(calls.some(c=>c.options.method==='POST'&&c.value.endsWith('/timefit_user_expenses')),false);
  const finalRun=calls.find(c=>c.options.method==='PATCH'&&c.value.includes('processing_runs?'));
  assert.equal(JSON.parse(finalRun.options.body).status,'failed');
  assert.equal(JSON.parse(finalRun.options.body).error_code,'receipt_outcome_unknown');
});

test('AX busy requeues the same run and unknown model execution requires review', async t => {
  configure(t);
  let axError = 'receipt_worker_busy';
  const patches = [];
  const requests = [];
  t.mock.method(globalThis, 'fetch', async (url, options = {}) => {
    const path = new URL(url).pathname;
    if (path.endsWith('/rpc/timefit_user_claim_receipt_processing_run')) return Response.json({ attempt_count: 1 });
    if (path.includes('/storage/')) return Response.json({ signedURL: 'https://images.test/a.jpg' });
    if (path.endsWith('/timefit_user_finance_documents') && !options.method) {
      return Response.json([{ id: 'doc', organization_id: 'org', mime_type: 'image/jpeg', storage_path: 'a.jpg' }]);
    }
    if (path.endsWith('/receipt-sessions')) {
      requests.push(JSON.parse(options.body).requestId);
      return Response.json({ state: 'FAILED', error: '분석 요청 확인 필요', errorCode: axError }, { status: 503 });
    }
    if (options.method === 'PATCH') patches.push({ url: String(url), body: JSON.parse(options.body) });
    return Response.json([]);
  });
  const run = { organizationId: 'org', documentId: 'doc', runId: 'run' };
  assert.deepEqual(await processReceiptRun(run), { retryPending: true });
  assert.equal(patches.find(patch => patch.url.includes('processing_runs')).body.status, 'queued');
  assert.equal(patches.find(patch => patch.url.includes('processing_runs')).body.error_code, 'receipt_worker_busy');
  patches.length = 0;
  axError = 'receipt_outcome_unknown';
  assert.deepEqual(await processReceiptRun(run), { outcomeUnknown: true });
  assert.deepEqual(requests, ['receipt:doc:run', 'receipt:doc:run']);
  const unknown = patches.find(patch => patch.url.includes('processing_runs')).body;
  assert.equal(unknown.error_code, axError);
  assert.equal(receiptRetryBlocker([unknown]), 'outcome_unknown');
});

test('a concurrent caller cannot overwrite the owner of an already claimed receipt run', async t => {
  configure(t);
  const methods = [];
  t.mock.method(globalThis, 'fetch', async (_, options = {}) => {
    methods.push(options.method);
    return Response.json({ message: 'receipt_run_not_claimable' }, { status: 400 });
  });
  assert.deepEqual(await processReceiptRun({ organizationId: 'org', documentId: 'doc', runId: 'run' }), { duplicateRequest: true });
  assert.deepEqual(methods, ['POST']);
});

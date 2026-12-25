import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import test from 'node:test';
import { receiptDriveDestination } from '../supabase/functions/upload-receipt-drive/folder.mjs';

const read = path => readFile(new URL(`../${path}`, import.meta.url), 'utf8');

test('영수증 원본은 인증된 Google Drive 함수로 업로드된다', async () => {
  const source = await read('supabase/functions/upload-receipt-drive/index.ts');
  assert.match(source, /admin\.auth\.getUser/);
  assert.match(source, /timefit_user_memberships/);
  assert.match(source, /www\.googleapis\.com\/upload\/drive\/v3\/files/);
  assert.match(source, /webViewLink/);
  assert.match(source, /receiptDriveDestination/);
  assert.match(source, /GOOGLE_DRIVE_REFRESH_TOKEN/);
  assert.match(source, /supportsAllDrives=true/);
});

test('Drive folders are scoped to the receipt organization', () => {
  const settings = {
    GOOGLE_DRIVE_RECEIPT_ORG_FOLDERS: '{"qa":"QA_backup_folder_123"}',
    GOOGLE_DRIVE_BUTTER_VILLA_FOLDER_ID: 'butter-villa-folder',
    GOOGLE_DRIVE_FOLDER_ID: 'legacy-default',
  };
  const env = name => settings[name];
  assert.deepEqual(receiptDriveDestination('qa', '검수 사업장', env), { folderId: 'QA_backup_folder_123', isButterVilla: false });
  assert.equal(receiptDriveDestination('other', '검수 사업장', env).folderId, 'legacy-default');
  assert.equal(receiptDriveDestination('butter', '버터빌라', env).folderId, 'butter-villa-folder');
  settings.GOOGLE_DRIVE_RECEIPT_ORG_FOLDERS = '{"qa":""}';
  assert.throws(() => receiptDriveDestination('qa', '검수 사업장', env), /folder_config_invalid/);
});

test('관리자와 직원 영수증 UI는 원본 등록 후 분석·지출·검토 처리를 시작한다', async () => {
  const [main, employee] = await Promise.all([read('src/main.jsx'), read('src/features/finance/EmployeeReceiptSubmission.jsx')]);
  const manager = main.slice(main.indexOf('function ManagerReceiptUpload'), main.indexOf('function ExpenseWorkspace'));
  assert.match(manager, /uploadReceiptToGoogleDrive/);
  assert.match(manager, /createReceiptSubmission/);
  assert.match(manager, /processReceiptDocument/);
  assert.match(manager, /source: "manager_web"/);
  assert.match(manager, /Promise\.allSettled/);
  assert.match(employee, /uploadReceiptToGoogleDrive/);
  assert.match(employee, /createReceiptSubmission/);
  assert.match(employee, /processReceiptDocument/);
  assert.match(employee, /confirmReceiptSubmission/);
  assert.match(employee, /loadMyReceiptDocuments/);
  assert.match(employee, /source: 'employee_web'/);
  assert.match(employee, /Promise\.allSettled/);
  assert.match(main, /\["evidence", "증빙 검토"\]/);
  assert.match(main, /<ExpenseReviewQueue/);
});

test('Drive 업로드 링크는 페이지 이동과 새로고침 후에도 복원된다', async () => {
  const [client, main, employee] = await Promise.all([read('src/lib/supabase.js'), read('src/main.jsx'), read('src/features/finance/EmployeeReceiptSubmission.jsx')]);
  assert.match(client, /timefit:drive-receipts:/);
  assert.match(client, /localStorage\.setItem/);
  assert.match(client, /uploadedBy: userId/);
  assert.match(client, /currentUserOnly/);
  assert.match(client, /export async function loadDriveReceiptUploads/);
  assert.match(main, /loadDriveReceiptUploads\(organizationId\)/);
  assert.match(employee, /loadDriveReceiptUploads\(organizationId, \{ currentUserOnly: true \}\)/);
  assert.match(employee, /const formElement = event\.currentTarget/);
  assert.match(employee, /const form = new FormData\(formElement\)/);
});

test('Vercel Pages API는 AX 처리를 응답 전에 완료해 작업이 queued에 남지 않는다', async () => {
  const source = await read('server/api/receipt-process.js');
  assert.match(source, /process\.env\.VERCEL === '1'/);
  assert.match(source, /if \(process\.env\.VERCEL === '1'\) return task\(\)/);
  assert.match(source, /await dispatchReceiptRun\(\{ organizationId, documentId, queued \}\)/);
  assert.doesNotMatch(source, /scheduleBackground\(\(\) => processReceiptRun\(\{ organizationId, documentId, runId: run\.id \}\)\)/);
});

test('영수증 처리 요청은 AX 완료 시간을 고려한 전용 타임아웃을 사용한다', async () => {
  const source = await read('src/lib/supabase.js');
  assert.match(source, /requestWithTimeout = \(request, label = '요청', timeoutMs = 15000\)/);
  assert.match(source, /receipt-process'[\s\S]*timeoutMs: 70000/);
  assert.match(source, /method: 'PATCH'[\s\S]*action: 'submitter_confirm'[\s\S]*timeoutMs: 70000/);
  assert.match(source, /'card_connection', timeoutMs/);
});

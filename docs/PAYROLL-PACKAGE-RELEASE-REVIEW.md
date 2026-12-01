# TimeFit Payroll v1.0 | 1차 백엔드·출력 구현 검토

기준 버전: 운영 복구본 `ceffbd3f`. 신규 코드는 별도 브랜치 `codex/timefit-payroll-package`에만 있다. `TIMEFIT_PAYROLL_V1_ENABLED` 기본 미설정(비활성), 기존 급여 UI/UX, 근태, 반올림, 앱 코드는 변경하지 않는다. 운영 변경 및 실제 교부를 하지 않았다.

| 티켓 | 이 브랜치의 구현 및 한계 |
|---|---|
| 001 조사 | 운영 카탈로그, 기존 계약/급여 초안/직원 및 웹·PWA 권한 경계 대조. `updated_at` 불일치 및 기존 초안 교체의 비원자성 확인. 이번 브랜치가 기존 문제를 운영에서 수정하지는 않는다. |
| 002 모델 | 독립 비공개 schema, 조직별 유효기간 중복 차단, 정산 회차/스냅샷/감사 이력. 사업장과 조직의 맵핑은 현재 1:1 파일럿 가정; 복수 사업장 법정 계산, 앞으로 적용할 소유자 정책 등록·조회 API를 추가했고, 기존 정책 마이그레이션 및 검토 UI는 미포함. |
| 003 근태 | 기존 근태 저장소 결과와 사람이 확인한 분류·휴게·원본 리비전을 대조. 원본 시간 유지, 실제 휴게 합집합, 일별 비교, 정산 직전 원본 재검사. 자정 이동은 지원하고 월경계·초 단위·미승인 분류는 임의 계산하지 않는다. |
| 004 지급·공제 | 시급·월급, 금액 정수, 명시적 원단위 기준, 시급 유효기간, 수당 중복 차단, 증빙 있는 수동 공제. 주휴/가산 요건은 검증된 입력을 요구하며 세액·보험료 자동 산출 및 실데이터 노무 검수는 미완료. |
| 005 화면 | 요청에 따라 제외. 모바일 화면도 변경하지 않음. |
| 006 정정/확정 | 검토·확정·정정은 소유자, 버전 잠금, 동일 키 재요청, 이전 확정본 불변. 내부 계산 스테이징은 재시도 시 중복 회차를 막되 동일 성공 결과를 반환하는 요청 키는 미구현. 신뢰된 검토 데이터 공급 및 운영 작업 실행기 연동 필요. |
| 007 Excel | 6개 시트·정수 금액·필터·틀고정·유연한 지급/공제 상세, 제한된 소유자 다운로드 경로. 세부 열은 제공 시안과 완전 동일하지 않다. 계좌정보는 포함하지 않는다. |
| 008 PDF | 시급·월급 A4 공통 템플릿과 초안 표식, 기존 Chrome을 사용한 실제 PDF 렌더 검증. 배포 런타임의 관리형 렌더러·한글 폰트 라이선스/환경 검증 필요. |
| 009 교부 | 사번/사용자 매핑과 조직 멤버십을 기준으로 본인 조회/다운로드, 비공개 파일과 해시, 발급 중복 방지, 접근 요청 이력. 요청 이력이 법적 수신 완료 증빙은 아니다. 실발송·실패 큐·보존/퇴사 후 조회 정책·모바일 연동은 미완료. |
| 010 통합 | 가상 데이터 Node 테스트, 임시 PostgreSQL 실실행, XLSX 재독해·PDF 한글 텍스트. 운영형 Supabase Auth, 기존 웹 화면과 모바일 실사용 경로의 동시 대사는 미완료. |
| 011 AX 분석 | 미착수. 검증된 확정본의 집계만 대상으로 설계하고 자동 계산·확정·발급 권한을 부여하지 않는다. |

## 다음 검증 게이트

1. 운영과 같은 스키마의 격리 Supabase에 전체 마이그레이션을 재생하고, 롤백 중 기존 작성자에게 영향을 주지 않는지 확인한다. Auth 실사용 역할별로 소유자, 위임 관리자, 직원, 같은 조직의 다른 직원, 타 조직을 대조한다.
2. 신뢰된 계약/정책 버전, 담당자가 확인한 주휴·연장·야간·휴일 및 공제의 입력 경로와 작업자 연결을 완성한다. 시급 변경·소급 정정·둘 이상의 매장·월 초/말·퇴사 및 비지원 유형의 적용 규칙은 근거 없으면 확정하지 않는다. 사업장별 정책을 스냅샷에 고정한 다음 노무/세무 검수.
3. 기존 웹·모바일의 공통 읽기 계약을 기존 UI 변경 없이 연결하고, 레거시 초안과 새 확정본을 구분한다. Excel/PDF 결과를 네 경로에서 같은 직원 ID·회차·원 단위 금액으로 확인하고 RLS/권한 변경·다운로드 실패를 재현한다.
4. 사용자 승인 이후에만 격리 환경에서 승인한 마이그레이션과 앱/워커를 배포하고 점진적으로 기능 플래그를 연다. 빠른 롤백은 신규 플래그 및 워커만 끄고 이전 웹·모바일 운영으로 복귀하는 방식이다. 급여 확정·발급·감사 이력은 삭제하지 않는다. 기존 근태/급여 경로를 임의로 폐기하거나 새 쓰기와 동시에 가동하지 않는다.

## 가상 데이터 결과

- 3명, 근태 60건, 448시간 / 지급 7,566,000원 / 공제 792,000원 / 실지급 6,774,000원. XLSX 6개 시트를 재독해하고 개인별 실지급액을 대조했다.
- Chrome A4: 시급제 1장(2,283,000원), 월급제 1장(2,680,000원), 긴 케이스 5장(45개 항목). PDF 데이터 추출로 대상 한글 텍스트·숫자에 누락이 없는지 확인했다.
- 테스트 SQL은 임시 PostgreSQL 14의 최소 호환 스키마에서 실행했다. 실제 Supabase 운영 배포 전 검증을 대신하지 않는다.
- 전체 Node 회귀에서 기존 POS/Granter 동기화 주기 테스트(코드는 일일, 테스트는 3시간 기대)는 기준본과 같은 실패이며 이번 변경 범위 밖이다.

## 임금명세서 교부 검증 | PAY-009·010 보강

[근로기준법 제48조](https://www.law.go.kr/lsLinkCommonInfo.do?lsJoLnkSeq=1029728401)는 임금 지급 시 명세서 교부를 요구한다. [고용노동부 전자교부 안내](https://1350.moel.go.kr/rtmview.do?id=1000308076)는 직원 본인 계정으로 자유롭게 열람·출력할 수 있는 경우를 설명하며, 직원의 읽음 확인과 반송·미도달 확인을 구분한다. `AVAILABLE`은 게시, `DOWNLOAD_REQUESTED`는 다운로드 요청이다. 이 두 로그를 실제 교부 성공 또는 읽음 확인으로 표기하지 않는다.

| 확인 항목 | 현 상태 및 배포 판정 |
|---|---|
| 지급일과 계산식 대사 | 지급예정 12월 10일, 실제 지급 12월 11일인 가상 v1 확정본. 연장 480분 ÷ 60 × 12,500원 × 1.5 = 150,000원, 공제 267,000원. XLSX 재읽기 및 Chrome 실제 A4 PDF의 추출 텍스트 대조 통과. [고용노동부 산식 안내](https://1350.moel.go.kr/rtmview.do?id=1000271960)는 설명 근거이며 버터빌라 정책이 아니다. 웹·모바일의 같은 회차 및 항목별 대사는 아직 미검증이다. |
| 본인 문서 열람 및 퇴사/권한 회수 | 임시 PostgreSQL에서 본인 PDF 해시 일치, 동일 발급 재시도 시 기존 ID 반환 확인. 멤버십 제거 후 목록·다운로드 거부, 원본 유지, 다운로드 감사 건수 불변 확인. 아직 본인 Supabase 로그인부터 기존 웹·모바일의 열람·출력까지는 실증하지 않았다. 권한 회수 이후 조직 접근을 다시 열지 않고 교부할 별도 경로가 필요하다. |
| 실패 교부와 재시도 | 미구현·미검증. 승인한 대체 경로를 정한 뒤 가상 직원으로 최종 정산 시 계정 접근 불가, 발송 후 반송, 결과 불명(타임아웃), 확인된 주소로 재송신을 검증한다. 발송 결과가 불명이면 먼저 공급자 상태를 대사한다. 같은 명세서 발급 ID·해시를 재사용하고 발송 시도·결과는 별도로 기록한다. 금액 정정은 이전 발급본을 보존하고 연결된 새 버전을 생성한다. 운영 직원 발송은 별도 승인 전 금지. |

출시 승인 전, 지급일에 본인 계정으로 정확한 확정 버전을 열고 출력할 수 있다는 증거 또는 승인된 대체 교부 증거가 필요하다. 접근 불가 또는 교부 실패를 `완료`로 처리하지 않는다. 네 경로(Excel·PDF·웹·모바일)의 대사는 실지급액 외에도 회차, 실제 지급일, 수당 코드·시간·단가·배율·항목액, 공제 항목과 금액을 비교한다. 기존 UI/UX는 유지한다.

## 확정 급여 공통 조회 | PAY-007·008·010

- 기존 화면을 교체하지 않고 웹·모바일 관리자 화면이 사용할 서버 읽기 계약을 추가했다. `GET /api/payroll/finalized?organizationId=<uuid>&runId=<uuid>[&staffId=<uuid>]`, 인증 헤더 필수, 조직 소유자만 가능. 기존 플래그가 꺼져 있으면 404. 직원 본인은 기존 `/api/me/payslips`를 사용하며, 관리자와 동일한 권한을 받지 않는다. 위임 관리자 권한은 추가하지 않았다.
- 응답 `data` 기준: `schemaVersion`, `organizationId`, `runId`, `revision`, `state`, `currency`, `periodStart`, `periodEnd`, `scheduledPayDate`, `employees[]`. 직원 행에는 ID·이름·사번·시급/월급 유형, 실제 지급일(증빙 전 null), 지급·공제·실지급액, 지급 항목 코드/금액/산식/시간(분)/단가/배율, 공제 코드/금액이 있다. 개인정보 원본, 근태 원본, 내부 공제 증빙 및 PDF 바이너리는 반환하지 않는다. 금액은 원 단위 정수, 단가·배율은 정확한 십진 문자열이다. 권한 없음 403, 미확정·해당 회차 없음 404. 임금 데이터 응답은 캐시하지 않는다.
- Excel 급여대장은 실제 지급일과 예정일을 별도 셀로 사용한다. 기존 공식 PDF 발급 시 검증된 날짜는 해당 직원 스냅샷에 원본 문서와 함께 기록된다. 저장 전 실제 지급일은 알 수 없으며 예정일로 대체하지 않는다. 동일 회차·직원에서 다른 날짜로 다시 발급하려면 기존 날짜를 덮어쓰지 말고 정정 절차를 사용한다.
- 가상 확정본으로 직원별 서로 다른 실제 지급일과 미확인 지급일, 가산 항목 산식·시간·단가·배율·금액 및 공제의 API/Excel/PDF 대사를 수행했다. 실제 웹·모바일 화면의 데이터 연결과 본인 교부 실증은 아직 별도 항목이다. 급여 화면과 버터빌라 운영 정책에는 변경이 없다.

## Pilot rollout checklist

- The default-off server gate additionally requires one approved organization UUID. Unauthorized organizations have no new route access; the employee PDF route scopes the query to the pilot organization and verifies the real account and current membership. Neither environment variable targets all tenants.
- A reviewed operations packet is staged with `node scripts/payroll-stage-reviewed.mjs --stage <mode-0600-json>`. Before staging, the operator confirms the tenant, named reviewer, policy effective date, evidence and full employee roster. `--check` only checks packet envelope and file permissions; it performs no calculation and is not payroll approval. The stage command verifies attendance source IDs/revisions before storing drafts, never finalizes, and prints only the run identifier and lock version. Never commit real packets.
- Existing web and PWA housing and styling are reused. The manager can read the latest finalized revision for a full calendar month; an unfinalized newer revision does not replace it. Other roles use legacy access, and a client read failure is not presented as an empty draft. Partial payroll periods use the exact run ID.
- Isolated Supabase/PostgreSQL 17 replay passed with two sandbox-only exceptions: `20260930000400` is a historical data correction that requires real transactions absent from synthetic data; `20261007000200` required dropping two existing named notification policies immediately before the isolated replay. Neither migration file nor any production data was changed. Test accounts passed actual login, reviewed staging, review/finalize, separation from other employees and organizations, issuance, verified PDF download and XLSX reconciliation.
- Before activating in production: record live schema parity, choose an approved pilot and its verified payroll inputs, verify the renderer and employee delivery fallback/retry path, verify legacy draft compatibility and rollback, and check that any store-level policy does not change historical Buttervilla runs. Deploy code with flags off separately from any database migration/feature activation.

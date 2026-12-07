# TimeFit 개발 기반 구현 결과 R7

후속 현황: [165 DB 롤백 검증·코드 병합 R8](165-timefit-cost-inventory-database-and-merge-r8-2026-12-07.md). 현재 DB의 DDL/39개 assertion은 롤백 방식으로 통과했고, 영구 적용은 사용자 선택으로 보류했다. 아래 내용은 각 개정 당시의 범위를 기록한다.
- 작성일: 2026-12-07
- 기준: [162 개발 실행기획 R6](162-timefit-cost-inventory-development-plan-r6-2026-12-07.md)
- 상태: **공통 계산/원천 계약·인증·조회 코드 구현, 코드 테스트 및 빌드 검증. G0 DB 실행 검증은 진행 전이며 G1 기능 완료 상태가 아니다.**
- 운영 스키마·데이터·권한은 변경하지 않았다. 운영에 기능을 활성화하거나 배포하지 않았다.

## 1. 실제로 추가한 코드

| 경로 | 구현한 내용 | 아직 포함하지 않은 내용 |
| --- | --- | --- |
| shared/costing/decimal.js | 정밀 문자열·bigint·분수 연산·반올림·저장 범위 | 회계 평가 정책 |
| shared/costing/unitCost.js | 포장/단위·밀도·AP/EP·기준 단가·말단 원가 | 전체 중첩 BOM·계산 게시 엔진 |
| shared/costing/sourceContract.js | 원문·규격·수량 역할·금액/할인/세금·누락 후보 계약 | 실제 AX/공급처 호출 및 자동 확정 |
| server/domain/costing/contracts.js | UUID·대상 버전·명령 봉투·정규화 SHA-256 | 실제 쓰기 command |
| server/domain/costing/auth.js | owner/legacy/연결 관리자·정지·직원 분리 | 기존 전체 UI/계정 관리 기능의 권한 변경 |
| server/domain/costing/rpcClient.js | 실제 사용자 조회·조직 소속 확인·사용자 JWT RPC·호출 허용 목록 | worker 쓰기/claim 경계 |
| server/domain/costing/readModels.js | 허용 수량/설정 필드만 반환·미확인/버전 검증 | 금액·원본·대량 이력 조회 |
| server/api/_costing-reads.js 및 개별 handler | 메서드·조회 조건·세션·모듈·오류·캐시 금지 | POST/PATCH 쓰기 |
| server/routes/costing.js | 실제 조회 경로 2개와 기존 catch-all 연결 | 계획의 나머지 업무 API |
| src/features/costing/stockApi.js | 모듈 설정·위치/품목 필터 조회, revision 문자열 전송 | 기존 시안의 실데이터 UI 전환 |

`stockDomain.js`와 기존 HTML/React 시안은 화면 비교용으로 유지했다. 실데이터가 없을 때 가상 재고를 반환하는 서버 fallback은 추가하지 않았다.

## 2. 등록한 HTTP 경로

| 경로 | 현재 동작 |
| --- | --- |
| GET /api/costing/module-settings | 사용자 세션/사업장 소속 확인 후 허용된 모듈 상태만 반환 |
| GET /api/costing/stock-summary | 허용 파일럿에서 실제 사용자 JWT로 위치 범위를 검사한 수량 RPC 호출. 금액·원본·인증 정보 제거 |

두 경로는 실제 라우터에 등록했지만 연결할 새 DB 함수는 아직 운영에 적용하지 않았다. 설정/함수가 없거나 검증되지 않은 응답이면 503을 반환한다. 모듈이 비활성이면 수량 조회를 차단하며, 가짜 0이나 정상 현재고로 처리하지 않는다.

사용자 요청을 서비스 역할 Authorization으로 대체하지 않는다. 기존 조직/멤버십/계정 레코드 확인에는 서버 전용 SELECT를 사용하고, 업무 조회 RPC는 인증한 사용자 JWT를 유지한다. RPC가 다시 위치·부서·업무 범위를 확인한다.

정지된 관리 계정을 없는 계정으로 취급해 legacy manager로 승격시키는 경로를 신규 경계에서 막았다. 기존 `get-user-context` 등 전체 화면/관리 계정 흐름의 정합화와 실제 JWT 검증은 COST-02.b의 남은 범위다.

## 3. 검토 SQL 44개 테이블·9개 모듈

기존 R5 업무 테이블 42개에 다음 두 개의 검토용 DDL을 추가했다.

- `timefit_user_food_module_settings`: 파일럿/쓰기/POS/공급처 동작을 기본 false로 제어. 설정 변경과 게시에 같은 조직 잠금 규약 적용.
- `timefit_user_food_command_receipts`: 조직·명령·요청 키 유일성, 입력 hash·인증 actor·결과 참조. 원본 금액 응답을 저장하지 않으며 결과의 조직을 검증.

[009_platform_foundations.sql](../supabase/design/costing_inventory/009_platform_foundations.sql)을 기존 검토 실행 순서에 추가했다. 006/007에는 모듈 허용 검사와 연결 관리자/정지 판정 보강을 반영했다. 자동 확정 정책 버전 테이블은 아직 제안 단계다.

신규 원본 테이블의 사용자 직접 접근은 차단하고 공개 invoker와 비공개 검증 조회의 grant만 정의했다. 실제 쓰기·worker의 실행 권한은 열지 않았다. command receipt 테이블이 있다는 사실을 전체 저장 API의 재요청 처리가 구현됐다는 의미로 사용하지 않는다.

## 4. 실제 DB에서 확인한 범위

연결된 `timefit` 프로젝트의 PostgreSQL 17.6에서 **읽기 전용 트랜잭션**으로 메타데이터를 확인했다.

- 조직·멤버십·관리 계정·부서·문서·지출·영수증 추출/품목의 기존 테이블 10개와 필요한 열 확인.
- 부서 `(id, organization_id)` 및 멤버십 `(organization_id, user_id)` 부모 키 확인.
- 관리 권한 CHECK와 기존 부모 PK/유일 키 확인. 새 권한 추가 시 기존 코드를 보존하는 설계 유지.
- 원가·재고 `timefit_user_food_*` 테이블은 해당 DB에 0개. 아직 적용되지 않은 상태 확인.
- 연결된 개발 브랜치 목록에는 main만 있었고 독립 검토용 대상은 확정하지 않았다.

근거는 [읽기 전용 메타데이터](development/costing-r7-readonly-preflight.json)에 기록했다. 이 메타데이터 결과에는 영수증 내용·재고 수량·실사용자 행·자격 증명 값이 없다. 이 확인은 새 DDL/RLS/트리거 실행 성공을 뜻하지 않는다. 로컬 API용 프로젝트 설정도 실제 연결 검증을 완료한 상태가 아니다.

## 5. 검증 결과

| 검증 | 결과 |
| --- | --- |
| 정밀 계산·원천·hash·권한·HTTP·라우터·기존 재무/영수증 회귀 | 지정 테스트 110개 통과 |
| Next production build | 성공 |
| SQL 정적 구조 점검 | 9개 모듈·44개 테이블의 열/키/조직 참조·grants·구분자 점검 통과 |
| 기존 DB 메타데이터 | 읽기 전용 대조 완료 |
| 검토용 SQL assertion | 36개 정의. 아직 DB에서 실행하지 않음 |
| 실제 Supabase 사용자 JWT/RLS·동시 트랜잭션 | 미실행 |
| 실제 영수증/공급처/POS·브라우저/실기기 | 미연결·미실행 |

HTTP 테스트는 고정된 인증/DB 응답을 사용한 mock 검증이다. 실제 PostgREST·RLS 통합 결과와 구별한다. 프로덕션 빌드도 운영 배포나 실제 자료 조회 성공을 의미하지 않는다.

## 6. 재현

Node 22 등 현재 Next 프로젝트를 지원하는 환경에서:

```sh
node --test --test-reporter=spec \
  test/costing-foundation.test.js test/costing-read-api.test.js \
  test/costing-stock-domain.test.js test/costing-stock-api.test.js \
  test/api-router.test.js test/card-api.test.js test/receipt-drive-upload.test.js
node scripts/validate-costing-schema-design.mjs
python3 scripts/validate-costing-development-plan.py
NEXT_TELEMETRY_DISABLED=1 node node_modules/next/dist/bin/next build
```

실행 환경의 기본 Node 대신 설치된 Node 22.13.1을 명시해 검증했다. 패키지·lock 파일·전역 Node 설정을 바꾸지 않았다.

## 7. 다음 작업과 실제 차단 조건

1. 독립 개발 DB를 확정해 001~009와 계약 assertion을 실행한다. 현재 로컬 PostgreSQL 공유 메모리 제약과 사용 가능한 embedded 실행기 부재로 native 검증이 완료되지 않았다.
2. 실제 JWT/역할·직접 RPC 호출·중복/경쟁/중간 실패·원장 재생성을 검증하고 발견된 SQL 문제를 수정한다.
3. 검증한 SQL을 정식 migration으로 승격하고 실제 사용자/worker command 경계를 구현한다. 운영 적용은 그 검증 결과와 적용 대상에 맞춰 진행한다.
4. 재료·위치 등록→기초 실사→실제 입고·사용·폐기·이동·정정의 첫 쓰기 흐름을 연결한다.
5. 실제 화면·실사 자료·POS/공급처 샘플을 붙인다. G1/G2 출시 판정은 R6 게이트를 유지한다.

사업장과 검증 환경이 확정되기 전, 운영 main에서 새 스키마를 시험 적용하지 않는다. 현재까지의 변경은 로컬 코드·검토 SQL·검증 자료다.

## 8. 기술 근거 확인

[Supabase 변경 이력](https://supabase.com/changelog.md)과 [Data API 접근 제어](https://supabase.com/docs/guides/api/securing-your-api)를 확인했다. 노출 테이블의 grants/RLS, 함수 기본 실행 권한, 비공개 definer 및 사용자 JWT 유지 경계를 검토했다. CLI·SDK 업그레이드나 운영 DB 버전 변경은 수행하지 않았다.

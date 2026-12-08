# TimeFit 메뉴 원가·매입·재고 DB 설계 R5

작성: 2026-12-07. 개정: 2026-12-08 R13. 상태: **사용자 승인 후 기초 스키마 적용 / TEST 파일럿 조회 제공 / 일반 쓰기 비활성**. 현재 상태는 [170 R13 기록](../../../docs/170-timefit-costing-test-pilot-r13-2026-12-08.md)을 따른다. 아래 R7·R8 검증 기록은 당시의 이력이다.

전체 설명과 ERD는 [161 DB 설계서](../../../docs/161-timefit-cost-inventory-database-design-r5-2026-12-07.md)를 따른다. 이 디렉터리는 설계 참조이며 자동 마이그레이션 경로가 아니다. 적용된 기초 SQL은 `supabase/migrations/20261208030514_costing_inventory_foundation.sql`이다. TEST 재고 조회를 제공하며 실제 영수증·공급처 API 연결은 남아 있다.

## 파일과 순서

| 순서 | 파일 | 내용 |
| --- | --- | --- |
| 사전 확인 | [preflight_readonly.sql](preflight_readonly.sql) | 향후 선택한 검토 DB의 기존 테이블·키·권한 메타데이터 조회 |
| 001 | [001_catalog.sql](001_catalog.sql) | 정밀 수량/금액 타입, 기존 부모 복합 키, 기준정보·물리 위치·업무 배정 8개 테이블 |
| 002 | [002_procurement.sql](002_procurement.sql) | 공급처 연동, 원천 증빙, 표준 매입, 실제 수령, 가격, 지출 대사 11개 |
| 003 | [003_recipes_and_costs.sql](003_recipes_and_costs.sql) | 레시피/계산 스냅샷/POS/작업함/감사 12개 |
| 004 | [004_inventory.sql](004_inventory.sql) | 추적 정책/로트/실사/생산/입출고/캐시/원천 바인딩/기간 잠금/워터마크 11개 |
| 005 | [005_invariants.sql](005_invariants.sql) | 확정 이력 불변성, 레시피 발행, 조직 보호, 기존 권한 확장, DB 제약 |
| 006 | [006_stock_transactions.sql](006_stock_transactions.sql) | 내부 입출고 게시·실사 적용 참조 함수. 외부 실행 권한 없음 |
| 007 | [007_safe_reads.sql](007_safe_reads.sql) | 원가가 없는 수량 조회 RPC, 사용자·위치 범위 검증 |
| 008 | [008_foreign_key_indexes.sql](008_foreign_key_indexes.sql) | 기존 인덱스와 겹치지 않는 FK 조회 인덱스 보완 |
| 009 | [009_platform_foundations.sql](009_platform_foundations.sql) | R7 모듈 설정·명령 재요청 근거, 기본 거부 조회, 기존 helper 보강 |

신규 테이블 44개(R5 업무 42 + R7 지원 2). 모든 신규 테이블은 생성한 트랜잭션 안에서 RLS를 켜고 브라우저 원본 접근을 회수한다. 각 모듈은 개별 트랜잭션이며 재실행용 `IF NOT EXISTS` 스크립트가 아니다. 일부만 실행한 검토 DB는 새 빈 검토 DB로 재구성한다. 운영 적용본으로 승격할 때는 잠금 시간과 부분 실패 복구 절차를 별도 작성한다.

## 현재 검증 결과

실행한 명령:

```sh
node scripts/validate-costing-schema-design.mjs
node --test test/costing-stock-domain.test.js test/costing-stock-api.test.js
```

- 9개 SQL 모듈의 테이블/열/참조 대상 유일 키/조직 복합 FK/식별자 길이/괄호·인용 구분/권한 설정 정적 점검 통과.
- R7에서는 공통 계약·정밀 계산·mock HTTP·라우터와 기존 재무/영수증 회귀를 포함해 지정 테스트 110개를 검증한다. 상세 실행 결과와 범위는 164를 따른다.
- 정적 점검기는 PostgreSQL 문법 파서가 아니다. 함수 본문의 SQL·PL/pgSQL 실행 결과를 보장하지 않는다.
- PostgreSQL 14.4 로컬 검토 인스턴스 생성은 실행 환경의 공유 메모리 권한 제한으로 완료하지 못했다. 대체 검토 패키지 설치도 네트워크 접근 불가로 완료하지 못했다.
- R8에서 현재 DB의 DDL·트리거·원장·범위/DB 역할 assertion 39개를 롤백 방식으로 검증했다. 실제 서명 JWT/PostgREST·동시 트랜잭션·운영 활성화는 미검증이다. [165 현황](../../../docs/165-timefit-cost-inventory-database-and-merge-r8-2026-12-07.md)을 따른다.
- 프로젝트 의존성과 lock 파일은 변경하지 않았다. 연결된 TimeFit DB에는 읽기 전용 메타데이터 대조만 수행했으며, 스키마 변경·데이터 이관·자동 배포는 실행하지 않았다.

## 빈 검토 DB에서 실행할 계약 테스트

[검토 실행 파일](../../../test/sql/costing-inventory/run-review.psql), [최소 기존 스키마 fixture](../../../test/sql/costing-inventory/000_disposable_fixture.sql), [계약 검증 SQL](../../../test/sql/costing-inventory/010_contract_assertions.sql)을 제공한다.

PostgreSQL 14 이상, 로컬 DB 생성 권한과 역할 생성 권한이 있는 별도의 개발 환경에서:

```sh
createdb timefit_food_review_r7
psql -X --set ON_ERROR_STOP=1 --dbname timefit_food_review_r7 \
  --file test/sql/costing-inventory/run-review.psql
```

테스트 fixture는 `timefit_food_review_`로 시작하는 빈 DB만 허용한다. 기존 TimeFit 조직 테이블이 있으면 즉시 중단한다. fixture의 `auth.uid()`는 테스트용 claim 읽기 함수로, 실제 JWT 인증을 검증하지 않는다. assertion 데이터는 마지막에 롤백한다. 테스트 역할은 해당 검토 서버의 역할 공간에 남으므로 격리한 개발 서버에서만 사용한다.

계약 SQL에는 조직 간 참조 차단, RLS/원본 권한, 가격·증빙의 재고 미반영, 입고 재시도, 확정 이력 보호, 미확인/0 구분, 기초재고 중복 가산 방지, 실사 후 사용 보존, 보류·기한 중복 제외 방지, 위치 범위, 원가 비노출, 레시피 발행 보호, 원장/잔액 일치 검증이 있다. 빈 검토 DB용 010 파일 자체는 미실행이며, 실제 기존 스키마에 맞춘 020의 39개 assertion을 롤백 방식으로 통과했다.

추가 실행 게이트는 생산·이동·반품·취소·소급 정정, 실제 역할 전환, 다중 연결 경쟁 조건, 레시피 순환/깊이, POS 개정 대사, 비용 계산 발행, 대량 이력 인덱스 성능이다. 161의 출시 조건을 참조한다.

## 노출 경계

| 대상 | 권한 |
| --- | --- |
| anon | 신규 테이블/RPC 접근 없음 |
| authenticated | 원본 테이블 접근 없음. `timefit_food_stock_quantities`, `timefit_food_module_settings` 조회만 실행 허용 |
| service_role | 서버 측 원본 SELECT만 허용. 내부 게시/실사 함수 실행 권한 없음 |
| 마이그레이션 소유 역할 | DDL 및 내부 참조 함수 검토 실행 |

`timefit_food_private`는 PostgREST 노출 스키마 목록에 추가하지 않는다. 공개 RPC는 `SECURITY INVOKER`, 비공개 조회 구현만 `SECURITY DEFINER`이며 `search_path=''`와 명시한 객체 경로를 사용한다. 원본 테이블의 RLS는 정책 미부여로 기본 거부하며, 제한된 함수에서 실제 사용자와 범위를 확인한다.

운영 쓰기는 아직 열지 않았다. 향후 서버는 인증된 사용자 JWT로 범위 검증 RPC를 호출하고, 작업자는 검증된 작업 lease/원천/정책을 통해 제한된 쓰기 경계에 진입해야 한다. `service_role`에 테이블 DML이나 모든 내부 함수 EXECUTE를 일괄 부여하는 방식으로 연결하지 않는다.

`post_stock_operation`은 입고·생산·이동·사용·폐기·판매·보류·실사 게시의 내부 참조 구현이다. 반품·정정·반전은 원본 대사와 별도 권한 처리가 필요해 현재 함수가 명시적으로 거절한다. 해당 기능의 테이블 관계와 트랜잭션 계약은 161에 정의했다.

## 승격 전에 확인할 사항

1. 선택한 실제 검토 프로젝트의 스키마와 기존 권한 CHECK를 읽기 전용으로 대조한다.
2. 빈 PostgreSQL 검토 DB에서 DDL/계약 SQL을 실행하고, 실제 Supabase 검토 환경에서 JWT/역할 테스트를 수행한다.
3. 일반 사용자·관리자·작업자 쓰기 경계와 레시피/원가/POS 엔진을 구현한다.
4. 사용자 실물 실사로 기초재고 경계를 정한다. 기존 영수증 일괄 적재가 기초재고와 겹치지 않게 대사한다.
5. 생성되는 FK 인덱스를 실제 계획과 쓰기량으로 검토한다. 큰 기존 테이블의 부모 복합 키 인덱스는 잠금 영향을 줄이는 별도 적용안을 만든다.
6. 검증된 SQL만 새 정식 마이그레이션으로 옮긴다. 기존 자동 마이그레이션 전체 재실행이나 운영 DB 초기화는 하지 않는다.

R7에서는 신규 원가·재고 경계의 연결 관리자/정지 판정을 보강하고 모듈 설정이 없는 사업장을 기본 비활성으로 처리한다. 실제 운영의 feature flag는 변경하지 않았다. 읽기 전용 reference 메타데이터 대조 결과는 [R7 보고서](../../../docs/164-timefit-cost-inventory-foundation-progress-r7-2026-12-07.md)를 따른다.

## R13 승격 기록

사용자의 명시 승인 후 검토한 SQL을 그대로 적용하고 정식 마이그레이션으로 승격했다. `pending_migrations/` 파일은 승인 당시 해시 비교용 참조다. 이미 적용된 DB에 개별 모듈이나 pending 파일을 다시 실행하지 않는다. 관리자 전용 TEST 메뉴 읽기는 `20261208031405_costing_test_estimates_read.sql`에 기록했다. 상세 권한·실행 결과·제한은 R13 기록을 따른다.

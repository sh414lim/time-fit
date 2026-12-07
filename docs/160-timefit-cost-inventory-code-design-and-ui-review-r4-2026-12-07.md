# TimeFit 원가·재고 기능 점검·코드 설계·디자인 시안 R4

- 작성일: 2026-12-07
- 후속 실행기획: [162 개발 실행기획 R6](162-timefit-cost-inventory-development-plan-r6-2026-12-07.md). 가상 시안을 실데이터 화면으로 연결할 개발 순서·완료 기준을 정의한다.
- 기준 기획: [159 최종 설계 R3](159-timefit-menu-cost-procurement-inventory-final-design-r3-2026-12-07.md)
- 후속 DB 설계: [161 DB 설계 R5](161-timefit-cost-inventory-database-design-r5-2026-12-07.md). 42개 테이블/제약/RLS/SQL 초안을 작성했으며 운영 적용·DB 실행 검증은 전이다. HTTP 참조 클라이언트는 R5에서 bigint revision 문자열도 보존하도록 확장했다.
- 결과: 6개 화면의 React 시안, 재고 전이 참조 코드, HTTP 클라이언트 계약, 테스트, 서버 없이 여는 HTML 시안.
- 실제 매입·POS·공급처 API·재고 DB는 연결하지 않았다. 기존 운영 화면의 재고 기능이 출시된 상태는 아니다.

## 1. 바로 검토할 결과

- [클릭 가능한 오프라인 HTML 시안](design/timefit-cost-inventory-preview.html)
- [React 화면 코드](../src/features/costing/preview/CostInventoryPreview.jsx)
- [반응형 스타일](../src/features/costing/preview/CostInventoryPreview.module.css)
- [수량·재고 전이 참조 코드](../shared/costing/stockDomain.js)
- [인증 HTTP 경계](../src/features/costing/stockApi.js)

별도로 생성한 데스크톱·모바일 이미지는 디자인 컨셉이다. 실행 화면의 브라우저 스크린샷이나 실제 매장 재고 사진으로 사용하지 않는다.

## 2. 기능 점검 결과

| 점검 | 시안/참조 코드에 반영 | 운영 구현에서 남은 일 |
| --- | --- | --- |
| 미실사와 품절 0의 구분 | NULL/0/음수 표시 분리 | DB 조회·누락 위치 처리 |
| 입고 수량과 매입금액의 분리 | 수령량만 수량에 반영, 단가 미확인 표시 | 수령 확인 RPC·가격 이벤트 연계 |
| 초기 수량 미확인 상태의 입고 | 알려진 입고 변동만 기록, 전체 잔량은 미확인 유지 | 기초 실사 경계·지연 자료 대사 |
| 동일 요청 재전송 | 동일 키/입력 재사용, 다른 입력은 충돌 | DB 유일 키·원천 문서/API 동일성 |
| 부분 납품 | 확인한 양만 증가, 잔여 예정량 표시 | 후속 납품 사건 생성·실제 공급처 수정 대응 |
| 생산의 투입/완성 | 원재료 감소·완성 프렙 증가를 하나의 상태 전이로 처리 | 실제 DB 트랜잭션·로트·권한 |
| 반복 투입 재료 | 같은 재료의 필요량 합산 후 부족 검사 | 중첩 레시피 DAG와 재고형 경계 |
| 실사 중 다른 변동 | 실사 기준 장부와 차이만 적용해 이후 변동 보존 | DB 기준 시각·워터마크·동시성 |
| 초기 실사 전 수집한 입고 | 이미 기록된 변동을 실사에 다시 가산하지 않음 | 과거 자료·실사 포함 여부의 운영 대사 |
| 보류 재고 폐기 | 전체 수량과 보류량을 함께 감소 | 실물 조건별/로트별 이동 |
| POS 판매 차감 | 화면 예시·원천/레시피 연결 설계 | 실제 행 정규화·수정·취소·소모 작업 |
| 수량 전용 화면 | 원가 금액 영역 표시 전환 | 서버 DTO·RLS·원본 권한. 표시 전환은 보안 기능이 아님 |
| 탭 전환 | 검색/생산 입력/실사 초안을 유지하도록 패널 보존 | URL 상태·실사 초안 영속 저장 |
| 사용자 실수 안내 | 모달 안의 검증 오류 표시, 실패 시 상태 유지 | 서버 오류 코드·재시도·중복 충돌 UX |
| 모바일 | 재고 카드 목록·하단 탐색·세로 입력 구조 | 실제 브라우저/기기별 시각·터치 검증 |

기획의 재고 정확도는 실사와 기록의 완성도에 의존한다. 이번 시안의 숫자는 가상 자료이며 센서 측정값이나 외부 API 수신 결과가 아니다.

## 3. 현재 만들어진 파일과 책임

| 파일 | 현재 책임 |
| --- | --- |
| shared/costing/stockDomain.js | 소수점 8자리 정밀 수량, 단위 환산, 상태 도출, 입고/생산/폐기/실사 참조 전이 |
| src/features/costing/stockApi.js | Bearer 인증·사업장 범위·멱등성/버전 요구·HTTP 오류 코드 계약 |
| src/features/costing/preview/demoData.js | 재료 10종, 매입 자료 3건, 프렙·메뉴·가상 이력 |
| src/features/costing/preview/CostInventoryPreview.jsx | 6개 화면, 모달, 검색/필터/페이지, CSV, 가상 상태 연결 |
| src/features/costing/preview/CostInventoryPreview.module.css | 기존 TimeFit 블루/중성색, 데스크톱 표와 모바일 카드 |
| pages/design/cost-inventory.jsx | 개발용 독립 시안 경로. production 기본 비노출 |
| scripts/build-costing-design-preview.mjs | 같은 React 화면의 SWC 변환·6개 화면 SSR 확인·오프라인 HTML 생성 |
| test/costing-stock-domain.test.js | 수량/입고/생산/실사 무결성 테스트 13개 |
| test/costing-stock-api.test.js | 인증·요청 범위·버전·오류 계약 테스트 5개 |
| docs/design/timefit-cost-inventory-preview.html | React 런타임·CSS·시안이 포함된 독립 실행 파일 |

기존 src/main.jsx, 지출·증빙, 급여, 환경설정, 배포 설정은 이번 작업에서 수정하지 않았다. 새 운영 API 핸들러나 DB 마이그레이션을 적용하지 않았다.

개발 경로는 /design/cost-inventory다. NODE_ENV=production에서는 TIMEFIT_ENABLE_COSTING_DESIGN_PREVIEW=true가 아닌 한 404를 반환하도록 했다. 이 설정을 운영에 추가하지 않았다.

## 4. 화면/컴포넌트 설계

현재 시안의 컴포넌트는 한 preview 파일에 함께 둔다. 운영 연결 단계에서 역할별 파일로 분리하되, 아래 인터페이스를 유지한다.

| 컴포넌트 | 입력 | 사용자 동작·출력 |
| --- | --- | --- |
| StockView | 품목, 수량 권한, 조회 상태 | 필터·검색·위치·상세·CSV |
| ReceiptsView / ReceiptDetail | 매입·수령 상태·SKU | 실제 수량 확인 → receive |
| MenusView / MenuDetail | 레시피·현재 기준 단가·채널 | 원가 보기·재료 단가 시뮬레이션 |
| ProductionView | 프렙 레시피·원재료 사용 가능량 | 투입량 미리보기 → produce |
| CountsView | 기준 장부·행별 초안·측정 시각 | 수량 입력 → 차이 검토 → count |
| ReviewView | 입고 대기·미실사·부족 항목 | 담당 업무 화면으로 이동 |
| WasteDialog | 재료·수량 조건·사유 | 사용 가능/보류 폐기 → waste |
| Dialog / Badge / ItemMark | 표현·접근성 속성 | 공통 시각·오류·닫기 동작 |

운영용 컨테이너는 향후 CostingWorkspace에서 로그인 세션·사업장·권한·실제 adapter를 주입한다. 화면이 Supabase 서비스 역할 키나 공급처 비밀값을 직접 소유하지 않는다.

시안의 수량만 보기 토글은 표시 설계 검토용이다. 실제 사용자의 cost.view/stock.value.view 권한을 대체하지 않는다.

## 5. 데이터 흐름과 실제 API 연결 경계

현재:

가상 자료 → React 상태 → 공통 수량·전이 참조 코드 → 다음 가상 상태.

운영 연결:

인증된 조회 API → 권한 필터된 read model → 화면 → command → 인증/사업장/권한 검증 → DB RPC → 원장·캐시·감사·후속 작업 → 새 read model.

오프라인 HTML은 connect-src 'none'으로 네트워크 연결을 차단하고 외부 폰트·스크립트·이미지를 불러오지 않는다. 시안이 실제 stockApi를 호출하지 않도록 import 경계를 분리했다.

### 조회 DTO

| 필드 | 의미 |
| --- | --- |
| organizationId / itemId / locationId | 서버가 접근 범위를 검증한 식별자 |
| bookQuantity | decimal 문자열 또는 NULL |
| usableQuantity | 사용 제외 조건의 합집합을 제거한 수량 |
| lastCountQuantity / lastCountedAt | 마지막 실측 근거 |
| quantityBasis / qualityFlags | 예상/미확인/지연의 이유 |
| sourceWatermarks / revision | 원천 반영 시점과 충돌 검사 |
| unitCost / estimatedValue | 권한이 있을 때만 제공 |

React에 전달하는 양과 원가는 숫자 문자열로 보존하고 표시 단계에서 단위를 바꾼다. 운영 메뉴 원가 엔진은 157의 정밀도·세금·반올림 계약을 따라 별도로 구현한다. 현재 메뉴 시뮬레이션의 VAT 10%와 비율 계산은 디자인 검토용 가정이다.

### 확정 command 예시

~~~json
{
  "organizationId": "<선택한 사업장>",
  "kind": "receive",
  "receiptId": "<실제 수령 사건>",
  "quantity": "4000",
  "expectedRevision": 0,
  "idempotencyKey": "<조직·원천·수령 revision 기반 키>"
}
~~~

actor_id는 세션에서 구한다. request의 조직·품목·원천은 서버에서도 다시 검증한다. UI에서 선택한 조직으로 body를 덮어썼다는 사실은 권한 검증이 아니다.

expectedRevision은 대상 문서/초안의 revision이며, 관련 잔량은 서버가 잠그고 다시 확인한다. 시안의 화면 전체 version 카운터를 운영 창고 전체의 단일 충돌 키로 복사하지 않는다.

## 6. 서버/RPC 구현 설계

아래는 다음 구현 대상이며 생성·배포한 API/함수가 아니다.

| 서버 경계 | 책임 |
| --- | --- |
| server/routes/costing.js | 정확한 costing/* 경로 → handler |
| server/api/costing-stock-*.js | method·입력·세션·기능/위치 범위 검증 |
| server/domain/costing/stockCommands.js | 단위·원천·멱등성·정정 정책과 RPC 호출 |
| timefit_user_food_post_stock_receipt | 실제 수령량·동일 납품·가격 상태 분리 |
| timefit_user_food_post_prep_batch | 재고형 경계·집계 투입량·실제 산출·로트 |
| timefit_user_food_apply_stock_count | 행별 기준 시각·실사 이후 변동·소급 자료 대사 |
| timefit_user_food_post_manual_stock_movement | 직원식·폐기·조직 내 이동과 사유 |
| timefit_user_food_post_pos_consumption | 검증된 서버 작업만 판매 소모 게시 |
| timefit_user_food_correct_stock_operation | 검토된 반전·정정과 감사 |

한 확정 RPC의 순서:

1. 조직·행위자·기능·투입/산출 위치·로트 권한을 검증한다.
2. 조직·명령 종류·원천 사건·revision의 중복 키를 잠근다.
3. 같은 키의 다른 payload hash면 충돌을 반환한다.
4. 관련 잔량을 안정적인 순서로 잠그고 단위·사용 제외·소모 방식을 검사한다.
5. 확정 이동/행, 잔량 캐시, 원천 binding, 감사, 작업 outbox를 함께 저장한다.
6. 새 버전과 적용 결과를 반환한다.

프렙 생산은 같은 원재료가 여러 경로에서 나오면 먼저 합산한다. 입력을 행마다 검사하면 각각은 충분해도 합계가 부족할 수 있다.

반품·취소·늦은 자료는 일반 receive/consume의 부호를 임의로 바꿔 처리하지 않는다. 159의 원거래·조리 여부·실사 기준·정정 권한을 적용한다.

## 7. 디자인 기준

- 기존 TimeFit의 #3182f6, 흰색 사이드바, 옅은 회색 배경을 유지.
- 숫자·상태·위치가 우선인 표와 필요한 행동 중심의 확인함.
- 부족은 amber, 확인 필요는 purple/red, 반영 상태는 green.
- 현재고와 사용 가능량을 분리하고 미확인을 0으로 표시하지 않음.
- 데스크톱은 표, 모바일은 재고 카드·하단 탐색과 세로 입력.
- 모달 오류는 모달 안에서 표시하고 키보드 탭·닫기·포커스 복귀를 고려.
- 실사 초안·검색·필터·생산 입력은 탭 이동 중 보존.
- 디자인 이미지·HTML·React 코드 모두 가상 자료임을 표시.

폰트·터치 영역·브레이크포인트는 브라우저/실기기에서 추가 확인해야 한다. 컨셉 이미지가 해당 검증을 대체하지 않는다.

## 8. 검증과 확인 한계

| 검증 | 결과 |
| --- | --- |
| 수량·입고·생산·실사 참조 테스트 | 13개 통과 |
| 인증 HTTP 클라이언트 계약 | 5개 통과 |
| 6개 화면 JSX 변환·서버 렌더링 | 통과 |
| 수량 전용 현재고 화면에서 원가 영역 제외 | SSR 확인 |
| CSS 참조·문서 링크·독립 HTML 구성 | 정적 검증 |
| 실제 브라우저 클릭·반응형 시각 QA | 환경 제한으로 미실시 |
| 실제 Next.js HTTP 경로·전체 production build | 이번 작업에서 검증하지 않음 |
| DB/RLS/RPC 동시성·공급처/POS 연동 | 미구현·미검증 |

로컬 기본 Node 14는 test runner/현재 Next 환경과 맞지 않아, 설치된 Node 22.13.1로 검증했다. 새 의존성을 설치하거나 전역 Node 설정을 변경하지 않았다.

이 실행 환경에서 loopback 서버 바인딩이 제한되고, 브라우저의 file: URL 정책도 로컬 파일 열기를 허용하지 않았다. 해당 제한을 우회하지 않고 외부 서버가 필요 없는 HTML을 제공한다.

## 9. 재현

Node 20 이상 환경의 저장소 루트에서:

~~~sh
node --test test/costing-stock-domain.test.js test/costing-stock-api.test.js
node scripts/build-costing-design-preview.mjs
~~~

생성되는 docs/design/timefit-cost-inventory-preview.html을 일반 브라우저에서 열어 6개 화면을 확인한다. 현재 화면의 변경은 새로고침/초기화 시 사라진다.

동작 확인 예시:

1. 매입·입고에서 치즈 수령량을 4kg으로 확인 → 12.5kg에서 16.5kg.
2. 프렙 생산에서 소스 완성량 4kg → 토마토 5kg·오일 0.6L 투입, 소스 2.5kg에서 6.5kg.
3. 실사에서 치즈 12kg 입력 → 당시 장부 대비 차이를 적용.
4. 실사 초안을 입력하고 입고 탭에서 다른 이동 후 돌아와도 초안의 기준을 유지.
5. 수량만 보기와 초기화로 표시 범위·초기 상태 복귀 확인.

실제 매장 도입의 다음 단계는 INV-01~04의 DB/권한/기초 실사/입고 RPC와 읽기 모델 구현이다. 그 후 POS·생산·실사 동시성의 운영 검증으로 확장한다.

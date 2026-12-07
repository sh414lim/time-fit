# TimeFit 메뉴 원가·매입·재고 데이터베이스 설계 R5

후속 현황: [165 DB 롤백 검증·코드 병합 R8](165-timefit-cost-inventory-database-and-merge-r8-2026-12-07.md). 현재 DB의 DDL/39개 assertion은 롤백 방식으로 통과했고, 영구 적용은 사용자 선택으로 보류했다. 아래 내용은 각 개정 당시의 범위를 기록한다.
- 작성일: 2026-12-07
- 후속 검토 구현: [164 기반 구현 R7](164-timefit-cost-inventory-foundation-progress-r7-2026-12-07.md). R5 업무 모델 42개에 지원 테이블 2개를 추가한 현재 검토 SQL은 44개/9개 모듈이다. 아래의 42개 사전은 R5 업무 모델이며 native 실행 검증은 아직 전이다.
- 후속 실행기획: [162 개발 실행기획 R6](162-timefit-cost-inventory-development-plan-r6-2026-12-07.md). 공통 명령 재요청·모듈 설정·자동화 정책의 추가 보강안은 R6의 제안이며 이 42개 테이블 SQL에는 아직 포함하지 않았다.
- 제품 기준: [159 최종 기획 R3](159-timefit-menu-cost-procurement-inventory-final-design-r3-2026-12-07.md)
- 화면·코드 기준: [160 코드 설계·시안 R4](160-timefit-cost-inventory-code-design-and-ui-review-r4-2026-12-07.md)
- 산출물: **42개 테이블, 8개 SQL 모듈, 조직별 복합 FK, 정밀 타입, 인덱스, 원본 접근 차단, 제한된 수량 조회, 내부 원장 게시·실사 적용 참조 함수, 검토 DB용 계약 테스트**.
- 상태: 설계 완료 / 운영 DB 미적용 / 실제 PostgreSQL 실행 검증 전. 실제 영수증, 발주처 API, POS 자동 차감은 연결하지 않았다.
- 실행·검증 안내: [SQL 묶음 README](../supabase/design/costing_inventory/README.md).

## 1. TimeFit에 연결하는 경계

기존 사업장과 권한을 재사용한다. 새 재고 시스템을 별도 사용자·사업장 체계로 만들지 않는다. 아래 기준은 로컬 마이그레이션을 읽어 확인한 내용이며 운영 DB의 현재 스키마를 직접 확인한 결과는 아니다.

| 기존 데이터 | 신규 기능과 연결 |
| --- | --- |
| timefit_user_organizations | 모든 신규 행의 organization_id. MVP에서는 사업장/테넌트 경계 |
| timefit_user_memberships | 사용자 소속 검증. 일반 직원 업무 배정의 부모 키 |
| timefit_user_management_accounts / permissions | 원가·재고 권한 추가, active 상태 검사 |
| timefit_user_cost_centers / management_cost_center_scopes | 부서·섹션 범위. 냉장고·창고 같은 물리 위치와 별도로 유지 |
| timefit_user_finance_documents | 영수증·거래명세·세금계산서 파일의 기존 보관 경로 재사용 |
| timefit_user_receipt_extractions / receipt_line_items | 추출 실행 및 품목 행까지 FK로 연결. 원본과 정규화 결과 추적 |
| timefit_user_expenses | 매입 문서 ↔ 지출 N:N 금액 대사. 연결 자체가 추가 지출을 생성하지 않음 |
| tossplace_orders | 공급자 어댑터로 안정적인 주문/행/옵션/개정 ID를 정규화한 뒤 신규 판매 사실에 적재 |

기존 매출 집계 API를 재고 차감의 원천으로 쓰지 않는다. 실제 행 식별자와 개정·취소 이력이 확보된 원천을 먼저 정규화한다.

새 관계는 `(참조 ID, organization_id)` 복합 FK를 기본으로 한다. SKU·버전·로트는 품목 ID까지 포함해 다른 품목의 자료가 섞이지 않게 한다. 기존 문서·지출·관리 계정·영수증 추출/행에는 필요한 부모 복합 유일 키를 추가하는 초안을 포함했다. 큰 기존 테이블의 인덱스·잠금 방식은 실제 스키마 대조 후 적용본에서 정한다.

## 2. 관계도

ERD의 짧은 이름은 모두 `public.timefit_user_food_` 접두어를 생략한 표기다. `finance_documents`, `receipt_extractions`, `expenses`는 기존 테이블이다.

### 2.1 영수증·API·실제 입고

```mermaid
erDiagram
  finance_documents ||--o{ procurement_sources : evidence
  receipt_extractions o|--o{ procurement_sources : extraction
  procurement_sources ||--o{ procurement_source_lines : original_rows
  procurement_sources ||--o{ procurement_evidence_links : supports
  purchase_documents ||--o{ procurement_evidence_links : purchase
  receipts ||--o{ procurement_evidence_links : delivery
  purchase_documents ||--|{ purchase_lines : priced_items
  purchase_lines o|--o{ receipt_lines : partial_delivery
  receipts ||--|{ receipt_lines : actual_quantity
  purchase_lines o|--o{ price_events : confirmed_price
  purchase_documents ||--o{ purchase_expense_links : settlement
  expenses ||--o{ purchase_expense_links : payment
```

같은 납품을 입증하는 사진·API·청구서는 여러 evidence link로 연결한다. 실제 수령은 하나의 canonical receipt로 확정한다. 식별자가 불명확한 자료는 중복 후보를 사람이 대사한다. 단가 확인과 수령 확인은 각각 가격 이력과 수량 원장으로 진행한다.

### 2.2 레시피·원가

```mermaid
erDiagram
  items ||--o{ item_versions : specification
  items ||--o| recipes : output
  recipes ||--|{ recipe_versions : version
  recipe_versions ||--|{ recipe_components : composition
  recipe_versions o|--o{ recipe_components : pinned_child
  item_versions o|--o{ recipe_components : authoring_basis
  cost_policies ||--o{ cost_runs : calculation
  cost_runs ||--o{ cost_snapshots : output_quote
  recipe_versions ||--o{ cost_snapshots : recipe
  cost_snapshots ||--o{ cost_snapshot_lines : evidence
  price_events o|--o{ cost_snapshot_lines : applied_source
```

### 2.3 재고 원장·실사

```mermaid
erDiagram
  stock_locations ||--o{ stock_item_policies : tracking
  items ||--o{ stock_item_policies : item
  items ||--o{ stock_lots : lot
  stock_counts ||--|{ stock_count_lines : observation
  stock_counts o|--o| stock_operations : adjustment
  prep_batches o|--o| stock_operations : production
  receipts o|--o| stock_operations : receipt
  stock_operations ||--|{ stock_operation_lines : movement
  stock_lots ||--o{ stock_operation_lines : physical_bucket
  stock_operations ||--o| stock_source_bindings : idempotency
  stock_item_policies ||--o{ stock_balances : projection
```

관계도의 `|{`는 정상 확정 상태의 업무 규칙이다. 초안 헤더는 구성 행이 없는 상태로 생성할 수 있다. 일부 확정 규칙은 트리거, 일부는 앞으로 구현할 인증 command 경계에서 검사한다.

## 3. 테이블 사전: 기준정보·접근 범위 8개

아래 표에서 ID는 별도 언급이 없으면 UUID PK이며 조직 ID가 함께 저장된다. 생성일·수정일은 필요한 테이블에 `timestamptz`로 둔다.

| 테이블 접미어 | 주요 열 | 핵심 키·책임 |
| --- | --- | --- |
| items | code, name, kind, base_unit, cost_center_id, revision | 조직+코드 유일. raw/packaging/prep/menu/set. 참조가 생긴 기준 단위·종류는 변경 제한 |
| item_versions | item_id, version, valid_from, edible_yield, density_g_per_ml, grams_per_each | 품목+버전 유일, 불변. AP/EP 수율·품목별 환산 근거 |
| suppliers | name, business_number, status | 발주처 기준정보. 실제 API 공개 여부를 의미하지 않음 |
| skus | supplier_id, item_id, external_code, purchase_unit, base_quantity_per_pack, revision | 공급처+상품코드 유일. 같은 표준 재료의 여러 구매 포장을 매핑 |
| cost_policies | version, effective_at, tax_basis, freight_method, currency | 조직+버전 유일, 불변. 최신 확인 단가 방식의 계산 정책 |
| stock_locations | code, name, cost_center_id, status | 조직+코드 유일. 냉장·냉동·창고·작업대 같은 물리 위치 |
| stock_scopes | management_account_id, location_id | 허용 관리자 위치. 관리 계정 소속과 위치 소속을 복합 FK로 일치 |
| stock_assignments | user_id, location_id, permission_code, expires_at, granted_by | 일반 직원의 위치별 업무 배정. 관리자·원가 권한을 자동 생성하지 않음 |

SKU 포장 환산이 바뀌면 이후 매입부터 적용한다. 기존 매입 행의 포장 단위/환산량 스냅샷은 그대로 보존한다.

## 4. 테이블 사전: 매입·증빙·가격 11개

| 테이블 접미어 | 주요 열 | 핵심 키·책임 |
| --- | --- | --- |
| supplier_connections | supplier_id, provider, provider_account_key, credential_ref, allowed_scopes, status | 조직+공급자+계정 유일. 인증 정보는 vault 참조만 저장 |
| supplier_sync_runs | connection_id, idempotency_key, status, source_watermark, error_code | 동기화 실행·부분 실패 이력. 조직+요청 키 유일 |
| procurement_sources | source_kind, provider, account_scope, external_key/revision, content_sha256, finance_document_id, receipt_extraction_id | 원본 수집 단위. 공급자/계정/원천/개정 유일, 기존 추출 실행까지 연결 |
| procurement_source_lines | source_id, line_key, finance_receipt_line_item_id, name_raw, quantity_raw, normalized_candidate, confidence | 원본 행, 후보, 신뢰도. 원본 행은 수정 대신 재수집 버전으로 보존 |
| purchase_documents | supplier_id, business_key, document_kind, document_date, gross_amount, status, revision | 주문·납품서·청구서·수기 매입의 표준 문서. 확정 문서 불변 |
| purchase_lines | primary_source_line_id, item/version/SKU, pack_quantity, base_quantity_per_pack, net_goods_amount, VAT/freight/discount, tax_type | 구매 기준 수량·금액과 주 원본 행. 수령량과 별개. 확정 문서의 행은 불변 |
| receipts | supplier_id, location_id, delivery_key, received_at, status | 실제 수령 1건. 조직+공급처+수령 식별자 유일 |
| receipt_lines | receipt_id, primary_source_line_id, purchase_line_id, item_id, received_base_quantity, quantity_evidence | 실제 측정/검수 수량과 원본 행. 한 주문 행이 여러 부분 납품 행에 연결 가능 |
| procurement_evidence_links | source_id, purchase_document_id 또는 receipt_id, relation | 사진/API/월말 청구서의 N:N 증거 연결. 연결 대상 둘 중 하나만 허용 |
| price_events | item_id, policy_id, purchase_line_id, event_kind, effective_at, priced_cost_amount, priced_base_quantity, unit_cost_ap | 확인 단가 사실. 금액÷실제 가격 기준 수량을 소수 10자리로 검증. 반전 이벤트로 취소 |
| purchase_expense_links | purchase_document_id, expense_id, allocated_amount, allocation_kind, currency, status | N:N 결제·환불 대사. 확정 배분의 통화/금액 한도를 지연 제약으로 검사 |

가격 이력의 분모는 **그 금액이 실제로 가격을 매긴 구매 기준 수량**이다. 주문 10박스 금액을 먼저 받은 4박스로 나눠 단가를 만들지 않는다. 부분 납품에 독립 금액이 있으면 해당 근거를 별도 구매 행으로 정규화한다.

`net_goods_amount`는 할인 반영 후 공급가액이다. `discount_amount`는 원본 대사 근거로 남기며 재계산에서 이중 차감하지 않는다. 통화·세금·배송비 근거가 부족하면 가격 확인을 보류한다. 실제 무상 단가 0과 단가 미확인 NULL을 구별한다.

구매 대사는 최초 범위를 일반적인 부분 결제·합산 결제로 한정한다. 확정 배분은 지출 금액을 초과하지 않고 매입의 순결제액이 0~확인된 총액 범위에 있어야 한다. 보증금·선급금·과납·독립 대변 전표는 별도 유형을 추가하기 전 검토 대기한다. 이 연결은 물리 재고나 현금 지출을 추가 생성하지 않는다.

## 5. 테이블 사전: 레시피·원가·POS·운영 12개

| 테이블 접미어 | 주요 열 | 핵심 키·책임 |
| --- | --- | --- |
| recipes | output_item_id, revision, status | 출력 품목당 레시피 한 개 |
| recipe_versions | recipe_id, output_quantity/unit, stock_mode, manual_steps, status | 부모+버전 유일. 발행 후 불변. tracked 프렙과 virtual 전개 구분 |
| recipe_components | recipe_version_id, item_id, item_version_id 또는 child_recipe_version_id, quantity/basis/unit, channel | 구성 행별 AP/EP/output. 하위 레시피 버전을 명시 고정 |
| menu_price_versions | item_id, channel, version, gross_price, VAT/tax_type, effective_at | 메뉴·채널·버전 유일. 판매가 사실을 불변 보존 |
| cost_runs | input_manifest/hash/revision, policy_id, engine_version, status, is_current, as_of | 일관된 계산 실행. 조직별 현재 실행 최대 1개 |
| cost_snapshots | run_id, recipe_version_id, channel, sell_option_key, calculation_status, total_cost, known_partial_cost, sell_price_net, cost_ratio | 메뉴 결과. 미완성 총원가는 NULL. 부분 확인 금액을 별도로 저장 |
| cost_snapshot_lines | snapshot_id, item/version/price_event, component_path, required_ap_quantity, applied_unit_cost, line_cost | 계산 근거를 경로·단가·수율 버전으로 고정 |
| pos_mappings | provider/account/menu/option/channel, recipe_version_id, valid_from/to | 적용 기간 중첩 차단, 발행 레시피만 연결. 변경 시 새 매핑 버전 |
| sales_line_facts | provider/account/order/line/option/revision, external_menu_key, normalizer_version, event_kind, quantity, revenue_net, raw_source_ref | 원천 개정별 불변 판매 사실. 세금 기준 불명확한 순매출은 NULL |
| sales_cost_facts | sales_line_id, mapping_id, snapshot_id, action/revision, consumption_manifest | 판매 소모와 금액 추정 근거. 금융 환불은 수량 복원과 분리 |
| jobs | job_kind, dedupe_key, payload, status, attempts, lease_owner/token/until, available_at | 트랜잭션 outbox + 작업 lease. Redis를 필수로 추가하지 않음 |
| audit_events | actor_kind/user/ref, action, subject, request_id, safe_details | 인증 주체와 작업의 불변 감사 이력. 토큰·원본 요청 헤더는 기록하지 않음 |

이전 설계의 `recalculation_jobs`와 `stock_jobs`는 `jobs.job_kind`로 통합한다. 나머지 기존 계획 이름은 유지하고 실제 수령 2개, 범위/배정 2개, 기간 잠금·원천 워터마크 2개를 추가했다.

### 5.1 버전·계산 기준

- 하위 프렙/메뉴는 `child_recipe_version_id`로 고정한다. 하위 새 버전을 발행해도 부모 구성은 바뀌지 않는다.
- 원재료 구성의 `item_version_id`는 작성·단위 검증 당시 근거다. 현재 견적은 계산 기준 시각의 유효 품목 버전·확인 단가를 선택하고, **실제로 적용한 버전**을 snapshot line과 manifest에 고정한다. 수율 변경 후 현재 견적을 갱신할 수 있다.
- 과거 계산·판매 소모의 버전은 재선택하지 않는다. POS 소모 manifest에는 적용 시각·선택 버전·재고형 경계·합산 소모량을 고정한다.
- `cost_snapshots.total_cost`는 출력 품목의 기준 단위 1개당 원가다. 배치 전체 금액은 해당 버전의 출력량으로 나눈다. `known_partial_cost`와 상세 행도 같은 기준을 사용한다.
- raw EP 필요량은 AP로 한 번 환산한다. 재고형 프렙 생산의 실제 완성량은 배치 수율을 반영하므로 판매에서 raw 수율을 다시 적용하지 않는다.
- 발행 트리거는 조직 잠금, 구성 존재, 단위 환산 근거, 하위 발행 상태, 품목 경로 순환 및 깊이 16 제한을 검사한다.
- `input_revision`은 작업 세대 정보다. 현재 결과 게시의 최종 기준은 선택한 입력 ID/버전/정책/엔진이 포함된 manifest hash다. 조직 잠금 안에서 최신 입력 묶음을 다시 확인해 원자적으로 현재 실행 포인터를 바꾼다.
- 계산 실패 시 직전 성공 실행을 유지한다. 새 실행에서 누락 원가는 incomplete/blocked로 표시한다. 금액 0으로 채우지 않는다.

## 6. 테이블 사전: 물리 재고 11개

| 테이블 접미어 | 주요 열 | 핵심 키·책임 |
| --- | --- | --- |
| stock_item_policies | item_id, location_id, tracked_from, opening_operation_id, last_count_*, safety_quantity, status, revision | 품목×위치 추적 기준. 기초 실사 전 전체 잔량은 미확인 |
| stock_lots | item_id, lot_key/kind, expires_at, receipt_line_id, received_at | 실제 로트 또는 미배정 부족 bucket. 위치 이동에도 로트 정체성 유지 |
| stock_counts | location_id, count_kind, counted_at, counted_by, submitted_by/at, session_key, captured_ledger_seq, complete_lot_coverage, status, applied_operation_id | 실측자·제출자·적용자, 실측 시점·장부 기준·적용 상태 |
| stock_count_lines | count_id, item/lot/condition, observed_quantity, baseline_quantity | 품목별 모든 관련 로트/상태의 관측과 당시 장부. 선택하지 않은 품목은 미실사 유지 |
| prep_batches | recipe_version_id, output_item/lot, actual_output_quantity, made_at, batch_key | 실제 생산 1회. 원재료와 완성품이 같은 질량일 필요 없음 |
| stock_operations | kind, status, effective_at, posted_at, ledger_seq, idempotency_key/hash, typed source IDs, related/reverses_operation_id, actor | 한 번에 게시하는 원장 헤더. 확정 후 수정·삭제 금지 |
| stock_operation_lines | operation_id, item/location/lot/condition, quantity_delta, receipt_line_id | 기준 단위의 부호 있는 입출고. 한 헤더 내 같은 bucket은 합산한 1행 |
| stock_balances | organization/item/location/lot/condition, quantity, last_ledger_seq, revision | 원장을 합산한 재생성 가능한 캐시. 금액 열 없음 |
| stock_source_bindings | source_type/key/revision/action, operation_id, request_sha256 | 원천 사건 중복과 HTTP 재요청을 별도로 차단 |
| stock_period_locks | organization_id, locked_before, revision, reason | 마감 시점 이전 게시 차단. 현재 기간의 정정은 원본에 연결 |
| source_watermarks | source_name, latest_observed_at, fully_processed_through, last_success_at, unresolved_count, status | POS/공급처/수동 수집 누락과 지연 표시. 단순 마지막 조회 성공과 처리 완료를 구별 |

보류 여부는 balance/line의 `condition`으로 저장한다. 기한은 lot에서 판단한다. 사용 가능 재고는 `(보류 OR 기한 경과)`의 합집합을 제외한다. 폐기 전에는 기한 경과 재고가 실물 합계에 남는다.

재고 미배정 부족은 `lot_kind=unallocated`로 출처를 드러낸다. 실제 로트의 임의 품명 변경으로 부족을 숨기지 않는다. 실사에서 미배정 bucket의 관측량은 0으로 정리하고 실측한 실제 로트 관측과 함께 차이를 적용한다.

## 7. 수량·가격의 정밀도와 시간

| 값 | DB 타입/규약 |
| --- | --- |
| 수량·포장 환산·밀도 | numeric(20,8), NaN 금지. 업무에 따라 양수/0/음수 제약 |
| 기준 단가 | numeric(24,10), 0 이상, NaN 금지 |
| 금액 | numeric(20,4), 0 이상. 환불은 양수 금액+유형으로 구분 |
| 수율·세율 | 비율 0~1. 원재료 수율은 0 초과 |
| 원가율 | 비율값. 1 초과 허용. 순판매가 미확인/0이면 NULL |
| 일시 | timestamptz. 수령/소모/실측 시각과 DB 게시 시각 분리 |
| 날짜 | 문서 거래일은 date. 날짜만 있는 증빙으로 임의 수령 시각을 만들지 않음 |
| API/React 전송 | decimal과 bigint revision은 문자열 |

PostgreSQL numeric의 자동 반올림에 의존하지 않도록 API에서 허용 소수 자릿수를 검증한다. g↔mL에는 밀도, ea↔g에는 품목별 환산 근거가 필요하다. 준비되지 않은 변환은 확인 대상으로 남긴다.

미실사 NULL, 실사로 확인한 0, 기록상 부족한 음수는 다른 상태다. 기초재고가 없으면 기록된 입고 delta는 보여주되 총 잔량을 확정하지 않는다.

## 8. 게시·동시성·멱등성 계약

### 8.1 모든 실제 쓰기의 순서

1. 사용자 JWT 또는 검증한 worker lease로 조직·업무 권한·위치·품목 범위를 확인한다. 브라우저의 actor/권한 값을 수용하지 않는다.
2. 조직별 트랜잭션 잠금을 얻고 관련 헤더·추적 정책의 revision을 잠금 아래 비교한다.
3. canonical source binding과 요청 키를 확인한다. 동일 키의 다른 정규화 입력 hash는 충돌로 돌려준다.
4. 물리 수량·로트·기간·레시피 경계·가용량을 검증하고 원장 헤더/행을 구성한다. 반복 재료는 bucket별로 먼저 합산한다.
5. 하나의 트랜잭션에서 원장 게시·잔액 캐시·추적 revision·감사·필요한 outbox를 함께 확정한다.
6. 저장된 결과 ID를 반환한다. 응답 유실 후 재요청도 같은 결과로 수렴한다.

내부 참조 함수는 `post_stock_operation`, `apply_stock_count`다. 웹/서비스 역할에 실행 권한을 주지 않았다. **실제 사용자 쓰기 RPC와 worker 검증 경계는 다음 구현 항목**이며 내부 함수만 외부에 열어 출시하지 않는다.

### 8.2 입고·생산·이동

| 동작 | 원자 처리·출시 구현 조건 |
| --- | --- |
| 입고 | 확정 수령 행 합계와 원장 수량 일치, 같은 위치/시각 검사, 실제 수령당 게시 1회. 가격 미확인 허용 |
| 생산 | raw/재고형 하위 프렙 투입 감소 + 실제 산출 증가. 산출은 해당 batch/lot/품목에만 기록. input=output 질량 등식 없음 |
| 판매 | 고정한 매핑/레시피에서 virtual을 전개하고 tracked 경계에서 멈춤. 재료 합산·원천 개정 차이 대사 후 소모. 기한/보류분 사용 금지 |
| 이동 | 출발·도착 모두 권한 확인. 같은 조직·품목·로트·상태의 감소/증가 합이 0이며 두 위치를 함께 게시 |
| 보류·해제 | 같은 위치·로트에서 available/held 사이 이동. 물리 합계 0 유지 |
| 수기 사용·폐기 | 기초재고와 가용 bucket 검사. 알려지지 않은 양 또는 부족은 확인/권한 있는 예외 처리 필요 |

소모 원천이 확실한 POS 부족은 소스를 버리지 않고 미배정 부족으로 남긴다. 해당 manifest와 예외 정책을 검증한 판매 작업만 음수 소모를 허용한다. 내부 함수는 레시피 자동 전개, 옵션 차이 계산, 수령 자동 판정까지 구현한 서버가 아니다.

### 8.3 실사

`counted_at`의 장부와 관측 차이만 추가한다. 예: 당시 장부 10kg, 실측 9kg, 이후 사용 4kg이면 현재 장부 6kg에 -1kg을 적용해 5kg을 남긴다.

- 기초 실사도 `관측량 − 이미 기록한 기준 시점까지의 delta`를 게시한다. 기존 입고와 기초재고를 이중 가산하지 않는다.
- 실사 baseline은 조직 잠금 아래 저장한 ledger sequence와 event time으로 재검증한다. sequence는 원천 이벤트 시각과 별개다.
- 실사 캡처 이후 들어온 실측 시각 이전 이동은 baseline stale로 중단하고 대사한다. 실측 이후의 이동은 보존한다.
- 실사 품목의 당시 잔액이 있는 로트/상태 누락은 거절한다. 일부 품목만 센 경우 다른 품목은 자동 0 처리하지 않는다.
- 마지막 실사 시각 이전의 늦은 원천은 자동 게시를 보류한다. 반영 여부를 확인한 뒤 원본 연결 정정/재실사를 한다.
- 한 실사 헤더는 같은 기준 시각으로 대사할 수 있는 관측 묶음이다. 영업 중 서로 다른 시각에 센 품목은 헤더를 나누고 session_key로 묶는다. 품목별 서로 다른 실측 시각을 하나의 counted_at으로 덮어쓰지 않는다.

### 8.4 반품·취소·정정: 데이터 관계 정의, 전용 command 구현 필요

| 사건 | 남길 데이터·규칙 |
| --- | --- |
| 공급처 금융 환불/단가 정정 | price event와 expense allocation에 근거 연결. 실제 반출 없으면 수량 이동 없음 |
| 공급처 실제 반품 | return_supplier + 원입고 related_operation + 원수령 receipt_line. 기존 반품 합계와 잔량 대사, 음수 수량 |
| 고객 환불 | financial_refund fact. 실제 음식 반환을 가정하지 않음 |
| 고객 실제 반환 | return_customer + 원판매 facts/operation + 별도 실물 반환 키. held 양수로 격리. 사용 가능 전환은 별도 검수 |
| 주문 취소 | 조리 전/이미 사용/실물 복원 가능 여부를 결정한 뒤 필요한 소모 정정. 금액 취소만으로 복원하지 않음 |
| 전량 원장 반전 | reverses_operation_id, 원행의 정확한 역부호. 한 원본의 전량 반전은 최대 1회 |
| 부분 정정·마감 후 발견 | correction + related_operation_id + 현재 허용 기간의 차이 행, 원인·승인·원천 개정 보존 |

006 내부 함수는 위 네 가지 반품/정정/반전 종류의 게시를 현재 명시적으로 거절한다. 전용 command가 권한·원본 잔여량·회계 연결·소급 대사까지 검증한 다음 지원 범위를 열어야 한다.

## 9. 권한·조회 설계

- 신규 테이블은 생성 트랜잭션마다 RLS 활성화 및 원본 grants 회수를 완료한다. 보안 단계에 도달하기 전 부분 실행 상태에서도 브라우저 원본 접근을 허용하지 않는다.
- anon/authenticated의 원본 SELECT/INSERT/UPDATE/DELETE는 없다. 기본 거부 RLS 위에 제한된 조회 경계를 둔다.
- service_role에는 서버 측 원본 SELECT만 부여한다. Supabase의 해당 역할 BYPASSRLS 특성을 전제로 하며 서버 인증·조직 필터도 적용해야 한다.
- 공개 `timefit_food_stock_quantities`는 invoker 함수다. 비공개 schema의 definer 구현이 실제 `auth.uid()`, active 관리 계정/멤버십, stock.view, 물리 위치 scope, 부서 scope 또는 직원 명시 배정을 확인한다.
- 비공개 schema는 API 노출 목록에 추가하지 않는다. 함수 객체 경로를 명시하고 `search_path=''`, PUBLIC EXECUTE 회수, 필요한 함수만 개별 grant를 사용한다.
- legacy manager를 소유 관리자와 동등하게 보는 현재 TimeFit 정책을 private 검증 함수에 유지한다. 새 함수의 테이블 경로는 모두 명시한다. 일반 위임 관리 계정은 자동 소유자로 승격하지 않는다.
- 원가 조회/내보내기/원본 증빙/재고 금액은 별도 권한이다. 재고 금액에는 stock.value.view와 cost.view 및 관련 품목·모든 구성 범위가 함께 필요하다. 해당 금액 RPC는 아직 열지 않았다.

수량 조회 응답은 item/location, bookQuantity, usableQuantity, knownRecordedDelta, 제외량, lastCountQuantity/At, revision, ledgerSequence, asOf, qualityFlags, missingLocations, sourceWatermarks를 제공한다. 수량·revision은 문자열, 미확인은 NULL이다.

응답은 **허용된 위치별 품목 수량**이다. 일부 위치 미실사나 접근 제한을 전체 매장 합계로 표현하지 않는다. 현재 단가·매입금액·원가율·파일 경로·인증 참조는 이 응답에 포함하지 않는다. 화면에서 금액만 숨기는 방식으로 보안을 구현하지 않는다.

기존 관리 권한 CHECK는 로컬 DB에 존재하는 표현식을 보존하며 cost.* 11개와 stock.* 11개를 추가하는 초안이다. 관리 계정 생성/수정 함수, get-user-context, 서버 guard, 설정 UI의 허용 목록까지 함께 반영해야 권한 부여 기능이 동작한다. 현재는 해당 운영 코드를 수정하지 않았다.

## 10. 인덱스·작업 처리·복구

| 경로 | 인덱스/처리 기준 |
| --- | --- |
| 최신 단가 | org,item,effective_at DESC,confirmed_at DESC + 반전 원본 유일 인덱스 |
| 원천 inbox | org,status,imported_at + 공급자/계정/원천/개정 유일 키 |
| 레시피 영향 조회 | org,item,recipe_version + org,child_recipe_version |
| 재고 조회 | org,location,item + 품목/위치 정책 + org,item,expiry |
| 재고 이력·실사 기준 | org,effective_at,ledger_seq + org,item,location,operation |
| 중복 차단 | org,idempotency_key / 원천 binding / 실제 receipt·batch·count·sale 게시 유일 키 |
| 작업 claim | queued/retry의 available_at,created_at,id 부분 인덱스 + running lease_until |
| FK 보호 | 008에서 같은 선두 열 집합의 기존 인덱스를 재사용하고 빠진 FK 인덱스만 생성 |

worker는 짧은 트랜잭션의 `FOR UPDATE SKIP LOCKED`로 job을 claim하고 lease_token·만료 시각을 저장한다. 외부 API/OCR 실행 동안 DB 잠금을 유지하지 않는다. 완료 시 같은 lease/token과 입력 버전이 유효한지 확인하고 결과·outbox를 commit한다. lease 만료 재시도는 같은 원천 키와 입력 hash를 재사용한다. 이 worker 실행기는 설계 계약이며 이번 SQL에 구현하지 않았다.

원장 게시와 실사 적용의 MVP는 조직별 advisory transaction lock으로 직렬화한다. 규모가 커지면 품목/위치 잠금으로 세분화하되 동일 순서로 잠금을 획득해야 한다. 현재 다중 연결 경쟁·처리량 성능은 측정 전이다.

잔액 캐시는 posted 원행의 합계로 재생성한다. 불일치를 발견하면 캐시를 임의 수정하지 않고 원장과 재산출을 대조한다. 마감 이전 사실은 정정 이력으로 연결한다. 원장·가격·발행 버전·감사 이력은 조직 삭제 cascade로 소거하지 않는다. 보존·개인 식별자 정리 정책은 운영 적용 전 별도로 정한다.

## 11. 실행 순서와 출시 게이트

| 단계 | 할 일 | 완료 조건 |
| --- | --- | --- |
| DB-01 | 실제 검토 DB 메타데이터 대조, 부모 복합 키·권한 CHECK 확인 | 기존 스키마와 충돌 없음, 비밀값 없이 점검 |
| DB-02 | 빈 DB에서 001~008와 계약 SQL 실행 | PostgreSQL 문법/함수/트리거/키 검증 통과 |
| DB-03 | 실제 Supabase JWT/역할·위치·부서 테스트 | 타 조직/원본/비용 조회 차단, 담당 범위만 읽기 |
| DB-04 | 인증된 입고·사용·폐기·이동·실사 command 및 오류 코드 연결 | 모든 영향 위치 권한, revision, idempotency, 감사·outbox 원자성 |
| DB-05 | 실물 기초 실사 파일럿 | 미확인 위치 식별, 과거 증빙과 중복 없음, 원장/잔액 일치 |
| DB-06 | 프렙·레시피 엔진·POS 개정 대사·실사 소급 검증 | 프렙 이중 소모 없음, 취소/환불 정책, 누락 원천 추적 |
| DB-07 | 승인된 공급처 API 및 비용 결과 발행 | 허용 계약·권한·ID 확보, 단위/세금 대사, 최신 입력 hash 일치 |
| DB-08 | 반품·정정·반전 전용 command, 성능·복구·배포 계획 | 전용 SQL/동시성 테스트, 검토된 새 정식 마이그레이션 |

실행 테스트에는 최소한 다음 경쟁 조건을 포함한다: 같은 입고의 동시 재시도, 다른 요청 키로 같은 원천 재게시, 생산의 반복 재료와 부족 롤백, 이동 양쪽 중 한쪽 실패, 실사 도중 소모와 늦은 원천, recipe 발행과 구성 편집, POS 개정/취소 순서 역전, lease 만료 중복 실행, 계산 중 가격 변경, 직접 테이블·private 함수 호출 시도.

현재 UI의 [오프라인 시안](design/timefit-cost-inventory-preview.html)과 `stockApi.js`는 기존 HTTP 계약이다. SQL 조회 RPC를 실제 Next API에 연결하는 어댑터, 실제 자료를 사용하는 조회/command, 위 테스트가 통과한 뒤 기능 플래그를 켠다.

## 12. 검증 결과와 정확한 한계

- `scripts/validate-costing-schema-design.mjs`: 정적 구조 점검 통과. 42개 신규 테이블의 참조 열·유일 키·조직 복합 FK, SQL 바깥 구분자, 식별자 길이, 권한 경계를 확인했다.
- `costing-stock-domain` 13개 + `costing-stock-api` 6개: 19개 통과. DB bigint revision 문자열 보존 검증을 추가했다.
- 별도 [계약 assertion SQL](../test/sql/costing-inventory/010_contract_assertions.sql)과 [실행 드라이버](../test/sql/costing-inventory/run-review.psql)를 작성했다. 현재 실행 성공으로 보고하지 않는다.
- 현재 환경에서 PostgreSQL 실행 검증을 완료하지 못했다. 정적 점검은 PostgreSQL 파싱·PL/pgSQL 실행·동시성 검증을 대체하지 않는다.
- 실제 운영 DB 호환성, 실제 JWT·PostgREST grants, 공급처 API 접근 권한, 실제 로트·POS 식별자·기초 실사는 미확인이다.
- 재고 환산액과 메뉴 이론 원가는 관리용 추정이다. 회계 재고평가/확정 매출원가/기존 영업이익에 자동 반영하는 설계는 이번 범위에 포함하지 않는다.

## 13. 검토한 공식 기술 근거

- [Supabase RLS](https://supabase.com/docs/guides/database/postgres/row-level-security): 노출 테이블의 RLS, auth.uid(), 서비스 역할 우회, private helper 경계.
- [Supabase 제품 보안](https://supabase.com/docs/guides/security/product-security): DB/RLS/열 권한/비밀 보관의 개별 보호 범위.
- [PostgreSQL 제약조건](https://www.postgresql.org/docs/current/ddl-constraints.html): 참조 무결성·복합 유일 키. FK 조회 인덱스는 별도 설계한다.

이 문서는 제품 R3의 DB 구현 경계를 구체화한다. 반품·worker·원가 엔진 등 서버 구현이 남아 있는 기능은 테이블/트랜잭션 계약과 실제 구현 상태를 구분해 유지한다.

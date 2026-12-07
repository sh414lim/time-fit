# TimeFit 메뉴 원가·재료 관리 개발 설계와 백로그

- 작성일: 2026-12-06
- 후속 실행기획: [162 개발 실행기획 R6](162-timefit-cost-inventory-development-plan-r6-2026-12-07.md). 상위 티켓의 분할·선행·개발 PR·수용 기준은 R6를 따른다.
- 개정일: 2026-12-07, R3 정합화
- 최종 범위·재고 계약: [159 원가·매입·현재 재고 최종 설계 R3](159-timefit-menu-cost-procurement-inventory-final-design-r3-2026-12-07.md)가 우선한다.
- 상태: 운영 구현 전 설계안. 독립 시안·참조 코드는 160, 실제 테이블/키/RLS/SQL 초안은 [161 DB 설계 R5](161-timefit-cost-inventory-database-design-r5-2026-12-07.md)에 작성했다. 운영 API·DB는 미적용이다.
- 제품 설계: [156 제품 기획](156-menu-cost-ingredient-product-design-2026-12-06.md)
- R2 수집·통합 설계: [158 실제 영수증/발주처 API 매입 수집](158-timefit-procurement-cost-integration-review-r2-2026-12-07.md)
- 기술 기준: 현재 저장소의 Next.js/React, server/routes 통합 API, Supabase PostgreSQL.
- 범위: 실제 매입·원가 상세와 재고/POS 연결. 조달 상세는 158, 재고 원장·생산·실사·판매 소모·출시 게이트는 159를 함께 적용한다.

## 1. 모듈 배치

| 제안 위치 | 책임 |
| --- | --- |
| src/features/costing/ | 원가 현황·재료·매입·프렙·메뉴·확인함 |
| src/features/costing/api.js | 인증된 API 요청과 오류 변환 |
| shared/costing/ | 단위·수율·BOM·원가 계산의 순수 함수와 데이터 계약 |
| server/domain/costing/ | 적용 단가 선택·버전 해석·확정·재계산·권한 정책 |
| server/api/costing-*.js | HTTP 검증·인증·도메인 호출 |
| server/routes/costing.js | 정확한 경로 키를 갖는 핸들러 맵 |
| pages/api/[...route].js | 기존 라우터에 costing 그룹 등록 |
| supabase/migrations/ | 신규 테이블·RLS·확정 RPC·인덱스 |
| test/costing-*.test.js | 엔진·API·작업·연동 검증 |
| test/sql/costing-*.sql | 트랜잭션·RLS·조직 간 참조 검증 |

프론트엔드 미리보기와 서버 확정은 같은 규칙·규칙 버전을 사용한다. 서버가 최종 계산과 스냅샷을 소유한다. 기존 src/main.jsx에는 메뉴 진입과 모듈 마운트만 추가하는 방향으로 구현한다.

LLM 응답을 계산 엔진으로 사용하지 않는다. 숫자 계산에 필요한 입력이 없으면 누락 사유를 반환한다.

## 2. 조직·품목·버전 경계

1. 기존 timefit_user_organizations.id를 MVP의 사업장 범위로 사용한다.
2. 모든 업무 테이블과 참조는 organization_id를 포함한다. cost_center_id는 부서·섹션 범위이며 매장 ID가 아니다.
3. 다매장은 현재 조직 선택을 활용한다. 본사 공유 카탈로그·법인/매장 재구성은 별도 설계한다.
4. 품목의 기본 차원은 생성 후 고정한다. 중량 재료를 부피 재료로 바꾸려면 새 품목/확인된 환산을 사용한다.
5. 원재료의 수율·제품 정보는 버전으로 관리하고 현재 원가에는 현재 유효 버전을 사용한다.
6. 발행된 레시피는 불변이다. 프렙·구성 메뉴 참조는 특정 발행 버전을 가리킨다.
7. 재료 단가·현재 수율 변경은 참조 메뉴에 전파한다. 프렙 조리법 변경은 상위 레시피 새 버전 적용으로 전파한다.
8. 가격·수량·환산·정책을 스냅샷에 남겨 과거 결과를 현재 마스터 없이 재현한다.

## 3. 데이터 모델

아래 이름은 모두 public 스키마의 신규 제안이다. 공통 필드는 id, organization_id, created_at, created_by이며 수정 가능한 엔터티에는 updated_at, revision을 둔다.

### 3.1 재료·매입

| 테이블 | 주요 필드·역할 |
| --- | --- |
| timefit_user_food_items | kind(raw, packaging, prep, menu, set), name, dimension, base_unit, category, cost_center_id, status |
| timefit_user_food_item_versions | item_id, version_no, valid_from, edible_yield, density, grams_per_piece, product_form, confirmed_metadata, valid_to |
| timefit_user_food_suppliers | name, optional business_number, status. 기존 지출 거래처와 연결값 선택 |
| timefit_user_food_skus | item_id, supplier_id, supplier_code, brand, content_quantity, content_unit, units_per_outer, purchase_unit, revision |
| timefit_user_food_purchase_documents | supplier_id, canonical_purchase_key, 기준일별 필드, fulfillment_status/cost_status/payment_status, 원천 연결, input_hash, revision. 단일 document/expense 참조는 호환용 |
| timefit_user_food_purchase_lines | purchase_id, line_no, item_id, sku_id, sku_snapshot, 주문/출고/청구/수령/반품 수량, cost_quantity_basis, base_quantity, net_cost_amount, VAT·할인·배송비 배분값, source_line_id |
| timefit_user_food_price_events | item_id, source_kind(purchase, manual_seed, manual_override, correction, reversal), source_id, effective_at, base_quantity, net_cost_amount, reverses_event_id, status, reason |

원문 금액·VAT·할인·부대비용과 계산에 사용한 원가 반영액을 모두 보존한다. 구매 수량은 제품 내용량 기준 AP이며, 손질 수율을 적용한 EP와 섞지 않는다.

R2의 공급처 연결·수집 작업·원천/행·원천 대사·매입↔지출 N:N 테이블은 158의 9절을 따른다. 주문 합계와 부분 출고량을 섞어 단가를 계산하지 않는다.

SKU를 수정해도 과거 매입 수량이 바뀌지 않도록 매입 행에 규격과 환산값을 고정 저장한다. 제품 상태가 다른 SKU는 별도 식재료로 두거나 관리자가 동등성을 명시적으로 확인해야 한다.

### 3.2 레시피·판매가

| 테이블 | 주요 필드·역할 |
| --- | --- |
| timefit_user_food_recipes | output_item_id, recipe_kind, name. 품목당 레시피 정체성 |
| timefit_user_food_recipe_versions | recipe_id, version_no, status(draft, published, retired), effective_at, output_quantity, output_unit, instructions, media_refs, input_hash |
| timefit_user_food_recipe_components | recipe_version_id, line_no, child_item_id, child_recipe_version_id, quantity, unit, measurement_basis(AP, EP, output), channel, note |
| timefit_user_food_menu_price_versions | item_id, channel, effective_at, gross_price, sales_tax_rate, tax_basis, target_food_cost_ratio, target_direct_cost_ratio |
| timefit_user_food_cost_policies | policy_version, effective_at, VAT 반영 설정, latest_price_policy, stale_days, change_threshold, rounding_policy |

정책의 실제 필드명은 vat_cost_policy처럼 영문 snake_case로 구현한다. 이 문서의 VAT 반영 설명은 원가 계산 정책이며 세무 신고 자동화 규약이 아니다.

레시피 구성 규칙:

| 부모 | 허용되는 자식 |
| --- | --- |
| 프렙 | 식재료, 부자재, 프렙 |
| 메뉴 | 식재료, 부자재, 프렙 |
| 고정 세트 | 메뉴, 추가 식재료·프렙·부자재 |

MVP에서는 선택형 세트·세트 안의 세트는 제외한다. 메뉴 상세의 구성 메뉴 선택은 세트 편집에서 제공한다.

원재료/부자재 행은 child_recipe_version_id가 NULL이어야 한다. 프렙/메뉴 참조는 해당 조직·해당 품목의 발행 버전이 필수다. 메뉴/세트 완성 단위는 인분/세트이고, 프렙 완성 단위는 g/mL/개 중 하나다.

### 3.3 계산·감사

| 테이블 | 주요 필드·역할 |
| --- | --- |
| timefit_user_food_cost_runs | as_of, policy_version_id, source_revision, input_hash, status(queued, running, complete, incomplete, failed, superseded), started_at, finished_at |
| timefit_user_food_cost_snapshots | run_id, item_id, recipe_version_id, channel, food_cost, packaging_cost, direct_cost, net_selling_price, ratios, completeness, missing_reasons |
| timefit_user_food_cost_snapshot_lines | snapshot_id, dependency_path, item_version_id, price_event_id, AP_quantity, EP_quantity, conversion_values, yield_value, unit_cost, extended_cost, cost_category |
| timefit_user_food_recalculation_jobs | cause_event_id, target_revision, affected_roots, status, attempt_count, lease_until, last_error |
| timefit_user_food_audit_events | actor_id, entity_type, entity_id, action, before_value, after_value, reason, request_id, occurred_at |

completeness는 입력값 충족 상태이며 AI 확신도가 아니다. 단가 누락이 있으면 known_partial_cost와 missing_reasons를 남기고 direct_cost는 NULL로 둔다. 사용자가 입력한 확정 0원은 누락과 구별하고 사유를 기록한다.

### 3.4 판매 원천·매핑 — 재고 자동 소모의 선행 범위

| 테이블 | 주요 필드·역할 |
| --- | --- |
| timefit_user_food_pos_mappings | provider, connection_id, external_menu_code, external_option_key, item_id, recipe_version_id, effective_from/to, quantity_semantics, set_expansion_policy |
| timefit_user_food_sales_line_facts | source_order_id, source_line_id, source_revision, sold_at, business_date, quantity, gross_amount, discount_allocated, refund_amount, net_revenue, production_status, reconciliation_status |
| timefit_user_food_sales_cost_facts | sales_line_fact_id, mapping_version, cost_snapshot_id, quantity_basis, theoretical_AP_usage, contribution_amount, quality_flags, supersedes_id |

판매 행의 원가 값은 food_sales_cost_facts에서 관리하고, 원천 매출 금액과 원가 평가값을 구분한다.

## 4. 무결성·인덱스

- 각 테이블에 UNIQUE(id, organization_id)를 두고 부모 FK는 (parent_id, organization_id) 복합 참조한다.
- 조직 ID를 바꿔 다른 조직의 재료·레시피·문서에 연결하는 요청을 DB에서도 차단한다.
- 레시피 버전/행 번호, 매입 문서/행 번호, 레시피/버전 번호는 각각 유일해야 한다.
- 매입 원천은 조직·원천 문서·추출 버전 기준으로 한 확정본만 활성화한다. OCR 재추출은 새 매입으로 더하지 않고 기존 확정본 검토·개정 흐름으로 연결한다.
- API idempotency 키가 같고 payload hash가 다르면 409를 반환한다. 동일한 키·같은 hash는 최초 결과를 재사용한다.
- 한 품목·채널의 유효 판매가, 품목 정보 버전, POS 매핑 유효기간은 중첩하지 않는다.
- 최신 단가 조회: (organization_id, item_id, effective_at DESC, id).
- 원가 영향 탐색: (organization_id, child_item_id, recipe_version_id).
- 매입 조회: (organization_id, purchased_at DESC), 공급처/원천 키 인덱스.
- 작업 조회: (status, lease_until), 조직·target_revision·계산 범위 유일 키.
- 수량/완성량은 양수. 원재료 수율은 0 초과 1 이하. 프렙 완성량은 단순 수율 비율이 아니므로 투입량 이하로 제한하지 않는다.
- 발행된 레시피·확정 매입·가격 이벤트·계산 스냅샷은 직접 수정/삭제하지 않는다. 개정·반전·보관 상태로 관리한다.

원가 계산과 게시에 필요한 제한값은 서버와 DB에서 함께 검사한다. 최초 제안은 참조 깊이 8, 레시피 행 200이며 실제 파일럿 자료로 조정한다.

## 5. 계산 엔진 계약

### 5.1 숫자·단위

- 저장: 원본 원화 합계는 정수, 수량은 numeric(20,8), 환산 단가·계산 중간값은 numeric(24,10) 이상 정밀도.
- 서버 계산은 decimal 연산 또는 PostgreSQL numeric으로 수행한다. JS 이진 부동소수점 결과를 정산 근거로 그대로 사용하지 않는다.
- API의 정밀 수량·금액·비율은 decimal 문자열로 전달한다.
- 표시 원화는 최종 합계에서만 원 단위 half-up 반올림. 원가율은 소수점 둘째 자리.
- 행의 반올림값 합계와 실제 합계 차이가 있으면 정밀값 합산 기준임을 내보내기에도 명시한다.
- 표준 단위는 g, mL, ea, portion, set. 사용자 입력 kg/L/개 표기는 표준 단위로 정규화한다.

### 5.2 평가 순서

1. 조직·채널·계산 시각·정책 버전을 확정한다.
2. 루트 메뉴/세트의 발행 레시피와 고정된 하위 레시피 버전을 읽는다.
3. 품목 ID 경로로 순환을 검사한다. 과거 버전 참조라도 같은 품목이 조상에 재등장하면 차단한다.
4. 선택 시점에 유효한 원재료 정보 버전과 단가 이벤트를 해석한다.
5. 단위 환산 → AP/EP 변환 → 말단 원가 계산.
6. 프렙 배치 원가를 실제 완성량으로 나누어 사용량만큼 적용한다.
7. 식재료/부자재 원가를 별도 벡터로 누적해 메뉴와 세트까지 올린다.
8. 판매가와 동일한 정책 기준으로 원가율을 계산하고 누락/오류 목록을 생성한다.
9. 입력 경로·버전·원천 값을 포함한 스냅샷을 저장한다.

식재료가 여러 프렙에 반복 등장하면 경로별 사용량은 합산하되 같은 참조를 방문했다는 이유로 한쪽을 생략하지 않는다. 순환 검사는 현재 경로 단위, 계산 재사용은 버전·단가·정책·채널 키 단위로 한다.

### 5.3 단가 선택

| 우선순위 | 선택 |
| --- | --- |
| 1 | 명시 승인된 유효 manual_override. 만료·사유 필수 |
| 2 | 계산 시각까지 적용된 최신 확정 매입 단가 |
| 3 | 매입 근거가 없을 때 승인된 manual_seed |
| 없음 | 단가 미등록. 0으로 대체하지 않음 |

미래 일자, 초안, 취소/반전된 이벤트, 단위·제품 형태 불일치 가격은 제외한다. 동일 날짜는 거래 시각과 안정적인 이벤트 ID 기준으로 선택한다. recorded_at과 effective_at을 별도로 보존해 늦게 입력된 과거 매입을 추적한다.

구매 취소는 원본을 반전하고 적용 단가를 다시 선정한다. 부분 반품은 원매입의 반품 수량·금액을 연결하고 검토된 잔여 수량/원가를 개정한다. 음수 반품 행을 새 최신 매입단가로 선택하지 않는다. 잔여 수량이 0이면 기준 단가 후보에서 제외한다.

무상 증정 수량은 해당 유상 매입에 연결해 유효 구매량과 단가를 계산한다. 0원 증정 행 하나가 최신 단가를 0원으로 바꾸지 않도록 한다.

현재 원가는 재계산하지만 마감된 과거 분석은 보존한다. 소급 재평가는 별도 버전과 사유로만 생성한다.

가중 평균이나 FIFO 재고 단가를 최신 매입가와 혼용하지 않는다. 현재고는 첫 출시에서 관리하되, 초기 재고 금액은 현재 단가 기준 환산 추정으로 표시한다. 정식 재고 가치 계층은 159의 G4에서 별도 정책으로 도입한다.

### 5.4 불완전 결과

| 코드 | 상태 | UI |
| --- | --- | --- |
| PRICE_MISSING | 계산 미완성 | 누락 재료와 부분 확인 금액 |
| UNIT_CONVERSION_MISSING | 계산 불가 | 필요한 밀도/개당 중량 안내 |
| YIELD_UNCONFIRMED | 가식량 계산 미완성 | 수율 확인 필요 |
| RECIPE_CYCLE | 발행 차단 | 순환 경로 |
| OUTPUT_QUANTITY_INVALID | 발행 차단 | 완성량 입력 |
| SELLING_PRICE_MISSING | 원가 계산 가능, 비율 불가 | 원가율은 미설정 |
| POLICY_UNCONFIRMED | 잠정 | 어떤 정책이 미확인인지 표시 |
| RECALCULATION_PENDING | 갱신 대기 | 마지막 성공값과 기준 시각 |

현재고 부족과 원가 계산 불가는 별개다. 재고 수량이 없다는 이유로 원가 계산을 막지 않는다.

## 6. 확정·재계산 트랜잭션

### 6.1 매입 확정

원천/조직/권한 검증 → 문서 잠금과 revision 비교 → 수량·규격·금액 대사 → 불변 매입 행/단가 이벤트 생성 → 감사 이벤트 → 재계산 outbox 작업 생성 → 커밋.

이 작업을 단일 RPC/DB 트랜잭션으로 묶는다. API를 여러 번 호출해 순차 저장하는 방식으로 확정하지 않는다.

source_line_id는 문서 또는 API 원천 행에 연결하고, 모든 원천·추출본·지출 연결은 같은 조직인지 검증한다. R2에서는 여러 원천을 한 매입에 연결하고 매입↔지출은 N:N을 허용한다. 원가 확정이 기존 회계 지출을 새로 생성하는 부수 동작을 갖지 않도록 한다.

### 6.2 레시피 발행

- 초안 revision을 비교하고 구성·수량·단위·출력량 검증.
- 조직별 그래프 잠금 아래 순환 검사와 버전 발행을 한 트랜잭션으로 실행.
- 부자재 채널 조건, 하위 레시피의 발행 상태와 소속 검증.
- 발행 결과와 영향 상위 메뉴를 반환.
- 하위 프렙 새 버전의 상위 적용은 선택한 메뉴를 개정하는 명시 작업으로 처리.

### 6.3 계산 작업

1. 가격/수율 변경 시 역방향 의존성을 조회해 영향을 받는 현재 루트를 구한다.
2. 원천 revision과 정책을 포함한 전체 입력 묶음을 DB의 일관된 읽기로 고정한다.
3. 작업자가 lease로 작업을 점유하고 순수 엔진을 실행한다.
4. 동일 입력 hash는 재사용하고 중복 실행은 동일 결과로 수렴한다.
5. 게시 시 source_revision을 다시 비교한다. 변경됐으면 superseded로 남기고 최신 작업을 예약한다.
6. 한 실행의 결과를 원자적으로 현재 포인터에 게시한다. 서로 다른 버전의 메뉴 결과를 한 실행으로 섞지 않는다.
7. 실패 시 마지막 성공값을 남기고 갱신 실패/기준 시각을 표시한다.

작업은 DB outbox + lease 방식으로 설계하며 최초 출시를 위해 Redis를 필수로 추가하지 않는다. 실행기는 인증된 서버 작업/스케줄러를 사용하고 HTTP 응답 종료 후 프로세스가 계속 실행된다고 가정하지 않는다.

최초 성능 목표: 파일럿 규모 재료 100개·메뉴 100개·깊이 5에서 단일 단가 변경 영향 결과를 통상 5초 이내 게시. 구현 후 대표 환경에서 측정할 목표이며 현재 달성값은 아니다.

## 7. API 초안

현재 통합 라우터는 정확한 route 문자열을 조회한다. 아래 경로를 costing.js의 정확한 키로 등록한다. id는 query/body로 전달한다.

| 메서드·경로 | 입력/출력 |
| --- | --- |
| GET/POST /api/costing/items | 필터 조회 / 품목·초기 정보 버전 생성 |
| GET/PATCH /api/costing/item-detail | itemId 조회 / expectedRevision으로 개정 |
| POST /api/costing/import-preview | CSV 검증·매핑·중복 후보. 확정 저장 없음 |
| POST /api/costing/import-confirm | previewId, inputHash, idempotencyKey로 확정 |
| GET/POST /api/costing/purchases | 매입 목록 / 초안 생성 |
| POST /api/costing/purchase-confirm | purchaseId, expectedRevision, idempotencyKey |
| POST /api/costing/purchase-reverse | 원매입·반품 수량·금액·사유. 개정 이력 |
| POST /api/costing/receipt-import | 기존 documentId/extractionId로 초안만 생성 |
| GET/POST /api/costing/procurement-sources | 수집함 조회 / 사진·PDF·정형 파일 원천 등록 |
| POST /api/costing/source-review | 재료 연결·규격·수량·원천 충돌 검토 |
| GET/POST /api/costing/supplier-connections | 공급처 연결 상태 / 검증된 구매자 읽기 범위 설정 |
| POST /api/costing/supplier-sync | 비동기 조회 작업 등록. 공급처 주문·결제 쓰기 없음 |
| POST /api/costing/purchase-expense-links | 기존 매입과 지출의 검토된 금액 연결 |
| GET/POST /api/costing/recipes | 목록 / 프렙·메뉴·세트 초안 생성 |
| GET/PATCH /api/costing/recipe-detail | recipeId와 버전 / 초안 수정 |
| POST /api/costing/recipe-publish | expectedRevision 검증 후 불변 버전 발행 |
| POST /api/costing/calculate | 서버 미리보기. 운영 매입·판매가 변경 없음 |
| GET /api/costing/dashboard | 현재 실행·누락·변동·목표 초과 요약 |
| GET /api/costing/item-impact | 재료 → 프렙·메뉴·세트 영향 |
| GET /api/costing/history | 계산·단가·발행·감사 이력 |
| GET /api/costing/manual | 조리 매뉴얼 전용으로 필드 제한 |
| GET/POST /api/costing/pos-mappings | B 단계 연결·미연결 목록 / 매핑 확정 |
| GET /api/costing/sales-analysis | B 단계 판매·원가·이론 사용량·연결률 |

공통 응답: ok, data, calculationStatus, sourceRevision, asOf, policyVersion, missingReasons, requestId. 목록은 cursor와 limit으로 페이지 처리한다.

오류: 400 입력, 401 세션, 403 권한, 404 범위 내 대상 없음, 409 revision/idempotency 충돌, 422 계산 제약. UI가 원인과 수정 동작을 구별할 수 있게 안정적인 code를 함께 반환한다.

예시 calculate 응답:

~~~json
{
  "ok": true,
  "data": {
    "foodCost": "4600.0000000000",
    "packagingCost": "400.0000000000",
    "directCost": "5000.0000000000",
    "netSellingPrice": "20000.0000000000",
    "foodCostRatio": "0.2300000000",
    "directCostRatio": "0.2500000000"
  },
  "calculationStatus": "complete",
  "missingReasons": []
}
~~~

비율은 0~1의 비율값으로 통일하고 UI에서 100을 곱해 %로 표시한다. 원가가 판매가보다 높으면 1을 초과할 수 있다.

## 8. 권한·데이터 보호

제안 권한:

| 코드 | 범위 |
| --- | --- |
| cost.view | 단가·원가 조회 |
| cost.ingredient.manage | 재료·SKU·환산 정보 수정 |
| cost.purchase.manage | 매입 초안 작성 |
| cost.purchase.confirm | 매입·단가 확정·취소/반품 |
| cost.source.view | 허용 범위의 매입 원천·추출 근거 조회 |
| cost.integration.manage | 발주처 연결·범위·동기화 설정 |
| cost.recipe.manage | 레시피 초안 수정 |
| cost.recipe.publish | 레시피 발행·상위 적용 |
| cost.manual.view | 허용된 조리 매뉴얼 조회 |
| cost.export | 허용 범위 내 원가 내보내기 |
| cost.policy.manage | 원가·VAT 반영 정책 변경 |

관리 계정의 permission whitelist·의존 관계·설정 UI·get-user-context에 함께 추가한다. 기존 finance 권한을 가진 모든 사용자에게 원가 접근을 자동 부여하지 않는다.

authorizeFinance 재사용 시 permissionsAny를 항상 지정한다. 비어 있는 호출은 관리 계정 존재 확인에 그치므로 원가 동작의 충분한 인증으로 사용하지 않는다.

일반 직원의 매뉴얼 조회는 조직 멤버십 + 지정 레시피 접근 정책을 별도로 검증한다. 매뉴얼 API에는 단가·원가·원가율·매출·계산 원천을 포함하지 않는다.

DB RLS는 행 범위만 제한하므로 매뉴얼 권한에 원가 테이블 SELECT를 통째로 부여하지 않는다. 제한된 뷰/RPC와 허용 필드 응답으로 열 단위 정보도 보호한다.

cost_center 범위를 가지는 사용자에게는 모든 하위 구성 재료의 범위도 검사한다. 담당 밖 재료를 포함한 레시피의 합계·차액·내보내기로 가격을 유추할 수 없도록 원가 조회를 제한한다.

서비스 역할 키 사용 구간은 서버 인증을 먼저 수행하고 organization_id 필터를 강제한다. RPC도 호출 주체·소유권·복합 FK를 검증한다. 브라우저에서 전달한 조직 ID만 신뢰하지 않는다.

재고의 수량/입고/생산/실사/조정/금액 권한은 159의 stock.* 규약을 추가한다. 원가·재무·재고 범위를 서로 자동 확장하지 않는다.

## 9. 영수증·POS 연동 계약

### 9.1 영수증

기존 receipt_line_items를 수정해 식재료 마스터처럼 사용하지 않는다. 원문 품목은 증빙의 사실이고, 재료 연결은 별도 매입 초안/행의 처리 결과다.

검토 항목은 품목 매핑, 거래처, 규격, 구매 수량, 합계, VAT 정책이다. 승인된 영수증이어도 규격/수량이 없으면 원가 매입 확정은 별도 차단한다.

현재 AX 정규화에서 unit/품목 할인/과세 정보가 누락되는 지점을 먼저 보완한다. 원문에 없는 값은 미확인으로 남긴다. 공통 추출을 재사용하되 주문서·명세서가 기존 receipt 처리의 지출 생성을 자동 실행하지 않도록 책임을 분리한다.

PDF·엑셀 입력은 별도 어댑터가 필요하다. 현재 사진 업로드 UI가 이 형식을 지원한다고 가정하지 않는다.

OCR에서 2kg × 3을 총 2kg으로 인식한 경우 등의 오류를 환산 단가와 합계 대사로 찾는다. 큰 폭의 단가 변화는 자동 반영하지 않고 검토 대상으로 표시한다.

### 9.2 판매

- 원천 키는 공급자·연결계정·주문·품목 행·원천 revision을 조합한다. 행 순서만으로 영속 키를 확정하기 전에 실제 재수집 샘플을 검증한다.
- 현재 집계 SQL의 옵션 금액과 quantity 의미는 실제 원천 샘플로 확인한다. 이름으로 계약을 추측하지 않는다.
- 매출 표시 기준은 총액/할인/환불/세금/분석용 순매출을 분리한다.
- 직접 품목 할인은 해당 품목, 주문 할인은 검증된 배분 정책으로 처리한다. 원 단위 잔액은 최대 나머지 방식 등 결정적 규칙으로 배분하고 주문 총액과 대사한다.
- 세트는 한 주문에서 가격 집계와 레시피 전개를 각각 한 번만 수행한다. 부모/자식 행 형태를 매핑에 저장한다.
- 옵션은 추가 재료 레시피와 가격 영향 여부를 별도로 저장한다.
- 취소 시점·조리 여부가 없으면 실제 소비량을 확정하지 않는다. 매출 환불과 주방 소비는 다른 사실이다.
- 당일 환불, 익일 환불, 부분 취소는 원매출 기준 분석과 환불 발생일 분석을 구분한다.
- POS가 완전한 데이터를 주지 않으면 보정 불가 플래그와 연결률을 보여준다.
- 영업일은 Asia/Seoul 기준. 자정 이후 영업을 위한 마감 시각은 매장 설정으로 저장하며 기본은 00:00이다.

기간 원가율은 연결·계산 완료 품목의 평가 원가 합계를 동일 품목의 순매출 합계로 나눈다. 분모가 0 이하이면 비율 대신 계산 불가 사유를 반환한다. 메뉴별 비율의 산술 평균을 사용하지 않는다.

메뉴 엔지니어링은 비교 카테고리·기간·높고 낮음의 경계를 응답에 포함한다. 매출 ABC는 양수 순매출을 기준으로 정렬하고 동률은 메뉴 ID로 결정한다. 경계를 넘기는 메뉴까지 앞 등급에 포함하는 규칙으로 고정하고 누적 비중을 함께 반환한다.

분석 조회는 레시피 소모량을 계산할 뿐 새 재고 이동을 만들지 않는다. 자동 재고 소모는 정규화한 원천 행의 처리 작업에서 159의 재고형/가상형 정책과 멱등성 규약으로 한 번만 게시한다. 재고형 프렙을 사용하는 메뉴는 해당 프렙만 차감한다.

### 9.3 발주처 API·공통 수집

공급처별 구매자 읽기 권한과 실제 제공 필드를 검증한 뒤 어댑터로 수집한다. 판매자용 주문 API를 구매내역 조회 권한으로 대체하지 않는다. 외부 endpoint/인증/제한은 명세 확인 전까지 미정이다.

문서와 API 원천은 공통 수집함에서 정규화 → 동일 매입/SKU 대사 → 검토/승인 규칙 → 매입 확정을 거친다. 원천 중복·정정·부분 출고·반품과 동기화 재시도는 158의 계약을 적용한다.

매입 자동 확정 정책은 cost.policy.manage와 필요한 매입 확정 권한으로 설정하고 정책·실행 주체를 감사한다. 원가 조회가 전체 지출·카드/통장 조회 권한으로 확장되지 않게 응답과 원본 접근을 분리한다.

## 10. 재고·생산·실사 — 첫 출시 연계

현재고·입고·프렙 생산·판매/수기 소모·폐기·실사·이동은 첫 출시 범위다. 신규 재고 테이블·API·INV-01~12와 G0~G4 게이트의 상세는 159를 따른다. 재고 수량을 화면에서 직접 덮어쓰지 않는다.

프렙 생산 시 원재료를 차감하고 프렙을 입고한다. 메뉴 판매 시 보유 프렙을 차감하는 경우 그 안의 원재료를 다시 차감하지 않는다. 주문 시 즉석 제조하는 품목은 별도 정책으로 원재료를 직접 차감한다.

기초 실사 이후 확정 이동으로 예상 현재고를 계산하고 최근 실사값/시각·갱신 지연·누락 소모를 함께 표시한다. 실제 수령과 단가 확정은 별도 상태이며, 단가 미확인 입고 수량도 기록할 수 있다.

기초 실사 이전 자료의 재가산, 실사 중 입출고, 뒤늦은 과거 이동, 음수 재고는 159의 경계·재대사 정책을 적용한다. 수량을 0으로 보정하거나 현재 수량을 실측값으로 덮어써 이후 판매를 지우지 않는다.

현재 단가 기준 재고 환산액을 확정 매출원가로 사용하지 않는다. 재무에서 매입 지출과 소비원가를 동시에 전액 차감하지 않고, 재고 가치 정책·기초 가치·폐기 분리가 갖춰진 후 관리손익을 확장한다.

## 11. 개발 티켓

크기는 S 약 1일, M 약 2~3일, L 약 3~4일 수준의 초기 추정이다. 데이터 상태·연동 샘플에 따라 달라지며 일정 확정값이 아니다.

| 티켓 | 범위 | 선행 | 크기 | 수용 기준 |
| --- | --- | --- | --- | --- |
| COST-01 | 단위·AP/EP·정책·정밀도 계약과 검증 데이터 | 없음 | S | 문서 가상 예제와 경계값 고정 |
| COST-02 | DB·RLS·권한·감사·revision | 01 | L | 조직 간 FK/조회 차단, 권한별 필드 보호 |
| COST-03 | 프렙·메뉴·고정 세트 계산 엔진 | 01 | L | 중첩·수율·부자재·누락·순환 검증 |
| COST-04 | 재료·SKU·CSV 가져오기 | 02, 03 | M | 미리보기 후 확정, 규격·중복 검증 |
| COST-05 | 매입·수기 기준단가·취소/반품 | 02, 04 | L | 한 번만 확정, 원천 대사, 이력 보존 |
| COST-06 | 프렙 작성·발행·산출량 | 02, 03, 04 | M | 실제 완성량과 하위 버전 고정 |
| COST-07 | 메뉴·세트·채널·시뮬레이션 | 05, 06 | L | 저장/발행 분리, 포장비·목표 원가율 |
| COST-08 | 재계산 outbox·작업자·현재 포인터 | 05, 06, 07 | L | 동시 변경·재시도·오래된 결과 차단 |
| COST-09 | 현황·재료 역추적·확인함 | 07, 08 | M | 누락이 0원 합계에 섞이지 않음 |
| COST-10 | 기존 증빙·매입 수집함과 원가 화면 연결 | 05, PROC-03~05 | M | 원문 재사용·수집 상태·재료 단가·메뉴 영향 연결 |
| COST-11 | 원가 기능 UAT·매뉴얼 기본 조회 | 09, 10 | M | 실제 대표 메뉴 수기 대사·역할별 검증. 재고 통합 UAT는 INV-12 |
| COST-12 | POS 정규화·메뉴/옵션/세트 매핑 | 07, PROC-04 | L | 재고 자동 소모 전 수행. 실제 수량 의미·할인·환불 대사 |
| COST-13 | 시점별 판매 원가·이론 사용량 | 12 | L | 근거 스냅샷과 미연결 비중 |
| COST-14 | 매뉴얼 내보내기·메뉴 분석 | 13 | M | 원가 숨김 권한 준수·정의별 분석 |
| COST-15 | 재고 통합 작업 묶음 | INV-01~12로 분해 | 별도 산정 | 159가 실행 계약. 고급 판매 분석 완료를 기다리지 않음 |

R3의 첫 구현 묶음은 PROC-01~02, COST-01, INV-01이다. 실제 매입 필드·수량/금액과 계산·재고·시작 시각 계약을 맞춘 뒤 조달·원가·재고를 연결한다. PROC 상세는 158, 통합 실행 순서는 159를 따른다.

단계 A 파일럿 착수 전 실제 메뉴·매입 규격·프렙 완성량과 정책 확인이 필요하다. 일반적인 일정 수치를 맞추기 위해 입력 확인과 권한 검증을 생략하지 않는다.

## 12. 검증 데이터와 완료 판정

| 시나리오 | 기대 |
| --- | --- |
| 2kg 봉지 3개 | AP 6,000g |
| 2kg × 6봉/박스 × 3박스 | AP 36,000g |
| 매입 원가 30,000원 / 2kg, 수율 0.8 | AP 15원/g, EP 18.75원/g |
| 위 재료 EP 120g | AP 150g, 원가 2,250원 |
| 프렙 원가 40,000원 / 완성 5,000g, 150g 사용 | 1,200원 |
| 제품 기획의 가상 메뉴 | 식재료 4,600원, 포장 포함 5,000원 |
| 판매가 22,000원, 판매 VAT 10% 가정 | 순판매가 20,000원, 직접원가율 25% |
| 새우 매입 원가 36,000원으로 변경 | 메뉴 직접원가 5,450원, 비율 27.25% |
| 치즈 단가 없음 | direct_cost NULL, 누락 사유, 완료 메뉴 집계에서 제외 |
| g↔mL 변환에 밀도 없음 | 임의 1:1 변환 금지 |
| 수율 0 또는 프렙 완성량 0 | 계산/발행 차단 |
| 프렙 A → B → A | 발행 차단, 경로 반환 |
| 동일 원재료가 두 프렙에 존재 | 두 경로의 실제 사용량 합산 |
| 동일 영수증을 재추출·재확정 | 원천 개정 검토, 중복 매입 추가 없음 |
| 동일 확정 요청 재전송 | 같은 결과, 이벤트/작업 중복 없음 |
| 같은 키의 다른 입력 | 409 충돌 |
| 원가 계산 중 단가 변경 | 이전 실행 superseded, 최신 실행만 현재로 게시 |
| 새 가격 적용 후 과거 스냅샷 조회 | 과거 금액·근거 유지 |
| 일반 직원의 매뉴얼 API 호출 | 허용 조리 정보만, 단가 필드 없음 |
| 다른 조직 ID/FK 주입 | API·DB 모두 차단 |
| 주문 할인 배분 | 품목 합계와 주문 총액 일치 |
| 세트 부모·자식 동시 수집 | 매출·소요량 각각 한 번 집계 |
| 조리 후 환불 | 환불과 재료 소비를 분리 |
| 동일 매입의 API·사진·정산서 수집 | 한 매입에 여러 근거 연결, 중복 금액 없음 |
| 3봉 주문 후 2봉만 출고 | 같은 출고 범위의 수량·금액으로 단가 계산 |
| 합계만 있는 승인 전표 | 기존 매입의 결제 근거로 연결, 재료 원가 추정 금지 |
| 월말 합산/분할 결제 | 매입↔지출 N:N 연결과 연결 금액 대사 |
| 문서 기준 확정·수령 미확인 | 두 상태를 구분해 표시 |
| 원천 수집 재시도·나중에 온 반품 | 원천 멱등성, 매입 개정, 과거 스냅샷 보존 |
| 재고형 프렙 생산→메뉴 판매 | 생산 때 원재료, 판매 때 프렙만 소모 |
| 입고 수량 확인·단가 미확인 | 현재고 반영·재고 금액 미확인 |
| 단가 확정·미수령 | 원가 갱신·재고 수량 변화 없음 |
| 최초 실사·정기 실사·소급 변동 | 159의 기준 시각·대사 시나리오 적용 |

금액 허용 오차는 내부 정밀값 기준 일치, 화면 원화 표시 기준 최종 반올림 1원 이내로 잡는다. 수량 오차 허용 범위는 재료의 기준 단위·계량 정밀도에 따라 정한다.

설계 단계에서는 위 수식과 문서 연결을 검증한다. API/RLS·브라우저·POS/UAT 검증은 구현 후 수행할 수용 기준이며 현재 통과한 테스트로 보고하지 않는다.

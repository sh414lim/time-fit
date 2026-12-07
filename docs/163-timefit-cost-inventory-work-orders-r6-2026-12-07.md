# TimeFit 개발 작업·API 전달 명세 R6

후속 현황: [165 DB 롤백 검증·코드 병합 R8](165-timefit-cost-inventory-database-and-merge-r8-2026-12-07.md). 현재 DB의 DDL/39개 assertion은 롤백 방식으로 통과했고, 영구 적용은 사용자 선택으로 보류했다. 아래 내용은 각 개정 당시의 범위를 기록한다.
- 작성: 2026-12-07. 전체 작업/경로의 R6 계약이다. 현재 구현·검증 범위는 [164 기반 구현 R7](164-timefit-cost-inventory-foundation-progress-r7-2026-12-07.md)과 JSON/CSV를 따른다. 운영 완료 목록이 아니다.
- 개발 순서·권한·출시 기준은 [162 실행기획](162-timefit-cost-inventory-development-plan-r6-2026-12-07.md)을 따른다.
- 원본: [계획 JSON](planning/timefit-cost-inventory-development-r6.json). 배정/필터용: [개발 백로그 CSV](planning/TimeFit_Development_Backlog_R6.csv).
- 상위 티켓 35개 중 COST-15는 INV-01~12의 집계다. 실행 상위 작업 34개를 실제 개발 단위 48개로 나눴다.
- S/M/L은 상대 크기다. 인일·실행 순서의 달력 일정으로 환산하지 않았다. 담당 역할에 실제 담당자를 아직 배정하지 않았다.

## 1. 단계별 작업 단위

아래 완료 기준은 향후 구현의 수용 조건이다. 현재 통과한 테스트 목록이 아니다.

### D0 · G0 · 계약·DB 검증·인증 기반 (10개)

검토 DB 실행, 조직/역할/작업자 경계, 정밀 수량·금액 계약

| ID | 작업·담당·크기 | 선행 | 완료 기준 |
| --- | --- | --- | --- |
| PROC-01 | 기존 메뉴 진입·부서/위치·재무 경계 고정 / 기획/백엔드 / S | 없음 | 기존 조직·부서·물리 위치의 역할과 기존 페이지 회귀 범위를 문서화한다. / 금액·수령·지출 상태와 권한이 서로 자동 확장되지 않게 계약한다. |
| PROC-02 | 원문 보존 추출 DTO·누락 규칙 고정 / 백엔드 / M | PROC-01 | unit, discount, tax, 주문/출고/수령 수량의 의미와 원본 행을 보존한다. / 추출 실패/누락은 NULL 또는 unknown이며 임의 정상값을 채우지 않는다. |
| COST-01 | 정밀 계산·입력·검증 자료 고정 / 도메인/QA / S | PROC-01, PROC-02 | 기준 단위, 수율, 원가 정책과 AP/EP 예제를 golden fixture로 고정한다. / 금액·수량·bigint 버전은 문자열로 전송하고 허용 자릿수를 검사한다. |
| INV-01 | 재고 사건·시작 경계·프렙 방식 고정 / 기획/도메인 / S | PROC-01, PROC-02, COST-01 | 가격 확인과 실제 입고를 분리하고 opening unknown/0/negative를 정의한다. / tracked/virtual 경계, 실사 시점과 늦은 자료 처리 상태를 고정한다. |
| COST-02.a | 검토 DB·마이그레이션·module settings/command receipts 보강 / DB/백엔드 / L | COST-01, INV-01 | R5의 SQL을 빈 검토 DB에서 실행하고 기존 부모 키·권한 CHECK와 대조한다. / module_settings와 command_receipts 보강안을 SQL·기본 거부·복구 절차와 함께 검토한다. 실제 적용은 별도 개발 단계다. |
| COST-02.b | 사용자·관리자·작업자 인증과 safe DTO / 백엔드/QA / L | COST-02.a, PROC-01 | owner/legacy manager/연결 관리 계정의 판정을 UI·서버·DB에서 일치시킨다. / 일반 직원·양쪽 위치·타 조직·원본·가격 비노출과 제한 worker RPC를 실제 역할로 검증한다. |
| INV-02.a | 재고 테이블·키·불변 원장·잔액 재생성 검증 / DB/QA / L | COST-02.a, INV-01 | R5 원장과 잔액 캐시가 같고 확정 이력 변경·조직 간 FK가 거절된다. / 게시/실사/이동의 다중 연결 경쟁 테스트를 통과한다. |
| INV-02.b | 사용자별 command RPC·원장 게시 경계 / 백엔드 / L | INV-02.a, COST-02.b | 공통 키·정규화 hash·대상 revision·원천 binding을 한 트랜잭션에서 검증한다. / 원장·잔액·감사·outbox·command receipt가 함께 commit/rollback된다. |
| COST-03.a | 정밀 수량·단위·AP/EP 공통 엔진 / 도메인 / M | COST-01, PROC-02 | 2kg×6봉×3박스=36000g, EP120g/수율0.8=AP150g을 재현한다. / 밀도·개당 중량 없이 다른 차원을 임의 환산하지 않는다. |
| COST-08.a | 공통 outbox·worker lease·job 상태 기반 / 백엔드 / M | COST-02.b, INV-02.a | 외부 호출 동안 DB 잠금을 유지하지 않고 lease 만료 재시도가 같은 사건으로 수렴한다. / worker 신원·허용 job 종류·lease token을 DB 경계에서 검증하고 사용자 actor를 위조하지 않는다. |

### D1 · G1 · 영수증·수기 재고 파일럿 (16개)

재료→기초 실사→실제 입고→사용/폐기/이동→현재고→기본 정정

| ID | 작업·담당·크기 | 선행 | 완료 기준 |
| --- | --- | --- | --- |
| COST-04.a | 재료·공급처·SKU·수율 등록 / 백엔드/프론트 / M | COST-02.b, COST-03.a | 가격 없는 품목과 포장 규격을 등록·조회하며 과거 규격은 보존한다. / 기본 품목 등록이 전체 레시피 엔진 완성을 기다리지 않는다. |
| INV-03.a | 위치·정책·기초 실사 작성/제출/적용 / 백엔드/프론트 / L | INV-02.b, COST-04.a | 이미 기록한 입고를 실사에 다시 가산하지 않으며 빈 입력과 0을 구분한다. / 실사자·제출자·적용자와 기준 시각/sequence를 보존한다. |
| INV-03.b | 수량 전용 조회·상세 이력·오류 상태 / 백엔드/프론트 / M | INV-03.a | 허용 위치별 수량, 마지막 실사, missingLocations, watermarks와 revision을 반환한다. / 원가 열 없이 unknown·음수·부분 범위·조회 실패를 구분한다. |
| COST-05.a | 매입 초안·수기 기준단가·가격 확정 / 백엔드/도메인 / M | COST-04.a, COST-02.b | 단가=해당 금액의 가격 기준 AP수량이며 단가 미확인과 무상 0이 구분된다. / 가격 확정이 재고를 증가시키거나 지출을 추가 생성하지 않는다. |
| PROC-03.a | 기존 사진/PDF 증빙·추출→원천 수집함 / 백엔드/프론트 / M | PROC-02, COST-08.a, COST-02.b | 기존 document/extraction/line을 재사용하고 원문·추출 개정을 추적한다. / 추출은 후보만 만들고 사용자 수령 확인 없이 입고하지 않는다. |
| PROC-04 | SKU 매핑·공통 매입·중복/충돌 대사 / 백엔드/도메인 / L | PROC-03.a, COST-04.a, COST-05.a | 같은 납품의 사진/API/청구서는 하나의 거래/수령 사건에 근거로 연결한다. / 확실한 식별자가 없는 중복은 후보로 남기며 서로 다른 부분 납품은 병합하지 않는다. |
| PROC-05 | 매입↔지출 N:N 대사 / 백엔드/프론트 / M | PROC-04, COST-05.a | 합산/분할 결제의 통화·배분 한도를 검사하고 기존 지출을 중복 생성하지 않는다. / 원가 권한만으로 원본 지출 전체를 읽거나 수정하지 못한다. |
| INV-04.a | 수량 전용 수령 초안·실제 입고 / 백엔드/프론트 / L | INV-03.a, COST-05.a, PROC-04 | 수령한 위치/로트/양만 증가하고 가격 미확인도 수량 기록이 가능하다. / 서로 다른 요청 키로 같은 수령 사건을 보내도 한 번만 게시된다. |
| INV-05.a | 직원식·수기 사용·폐기 / 백엔드/프론트 / M | INV-03.a | 매출 없이 사용/폐기 사건을 남기며 가용량·기초재고·사유를 검사한다. / 보류분 폐기 시 전체와 보류량이 함께 감소하며 중간 실패는 롤백된다. |
| INV-05.b | 위치 이동·보류/검수 해제 / 백엔드/프론트 / M | INV-05.a | 양쪽 위치 권한과 같은 품목/로트/상태 합계 0을 검사한다. / 보류/기한 제외의 합집합 계산과 물리 수량 보존을 검증한다. |
| INV-04.b | 공급처 실물 반품·금융 환불·기본 정정 / 백엔드/QA / L | INV-04.a, INV-05.b, PROC-05 | R5가 거절하는 전용 반품/반전/정정 command를 구현하고 원본 잔여량을 대사한다. / 금융 환불은 수량을 바꾸지 않으며 잘못된 입고의 복구를 G1 전에 검증한다. |
| INV-09.a | 수기 입출고와 정기 실사의 동시성 / DB/백엔드 / L | INV-04.b, INV-05.b | 장부10, 실측9, 이후사용4의 결과가5이며 늦은 실사 이전 자료는 대사 대기한다. / 동일 시각으로 대사할 수 없는 관측은 별도 헤더로 분리한다. |
| PROC-03.b | CSV/XLSX 읽기·검증 미리보기 / 백엔드 / M | PROC-03.a, PROC-04 | 형식·단위·행 오류를 반환하고 파일 미리보기만으로 매입/재고를 확정하지 않는다. / 허용 파일·용량·행 수 제한과 수식/외부 링크 미실행 규칙을 정한다. |
| COST-04.b | 재료/SKU 가져오기 확정·오류 복구 / 백엔드/프론트 / M | COST-04.a, PROC-03.b | 미리보기의 원본 hash/매핑/revision이 바뀌면 다시 검토하고 부분 실패를 표시한다. / 중복 확정은 같은 결과이며 다른 입력은409로 반환한다. |
| INV-10.a | 실데이터 재고·입고·확인함 화면 / 프론트/QA / M | INV-03.b, INV-04.a, INV-05.b, INV-09.a | 기존 시안의 금액 숨김을 실제 API 필드 보호로 연결하고 가상 자료 표시를 해제할 조건을 명확히 한다. / 모바일·빈 상태·오류·초안 유지·충돌 후 재확인을 실제 브라우저에서 검증한다. |
| INV-12.a | G1 재고장부 파일럿·복구 훈련 / QA/매장 운영 / M | INV-10.a, INV-04.b, PROC-05, COST-04.b | 실물 실사와 대표 입고/사용/폐기/이동/정정을 대조하고 모든 차이를 설명한다. / POS 자동 차감이 꺼진 범위를 화면과 운영 절차에 표시한다. |

### D2 · G2 준비 · 메뉴 원가·프렙 생산 (8개)

실제 단가→발행 레시피→메뉴 원가→실제 생산. G2 출시는 D3 완료 후

| ID | 작업·담당·크기 | 선행 | 완료 기준 |
| --- | --- | --- | --- |
| COST-03.b | 중첩 레시피·원가·누락·순환 엔진 / 도메인/QA / L | COST-03.a, COST-04.a, COST-05.a | AP/EP, 채널 부자재, 중첩, 반복 재료, 0/미확인/완성량 오류를 golden fixture로 검증한다. / LLM의 숫자를 원가 계산 결과로 사용하지 않는다. |
| COST-06 | 프렙 작성·발행·하위 버전 고정 / 백엔드/프론트 / M | COST-03.b, COST-04.a, COST-02.b | 발행 후 구성 불변·순환/깊이 제한·실제 산출 기준을 검증한다. / tracked/virtual 전환은 기존 이력·재고를 보존하는 개정으로 처리한다. |
| COST-07 | 메뉴·고정 세트·채널별 시뮬레이션 / 백엔드/프론트 / L | COST-05.a, COST-06 | 판매가·세금 근거·포장비·채널을 나눠 현재 견적과 저장/발행을 구분한다. / 미확인 순판매가나 누락 단가를0으로 표시하지 않는다. |
| COST-08.b | 가격/수율 변경 재계산·현재 결과 게시 / 백엔드/도메인 / L | COST-08.a, COST-07, COST-05.a | 일관된 입력 manifest/hash와 원천 버전으로 결과를 고정한다. / 계산 중 변경된 입력의 결과는 현재로 게시하지 않고 직전 성공값·갱신 상태를 표시한다. |
| COST-09 | 원가 현황·재료 영향·누락 확인함 / 프론트/백엔드 / M | COST-08.b, COST-07 | 미완성 결과와 부분 확인 금액이 전체 원가에 섞이지 않는다. / 해당 구성 전체를 읽을 수 없는 역할에 합계·차액·영향 금액을 노출하지 않는다. |
| COST-10 | 증빙→재료 단가→메뉴 영향→재고 연결 / 프론트/백엔드 / M | PROC-04, INV-04.a, COST-09 | 사용자가 같은 근거에서 가격 상태와 실제 수령 상태를 구분해 추적한다. / 원본 조회는 cost.source.view와 해당 문서 범위를 별도로 검사한다. |
| COST-11 | 대표 메뉴 원가 UAT·금액 없는 매뉴얼 / QA/매장 운영 / M | COST-09, COST-10, COST-06 | 대표 레시피·매입 규격을 실제 담당자 계산과 대사하고 미확인을 설명한다. / 일반 직원의 매뉴얼 조회에서 단가·원가·매출·계산 원천이 빠진다. |
| INV-06 | 실제 프렙 생산·재고 경계·실패 롤백 / 백엔드/프론트 / L | INV-04.a, COST-06, COST-03.b, INV-05.b, INV-04.b | 실제 투입 감소와 완성품 입고를 한 번에 반영하며 합산 부족은 전체 롤백한다. / 소모 경계와 이미 사용한 생산 결과의 정정 규칙을 검증한다. |

### D3 · G2 · POS·정기 실사 통합 (7개)

판매 소모·취소/환불·늦은 원천 대사·통합 사용자 검증

| ID | 작업·담당·크기 | 선행 | 완료 기준 |
| --- | --- | --- | --- |
| COST-12 | POS 원천 정규화·옵션/세트 매핑 / 백엔드/연동 / L | COST-07, PROC-04, COST-08.a | 실제 주문/행/옵션/개정 ID와 세트 부모/자식 수량 의미를 샘플로 고정한다. / 실제 안정 식별자가 없으면 자동 차감 활성화를 막고 미연결 비중을 표시한다. |
| INV-07 | 판매→고정 레시피→소모 manifest / 도메인/백엔드 / L | COST-12, COST-03.b, INV-06 | 재고형 경계에서 멈추고 가상형을 전개한 뒤 같은 bucket의 필요량을 합산한다. / 원천 개정의 전/후 차이를 대사하고 매핑·단위 누락을 대기 상태로 남긴다. |
| INV-08.a | 판매 소모 작업·중복/부족 처리 / 백엔드 / L | INV-07, INV-06, COST-08.a, INV-02.b | 원천 재수집·worker 재시도가 소모를 중복 게시하지 않는다. / 확실한 사용 사실의 부족은 추적 가능한 미배정 음수로 남기며 수량을0으로 자르지 않는다. |
| INV-08.b | POS 취소·금융 환불·실물 반환 정정 / 백엔드/QA / L | INV-08.a, INV-04.b | 조리 전/후 취소와 금융 환불을 구분하고 실제 반환만 held로 격리한다. / 순서 역전·부분 취소·이미 소모한 프렙·전량 반전 중복을 검증한다. |
| INV-09.b | POS/공급처 지연·마감·실사 소급 대사 / DB/백엔드 / L | INV-08.b, INV-09.a | 실사 전 사용/입고가 늦게 도착한 경우 실측 포함분을 재가산하지 않는다. / 마감 이전 원본을 변경하지 않고 현재 기간 정정과 근거를 연결한다. |
| INV-10.b | 생산/POS 반영 상태·지연 확인함·알림 / 프론트/QA / M | INV-10.a, INV-06, INV-08.b, INV-09.b | 처리 완료 시각·원천 관측 시각·미매핑/실패/음수/기한 알림을 구분한다. / 동기화 조회 성공만으로 실제 소모 반영 완료를 표시하지 않는다. |
| INV-12.b | G2 통합 파일럿·출시/복구 판정 / QA/매장 운영 / L | INV-10.b, COST-11, INV-12.a | 입고→생산→판매→환불/폐기→실사→정정을 실제 시나리오로 완주한다. / 역할별 데이터 보호·잔액 재생성·자동 처리 중지·재처리 절차를 검증한다. |

### D4 · G3 · 검증된 공급처 API (5개)

승인된 구매자 읽기 API 한 곳→수집/대사→허용 패턴 자동화

| ID | 작업·담당·크기 | 선행 | 완료 기준 |
| --- | --- | --- | --- |
| PROC-06 | 공급처 계약·실제 구매자 API·권한 확인 / 기획/연동 / M | PROC-01, COST-02.b | 업체명·공식 문서·구매자 범위·원천 ID·개정/페이지/호출 제한을 실제로 확인한다. / 상품 검색 API만 있는 경우 실제 매입/수령 연결 가능으로 판정하지 않는다. |
| PROC-07 | 승인된 공급처 한 곳 읽기 어댑터 / 백엔드/연동 / L | PROC-06, PROC-04, COST-08.a, INV-12.a | 인증·커서·재시도·부분 실패·원천 개정을 공통 source DTO에 정규화한다. / 외부 발주·결제 쓰기를 추가하지 않는다. |
| INV-11 | 공급처 자료→대사→실제 수령 연결 / 백엔드/연동 / L | PROC-07, INV-04.b, INV-09.a | 동일 납품의 API/사진을 한 수령 사건에 연결하고 부분 납품을 분리한다. / 주문/출고 조회만 가능한 API가 실제 입고를 자동 확정하지 않는다. |
| PROC-08 | 자동화 정책 버전·한도·예외 처리 / 백엔드/QA / L | INV-11, PROC-05, COST-08.b, INV-12.b | 별도 승인·유효기간·범위·금액/수량 한도를 가진 정책 버전을 검토/구현한다. / 가격 자동 확인과 물리 수령 자동 확인을 별도 허용하며 불완전 자료는 중단한다. |
| INV-12.c | G3 공급처 재수집·정정 파일럿 / QA/매장 운영 / M | PROC-08, INV-11, INV-12.b | 수정/반품/부분 납품/중복 원천/접근 철회 후 재시도까지 실제 자료로 검증한다. / API 미승인 업체는 기존 수기/증빙 경로를 유지한다. |

### D5 · G4 일부 · 판매 분석·내보내기 (2개)

판매 시점 원가·조리 매뉴얼·분석. 회계 평가/자동 발주는 별도 후속 범위

| ID | 작업·담당·크기 | 선행 | 완료 기준 |
| --- | --- | --- | --- |
| COST-13 | 판매 시점 원가·이론 사용량 분석 / 백엔드/프론트 / L | COST-12, INV-08.b, COST-08.b | 시점별 snapshot과 미연결 비중을 표시하고 과거 계산을 현재 단가로 덮어쓰지 않는다. / 이론 사용량·장부 사용량·실사 차이를 구분한다. |
| COST-14 | 매뉴얼/원가 내보내기·고급 메뉴 분석 / 프론트/백엔드 / M | COST-13, COST-11, INV-10.b | 내보내기 권한과 모든 구성 범위를 재검증하며 원가 없는 출력도 지원한다. / 재고 환산액을 확정 회계 원가나 기존 영업이익에 자동 합산하지 않는다. |

## 2. API 경로 카탈로그

권한 표현은 개발할 정책을 서술한 값이다. 문자열을 파싱해 실행 권한으로 사용하지 않고 실제 공통 guard와 DB 검증으로 구현한다. 여러 부서가 섞인 원본 증빙은 전체 내용에 대한 권한을 검사하며, 허용되지 않은 원문/합계가 있으면 제한 DTO나 승인된 발췌만 제공한다.

정확한 route key로 등록할 경로 51개다. `/api/` 뒤의 `costing/...` 전체가 기존 catch-all 라우터의 키다. id를 URL 세그먼트에 넣는 동적 하위 라우팅을 가정하지 않는다.

| method·경로 | 단계/담당 작업 | 권한 | 대상·주의 |
| --- | --- | --- | --- |
| GET, POST /api/costing/items | D1 / COST-04.a | GET: stock.view 또는 cost.ingredient.manage의 안전한 기본정보; POST: cost.ingredient.manage | item. 기본정보 DTO와 가격 DTO 분리 |
| GET, PATCH /api/costing/item-detail | D1 / COST-04.a | 기본정보 조회/수정 범위; 금액은 별도 cost.view 검사 | itemId + expectedRevision |
| GET, POST /api/costing/suppliers | D1 / COST-04.a | cost.purchase.manage 또는 cost.ingredient.manage | supplier |
| GET, POST, PATCH /api/costing/skus | D1 / COST-04.a | cost.ingredient.manage | skuId + expectedRevision |
| GET, POST, PATCH /api/costing/stock-locations | D1 / INV-03.a | GET: 허용 위치; 변경: stock.settings.manage | locationId |
| GET, PATCH /api/costing/stock-settings | D1 / INV-03.a | stock.settings.manage | itemId/locationId + policy revision |
| GET, POST, DELETE /api/costing/stock-access | D1 / COST-02.b | 조직 관리자 또는 명시적 stock.settings.manage + 대상 부서/위치 | assignment/scope. 쓰기 권한이 같은 위치의 stock.view를 필요로 하게 설정 UI/서버/DB 의존성을 일치 |
| GET /api/costing/stock-summary | D1 / INV-03.b | stock.view | organizationId + optional locationId/itemId. 기존 stockApi.getSummary를 이어받고 SQL 결과를 {ok,data}로 감쌈 |
| GET /api/costing/stock-history | D1 / INV-03.b | stock.view | itemId/locationId + cursor. 수량·사건·근거 요약만. 원본 파일/단가 없음 |
| GET, POST, PATCH /api/costing/stock-counts | D1 / INV-03.a | stock.count.submit 또는 stock.count.apply, 읽기에는 해당 위치 stock.view | countId + expectedRevision. capturedLedgerSequence와 실사 기준 시각은 서버가 저장 |
| POST /api/costing/stock-opening | D1 / INV-03.a | stock.count.apply | opening countId + expectedRevision. 기존 클라이언트 경로 유지 |
| POST /api/costing/stock-count-apply | D1 / INV-09.a | stock.count.apply | submitted countId + expectedRevision |
| GET, POST /api/costing/purchases | D1 / COST-05.a | cost.purchase.manage; 금액 조회는 cost.view | purchase draft |
| GET, PATCH /api/costing/purchase-detail | D1 / COST-05.a | cost.purchase.manage; 원문은 cost.source.view; 금액은 cost.view | purchaseId + expectedRevision |
| POST /api/costing/purchase-confirm | D1 / COST-05.a | cost.purchase.confirm | purchaseId + expectedRevision. 가격 사건/재계산만. 실제 수령은 별도 |
| POST /api/costing/price-confirm | D1 / COST-05.a | cost.purchase.confirm | itemId + manual price basis + source/version. 수기 기준단가도 금액/수량 분모·사유 보존 |
| POST /api/costing/receipt-import | D1 / PROC-03.a | 원본 문서 접근 + cost.purchase.manage | documentId/extractionId. 재추출 중복을 피하고 후보만 생성 |
| GET, POST /api/costing/procurement-sources | D1 / PROC-03.a | cost.source.view + 원천 업무 범위; 등록은 cost.purchase.manage | sourceId + raw evidence reference. 수량 전용 직원에게 원본 파일·금액을 제공하지 않음 |
| POST /api/costing/source-review | D1 / PROC-04 | cost.purchase.manage + 필요시 cost.source.view | sourceId + candidate revision/hash. SKU/단위/기존 매입 연결. 물리 수령을 자동 확정하지 않음 |
| POST /api/costing/import-preview | D1 / PROC-03.b | catalog: cost.ingredient.manage; purchase: cost.purchase.manage | file/sourceId + mapping + mode. source hash·매핑·버전·만료 시각이 있는 preview contract |
| POST /api/costing/import-confirm | D1 / COST-04.b | preview mode와 같은 권한 + 재검증 | previewId + inputHash + idempotencyKey. 카탈로그/매입 초안만 저장. 가격/실물 입고 확정은 별도 |
| GET, POST, PATCH /api/costing/purchase-expense-links | D1 / PROC-05 | 변경: cost.purchase.confirm AND expense.manage, 양쪽 부서 범위 | purchaseId + expenseId + allocation. 대사 읽기도 지출의 기존 권한을 별도 확인 |
| GET, POST, PATCH /api/costing/stock-receipts | D1 / INV-04.a | stock.receive + 해당 위치 stock.view | receiptId + expectedRevision. 금액/가격/원본을 제거한 수량 전용 수령 DTO |
| POST /api/costing/stock-receive | D1 / INV-04.a | stock.receive | receiptId + expectedRevision. 실제 수령의 위치/로트/수량과 canonical delivery key 확인 |
| POST /api/costing/stock-consume | D1 / INV-05.a | stock.consume | new commandId, expectedRevision=0 |
| POST /api/costing/stock-waste | D1 / INV-05.a | stock.waste | new commandId, expectedRevision=0 |
| POST /api/costing/stock-transfer | D1 / INV-05.b | stock.transfer, 양쪽 위치 | new commandId, expectedRevision=0 |
| POST /api/costing/stock-hold | D1 / INV-05.b | stock.adjust, 같은 로트/위치 | new commandId, expectedRevision=0. 원물 합계0, 사용 가능 상태만 변경 |
| POST /api/costing/stock-correction | D1 / INV-04.b | stock.adjust | originalOperationId + expectedLedgerSequence + new commandId. 기존 클라이언트 expectedRevision=0은 새 정정 command의 생성 조건. 원본은 불변 ledgerSequence로 검사 |
| POST /api/costing/stock-return-supplier | D1 / INV-04.b | stock.receive AND stock.adjust | originalReceipt/operation + returned quantities. 물리 반출만. 금액 환불은 가격·지출 대사로 분리 |
| GET, POST /api/costing/recipes | D2 / COST-06 | cost.recipe.manage | recipe draft |
| GET, PATCH /api/costing/recipe-detail | D2 / COST-06 | cost.recipe.manage; 금액은 cost.view | recipeVersionId + expectedRevision |
| POST /api/costing/recipe-publish | D2 / COST-06 | cost.recipe.publish, 모든 구성 범위 | recipeVersionId + expectedRevision |
| POST /api/costing/calculate | D2 / COST-07 | cost.view, 모든 구성 범위 | scenario + input hash. 시뮬레이션은 저장된 레시피/판매가를 변경하지 않음 |
| GET /api/costing/dashboard | D2 / COST-09 | cost.view | current run + scoped roots |
| GET /api/costing/item-impact | D2 / COST-09 | cost.view, 모든 영향 구성 범위 | itemId |
| GET /api/costing/history | D2 / COST-10 | cost.view; 원본 조회는 cost.source.view 별도 | cost/price/recipe version |
| GET /api/costing/manual | D2 / COST-11 | cost.manual.view 또는 해당 위치 stock.produce 배정+그 위치에서 추적하는 프렙 | recipeVersionId. 일반 직원은 배정된 프렙의 조리 정보만. 전 메뉴 매뉴얼 권한을 자동 부여하지 않음. 원가 없는 DTO |
| POST /api/costing/stock-production | D2 / INV-06 | stock.produce, 모든 투입/산출 위치 | new commandId, expectedRevision=0, recipeVersionId. 실제 투입/산출이 완전한 제출에만 batch를 생성 |
| GET, POST, PATCH /api/costing/pos-mappings | D3 / COST-12 | cost.recipe.manage + 관련 sales.view, 게시에는 cost.recipe.publish | provider account/menu/option/channel + mapping version |
| POST /api/costing/stock-return-customer | D3 / INV-08.b | stock.adjust, 반환 위치 | sales fact/operation + physical return key. 실물 반환만 held로 입고 |
| GET, POST, DELETE /api/costing/supplier-connections | D4 / PROC-06 | cost.integration.manage | approved provider/account + expectedRevision. secret/token 대신 연결 상태와 허용 capability만 응답 |
| POST /api/costing/supplier-sync | D4 / PROC-07 | cost.integration.manage | connectionId + idempotencyKey. 비동기 job 접수. 발주/결제 수행 없음 |
| GET, POST /api/costing/supplier-automation-policy | D4 / PROC-08 | cost.integration.manage AND cost.purchase.confirm; 수량 자동화에는 stock.receive/stock.settings.manage 추가 | policyVersion + explicit approval. 권한·기간·한도·철회·물리 수령 근거 별도 |
| GET /api/costing/job-status | D1 / COST-08.a | 해당 원천/기능의 사용자 범위 | jobId + organizationId. lease token, credentials, raw payload는 제외 |
| GET /api/costing/sales-analysis | D5 / COST-13 | cost.view AND sales.view | period + channel + mapping coverage |
| POST /api/costing/export | D5 / COST-14 | cost.export + 각 데이터 범위; 매뉴얼 출력은 cost.manual.view | export mode + filters |
| POST /api/costing/worker | D0 / COST-08.a | 검증된 내부 호출 + 제한된 worker RPC | jobId/lease token, actor=worker. 일반 사용자 JWT 경로와 분리. 무제한 service_role DML 금지 |
| GET, PATCH /api/costing/module-settings | D0 / COST-02.b | 허용 조직의 관리자; 초기 파일럿 승인은 배포 운영 경계만 변경 | module revision. 클라이언트가 pilot 승인·worker 권한·검증 통과 상태를 지정할 수 없음 |
| GET /api/costing/stock-lots | D1 / INV-03.b | stock.view, 허용 위치/품목 | itemId/locationId + cursor. FEFO 후보·가용량·보류/기한·로트만. 매입가/원가/원본 제외 |
| GET, POST /api/costing/cost-policies | D2 / COST-08.b | cost.policy.manage; 금액 조회는 cost.view 별도 | immutable cost policy version. 새 정책 버전과 재계산 작업. 기존 정책 수정 없음 |

## 3. 요청·응답·오류 계약

162의 대상 버전·명령 생성·원천 중복 규약을 아래 구체 예시로 구현한다. 예시 ID와 숫자는 설명용이며 실제 자료가 아니다.

### 3.1 실제 수령 확정

```json
{
  "organizationId": "<selected-org-id>",
  "receiptId": "<quantity-receipt-id>",
  "expectedRevision": "3",
  "idempotencyKey": "<stable-receipt-confirm-key>",
  "receivedAt": "2026-12-07T07:00:00Z",
  "lines": [
    {
      "receiptLineId": "<line-id>",
      "itemId": "<item-id>",
      "lotId": "<lot-id>",
      "locationId": "<allowed-location-id>",
      "receivedBaseQuantity": "4000.00000000",
      "condition": "available"
    }
  ]
}
```

수령 초안에 저장된 구성과 제출 내용을 잠금 아래 대조한다. 원본 추출이 바뀌거나 다른 사용자가 초안을 바꿨으면 409를 반환한다. 단가를 전달받아 재고를 덮어쓰지 않는다. 수량 담당자의 요청·응답에는 가격·금액·원본 파일 경로가 없다.

```json
{
  "ok": true,
  "data": {
    "receiptId": "<quantity-receipt-id>",
    "operationId": "<posted-operation-id>",
    "ledgerSequence": "42",
    "receiptRevision": "4",
    "quantityChanged": true,
    "costStatus": "unknown",
    "replayed": false
  },
  "requestId": "<server-request-id>"
}
```

가격 확인 없이 수량이 반영될 수 있다. POST purchase-confirm은 별도로 가격 사건과 재계산을 접수하며 quantityChanged=false를 반환한다. 위 응답의 revision은 수령 문서 버전으로, 불변 원장 헤더에 revision 열이 생겼다는 뜻이 아니다.

### 3.2 수량 조회

```json
{
  "ok": true,
  "data": {
    "organizationId": "<selected-org-id>",
    "scope": "authorized_locations",
    "aggregation": "per_item_location",
    "asOf": "2026-12-07T07:00:00Z",
    "items": [
      {
        "itemId": "<item-id>",
        "locationId": "<location-id>",
        "bookQuantity": null,
        "usableQuantity": null,
        "knownRecordedDelta": "4000.00000000",
        "lastCountQuantity": null,
        "lastCountedAt": null,
        "quantityBasis": "unknown_opening",
        "revision": "7",
        "qualityFlags": [
          "OPENING_UNKNOWN"
        ]
      }
    ],
    "missingLocations": [
      {
        "itemId": "<item-id>",
        "locationId": "<location-id>"
      }
    ],
    "sourceWatermarks": []
  },
  "requestId": "<server-request-id>"
}
```

이 응답은 확인된 입고 4000g과 전체 잔량 미확인을 함께 표현한다. 현재고를 4000g으로 확정하거나 누락 위치를 0으로 합산하지 않는다. 수량/금액은 문자열, 알 수 없는 값은 NULL이다.

### 3.3 비동기 작업

공급처 동기화·추출·재계산 접수는 202와 jobId/status를 반환한다. ok=true는 접수 성공이며 단가/수량 게시 완료를 의미하지 않는다. 화면은 job-status의 해당 업무 범위 상태와 결과 ID로 완료·부분 실패·검토 필요를 구별한다. lease token과 원본 payload는 응답에 포함하지 않는다.

### 3.4 HTTP 오류와 사용자 동작

| HTTP / code | 의미 | 화면 동작 |
| --- | --- | --- |
| 400 INVALID_INPUT | 형식/소수 자릿수/필수 필드 오류 | 해당 입력에 오류 표시·초안 유지 |
| 401 SESSION_REQUIRED | 로그인 세션 필요/만료 | 입력 보존 후 재인증 |
| 403 SCOPE_FORBIDDEN / FEATURE_NOT_ENABLED | 조직·위치·업무·모듈 범위 밖 | 허용 동작·범위를 안내하며 자동 재시도 안 함 |
| 404 NOT_FOUND | 허용 범위에서 대상 없음 | 다른 조직 대상의 존재를 알려주지 않음 |
| 409 IDEMPOTENCY_CONFLICT | 같은 요청 키의 다른 입력 | 기존 결과/입력을 확인하고 변경 작업은 새 키 |
| 409 STOCK_VERSION_CONFLICT | 대상 초안 revision 변경 | 서버 최신값 비교·사용자 재확인 |
| 409 COUNT_BASELINE_STALE | 실사 기준과 이후 도착 자료가 충돌 | 관측값·실측 시각 보존, 대사 또는 새 시각 실사 |
| 422 OPENING_REQUIRED | 기초 실사 필요 | 위치·품목 실사로 연결 |
| 422 STOCK_INSUFFICIENT | 합산 투입/출고의 가용량 부족 | 부족 수량과 허용 대안 표시. raw 자동 대체 없음 |
| 422 UNIT_CONVERSION_MISSING / RECIPE_INVALID | 단위·수율·구성 근거 없음 | 원인 구성/근거 수정으로 연결 |
| 422 SOURCE_RECONCILIATION_REQUIRED / STOCK_PERIOD_LOCKED | 지연·원천/마감 대사 필요 | 일반 입고 재전송 대신 확인함으로 이동 |
| 503 SOURCE_TEMPORARILY_UNAVAILABLE | 외부 서비스/인프라 일시 장애 | 상태/재시도 시점 표시. 같은 요청 키 유지 |

R5의 STOCK_BEFORE_CUTOVER_OR_POLICY_PAUSED와 STOCK_OPENING_REQUIRED_OR_INSUFFICIENT처럼 결합된 내부 오류는 개발 시 원인을 분리한다. 영어 오류 문장을 화면에서 파싱하지 않고 안정 code/reasonCode를 사용한다. raw SQL 오류·서버 경로·인증 정보는 반환하지 않는다.

## 4. DTO와 서비스 분리

| 계층 | 소유할 규칙 | 테스트 |
| --- | --- | --- |
| 원천 어댑터 | 원문·단위·규격·수량 의미·외부 식별자·개정 | 공급자별 고정 fixture·부분 실패·재수집 |
| 도메인/계산 | AP/EP·버전·레시피 경계·합산·누락 | 순수 결정적 결과·경계값 |
| 사용자 command | actor·조직·모든 영향 위치/품목·대상 revision·입력 hash | 실제 사용자·역할·허용/거절·충돌 |
| DB 트랜잭션 | 원장·금액 사실·잔액·감사·outbox·command receipt 원자성 | 다중 연결·중복·부족·중간 실패 |
| worker | 신원·job 종류·org·lease·원천·정책 버전 | 만료·중복 실행·철회·중단 후 재처리 |
| 읽기 모델 | 수량/가격/원본/매뉴얼의 필드와 범위 | 응답 전체의 필드/범위·내보내기 |
| 화면 | 상태·입력·사용자 재확인·모바일·접근성 | 실제 브라우저·기기별 시나리오 |

일반 직원의 생산용 매뉴얼은 같은 위치에서 추적하는 배정 프렙에 한정한다. 전 메뉴 매뉴얼 배정이 추가로 필요하면 별도 접근 모델을 설계한다. 원가가 포함된 원본 레시피 DTO를 내려받아 화면에서 숨기지 않는다.

## 5. 기존 기능 회귀 범위

- 기존 근태·급여·스케줄·조직 전환과 관리 계정 권한 판정.
- 영수증 업로드/검토·문서 원본 접근·카드/지출·마감·재무 보고서.
- POS 기존 매출 합계·메뉴 판매 분석. 재고 정규화가 원천 매출을 중복 생성하지 않음.
- 모바일 메뉴/검색/초안·로그아웃/계정 전환 시 민감 상태 제거.
- 기능이 꺼진 조직의 기존 화면/API 동작과 아직 미등록된 costing 경로의 처리.

새 기능 때문에 매입 지출과 추정 사용 원가를 기존 손익에서 이중 차감하지 않는다. 고급 재고 평가와 자동 발주·결제는 이 작업 목록에 포함하지 않았다.

## 6. 완료 근거 남기기

각 개발 단위에 담당자, 연결 PR, 대상 검토 환경, 실행 명령/시나리오, 결과/예외, 게이트 판정을 기록한다. 문서·fixture·코드 작성과 운영 검증을 다른 상태로 관리한다.

현재 계획의 파일·ID·경로·의존 정합성 검증은 [계획 점검 결과](planning/timefit-cost-inventory-development-r6-validation.json)에 남긴다. 이 파일이 실제 업무 API나 DB 테스트 성공을 뜻하지 않는다.

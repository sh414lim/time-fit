# 원가·매입·재고 공통 계약 v1

실제 개발의 기반 모듈이다. 중첩 레시피 전체 계산, 외부 OCR/POS 호출, DB 쓰기를 포함하지 않는다.

| 모듈 | 책임 |
| --- | --- |
| decimal.js | 문자열 정밀 숫자, PostgreSQL 범위, bigint revision, 분수 연산, 명시적 half-up 경계 |
| unitCost.js | kg/L/개 정규화, 품목별 밀도/중량, 포장 환산, AP/EP, 매입 기준 AP 단가, 말단 원가 견적 |
| sourceContract.js | 원문/규격/수량 의미/금액/할인/세금을 보존한 후보 DTO. 수령·단가 확정은 수행하지 않음 |
| stockDomain.js | 기존 화면 시안용 상태 전이 참조. DB 트랜잭션 대신 사용하지 않음 |

정밀 수량·단가·금액은 문자열이다. 수량은 numeric(20,8), 단가는 numeric(24,10), 저장 금액은 numeric(20,4) 범위로 검증한다. 단위 변환·EP 수율 계산의 중간값은 정확한 분수로 유지한다. 말단 견적 출력은 numeric(30,10) 범위를 사용하고 DB 저장/원화 표시에서 명시적으로 반올림한다.

전체 레시피 계산을 구현할 때 `quoteIngredient().displayKrw` 또는 반올림한 말단 출력들을 합산하지 않는다. `requiredApFraction`과 분수 연산으로 전체를 누적한 뒤 마지막 경계에서 직렬화한다. 실제 재고에 게시할 수량은 소수 8자리로 정확히 표현되지 않으면 `PRECISION_EXCEEDED`로 확인을 요구한다.

예: 2kg×6봉×3박스=36,000g. 매입금액 30,000원/2,000g이면 AP 15원/g. 수율 0.8에서 EP120g은 AP150g이며 원가는 2,250원이다. 밀도 없이 g↔mL를 1:1로 변환하지 않는다.

원천 계약은 `timefit.procurement.v1`이다. `quantityRole`은 ordered/shipped/invoiced/received/unknown을 보존한다. 포장 단위 `봉`을 기본 단위 `개`로 추정하지 않는다. 할인·세금·통화 누락은 NULL/unknown으로 남긴다. generic lineAmount의 net/gross 기준이 없으면 기준 미확인으로 표시한다.

안전한 정수인 공급자 JSON 숫자만 문자열로 손실 없이 변환한다. JS 소수나 안전 정수 범위 밖 숫자는 신뢰할 수 있는 정밀 입력으로 간주하지 않고 원문·원본 참조와 확인 코드를 남긴다. 실제 AX 어댑터는 기존의 손실성 정규화 전에 원문/정밀 문자열을 이 계약에 연결해야 한다.

서버의 `contracts.js`는 요청 키·대상 버전·정규화 SHA-256을 제공한다. 인증 actor는 서버 세션에서 얻고, hash에는 검증·정규화한 업무 필드만 전달한다. 부동소수점·undefined·순환/과도한 구조·프로토타입 키는 거절한다.

가상 검증 자료는 [golden-v1.json](../../test/fixtures/costing/golden-v1.json)에 있다. 실제 매장 자료가 아니다. 단위 검증은 저장소 루트에서 다음과 같이 실행한다.

```sh
node --test test/costing-foundation.test.js
```

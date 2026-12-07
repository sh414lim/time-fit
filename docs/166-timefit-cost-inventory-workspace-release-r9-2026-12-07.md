# TimeFit 원가·재고 업무 화면 R9

작성: 2026-12-07. 사용자는 다음 개발 및 배포를 요청했고, 기존 데이터 보존·DB 영구 적용 보류는 유지한다. 이 문서는 PR 준비 시점의 코드/검증 범위다. 실제 배포 상태는 PR과 Vercel의 해당 커밋 결과로 확인한다.

## 이번 배포 범위

| 위치 | 동작 |
| --- | --- |
| 관리자 정산·매출 → 원가·재고 | 기존 계정/사업장 문맥을 유지하는 새 업무 진입 |
| `/costing` | 기존 세션으로 진입. 비로그인은 로그인 안내, 사업장 미연결은 연결 안내 |
| 메뉴 원가 계산 | 수기 매입금액·구매량·AP/EP·수율·사용량으로 전체/인분 이론 재료비 계산 |
| 판매가 대비 원가율 | 판매가와 공통 부가세 포함/제외 기준을 확인한 경우에 표시 |
| 재고 현황 | 현재 배포에서는 연결 준비 상태. 가상 수량·단가·실재고 0을 표시하지 않음 |

계산 입력은 브라우저 메모리에만 있고 서버·localStorage에 저장하지 않는다. 같은 업무 화면에서 계산/재고 탭을 바꾸면 입력을 유지한다. 관리자 메뉴 간 이동은 기존 타임핏의 화면 유지 동작을 따른다. 전체 페이지 새로고침과 계정/사업장/권한 문맥 변경 시 이전 화면 상태를 버린다. 입력한 구매금액은 그 구매량 전체에 대응한다. 할인·배송비·부가세 반영 여부는 입력자가 확인한다.

계산 예시는 사용자가 빈 계산에 명시적으로 넣을 수 있다. 자동으로 예시 재고·매장 원가를 채우지 않는다. 2kg/30,000원, EP120g/수율80%는 AP150g 및 재료비 2,250원이며, AP 수량에는 수율을 다시 적용하지 않는다.

## 실제 코드

- [정밀 수기 메뉴 견적](../shared/costing/menuQuote.js): 재료별 표시값을 합하지 않고 분수로 전체를 누적한다. 누락 금액/0원·환산 근거 없음·범위 초과를 구분한다.
- [업무 화면](../src/features/costing/CostInventoryWorkspace.jsx) 및 CSS module: 임시 입력, 결과, 원가율, 상태별 안내, 위치별 수량·필터 화면.
- [조회 상태/투영](../src/features/costing/workspaceModel.js): 정지/담당 권한 UI 판정, 명시 필드만 표시, 지연된 이전 사업장 응답 폐기, 로그아웃/해제 후 발행 방지.
- [HTTP 클라이언트](../src/features/costing/stockApi.js): 사용자 JWT, 15초 제한, 지연된 세션 조회 후 요청 전송 방지, fetch/본문 처리 시간 초과 및 오류 정규화.
- [직접 진입 페이지](../pages/costing.jsx)와 기존 관리자 메뉴의 lazy 진입. 급여/지출/태블릿 처리 코드는 변경하지 않는다.

## 재고 활성화 경계

현재 `NEXT_PUBLIC_TIMEFIT_STOCK_READ_UI`는 기본 false다. 이 배포에서 새로운 DB schema/grant/데이터 변경을 수행하지 않는다. 기존 보류 SQL도 자동 migration 디렉터리로 옮기지 않는다.

나중에 환경 변수를 true로 배포하더라도 서버의 사업장 소속·현재 계정 상태, DB `pilot_approved`, 위치/업무 권한 검사를 모두 통과해야 수량을 읽는다. 브라우저 설정은 접근 권한이 아니다. 실재고 화면은 조회 실패 시 이전 수량을 지우고, 미확인/0/음수·원천 지연 상태를 구분한다.

계산 UI의 역할 판정은 진입 제어다. 서버의 단가·금액 데이터를 조회하지 않으며, 사용자가 이 화면에 직접 입력한 금액만 계산한다. 저장된 중첩 BOM·실재고 반영·가격 확정·구매/생산/반품/폐기·공급처 API는 이번에 완성된 범위로 표시하지 않는다.

## 검증

- Node 22.13.1 지정 테스트 129개 통과. 메뉴 원가 10개·화면 상태 10개·기존 HTTP 추가 3개와 기존 원가/재무/영수증/라우터 회귀 포함.
- Next production build 통과. `/costing` SSR 진입과 lazy 작업 화면 bundle 생성 확인.
- 테스트는 실제 소수/분수·큰 금액·누락/0·각 상태·경쟁 응답·권한 변경·타임아웃을 검증한다. 실제 signed JWT/PostgREST 재고 통합이 완료됐다는 의미는 아니다.
- DB 계약의 39개 롤백 검증은 R8 결과이며, 이번 배포에서는 추가 DB 쓰기를 하지 않는다.
- PR preview 및 운영 배포 이후 실제 브라우저의 기존 로그인 세션으로 계산 예제·탭 유지·준비 상태·작은 화면을 확인한다. 결과는 배포 후 기록에 남긴다.

```sh
node --test --test-reporter=spec \
  test/costing-menu-quote.test.js test/costing-workspace.test.js \
  test/costing-stock-api.test.js test/costing-foundation.test.js \
  test/costing-read-api.test.js test/costing-stock-domain.test.js \
  test/api-router.test.js test/card-api.test.js test/receipt-drive-upload.test.js
node node_modules/next/dist/bin/next build
python3 scripts/validate-costing-development-plan.py
```

## 배포·복구

작업 브랜치는 `codex/cost-inventory-workspace-20261207`, 대상은 기존 `sh414lim/time-fit` main 및 기존 TimeFit Vercel 프로젝트다. 로컬 검증→PR preview 성공→main 병합→동일 merge SHA의 production READY 확인 순서로 진행한다. 오류가 생기면 이 코드 PR을 되돌리거나 기존 Vercel 배포를 복구할 수 있다. DB 역변경은 필요 없다.

# TimeFit 원가·재고 DB 검증 및 병합 진행 R8

작성: 2026-12-07. R7 이후 사용자가 현재 TimeFit DB 사용과 작업 브랜치 생성·병합·pull을 지시했다.

## 검토할 영구 적용본

- 대상: Supabase `timefit` / `xzcvgxnhospcedeebnsf` / 기본 main DB.
- 파일: [20261207100425_costing_inventory_foundation.sql](../supabase/design/costing_inventory/pending_migrations/20261207100425_costing_inventory_foundation.sql)
- SHA-256: `023338ffa87f49821920a5fa6e33950f21fd6cf4df3ab641b5918e6fd2dc6f61`.
- 신규 44개 테이블, 비공개 스키마·정밀 타입·트리거·수량/설정 조회 RPC를 한 트랜잭션으로 반영한다.
- 기존 증빙·지출·관리 계정·영수증 추출/품목 테이블 5곳에 조직 복합 유일 키를 추가하고, 기존 관리 권한 CHECK를 보존하면서 원가·재고 권한 코드를 확장한다.
- 잠금 대기 2초·문장 30초 제한. 기존 업무 데이터의 삭제·이관은 없다. 기능 설정은 기본 비활성이고 사용자/worker 쓰기 RPC는 열지 않는다.
- 운영 반영은 영속적인 스키마/권한 변경이다. 되돌릴 때 새 데이터와 의존성을 확인하는 별도 변경이 필요하다.

## 현재까지 검증

| 범위 | 결과 |
| --- | --- |
| 원본 작업 폴더 지정 회귀 테스트 | 110개 통과 |
| 원격 main 기준 독립 PR 체크아웃 | 106개 통과. 별도 미병합 카드/영수증/Granter 변경 제외 |
| Next production build | 원본 및 독립 PR 체크아웃 모두 성공. 기존 main CSS 경고 존재 |
| 현재 DB에서 신규 DDL 생성 후 전체 롤백 | 9개 모듈·44개 테이블 통과 |
| 현재 DB에서 합성 조직/재고를 만든 뒤 전체 롤백 | SQL assertion 39개 통과 |
| 실제 authenticated DB 역할 | 수량 RPC 실행, 원가 원본 SELECT·내부 쓰기 거부 확인 |
| 실제 서명 JWT·PostgREST·브라우저 | 미검증 |
| 영구 마이그레이션 | 사용자 선택에 따라 적용 보류. 자동 적용 경로에서 제외 |

SQL 검증은 기존 auth UUID 참조 4개를 DB 안에서만 사용하고 이메일·프로필을 읽거나 auth 사용자를 생성하지 않는다. 합성 조직/멤버십/관리 계정/재고는 트랜잭션 종료 시 롤백했다. 사용자를 흉내 낸 claim과 DB 역할 검사이므로 실제 JWT 인증 성공을 뜻하지 않는다. 테스트는 모든 신규 원가·재고 테이블이 비어 있을 때만 실행할 수 있다.

[현재 DB 롤백 검증 SQL](../test/sql/costing-inventory/020_live_rollback_assertions.sql)과 [생성기](../scripts/build-costing-foundation-migration.py)를 제공한다. 생성기는 CLI가 만든 파일에만 검토 SQL을 합치며 DB를 호출하지 않는다.

## 자동 승인 검토에 따른 차단

영구 적용 요청은 대규모 스키마·권한·트리거 변경의 정확한 대상/적용본에 대한 명시 승인 필요를 사유로 거부됐다. 이후 사용자가 코드만 병합하고 DB 적용은 보류하도록 선택했고, 기존 데이터에 영향 없이 진행하도록 지시했다. 영구 반영은 재시도하지 않는다. 파일은 자동 migration 디렉터리 밖의 `pending_migrations`에 보관해 병합으로 실행되지 않게 한다. 코드 브랜치와 검증 자료의 PR·병합을 진행한다.

## Git 진행

- 원격 main 기준: `f8ef02a3df458e510b30467082d7a0710a6e745d`.
- 작업 브랜치: `codex/cost-inventory-foundation-20261207`.
- 기존 작업 폴더에는 별도 변경이 있으므로, 같은 main 기준의 독립 체크아웃에서 이번 원가·재고 파일과 라우터 연결만 검토한다.
- 일반 GitHub 네트워크 clone은 실행 환경의 DNS 제한으로 실패했다. GitHub 연결을 통한 브랜치/PR 작업은 사용 가능하다. 로컬 원본 저장소를 덮어쓰지 않는다.
- PR·병합 SHA와 동기화 결과는 완료 후 별도 검증 자료에 기록한다.

이번 코드 병합은 DB 영구 적용을 포함하지 않는다. 승인 검토에서 거부된 변경은 우회 적용하지 않았다.

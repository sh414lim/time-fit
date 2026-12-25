# TimeFit AX 운영 복구

웹/API는 Vercel, 업무 DB와 분석용 원본은 Supabase, 원본 백업은 Google Drive에 있다.
## Mac mini 영수증 운영 연결

1. 검증한 ARM64 영수증 이미지를 `timefit-ax-receipt-production` Compose 프로젝트에서 기동한다. `compose.same-host.yml`과 `compose.receipt-production.yml`을 사용해 영수증 전용 네트워크를 연결한다. `TIMEFIT_AX_RECEIPT_NETWORK`에는 미리 생성한 운영 네트워크 이름을 지정한다. 한 프로세스만 동일한 SQLite 볼륨을 마운트한다.
2. 영수증 전용 TLS 노드와 `services/timefit-ax/Caddyfile.receipt`를 사용한다. Caddy는 TLS 노드와 네트워크 네임스페이스를 공유하고 해당 노드 내부의 루프백 18081에서만 수신한다. TLS 노드는 영수증 전용 Docker 네트워크에서 `timefit-ax-receipt:8080`에 연결할 수 있어야 한다. `TIMEFIT_RECEIPT_PUBLIC_HOST`에는 TLS 인증서와 일치하는 영수증 호스트를 넣는다. TLS 공개 경로에서 health, 인증된 문서 조회, 분석 요청을 점검한다.
3. TimeFit 웹에는 서버 전용 비밀 `TIMEFIT_AX_RECEIPT_CONNECTION`을 설정한다. JSON의 `origin`은 경로·포트가 없는 전용 HTTPS 원점이다. `transportKey`는 Mac mini 워커와 같은 32자 이상 URL 안전 문자열이다. 기본 경로는 고정 주소다. 영수증 전용 DB 조회를 명시적으로 켜면 이 비밀에서 워커 키를 읽는다.
4. 현재 Vercel 운영 배포 ID와 기존 처리 요청 상태를 기록한다. 이전 서버로 전송된 미확정 요청은 전환 전에 확인한다. 영수증 전용 주소의 상태 200, 무인증 401, 인증된 임의 ID 조회 404와 승인된 시험 사업장의 실제 동작을 확인한 배포를 승격한다. 합성 영수증은 시험 사업장에서만 사용한다.
5. 전환 뒤 기존 증빙 열람과 시험 자료의 추출·원본·지출 연결을 확인한다. 동일 요청 ID의 결과를 조회하고 추가 모델 처리와 중복 저장이 없는지 확인한다. 문제가 생기면 기록해 둔 웹 배포를 복구하고 두 영수증 서버의 데이터와 요청 상태를 보존한다.

## 주소 자동 조회 검증

영수증 전용 등록소는 `public.timefit_receipt_endpoints`를 사용한다. 웹은 서버 권한으로 환경에 맞는 행을 읽고, 매 요청마다 워커 인증을 확인한다. 운영 DB에 승인한 HTTPS 주소를 기록한 뒤 `TIMEFIT_AX_RECEIPT_ROUTE_MODE=registry`, `TIMEFIT_AX_REGISTRY_ENVIRONMENT=production`, `TIMEFIT_AX_RECEIPT_REGISTRY_SUFFIX`를 설정한다. 운영은 전용 Tailscale 도메인 접미사를 지정한다. QA는 `staging` 행과 검수 워커 키, 검수용 도메인 접미사를 사용한다. `trycloudflare.com`은 QA에서 사용할 수 있다.

주소 변경 시 먼저 새 주소에서 워커 인증을 확인한다. 해당 환경 행의 `base_url`과 `updated_at`을 트랜잭션으로 갱신하면 웹이 다음 요청에서 새 주소를 읽는다. 이전에 저장한 요청은 원래 ID로 조회한다. 웹을 고정 주소로 복구할 때는 영수증 전용 DB 모드를 끄고 검증한 전용 연결 설정을 사용한다.

### 기존 AX 등록소 검증

1. 격리한 환경에서 `TIMEFIT_AX_RECEIPT_CONNECTION`을 생략하고 `TIMEFIT_AX_ROUTE_MODE=registry`와 `TIMEFIT_AX_REGISTRY_ENVIRONMENT`를 명시한다. Vercel Preview는 `staging`, Production은 `production`만 허용한다. 기존 `timefit_ax_endpoint` 읽기 전용 RPC와 서버 전용 자격 증명을 사용한다. 주소가 만료되거나 워커 인증에 실패하면 요청을 중단한다.
2. `receipt-envelope.mjs`를 포함한 이미지를 사용한다. 배포 프로그램이 파일을 개별 복사한다면 빌드 입력에 이 모듈을 포함한다. 검증 프록시는 영수증 전용 GET·POST와 `X-Timefit-Ax-Envelope`, `X-Timefit-Ax-Origin`을 보존해야 한다. 양쪽 서버의 영수증 전용 공유키는 같은 값이 필요하다.
3. `npm run check:ax`는 선택된 주소의 무인증 GET 401과 인증된 임의 ID 조회 404를 확인한다. 기존 결과를 확인하려면 원래 요청 ID 한 줄을 표준 입력으로 전달한다. `node scripts/check-timefit-ax.mjs --lookup < "$PRIVATE_REQUEST_ID_FILE"`은 결과 상태만 출력한다. 미발견이나 미확인 상태는 업무 DB의 실행 및 감사 기록과 대조한다. Firestore와 SQLite 이력은 자동으로 합쳐지지 않는다.
4. 동일 요청 ID의 결과 재사용, 처리기 재시작 후 SQLite 영속성, 추가 분석·저장·감사 0건을 확인한다. 운영 경로 전환 전에 웹 배포 ID, 워커 이미지, 요청 이력과 볼륨의 복구 지점을 기록한다. 검증된 정상 경로로만 복귀한다.

## Drive 백업 폴더

`upload-receipt-drive`에 `GOOGLE_DRIVE_RECEIPT_ORG_FOLDERS`를 서버 전용 설정으로 넣으면 조직 UUID별 폴더를 지정할 수 있다. 값은 조직 UUID에서 폴더 ID로 매핑되는 JSON 객체다. QA 사업장에는 검수 전용 폴더를 지정하고, 승인된 합성 영수증 한 장으로 원본 저장과 백업을 대조한다.

## 기존 Java와 Quick Tunnel 복구 이력

기존 AX 구성은 Mac의 Java 서버(8351)이며 Codex CLI를 실행한다. AX 분석 기록은 로컬 H2 DB에 저장된다.
Docker의 `timefit-ax-cloudflared`는 AX로 연결하는 독립 Quick Tunnel이다. 이 구성은 Caddy를 거치지 않으므로 URL에 `/timefit-ax`를 붙이지 않는다.
공용 Caddy 터널을 사용하는 다른 배포에서만 `/timefit-ax` 접두사를 사용한다.

### 점검

운영 환경의 아래 세 변수를 안전하게 주입한 셸에서 `npm run check:ax`를 실행한다.
키를 커밋하거나 채팅·로그에 출력하지 않는다.

- `TIMEFIT_AX_URL`: 현재 터널 HTTPS 주소. 독립 터널은 루트 주소.
- `TIMEFIT_AX_ALLOWED_HOSTS`: 위 주소의 호스트만 입력. 프로토콜·경로 제외.
- `TIMEFIT_AX_TRANSPORT_KEY`: AX와 웹에 동일한 32자 이상 공유키.

점검은 새 무작위 ID에 GET만 전송한다. 무인증 401, 인증 후 존재하지 않는 ID의 404를 확인하며 영수증·지출을 생성하지 않는다. 실패하면 종료 코드 1이다.
성공은 연결과 인증 확인만 의미한다. Codex 인증, 새 이미지 분석, Vercel 배포 설정 또는 지출 저장 성공을 보장하지 않는다.

### 복구 순서

1. Docker를 실행하고 `docker start timefit-ax-cloudflared`로 해당 터널만 시작한다.
2. Mac의 `com.timefit.ax` 자동 실행 서비스와 8351 포트 응답을 확인한다. launchctl에 PID가 있다고 준비 완료로 판단하지 않는다. `~/Library/Logs/TimefitAX/`의 시작 로그와 HTTP 응답을 확인한다.
3. 터널 재시작 후 최신 로그에서 HTTPS 주소를 확인한다. Quick Tunnel은 주소가 바뀔 수 있다.
4. TimeFit Vercel 프로젝트의 Production URL과 허용 호스트를 함께 갱신하고, 공유키 일치를 확인한다. 새 설정으로 재배포한다. 다른 계정의 프로젝트에 배포하지 않는다.
5. `npm run check:ax`로 연결·인증을 확인한다.
6. 운영 화면에서 승인된 테스트 영수증을 제출한다. 분석 결과와 지출 저장을 확인하고 처리 이력의 분석 제공자가 AX인지 확인한다. Google Vision 폴백 성공을 AX 성공으로 보고하지 않는다.

완료 보고에는 배포 버전, 연결 점검 결과, 실제 업로드 분석 결과를 구분한다. 운영 권한이 없거나 실제 업로드를 검증하지 못했다면 미완료로 기록한다.
이 Mac의 절전·종료, Docker 중지, Codex 로그인 만료는 분석 중단 원인이 될 수 있다. Quick Tunnel 자동 재시작만으로 Vercel 주소가 자동 갱신되지는 않는다.

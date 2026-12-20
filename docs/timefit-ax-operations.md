# TimeFit AX 운영 복구

웹/API는 Vercel, 업무 DB와 분석용 원본은 Supabase, 원본 백업은 Google Drive에 있다.
## 맥미니 Docker와 동적 주소

AX와 영수증 컨테이너는 같은 공개 HTTPS 호스트를 사용할 수 있다. 맥미니에서 두 서비스의 상태를 확인한 뒤 기존 AX 게시 프로그램으로 Supabase에 주소를 등록하고 유효 시간을 갱신한다. `timefit_ax_endpoint` RPC는 이미 설치되어 있어야 한다. 웹 서버는 분석 요청마다 이 RPC를 새로 읽고 인증된 영수증 서버인지 확인한다. 주소가 만료되거나 다른 서버가 응답하면 전송을 중단한다. 직전 주소로 자동 재전송하지 않는다.

1. 새 영수증 이미지에 `receipt-envelope.mjs`가 포함되는지 확인한다. 기존 Docker 빌드 파일 목록을 고정한 맥미니는 먼저 배포 프로그램을 갱신한다. Traefik이 영수증 세션 GET·POST 경로와 `X-Timefit-Ax-Envelope`, `X-Timefit-Ax-Origin`을 보존해야 한다.
2. 맥미니 영수증 워커와 웹 서버에 안전하게 생성한 동일한 전용 `TIMEFIT_AX_TRANSPORT_KEY`를 설정한다. 과거 터널에 보냈던 키는 교체한다. 이 키를 앱에 넣지 않는다. 워커는 기존의 인증된 고정 URL 호출도 지원한다.
3. 웹 서버 전용 환경에 `TIMEFIT_AX_ROUTE_MODE=registry`와 `TIMEFIT_AX_REGISTRY_ENVIRONMENT=production`을 지정한다. Vercel Preview에서는 `staging`만 허용한다. 기존 `SUPABASE_URL`과 `SUPABASE_SERVICE_ROLE_KEY`를 사용한다. 운영 웹을 변경하기 전에 같은 환경의 비공개 셸에서 먼저 연결을 확인한다.
4. `npm run check:ax`는 DB 조회 후 무인증 GET 401, 서버 인증을 통과한 임의 ID 조회 404를 검사한다. `TRANSPORT_OK`는 영수증 분석과 저장 여부까지 보장하지 않는다. 요청·응답은 전용 키에서 분리한 방향별 키와 AES-256-GCM으로 보호한다. 공개 호스트와 요청 경로를 인증하고 같은 봉투의 반복 사용을 짧은 시간 동안 차단한다. 재시도는 동일 업무 요청 ID와 새 암호문을 사용한다.
5. 원래 요청 ID 한 개만 적은 소유자 전용 파일을 표준 입력으로 전달한다. 작업 큐의 AX 분석은 `receipt:{documentId}:{runId}`를 쓰므로 재실행 이력이 있는 문서는 실행별로 대조한다. 직접 분석은 문서의 `extracted_data.axRequestId`와 감사 기록의 `after_value.axRequestId`를 사용한다. 사용자가 직접 확정한 내역은 AX 호출 대상에서 제외한다. `node scripts/check-timefit-ax.mjs --lookup < "$PRIVATE_REQUEST_ID_FILE"`은 기존 결과와 ID 일치 여부만 출력한다. 조회 실패와 미확인은 별도로 조사하고 재분석하지 않는다. Firestore와 SQLite의 내역은 자동으로 합쳐지지 않는다. 이전 처리 중 요청을 대조하고 기존 문서의 추가 분석·저장·감사가 각각 0건인지 업무 DB에서 확인한다.
6. 승인한 시험 영수증으로 저장·승인과 감사 1건을 대조하고 컨테이너 재시작 뒤 기존 결과를 읽는다. SQLite 영속성이 확인된 경우에만 `TIMEFIT_AX_DURABLE_RECEIPTS=1`을 사용한다. 웹 전환 전 배포 ID와 경로를 기록하고, 장애 시 검증된 이전 배포와 주소를 복구한다. 사용 중단된 주소를 자동 복원하지 않는다. SQLite 볼륨과 요청 이력을 보존한다.

## 기존 고정 주소 운영 이력

`TIMEFIT_AX_ROUTE_MODE`를 생략하거나 `static`으로 설정할 때만 아래 고정 주소 설정을 사용한다. 맥미니 동적 주소 모드에서는 아래 기존 Java 서비스나 Quick Tunnel을 시작하지 않는다.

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

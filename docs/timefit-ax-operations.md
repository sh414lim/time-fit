# TimeFit AX 운영 복구

웹/API는 Vercel, 업무 DB와 분석용 원본은 Supabase, 원본 백업은 Google Drive에 있다.

## Mac mini 영수증 운영 연결

1. 검증한 ARM64 영수증 이미지를 `timefit-ax-receipt-production` Compose 프로젝트에서 기동한다. `compose.same-host.yml`과 `compose.receipt-production.yml`을 사용해 영수증 전용 네트워크를 연결한다. `TIMEFIT_AX_RECEIPT_NETWORK`에는 미리 생성한 운영 네트워크 이름을 지정한다. 한 프로세스만 동일한 SQLite 볼륨을 마운트한다.
2. 영수증 전용 TLS 노드와 `services/timefit-ax/Caddyfile.receipt`를 사용한다. Caddy는 TLS 노드와 네트워크 네임스페이스를 공유하고 해당 노드 내부의 루프백 18081에서만 수신한다. TLS 노드는 영수증 전용 Docker 네트워크에서 `timefit-ax-receipt:8080`에 연결할 수 있어야 한다. `TIMEFIT_RECEIPT_PUBLIC_HOST`에는 TLS 인증서와 일치하는 영수증 호스트를 넣는다. TLS 공개 경로에서 health, 인증된 문서 조회, 분석 요청을 점검한다.
3. TimeFit 웹에는 서버 전용 비밀 `TIMEFIT_AX_RECEIPT_CONNECTION` 한 개를 운영 배포에 설정한다. JSON의 `origin`은 경로·포트가 없는 전용 HTTPS 원점이고, `transportKey`는 Mac mini 워커의 `TIMEFIT_AX_TRANSPORT_KEY`와 같은 32자 이상 URL 안전 문자열이다. 이 설정이 없을 때는 기존 연결을 유지한다. 설정이 잘못되면 분석을 중단한다.
4. 현재 Vercel 운영 배포 ID와 기존 처리 요청 상태를 기록한다. 이전 서버로 전송된 미확정 요청은 전환 전에 확인한다. 영수증 전용 주소의 상태 200, 무인증 401, 인증된 임의 ID 조회 404와 승인된 시험 사업장의 실제 동작을 확인한 배포를 승격한다. 합성 영수증은 시험 사업장에서만 사용한다.
5. 전환 뒤 기존 증빙 열람과 시험 자료의 추출·원본·지출 연결을 확인한다. 동일 요청 ID의 결과를 조회하고 추가 모델 처리와 중복 저장이 없는지 확인한다. 문제가 생기면 기록해 둔 웹 배포를 복구하고 두 영수증 서버의 데이터와 요청 상태를 보존한다.
현재 AX는 Mac의 Java 서버(8351)이며 Codex CLI를 실행한다. AX 분석 기록은 로컬 H2 DB에 저장된다.
Docker의 `timefit-ax-cloudflared`는 AX로 연결하는 독립 Quick Tunnel이다. 이 구성은 Caddy를 거치지 않으므로 URL에 `/timefit-ax`를 붙이지 않는다.
공용 Caddy 터널을 사용하는 다른 배포에서만 `/timefit-ax` 접두사를 사용한다.

## 점검

운영 환경의 아래 세 변수를 안전하게 주입한 셸에서 `npm run check:ax`를 실행한다.
키를 커밋하거나 채팅·로그에 출력하지 않는다.

- `TIMEFIT_AX_URL`: 현재 터널 HTTPS 주소. 독립 터널은 루트 주소.
- `TIMEFIT_AX_ALLOWED_HOSTS`: 위 주소의 호스트만 입력. 프로토콜·경로 제외.
- `TIMEFIT_AX_TRANSPORT_KEY`: AX와 웹에 동일한 32자 이상 공유키.

점검은 새 무작위 ID에 GET만 전송한다. 무인증 401, 인증 후 존재하지 않는 ID의 404를 확인하며 영수증·지출을 생성하지 않는다. 실패하면 종료 코드 1이다.
성공은 연결과 인증 확인만 의미한다. Codex 인증, 새 이미지 분석, Vercel 배포 설정 또는 지출 저장 성공을 보장하지 않는다.

## 복구 순서

1. Docker를 실행하고 `docker start timefit-ax-cloudflared`로 해당 터널만 시작한다.
2. Mac의 `com.timefit.ax` 자동 실행 서비스와 8351 포트 응답을 확인한다. launchctl에 PID가 있다고 준비 완료로 판단하지 않는다. `~/Library/Logs/TimefitAX/`의 시작 로그와 HTTP 응답을 확인한다.
3. 터널 재시작 후 최신 로그에서 HTTPS 주소를 확인한다. Quick Tunnel은 주소가 바뀔 수 있다.
4. TimeFit Vercel 프로젝트의 Production URL과 허용 호스트를 함께 갱신하고, 공유키 일치를 확인한다. 새 설정으로 재배포한다. 다른 계정의 프로젝트에 배포하지 않는다.
5. `npm run check:ax`로 연결·인증을 확인한다.
6. 운영 화면에서 승인된 테스트 영수증을 제출한다. 분석 결과와 지출 저장을 확인하고 처리 이력의 분석 제공자가 AX인지 확인한다. Google Vision 폴백 성공을 AX 성공으로 보고하지 않는다.

완료 보고에는 배포 버전, 연결 점검 결과, 실제 업로드 분석 결과를 구분한다. 운영 권한이 없거나 실제 업로드를 검증하지 못했다면 미완료로 기록한다.
이 Mac의 절전·종료, Docker 중지, Codex 로그인 만료는 분석 중단 원인이 될 수 있다. Quick Tunnel 자동 재시작만으로 Vercel 주소가 자동 갱신되지는 않는다.

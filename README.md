<img src="app/web/public/favicon.svg" width="64" alt="온마크 로고">

# ONMARK 온마크: 학생회 행사 선착순 신청 서비스

"On your mark", 제자리에. 열리는 순간 모두 같은 출발선에서 신청하는 서비스입니다.

김진영 · 개인 프로젝트

대학 인프라 수업의 개인 과제 "선착"([seonchak-infra](https://github.com/rlawlsy/seonchak-infra))로 시작해, 제출한 뒤 신청 정합성 버그를 고치고 화면과 테스트를 더하며 이어 가는 저장소입니다. `evidence/`, `scenarios/`, `ai-log.md`의 과제 때 기록에는 당시 이름(seonchak)이 그대로 있습니다.

- **과제 리포트**(설계, 측정, 장애 시나리오): [REPORT.md](https://github.com/rlawlsy/seonchak-infra/blob/main/docs/REPORT.md)
- **AI 활용 기록**: [`ai-log.md`](ai-log.md) · **오픈소스**: [`THIRD_PARTY.md`](THIRD_PARTY.md) · **AI 작업 지침**: [`CLAUDE.md`](CLAUDE.md)

## 무엇을 만들었나
단과대학 학생회 행사(체육대회 리그, 축제 부스, 봉사활동)의 **선착순 신청**을 받는 서비스입니다. 오픈 순간 몰리는 요청을 견디고(1순위 **성능·확장**), 서버나 DB가 죽어도 신청이 이어지게(2순위 **가용성**) 설계했습니다. 인프라 전체(71개 자원)를 Terraform으로 AWS(ap-southeast-2)에 배포합니다.

```mermaid
flowchart LR
  U[학생] -->|HTTP| ALB[ALB<br/>2 AZ]
  ALB --> A1[EC2 앱 AZ-a] & A2[EC2 앱 AZ-b]
  A1 & A2 -->|TLS| R[(ElastiCache Redis<br/>주+복제본)]
  A1 & A2 -->|TLS| D[(RDS PostgreSQL<br/>Multi-AZ)]
  SM[Secrets Manager] -.-> A1 & A2
  CW[CloudWatch 경보·대시보드<br/>VPC 흐름 로그] -.-> SNS[이메일]
```
공개 / 앱 / 데이터 3계층 서브넷 × 2 AZ, 보안 그룹 체인(ALB → 앱 → DB·Redis), SSH 없음(SSM), IMDSv2, 저장·전송 암호화.

## 기능
| 신청 직전 | 매진 뒤 대기 | 오픈 상황판 |
|---|---|---|
| <img src="docs/screens/before-open.png" width="220" alt="오픈 5초 전 행사 페이지"> | <img src="docs/screens/waiting.png" width="220" alt="대기 2번 번호표"> | <img src="docs/screens/live.png" width="420" alt="초마다 신청 결과와 서버 상태를 보여 주는 상황판"> |

- **신청**: 행사마다 주소가 따로 있고, 서버 시각에 맞춰 세다가 새로고침 없이 열립니다. 신청하면 몇 번째인지 적힌 번호표가 나옵니다. 응답이 끊기면 저장됐는지 확인한 뒤 알려 줍니다.
- **대기**: 매진 뒤에는 줄을 서고, 취소가 나오거나 정원이 늘면 앞에서부터 확정됩니다. "대기자가 있으면 남은 자리는 0"을 DB에서 지켜 새로 온 사람이 먼저 자리를 가져가지 못합니다.
- **학생회**: 행사 만들기·수정·마감·삭제, 명단 CSV. 신청한 사람보다 정원을 줄이거나 신청자가 있는 행사를 지울 수는 없습니다.
- **오픈 상황판**: 초마다 신청됨·자리 없음·오류 건수와 서버별 상태를 1초 간격으로 보여 줍니다. 서버, DB, Redis 중 하나가 멈춰도 뜨고 무엇이 멈췄는지 표시합니다.

## 주요 수치
| 항목 | 결과 |
|---|---|
| 부하 | 피크 1,000 RPS(목표 300의 3.3배)에서 오류 0 %, 체감 p95 222 ms(대부분 서울↔시드니 왕복), 서버 p95 3.1 ms |
| 캐시 효과 | 적중률 99.7 %, RDS CPU 24.7 → 8.6 %, DB 연결 40 → 5, 서버 p99 66 → 4.6 ms |
| S1 앱 1대 멈춤 | 오류 구간 **150초 → 11초**, 실패 788 → 93건 (헬스 체크 튜닝) |
| RDS 페일오버 | 전환 44초, 사용자 오류 70초 (RTO 목표 2분 충족) |
| 백업·복구 | PITR 실측 RPO 3분 9초, RTO 13분 18초 |
| S4 시크릿 유출 | 토큰 무효화·전송 차단까지 41초, 재시도 시 토큰 없음·전송 차단·옛 토큰 401 |
| 정적 분석 | Trivy 7건 → 0건(1 조치, 6 사유 기록), tflint 0, Conftest 정책 4종(단위 테스트 8개) |
| 비용 | 상시 이중화 월 약 $196(1인당 $0.033) → 신청 기간만 기동 시 약 $50 |

## 저장소 구성
```
├─ app/          # 신청 서버(Node.js, pg, redis): server.js, lib/, test/
│  └─ web/       # 학생·학생회 화면(React, TypeScript), test/(Chrome 화면 테스트)
├─ terraform/    # 인프라 코드, policy/(Conftest), templates/user_data
├─ tests/        # k6 부하·고정 부하 스크립트
├─ scripts/      # plan 정책 검사, 장애 주입(S1·S4), DB 페일오버, PITR 훈련, 집계
├─ scenarios/    # S1, S4 기록(타임라인·전후 수치·포스트모템)
├─ evidence/     # 정적 분석·정책·지표 그래프·가용성·비용·재현 근거
└─ .github/workflows/iac-check.yml   # fmt·validate·tflint·trivy·conftest·앱과 화면 테스트·gitleaks
```

## 실행 방법
준비: Terraform ≥ 1.6, AWS CLI(자격 증명), Docker(검사 도구·k6).
```bash
cd terraform
cp terraform.tfvars.example terraform.tfvars    # 실제 값은 이 파일에만(커밋 안 됨)
terraform init
../scripts/plan-check.sh                        # plan → JSON → Conftest 정책 검사
terraform apply tfplan                          # plan을 사람이 확인한 뒤
terraform output alb_url                        # 서비스 주소
# 시험
../scripts/k6.sh tests/rush.js run1 -e BASE=$(terraform output -raw alb_url) -e PEAK=300
# 정리
terraform destroy
```
앱 테스트는 진짜 PostgreSQL·Redis에 붙여 돌립니다. DB 장애는 앱과 DB 사이의 연결을 끊어 만듭니다.
```bash
docker run -d --rm --name onmark-test-pg -e POSTGRES_PASSWORD=test -p 127.0.0.1:15432:5432 postgres:16.16-alpine
docker run -d --rm --name onmark-test-redis -p 127.0.0.1:16379:6379 redis:7.4.12-alpine
cd app && npm ci && npm test
cd web && npm ci && npm run build && npm test    # 설치된 Chrome을 씁니다
```
위의 두 컨테이너를 켠 채로 화면을 직접 볼 수 있습니다. 학생 화면은 http://127.0.0.1:8080 , 학생회 화면은 `/admin`입니다.
```bash
docker exec onmark-test-pg createdb -U postgres onmark
cd app && HOST=127.0.0.1 DB_HOST=127.0.0.1 DB_PORT=15432 DB_USER=postgres DB_PASSWORD=test DB_SSL=false \
  REDIS_URL=redis://127.0.0.1:16379 PIN_SECRET=local-only-pin-secret ADMIN_TOKEN=local-admin npm start
```
> **AWS 배포 상태**: `terraform/`은 아직 `server.js` 한 파일만 서버에 올립니다. 화면과 `lib/`가 생긴 지금 버전은 컨테이너 배포로 바꾼 뒤 올릴 수 있습니다. 위 "주요 수치"는 바꾸기 전 버전([`5b39776`](https://github.com/rlawlsy/seonchak-infra/tree/5b39776))으로 잰 값입니다.

시나리오 재현은 `scenarios/*/README.md`를 보세요. "개선 전" 상태는 `scripts/vars-before.txt`의 변수로 만듭니다.

## 주의
- 실제 개인정보를 쓰지 않습니다(학번은 무작위 8자리).
- `*.tfvars`, `*.tfstate`, `.terraform/`은 커밋하지 않습니다. gitleaks로 커밋 이력 전체를 검사했습니다.
- 증빙의 AWS 계정 번호와 공인 IP 일부는 가렸습니다.

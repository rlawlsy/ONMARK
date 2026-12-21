<img src="app/web/public/favicon.svg" width="64" alt="온마크 로고">

# ONMARK 온마크: 학생회 행사 선착순 신청 서비스

"On your mark", 제자리에. 열리는 순간 모두 같은 출발선에서 신청하는 서비스입니다.

김진영 · 개인 프로젝트

대학 인프라 수업의 개인 과제 "선착"([seonchak-infra](https://github.com/rlawlsy/seonchak-infra))로 시작해, 제출한 뒤 신청 정합성 버그를 고치고 화면과 테스트를 더하며 이어 가는 저장소입니다. `evidence/`, `scenarios/`, `ai-log.md`의 과제 때 기록에는 당시 이름(seonchak)이 그대로 있습니다.

- **한 장으로 보기**(구성도, AWS 시험 결과, 설계 결정, 화면): https://rlawlsy.github.io/ONMARK/
- **과제 리포트**(설계, 측정, 장애 시나리오): [REPORT.md](https://github.com/rlawlsy/seonchak-infra/blob/main/docs/REPORT.md)
- **AI 활용 기록**: [`ai-log.md`](ai-log.md) · **오픈소스**: [`THIRD_PARTY.md`](THIRD_PARTY.md) · **AI 작업 지침**: [`CLAUDE.md`](CLAUDE.md)

## 무엇을 만들었나
단과대학 학생회 행사(체육대회 리그, 축제 부스, 봉사활동)의 **선착순 신청**을 받는 서비스입니다. 오픈 순간 몰리는 요청을 견디고(1순위 **성능·확장**), 컨테이너나 DB가 죽어도 신청이 이어지게(2순위 **가용성**) 설계했습니다. 인프라는 전부 Terraform으로 만들고 AWS 시드니(ap-southeast-2)에 배포합니다. 쓰는 AWS 계정이 조직의 서비스 제어 정책(SCP)으로 배정 리전인 시드니와 미국 리전만 허용해서 시드니를 썼고, 그래서 서울에서 잰 응답 시간에는 서울↔시드니 왕복이 들어 있습니다.

```mermaid
flowchart LR
  U[학생] -->|https| CF[CloudFront<br/>화면 파일은 서울에서]
  subgraph VPC["VPC · 2 AZ · 인터넷에 열린 포트 없음"]
    ALB[내부 ALB] --> A1[앱 컨테이너 AZ-a] & A2[앱 컨테이너 AZ-b]
    A1 & A2 -->|TLS| R[(ElastiCache Redis<br/>주+복제본)]
    A1 & A2 -->|TLS| D[(RDS PostgreSQL<br/>Multi-AZ)]
  end
  CF -->|VPC origin| ALB
  SM[Secrets Manager] -.-> A1 & A2
  GH[GitHub Actions<br/>검사 → 배포] --> ECR[(ECR 이미지)] -.-> A1 & A2
```

앱은 ECS Fargate에서 읽기 전용 컨테이너로 돌고, 보안 그룹은 CloudFront → ALB → 앱 → DB·Redis로 바로 앞 계층만 받습니다. 저장·전송 구간을 암호화하고, 비밀값은 Terraform 상태 파일에도 남지 않습니다.

## 배포와 되돌리기
```mermaid
flowchart LR
  P[main에 push] --> I[이미지 만들기] --> T[그 이미지 안에서 테스트<br/>취약점 검사] --> E[ECR에 올리기] --> N[새 컨테이너 켜기] --> H{정상?}
  H -->|예| O[옛 컨테이너 내리기]
  H -->|아니요| B[이전 버전으로 자동 되돌리기]
```
- 시험한 이미지를 다시 만들지 않고 **그대로** 올립니다. 이미지 이름은 커밋 번호이고 덮어쓸 수 없습니다.
- 새 컨테이너가 정상으로 확인된 뒤에 옛것을 내려, 배포 중에도 2개 이상이 요청을 받습니다.
- 새 버전이 켜지지 않거나(ECS circuit breaker), 켜진 뒤 ALB 오류(5xx) 비율이 1%를 넘어 CloudWatch 경보가 울리면 이전 버전으로 자동으로 돌아갑니다(자동 롤백). 손으로 되돌릴 때는 Actions의 `rollback`에 예전 커밋 번호를 넣습니다.
- GitHub에는 AWS 키가 없습니다. main 브랜치의 실행만 OIDC로 잠깐 쓰는 권한을 받고, 그 권한으로는 이미지 올리기와 이 서비스의 버전 바꾸기만 할 수 있습니다.

## 1차 과제에서 바꾼 것
| | 1차(EC2) | 지금(ECS Fargate) | 이유 |
|---|---|---|---|
| 새 버전 올리기 | 서버가 켜질 때 `server.js` 한 파일을 받아 설치 | 시험까지 끝낸 이미지를 그대로 실행 | 시험한 것과 배포한 것이 같다 |
| 서버 관리 | OS 업데이트, 접속 권한을 직접 관리 | 관리할 서버가 없다 | 개인이 운영할 일을 줄인다 |
| 주소 | http, 인터넷에 열린 ALB | https, ALB는 내부에만 | 비밀번호가 평문으로 오가지 않는다 |
| DB 비밀번호 | RDS가 7일마다 바꿈 | 직접 바꿀 때만 바뀜 | 실행 중인 앱이 옛 비밀번호로 끊기지 않는다 |

쿠버네티스는 쓰지 않았습니다. 컨테이너 한 종류를 2~4개 돌리는 서비스라, 클러스터를 따로 운영하고 그 요금을 내는 만큼의 이득이 없습니다.

## 기능
| 신청 직전 | 매진 뒤 대기 | 오픈 상황판 |
|---|---|---|
| <img src="docs/screens/before-open.png" width="220" alt="오픈 5초 전 행사 페이지"> | <img src="docs/screens/waiting.png" width="220" alt="대기 2번 번호표"> | <img src="docs/screens/live.png" width="420" alt="초마다 신청 결과와 서버 상태를 보여 주는 상황판"> |

- **신청**: 행사마다 주소가 따로 있고, 서버 시각에 맞춰 세다가 새로고침 없이 열립니다. 신청하면 몇 번째인지 적힌 번호표가 나옵니다. 응답이 끊기면 저장됐는지 확인한 뒤 알려 줍니다.
- **대기**: 매진 뒤에는 줄을 서고, 취소가 나오거나 정원이 늘면 앞에서부터 확정됩니다. "대기자가 있으면 남은 자리는 0"을 DB에서 지켜 새로 온 사람이 먼저 자리를 가져가지 못합니다.
- **학생회**: 행사 만들기·수정·마감·삭제, 명단 CSV. 신청한 사람보다 정원을 줄이거나 신청자가 있는 행사를 지울 수는 없습니다.
- **오픈 상황판**: 초마다 신청됨·자리 없음·오류 건수와 서버별 상태를 1초 간격으로 보여 줍니다. 서버, DB, Redis 중 하나가 멈춰도 뜨고 무엇이 멈췄는지 표시합니다.

## AWS 시험 결과(2026-12-20~21)
지금 구성을 시드니에 켜고 서울의 PC 한 대에서 잰 값입니다. 모든 시험에서 정원을 넘거나, 됐다고 들었는데 명단에 없는 신청은 0건이었습니다.

**오픈**: 정원 300명, 대기 100명. 모두가 1초 안에 신청을 누릅니다.

| 동시 신청 | 앱 | 3초 안에 답 들음 | 오픈부터 답까지 p95 | 명단 |
|---|---|---|---|---|
| 500명 | 0.5 vCPU 2개 | 100% (최대 1.2초) | 1.1초 | 신청 300, 대기 100 |
| 1,000명 | 0.5 vCPU 2개 | 100% (최대 2.6초) | 2.3초 | 신청 300, 대기 100 |
| 3,000명, 고치기 전 | 1 vCPU 4개 | 92.4% | 3.2초 | 신청 300, **대기 34** |
| 3,000명, 고친 뒤 2회 | 1 vCPU 4개 | 98.0%, 98.4% | 2.5초, 1.1초 | 신청 300, 대기 100 |

**장애와 배포**: 신청 초당 20건, 조회 초당 30건을 보내는 중에 넣었습니다(신청만 안 되는 버전 시험은 신청 초당 10건).

| 시험 | 신청 실패 | 조회 실패 | 내용 |
|---|---|---|---|
| 정상 버전 배포 | 0 / 9,205 | 0 / 13,808 | 컨테이너 4개를 484초에 걸쳐 교체 |
| 신청만 안 되는 버전 배포 | 2,754 / 6,902 | 0 / 20,706 | 헬스 체크는 통과, 5xx 경보로 422초 만에 자동 되돌림 |
| 켜지자마자 죽는 버전 배포 | - | - | 313초 만에 자동 되돌림. 시험 PC가 중간에 꺼져 앞 200초만 기록됐고 그동안 실패 0 |
| 앱 4개 중 1개 멈춤 | 56 / 4,803 | 81 / 7,206 | 22초 동안 보낸 요청 일부가 실패, 자동 교체 |
| Redis 예비로 전환(failover) | 0 / 4,807 | 0 / 7,210 | |
| DB 예비로 전환, 1GB DB 2회 | 722 / 4,805, 1,035 / 4,805 | 0 | 끊긴 뒤에도 3분쯤 저장이 밀림 |
| DB 예비로 전환, 2GB DB | 344 / 4,805 | 0 / 7,206 | 전환하는 17초 동안만 실패 |

**AWS에서 찾아 고친 것**

| 문제 | 원인 | 조치 |
|---|---|---|
| 대기 자리가 남았는데 마감으로 답함 | 마지막 자리들이 DB에 저장되는 중에 대기 자리 수를 잘못 셈 | 남은 자리와 남은 대기를 더해 셈, 재현 테스트 추가 |
| 컨테이너를 늘렸는데 오픈이 더 느림 | 쉬는 DB 연결(연결 풀의 idle 연결)을 닫아 둬, 오픈 순간 80개까지 한꺼번에 새로 연결 | 켤 때 미리 열고 닫지 않음 |
| 가끔 502 한 건 | CloudFront와 ALB가 쉬는 연결을 닫는 시간(idle timeout)이 60초로 같음 | CloudFront 50초로 줄임, 순서를 검사하는 테스트 추가 |
| DB 전환 뒤 3분쯤 저장이 밀림 | DB 메모리 부족(스왑 239MB) | 1GB → 2GB |
| 화면 파일이 압축되지 않음 | 응답에 길이가 없음 | 길이를 적음, 308KB → 91KB |

남은 한계:
- 신청만 안 되는 버전은 헬스 체크를 통과해서 5xx 경보로 되돌리기까지 422초가 걸렸고, 컨테이너를 한 번에 모두 바꾸는 방식이라 그중 약 6분 동안 신청이 막혔습니다(2,754 / 6,902건 실패). 일부만 먼저 바꿔 보는 배포(카나리 배포)가 필요합니다.
- 12월 20일 저녁 시험에서는 새 연결의 2~3%가 처음 20초 안에 끊겼습니다. CloudFront에 도착하지 않은 요청이고, 12월 21일 새벽 시험에서는 0건이었습니다. 원인은 찾지 못했습니다. 장애 시험은 첫 30초를 빼고 셌고, 3,000명 시험에는 그대로 들어 있습니다.

원본 값은 [`evidence/aws/results.json`](evidence/aws/results.json)에 있습니다.

## 1차 과제 때 수치
과제 때 EC2 구성([`5b39776`](https://github.com/rlawlsy/seonchak-infra/tree/5b39776))으로 잰 값입니다.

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
├─ terraform/    # 인프라 코드, policy/(Conftest), bootstrap/(이미지 저장소와 배포 권한, 계속 유지)
├─ tests/        # k6 시나리오, lab/(AWS 축소판), 배포 스크립트 모의 시험
├─ scripts/      # 배포, plan 정책 검사, drill(오픈·장애 시험), PITR 훈련
├─ scenarios/    # 1차 과제의 장애 기록 S1, S4(타임라인·전후 수치·포스트모템)
├─ evidence/     # 정적 분석·정책·지표 그래프·가용성·비용·재현 근거
└─ .github/workflows/   # iac-check(검사 → 배포), rollback(손으로 되돌리기)
```

## 실행 방법
준비: Terraform ≥ 1.11, AWS CLI(자격 증명), Docker(검사 도구·k6).
```bash
# 1. 처음 한 번: 이미지 저장소와 GitHub 배포 권한
cd terraform/bootstrap
terraform init && terraform plan -out=tfplan    # 확인한 뒤
terraform apply tfplan
# 출력된 deploy_role_arn을 저장소 비밀값 AWS_DEPLOY_ROLE_ARN에, 변수 DEPLOY_ENABLED에 true를 넣고
# main에 push하면 이미지가 올라간다(서비스가 꺼져 있으면 이미지만 올리고 끝난다)

# 2. 서비스 켜기
cd ..
cp terraform.tfvars.example terraform.tfvars    # 실제 값은 이 파일에만(커밋 안 됨)
terraform init
../scripts/plan-check.sh                        # plan → JSON → Conftest 정책 검사
terraform apply tfplan                          # plan을 사람이 확인한 뒤
terraform output service_url                    # 서비스 주소

# 3. 시험(저장소 맨 위에서). 큰 오픈 전에는 컨테이너를 1 vCPU 4개로 미리 늘린다
#    (plan-check.sh -var task_cpu=1024 -var task_memory=2048 -var task_min=4 → apply → deploy.sh)
# 3,000명은 Docker 네트워크가 먼저 막히므로 설치한 k6를 쓴다: export K6_BIN=<k6 경로>
node scripts/drill.mjs open  --target aws --n 3000
node scripts/drill.mjs fault --target aws --kind redis|db|freeze
node scripts/drill.mjs fault --target aws --kind deploy --version $(scripts/bad-version.sh bug <정상 커밋>)

# 4. 끄기(bootstrap은 남겨 둔다)
../scripts/plan-check.sh -destroy && terraform apply tfplan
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
> **AWS 배포 상태**: 이미지 저장소와 배포 권한(`bootstrap/`)은 AWS에 있고, main의 이미지가 자동으로 올라갑니다. 서비스는 요금 때문에 시험할 때만 켜고, 끝나면 지웁니다.

`scenarios/`의 기록은 1차 과제(EC2 구성) 때의 것이고, 재현 스크립트는 [과제 저장소](https://github.com/rlawlsy/seonchak-infra)에 있습니다.

### 오픈과 장애 시험
`scripts/drill.mjs`는 학생처럼 움직입니다. 페이지를 열어 두고 기다리다가 열리면 1초 안에 한꺼번에 누르고, 매진이면 대기를 신청하고, 응답이 끊기면 저장됐는지 확인한 뒤 다시 누릅니다. 끝나면 DB의 명단과 사용자가 들은 답을 한 명씩 맞춰 봅니다.

AWS에 올리기 전에 축소판(`tests/lab`: 앱 2개, 로드밸런서, DB 왕복 2ms 지연)에서 먼저 돌려 아래 문제를 찾아 고쳤습니다. 축소판에서 잰 값이라 AWS 결과와는 다를 수 있습니다.

| 시험 | 고치기 전 | 고친 뒤 | 원인과 조치 |
|---|---|---|---|
| 500명 오픈, 3초 안에 답 들음 | 76% (실패 49건) | **100%** (실패 0건) | 신청 하나가 행사 줄을 잠근 채 DB와 네 번 오감 → 한 문장으로 저장. 오픈 순간 모두가 DB에 자리를 물음 → 서버마다 한 번만 |
| 3,000명 오픈, 3초 안에 답 들음 | 59% (실패 2,211건) | **100%** (실패 0건) | 위 조치 뒤 병목은 앱 CPU(0.5 vCPU 2개면 62%) → 1 vCPU로 미리 늘림 |
| DB 20초 중단, 행사 보기 실패 | 914건 | **0건** | DB가 멈춘 동안 마지막 값을 보여 줌 |
| 신청 처리 중 DB 연결 끊김 | 앱 프로세스가 죽음 | 그 요청만 실패 | 아무도 듣지 않던 연결 오류를 처리 |
| Redis 20초 중단 | 실패 0건 | - | DB만으로 이어 감 |

```bash
docker compose -f tests/lab/compose.yml up -d --build --wait
node scripts/drill.mjs open --n 500
node scripts/drill.mjs fault --kind db
```

## 주의
- 실제 개인정보를 쓰지 않습니다(학번은 무작위 8자리).
- `*.tfvars`, `*.tfstate`, `.terraform/`은 커밋하지 않습니다. gitleaks로 커밋 이력 전체를 검사했습니다.
- 증빙의 AWS 계정 번호와 공인 IP 일부는 가렸습니다.

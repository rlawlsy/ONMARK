# 오픈소스와 외부 구성 요소

이 저장소의 코드(앱, Terraform, 정책, 스크립트)는 직접 작성했고 MIT 라이선스([`LICENSE`](LICENSE))로 공개합니다. 글꼴 Pretendard는 이 라이선스가 아니라 아래 표의 OFL-1.1을 따릅니다. 아래 구성 요소를 **수정 없이 의존성 또는 도구로** 사용했습니다. 2026-12-23 기준입니다.

## 앱 의존성 (배포물에 포함)
| 이름 | 버전 | 라이선스 | 출처 | 용도 |
|---|---|---|---|---|
| node-postgres (`pg`) | 8.13.1 | MIT | https://github.com/brianc/node-postgres | PostgreSQL 클라이언트 |
| node-redis (`redis`) | 4.7.0 | MIT | https://github.com/redis/node-redis | Redis 클라이언트 |
| React (`react`, `react-dom`) | 19.3.1 | MIT | https://github.com/facebook/react | 화면 |
| Pretendard (`pretendard`) | 1.3.9 | OFL-1.1 (전문은 `app/web/public/pretendard-LICENSE.txt`) | https://github.com/orioncactus/pretendard | 화면 글꼴 |
| Node.js, Alpine Linux (`node:24.24.0-alpine`) | 24.24.0 | MIT 외 | https://hub.docker.com/_/node | 앱 이미지의 바탕 |
| Amazon RDS 루트 인증서 | ap-southeast-2 | AWS 공개 인증서 | https://truststore.pki.rds.amazonaws.com | DB 인증서 확인 |

`pg`, `redis`의 하위 의존성은 `app/package-lock.json`에 버전이 고정되어 있으며 모두 MIT 또는 ISC입니다.

## 인프라 코드 의존성
| 이름 | 버전 | 라이선스 | 출처 |
|---|---|---|---|
| Terraform CLI | 1.17.3 | BUSL-1.1 (사용만 함) | https://github.com/hashicorp/terraform |
| hashicorp/aws provider | ~> 6.0 (`.terraform.lock.hcl`에 고정) | MPL-2.0 | https://github.com/hashicorp/terraform-provider-aws |
| hashicorp/random provider | ~> 3.7 | MPL-2.0 | https://github.com/hashicorp/terraform-provider-random |

## 검사·시험 도구 (실행만 하고 배포물에 포함하지 않음)
| 이름 | 버전 | 라이선스 | 출처 |
|---|---|---|---|
| Vite, @vitejs/plugin-react | 8.4.4, 6.3.1 | MIT | https://github.com/vitejs/vite |
| TypeScript | 6.0.3 | Apache-2.0 | https://github.com/microsoft/TypeScript |
| Playwright (`playwright-core`) | 1.66.1 | Apache-2.0 | https://github.com/microsoft/playwright |
| Trivy | 0.77.0 | Apache-2.0 | https://github.com/aquasecurity/trivy |
| TFLint (+ aws ruleset 0.40.0) | 0.66.0 | MPL-2.0 | https://github.com/terraform-linters/tflint |
| Conftest / OPA | 0.71.1 | Apache-2.0 | https://github.com/open-policy-agent/conftest |
| Gitleaks | 8.30.1 | MIT | https://github.com/gitleaks/gitleaks |
| Grafana k6 | 2.4.0 | AGPL-3.0 | https://github.com/grafana/k6 |
| GitHub Actions: checkout, setup-node, upload-artifact, download-artifact, configure-aws-credentials | v7.0.1, v7.2.0, v7.0.2, v8.0.2, v6.3.3(커밋으로 고정) | MIT | https://github.com/actions , https://github.com/aws-actions |
| GitHub Actions: setup-terraform | v4.0.1(커밋으로 고정) | MPL-2.0 | https://github.com/hashicorp/setup-terraform |
| jmespath(배포 스크립트 시험에만) | 1.1.0 | MIT | https://github.com/jmespath/jmespath.py |
| HAProxy, Toxiproxy(축소판 `tests/lab`에만) | 3.2.4, 2.12.0 | GPL-2.0, MIT | https://github.com/haproxy/haproxy , https://github.com/Shopify/toxiproxy |
| AWS CLI, Session Manager plugin(장애 시험에만) | 2.44.5, 1.2.936.0 | Apache-2.0 | https://github.com/aws/aws-cli , https://github.com/aws/session-manager-plugin |
| Mermaid (1차 리포트 PDF의 도식. 지금 README 도식은 GitHub이 그림) | 11 | MIT | https://github.com/mermaid-js/mermaid |

**AGPL-3.0(k6) 확인**: k6는 공식 Docker 이미지를 그대로 실행해 부하만 만들었고, 수정하거나 재배포하거나 네트워크 서비스로 제공하지 않았으므로 소스 공개 의무가 생기지 않습니다. 시험 스크립트(`tests/*.js`)는 직접 작성했습니다.

## 관리형 서비스(AWS)
Amazon ECS(Fargate), ECR, CloudFront, Amazon RDS for PostgreSQL 16, Amazon ElastiCache for Redis 7.1, ALB, Secrets Manager, CloudWatch를 AWS 이용 약관에 따라 사용했습니다.

## 데이터
실제 개인정보를 쓰지 않았습니다. 학번은 시험 중 무작위로 만든 8자리 숫자이고, 행사 이름은 예시입니다. 서비스 이름 "온마크(Onmark)"는 2026-12-19에 간단히 검색해 같은 이름의 서비스를 찾지 못했습니다(상표 조사는 하지 않음).

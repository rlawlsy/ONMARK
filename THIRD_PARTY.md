# 오픈소스와 외부 구성 요소

이 저장소의 코드(앱, Terraform, 정책, 스크립트)는 직접 작성했고 MIT 라이선스([`LICENSE`](LICENSE))로 공개합니다. 글꼴 Pretendard는 이 라이선스가 아니라 아래 표의 OFL-1.1을 따릅니다. 아래 구성 요소를 **수정 없이 의존성 또는 도구로** 사용했습니다. 2026-12-27 기준입니다.

## 앱 의존성 (배포물에 포함)
| 이름 | 버전 | 라이선스 | 출처 | 용도 |
|---|---|---|---|---|
| Spring Boot, Spring Framework, Spring Data | 4.2.1, 7.1.1, 4.2.1 | Apache-2.0 | https://github.com/spring-projects | 신청 서버의 바탕 |
| Apache Tomcat (내장) | 11.0.30 | Apache-2.0 | https://github.com/apache/tomcat | 웹 서버 |
| Hibernate ORM, Hibernate Validator | 7.4.18, 9.1.6 | Apache-2.0 | https://github.com/hibernate | JPA, 입력 검사 |
| HikariCP | 7.1.0 | Apache-2.0 | https://github.com/brettwooldridge/HikariCP | DB 연결 풀 |
| PostgreSQL JDBC Driver | 42.7.15 | BSD-2-Clause | https://github.com/pgjdbc/pgjdbc | PostgreSQL 클라이언트 |
| Lettuce | 7.8.0 | MIT | https://github.com/redis/lettuce | Redis 클라이언트 |
| Flyway | 12.11.0 | Apache-2.0 | https://github.com/flyway/flyway | DB 표 만들기 |
| Jackson | 3.1.9 | Apache-2.0 | https://github.com/FasterXML/jackson | JSON |
| React (`react`, `react-dom`) | 19.3.1 | MIT | https://github.com/facebook/react | 화면 |
| Pretendard (`pretendard`) | 1.3.9 | OFL-1.1 (전문은 `app/web/public/pretendard-LICENSE.txt`) | https://github.com/orioncactus/pretendard | 화면 글꼴 |
| Eclipse Temurin JRE, Alpine Linux (`eclipse-temurin:21.0.13.1_2-jre-alpine`) | 21.0.13 | GPL-2.0(Classpath 예외) 외 | https://hub.docker.com/_/eclipse-temurin | 앱 이미지의 바탕 |
| Amazon RDS 루트 인증서 | ap-southeast-2 | AWS 공개 인증서 | https://truststore.pki.rds.amazonaws.com | DB 인증서 확인 |

하위 의존성의 버전은 Spring Boot 4.2.1이 정합니다. 배포물에 들어가는 jar의 라이선스를 모두 확인했고, 위 표에 없는 것은 Apache-2.0, MIT, MIT-0, BSD, EPL-2.0, EDL-1.0입니다. Logback은 EPL-2.0과 LGPL-2.1 중 EPL-2.0을 따릅니다.

## 인프라 코드 의존성
| 이름 | 버전 | 라이선스 | 출처 |
|---|---|---|---|
| Terraform CLI | 1.17.3 | BUSL-1.1 (사용만 함) | https://github.com/hashicorp/terraform |
| hashicorp/aws provider | ~> 6.0 (`.terraform.lock.hcl`에 고정) | MPL-2.0 | https://github.com/hashicorp/terraform-provider-aws |
| hashicorp/random provider | ~> 3.7 | MPL-2.0 | https://github.com/hashicorp/terraform-provider-random |

## 검사·시험 도구 (실행만 하고 배포물에 포함하지 않음)
| 이름 | 버전 | 라이선스 | 출처 |
|---|---|---|---|
| Gradle, JUnit | 9.9.4, 6.1.3 | Apache-2.0, EPL-2.0 | https://github.com/gradle/gradle , https://github.com/junit-team/junit-framework |
| Node.js (화면 빌드, `node:24.24.0-alpine`) | 24.24.0 | MIT 외 | https://hub.docker.com/_/node |
| node-postgres (`pg`), node-redis (`redis`) (화면 테스트에만) | 8.13.1, 4.7.0 | MIT | https://github.com/brianc/node-postgres , https://github.com/redis/node-redis |
| Vite, @vitejs/plugin-react | 8.4.4, 6.3.1 | MIT | https://github.com/vitejs/vite |
| TypeScript | 6.0.3 | Apache-2.0 | https://github.com/microsoft/TypeScript |
| Playwright (`playwright-core`) | 1.66.1 | Apache-2.0 | https://github.com/microsoft/playwright |
| Trivy | 0.77.0 | Apache-2.0 | https://github.com/aquasecurity/trivy |
| TFLint (+ aws ruleset 0.40.0) | 0.66.0 | MPL-2.0 | https://github.com/terraform-linters/tflint |
| Conftest / OPA | 0.71.1 | Apache-2.0 | https://github.com/open-policy-agent/conftest |
| Gitleaks | 8.30.1 | MIT | https://github.com/gitleaks/gitleaks |
| Grafana k6 | 2.4.0 | AGPL-3.0 | https://github.com/grafana/k6 |
| GitHub Actions: checkout, setup-node, setup-java, upload-artifact, download-artifact, configure-aws-credentials | v7.0.1, v7.2.0, v6.3.0, v7.0.2, v8.0.2, v6.3.3(커밋으로 고정) | MIT | https://github.com/actions , https://github.com/aws-actions |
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

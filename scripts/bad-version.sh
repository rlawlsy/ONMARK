#!/usr/bin/env bash
# 자동 되돌리기를 시험할 고장 난 버전을 만들어 이미지 저장소에 올리고, 배포할 때 쓸 번호를 알려 준다.
#   crash: 켜지자마자 죽는다                  → 헬스 체크를 통과하지 못해 되돌아가야 한다
#   bug:   켜지지만 신청 SQL에 오타가 있다     → 헬스 체크는 통과하고, 5xx 경보로 되돌아가야 한다
# 사용: scripts/bad-version.sh crash|bug <정상 버전 커밋> [--local]
set -euo pipefail
KIND=$1 GOOD=$2
export AWS_REGION=${AWS_REGION:-ap-southeast-2} AWS_PAGER=""
case $KIND in
  crash) BREAK='printf broken > onmark.jar' ;;
  # 글자 수가 같은 오타라 컴파일된 파일에서 바로 바꿔도 깨지지 않는다.
  bug) BREAK='jar xf onmark.jar $C && sed -i "s/INSERT INTO registrations/INSERT INTO registratoins/" $C && grep -q "INSERT INTO registratoins" $C && jar uf onmark.jar $C' ;;
  *) echo "crash 또는 bug" >&2; exit 2 ;;
esac
if [[ ${3:-} == --local ]]; then FROM=$GOOD; else
  REGISTRY="$(aws sts get-caller-identity --query Account --output text).dkr.ecr.$AWS_REGION.amazonaws.com"
  aws ecr get-login-password | docker login --username AWS --password-stdin "$REGISTRY" >/dev/null 2>&1
  FROM=$REGISTRY/onmark:$GOOD
fi
TAG=$(printf '%s-%s' "$KIND" "$GOOD" | sha1sum | cut -c1-40)
# 실행 이미지에는 jar를 고치는 도구가 없어, JDK 이미지에서 고친 뒤 바꿔 넣는다.
JDK=$(sed -n 's/^FROM \(eclipse-temurin.*jdk[^ ]*\) .*/\1/p' "$(dirname "$0")/../app/Dockerfile")
printf 'FROM %s AS good\nFROM %s AS broken\nWORKDIR /w\nCOPY --from=good /app/onmark.jar ./\nENV C=com/onmark/registration/RegistrationRepository.class\nRUN %s\nFROM good\nCOPY --from=broken /w/onmark.jar ./\nENV APP_VERSION=%s\n' \
  "$FROM" "$JDK" "$BREAK" "$TAG" |
  docker build -q --provenance=false -t "onmark:$KIND" - >/dev/null
if [[ ${3:-} != --local ]]; then
  if ! aws ecr describe-images --repository-name onmark --image-ids "imageTag=$TAG" >/dev/null 2>&1; then
    docker tag "onmark:$KIND" "$REGISTRY/onmark:$TAG" && docker push -q "$REGISTRY/onmark:$TAG" >/dev/null
  fi
fi
echo "$TAG"

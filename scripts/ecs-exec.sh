#!/usr/bin/env bash
# 실행 중인 컨테이너 안에서 명령 하나를 실행한다(장애 시험용, terraform에서 chaos_exec = true일 때만 된다).
# 사용: scripts/ecs-exec.sh <태스크 번호> '<명령>'
# 필요한 AWS 플러그인을 PC에 설치하지 않도록 도구 컨테이너에 담아 쓴다.
set -euo pipefail
TASK=$1 CMD=$2
docker build -q -t onmark-ecs-exec - >/dev/null <<'DOCKER'
FROM amazon/aws-cli:2.44.5
RUN yum install -y -q https://s3.amazonaws.com/session-manager-downloads/plugin/1.2.936.0/linux_64bit/session-manager-plugin.rpm util-linux
ENTRYPOINT ["/bin/bash", "-c"]
DOCKER
HOME_DIR=$(cd ~ && { pwd -W 2>/dev/null || pwd; })
# script는 터미널이 없는 곳에서도 플러그인이 돌게 가짜 터미널을 만들어 준다.
MSYS_NO_PATHCONV=1 docker run --rm -v "$HOME_DIR/.aws:/root/.aws:ro" -e TASK="$TASK" -e CMD="sh -c '$CMD'" \
  -e AWS_REGION="${AWS_REGION:-ap-southeast-2}" onmark-ecs-exec \
  'script -qec "aws ecs execute-command --cluster onmark --task \"\$TASK\" --container app --interactive --command \"\$CMD\"" /dev/null'

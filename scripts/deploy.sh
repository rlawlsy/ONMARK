#!/usr/bin/env bash
# 이미지 저장소에 있는 버전 하나를 서비스에 올린다. 되돌리기도 똑같이 예전 커밋 번호를 주면 된다.
# 사용: scripts/deploy.sh <커밋 번호 40자>
# 설정(환경변수, 비밀값)은 Terraform이 마지막으로 정한 것을 쓰고 이미지만 바꾼다.
set -euo pipefail
export AWS_REGION=${AWS_REGION:-ap-southeast-2} AWS_PAGER=""
NAME=${PROJECT:-onmark}          # 이미지 저장소, 클러스터, 서비스, 태스크 정의가 모두 같은 이름이다
POLL=${POLL_SEC:-10}             # 확인 간격(초)
LIMIT=${TIMEOUT_SEC:-1500}       # 이 시간 안에 끝나지 않으면 실패로 본다
SHA=${1:-}
[[ $SHA =~ ^[0-9a-f]{40}$ ]] || { echo "커밋 번호 40자가 필요합니다: scripts/deploy.sh <커밋>" >&2; exit 2; }

service() { aws ecs describe-services --cluster "$NAME" --services "$NAME" --output text --query "$1"; }

# 1. 이미지가 있는지
REPO=$(aws ecr describe-images --repository-name "$NAME" --image-ids "imageTag=$SHA" \
  --query 'imageDetails[0].registryId' --output text) || { echo "이미지 저장소에 ${SHA:0:7} 버전이 없습니다." >&2; exit 1; }
IMAGE="$REPO.dkr.ecr.$AWS_REGION.amazonaws.com/$NAME:$SHA"

# 2. 서비스가 켜져 있는지. 꺼 둔 동안에는 이미지만 올려 두면 된다.
if ! STATUS=$(service 'services[0].status' 2>&1); then
  [[ $STATUS == *ClusterNotFoundException* ]] || { echo "$STATUS" >&2; exit 1; }
  STATUS=None
fi
if [[ $STATUS != ACTIVE ]]; then
  echo "서비스가 꺼져 있어 이미지만 올려 두었습니다(${SHA:0:7})."
  exit 0
fi

# 3. 최신 설정에서 이미지만 바꿔 새 revision으로 등록한다.
TASKDEF=$(aws ecs describe-task-definition --task-definition "$NAME" --query taskDefinition --output json |
  IMAGE=$IMAGE node -e '
    const t = JSON.parse(require("fs").readFileSync(0, "utf8"));
    const keep = ["family", "taskRoleArn", "executionRoleArn", "networkMode", "containerDefinitions", "volumes",
      "placementConstraints", "requiresCompatibilities", "cpu", "memory", "runtimePlatform", "ephemeralStorage"];
    const out = Object.fromEntries(keep.filter((k) => t[k] !== undefined).map((k) => [k, t[k]]));
    const app = out.containerDefinitions.find((c) => c.name === "app");
    if (!app) throw new Error("app 컨테이너가 없습니다");
    app.image = process.env.IMAGE;
    process.stdout.write(JSON.stringify(out));')
ARN=$(aws ecs register-task-definition --cli-input-json "$TASKDEF" --query taskDefinition.taskDefinitionArn --output text)

# 4. 새 버전으로 바꾸고 끝날 때까지 본다. 실패하면 ECS가 마지막으로 성공한 버전으로 되돌린다(terraform/ecs.tf).
ID=$(aws ecs update-service --cluster "$NAME" --service "$NAME" --task-definition "$ARN" \
  --query "service.deployments[?status=='PRIMARY']|[0].id" --output text)
echo "배포 시작: ${SHA:0:7} (${ARN##*/})"
START=$SECONDS
while :; do
  if ((SECONDS - START > LIMIT)); then echo "시간 안에 끝나지 않았습니다." >&2; break; fi
  # 조회가 한 번 실패했다고 배포가 실패한 것은 아니므로 다음 차례에 다시 본다.
  LINE=$(service "services[0].deployments[?id=='$ID']|[0].[rolloutState,runningCount,desiredCount]") || { sleep "$POLL"; continue; }
  read -r STATE RUNNING WANT <<<"$LINE" || true
  printf '%4d초  %s  새 컨테이너 %s/%s\n' $((SECONDS - START)) "$STATE" "${RUNNING:--}" "${WANT:--}"
  case $STATE in
    COMPLETED) echo "배포 완료: ${SHA:0:7}"; exit 0 ;;
    FAILED | None) break ;; # None: 되돌리기가 끝나 목록에서 사라졌다
  esac
  sleep "$POLL"
done

echo "배포 실패: ${SHA:0:7}. 최근 기록:" >&2
aws ecs describe-services --cluster "$NAME" --services "$NAME" --query 'services[0].events[:8].message' --output text | tr '\t' '\n' >&2
NOW=$(service "services[0].deployments[?status=='PRIMARY']|[0].taskDefinition")
NOW=$(aws ecs describe-task-definition --task-definition "$NOW" --query 'taskDefinition.containerDefinitions[0].image' --output text)
NOW=${NOW##*:}
echo "지금 서비스가 쓰는 버전: ${NOW:0:7}" >&2
exit 1

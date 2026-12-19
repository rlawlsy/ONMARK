#!/usr/bin/env bash
# 사람이 plan을 확인하기 전 자동 검사: plan → JSON → Conftest 정책.
# 사용: scripts/plan-check.sh [-destroy] [-var ...]
set -euo pipefail
cd "$(dirname "$0")/../terraform"
# 처음 켤 때 쓸 이미지. 따로 정하지 않으면 main의 최신 커밋(자동 배포가 올려 둔 것)을 쓴다.
export TF_VAR_image_tag=${TF_VAR_image_tag:-$(git rev-parse origin/main)}
terraform plan -input=false -out=tfplan "$@"
terraform show -json tfplan > plan.json
MSYS_NO_PATHCONV=1 docker run --rm -v "$(pwd -W 2>/dev/null || pwd):/w" -w /w openpolicyagent/conftest:v0.71.1 test plan.json -p policy --all-namespaces
echo "정책 통과. 사람이 plan을 확인한 뒤: terraform apply tfplan"

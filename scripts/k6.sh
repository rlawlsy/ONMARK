#!/usr/bin/env bash
# Docker로 k6 실행. 사용: scripts/k6.sh <스크립트> <출력이름> [k6 추가 인자...]
set -euo pipefail
cd "$(dirname "$0")/.."
ROOT=$(pwd -W 2>/dev/null || pwd)
S=$1; OUT=$2; shift 2
mkdir -p tmp/k6
MSYS_NO_PATHCONV=1 docker run --rm -v "$ROOT:/w" -w /w grafana/k6:2.4.0 run \
  --summary-export "/w/tmp/k6/$OUT-summary.json" "$@" "$S"

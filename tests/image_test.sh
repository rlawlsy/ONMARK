#!/usr/bin/env bash
# 배포할 이미지를 배포 환경처럼(0.5 CPU, 메모리 1GB, 읽기 전용, 권한 없음) 켜서 화면·신청·종료를 확인한다.
# 사용: tests/image_test.sh <이미지>
set -euo pipefail
IMAGE=$1 LIMIT=${LIMIT:-60} NET=onmark-image-test
cleanup() { docker rm -f "$NET-app" "$NET-pg" "$NET-redis" >/dev/null 2>&1 || true; docker network rm "$NET" >/dev/null 2>&1 || true; }
fail() { echo "실패: $1" >&2; docker logs --tail 5 "$NET-app" >&2 || true; exit 1; }
trap cleanup EXIT
cleanup
docker network create "$NET" >/dev/null
docker run -d --name "$NET-pg" --network "$NET" -e POSTGRES_PASSWORD=test postgres:16.16-alpine >/dev/null
docker run -d --name "$NET-redis" --network "$NET" redis:7.4.12-alpine >/dev/null
timeout 60 bash -c "until docker exec $NET-pg pg_isready -q -h 127.0.0.1; do sleep 0.5; done"

START=$SECONDS
docker run -d --name "$NET-app" --network "$NET" -p 127.0.0.1::8080 \
  --cpus 0.5 -m 1g --read-only --cap-drop ALL --init \
  -e DB_HOST="$NET-pg" -e DB_USER=postgres -e DB_NAME=postgres -e DB_PASSWORD=test -e DB_SSL=false \
  -e REDIS_URL="redis://$NET-redis:6379" -e ADMIN_TOKEN=image-test -e PIN_SECRET=only-for-image-test "$IMAGE" >/dev/null
sleep 1
BASE=http://$(docker port "$NET-app" 8080 2>/dev/null) || fail "켜지자마자 꺼짐"
until curl -sf -m 2 "$BASE/healthz" >/dev/null; do
  [[ $(docker inspect -f '{{.State.Running}}' "$NET-app") == true ]] || fail "켜지다가 꺼짐"
  ((SECONDS - START < LIMIT)) || fail "${LIMIT}초 안에 켜지지 않음"
  sleep 0.5
done
echo "켜지는 데 $((SECONDS - START))초 (기준 ${LIMIT}초, ECS 유예 90초)"

curl -sf "$BASE/readyz" | grep -q '"db":"ok"' || fail "DB에 붙지 못함"
curl -sf "$BASE/" | grep -q '<div id="root"' || fail "화면이 비어 있음"
JSON='content-type: application/json'
ID=$(curl -sf -X POST "$BASE/api/admin/events" -H "$JSON" -H 'x-admin-token: image-test' \
  -d '{"title":"test","capacity":1,"opensAt":"2026-01-01T00:00:00Z"}' | sed 's/.*"id":\([0-9]*\).*/\1/') || fail "행사를 만들지 못함"
register() { curl -s -X POST "$BASE/api/events/$ID/register" -H "$JSON" -d "{\"studentId\":\"$1\",\"pin\":\"1234\"}"; }
[[ $(register 20000001) == *'"OK"'* ]] || fail "신청이 되지 않음"
[[ $(register 20000002) == *'"SOLD_OUT"'* ]] || fail "정원 1명인데 두 번째 신청이 거절되지 않음"
echo "화면, 행사 만들기, 신청, 매진 확인"

START=$SECONDS
docker stop -t 30 "$NET-app" >/dev/null
CODE=$(docker inspect -f '{{.State.ExitCode}}' "$NET-app")
[[ $CODE == 143 || $CODE == 0 ]] || fail "종료 신호에 정상으로 끝나지 않음(코드 $CODE)"
echo "종료 신호를 받고 $((SECONDS - START))초 만에 끝남"

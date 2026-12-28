#!/usr/bin/env bash
# Starts docker-compose.split.yml on images already built locally as
# ghcr.io/rbrasier/wayfinder:<tag> and :<tag>-ui, and checks what the split promises.
#
#   scripts/smoke-split-deployment.sh <tag>
set -euo pipefail

cd "$(dirname "${BASH_SOURCE[0]}")/.."
TAG="${1:?pass the image tag}"
IMAGE="ghcr.io/rbrasier/wayfinder"
UI="http://localhost:${WEB_PORT:-3000}"

export WAYFINDER_VERSION="$TAG"
export POSTGRES_PASSWORD="${POSTGRES_PASSWORD:-smoke}"
export BETTER_AUTH_URL="${BETTER_AUTH_URL:-$UI}"
export BETTER_AUTH_SECRET="${BETTER_AUTH_SECRET:-smoke-test-secret-of-32-characters}"
export SETTINGS_ENCRYPTION_KEY="${SETTINGS_ENCRYPTION_KEY:-$(printf '0%.0s' {1..64})}"
export SCHEDULER_TICK_SECRET="${SCHEDULER_TICK_SECRET:-smoke-scheduler-tick-secret}"
export UI_BACKEND_SECRET="${UI_BACKEND_SECRET:-smoke-ui-backend-secret-of-32-characters}"

compose() { docker compose -p wayfinder-smoke -f docker-compose.split.yml "$@"; }

fail() {
  echo "FAIL: $1" >&2
  compose logs --tail 40 ui backend >&2 || true
  exit 1
}

pass() { echo "ok: $1"; }

wait_for_page() {
  local text="$1"
  for _ in $(seq 60); do
    curl -s "$UI/login" | grep -q "$text" && return
    sleep 2
  done
  fail "the UI never showed '$text'"
}

cleanup() {
  compose down -v --remove-orphans > /dev/null 2>&1 || true
  docker image rm "$IMAGE:$TAG-mismatched" > /dev/null 2>&1 || true
}
trap cleanup EXIT

# Nothing of the backend is in the UI image, so breaking into it yields none.
FOUND=$(docker run --rm --entrypoint sh "$IMAGE:$TAG-ui" -c '
  ls -d /app/apps/api /app/packages/adapters 2>/dev/null
  find /app -type d \( -name postgres -o -name "drizzle-orm*" -o -name "better-auth*" -o -name "@ai-sdk*" -o -name minio \)
' || true)
[ -z "$FOUND" ] || fail "the UI image contains: $FOUND"
pass "the UI image holds nothing of the backend"

REFUSAL=$(docker run --rm -e BACKEND_URL=http://backend:3001 -e UI_BACKEND_SECRET -e DATABASE_URL=postgresql://x "$IMAGE:$TAG-ui" 2>&1) \
  && fail "the UI started while holding DATABASE_URL"
grep -q DATABASE_URL <<< "$REFUSAL" || fail "the refusal does not name the variable: $REFUSAL"
pass "the UI refuses to start with a backend credential"

compose up -d
wait_for_page "Sign in"
pass "a page rendered from the backend's data"

[ "$(curl -s -o /dev/null -w '%{http_code}' "$UI/api/auth/get-session")" = 200 ] || fail "/api was not forwarded"
[ "$(curl -s -o /dev/null -w '%{http_code}' -X POST "$UI/api/internal/scheduler/tick")" = 404 ] || fail "an internal address is public"
pass "/api is forwarded, internal addresses are not"

PUBLISHED=$(compose ps --format '{{.Service}} {{range .Publishers}}{{if .PublishedPort}}{{.PublishedPort}}{{end}}{{end}}' | awk 'NF > 1 { print $1 }')
[ "$PUBLISHED" = ui ] || fail "published services: $PUBLISHED"
compose exec -T ui node -e '
  require("node:net").connect(5432, "postgres")
    .on("connect", () => process.exit(1)).on("error", () => process.exit(0));
  setTimeout(() => process.exit(0), 3000);
' || fail "the UI can reach the database"
UNSIGNED=$(compose exec -T ui node -e '
  fetch("http://backend:3001/api/trpc/settings.getBranding").then((response) => console.log(response.status));
')
[ "$UNSIGNED" = 401 ] || fail "the backend answered an unsigned request with $UNSIGNED"
pass "only the UI is published, and it cannot reach the database"

compose stop backend
wait_for_page "Backend unavailable"
[ "$(curl -s -o /dev/null -w '%{http_code}' "$UI/healthz")" = 200 ] || fail "the UI's health depends on the backend"
[ "$(docker inspect -f '{{.State.ExitCode}}' "$(compose ps -aq backend)")" = 0 ] || fail "the backend did not stop when asked"
pass "with the backend stopped, pages say so and the UI stays healthy"

# A backend from another release: the same image, speaking a different contract.
docker build -q -t "$IMAGE:$TAG-mismatched" - > /dev/null << DOCKERFILE
FROM $IMAGE:$TAG
RUN grep -rlE "API_CONTRACT = [0-9]+;" /app/apps/api/dist --include=*.js | xargs sed -i -E "s/API_CONTRACT = [0-9]+;/API_CONTRACT = 999999;/"
DOCKERFILE
OVERRIDE=$(mktemp)
printf 'services:\n  backend:\n    image: %s\n' "$IMAGE:$TAG-mismatched" > "$OVERRIDE"
docker compose -p wayfinder-smoke -f docker-compose.split.yml -f "$OVERRIDE" up -d backend
wait_for_page "Versions don"
rm -f "$OVERRIDE"
pass "a mismatched pair says so instead of working wrongly"

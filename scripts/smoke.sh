#!/usr/bin/env bash
# Smoke test against a deployed (or mock) API: bootstrap, then post two logs.
#
#   API_URL=https://script.google.com/macros/s/.../exec API_TOKEN=... scripts/smoke.sh
#   API_URL=http://localhost:8787/exec API_TOKEN=dev-token scripts/smoke.sh    # against `npm run mock`
#
# Writes two real sets (Dips, 0 kg × 1) to the Sheet, then deletes them again.
set -euo pipefail

: "${API_URL:?Set API_URL to the web app /exec URL}"
: "${API_TOKEN:?Set API_TOKEN to the token from setup()}"

# Accept a bare deployment id (AKfycb...) as well as the full URL.
case "$API_URL" in
  http*) ;;
  *) API_URL="https://script.google.com/macros/s/$API_URL/exec" ;;
esac

fail() { echo "FAIL: $*" >&2; exit 1; }
# -L follows Apps Script's 302 to googleusercontent.com (POST becomes GET there, which is what Apps Script expects).
get()  { curl -sSL --max-time 30 "$API_URL?action=$1&token=${2:-$API_TOKEN}"; }
post() { curl -sSL --max-time 30 -H 'Content-Type: text/plain;charset=utf-8' --data-binary "$1" "$API_URL"; }
uuid() { python -c 'import uuid; print(uuid.uuid4())' 2>/dev/null || cat /proc/sys/kernel/random/uuid; }

echo "1. bootstrap"
boot=$(get bootstrap)
echo "$boot" | grep -q '"ok":true' || fail "bootstrap: $boot"
echo "   ok ($(echo "$boot" | grep -o '"node_id"' | wc -l | tr -d ' ') buttons)"

now=$(date -u +%Y-%m-%dT%H:%M:%SZ)
id1=$(uuid); id2=$(uuid)

echo "2. log two sets"
r1=$(post "{\"action\":\"log\",\"token\":\"$API_TOKEN\",\"log_id\":\"$id1\",\"logged_at_utc\":\"$now\",\"exercise_id\":\"ex_dips\",\"weight_kg\":0,\"reps\":1}")
echo "$r1" | grep -q '"ok":true' || fail "log 1: $r1"
r2=$(post "{\"action\":\"log\",\"token\":\"$API_TOKEN\",\"log_id\":\"$id2\",\"logged_at_utc\":\"$now\",\"exercise_id\":\"ex_dips\",\"weight_kg\":0,\"reps\":1}")
echo "$r2" | grep -q '"ok":true' || fail "log 2: $r2"
echo "   $r1"
echo "   $r2"

echo "3. duplicate is ignored"
r3=$(post "{\"action\":\"log\",\"token\":\"$API_TOKEN\",\"log_id\":\"$id1\",\"logged_at_utc\":\"$now\",\"exercise_id\":\"ex_dips\",\"weight_kg\":0,\"reps\":1}")
echo "$r3" | grep -q '"duplicate":true' || fail "duplicate: $r3"

echo "4. wrong token is refused"
r4=$(get ping "wrong-token")
echo "$r4" | grep -q '"unauthorized"' || fail "wrong token: $r4"

echo "5. clean up (soft-delete both smoke sets)"
post "{\"action\":\"deleteLog\",\"token\":\"$API_TOKEN\",\"log_id\":\"$id1\"}" | grep -q '"ok":true' || fail "delete 1"
post "{\"action\":\"deleteLog\",\"token\":\"$API_TOKEN\",\"log_id\":\"$id2\"}" | grep -q '"ok":true' || fail "delete 2"

echo "PASS"

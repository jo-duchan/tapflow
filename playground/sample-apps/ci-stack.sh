#!/usr/bin/env bash
# Start a relay and one platform's agent for check-flows.mjs, on a machine nobody is watching, and print the token.
# Everything lives in $1, so stopping is `kill $(cat <dir>/pids)` and nothing of an existing install is touched.
#
#   token=$(playground/sample-apps/ci-stack.sh <dir> ios|android "<device>" [port])
set -euo pipefail
DIR="$1"; PLATFORM="$2"; DEVICE="$3"; PORT="${4:-4100}"
CLI="$(cd "$(dirname "$0")/../.." && pwd)/packages/cli/bin/tapflow.js"
mkdir -p "$DIR/home"
export TAPFLOW_HOME="$DIR/home"
# It outranks TAPFLOW_HOME, and would open the database of the install it points at.
unset TAPFLOW_DATA_DIR
# No sound is checked here, and the audio helper asks for a permission nobody is there to grant.
export TAPFLOW_AUDIO=off
BASE="http://localhost:$PORT"
JSON='content-type: application/json'

# A relay that already answers here would take the login and the flows in place of the one started below: a stack left
# from an earlier build passes for this one. 7 is curl's "connection refused", so anything else means the port is held.
held=0; curl -s -o /dev/null --max-time 5 "$BASE" || held=$?
[[ "$held" == 7 ]] || { echo "port $PORT is in use; stop what holds it (an earlier stack: kill \$(cat $DIR/pids))" >&2; exit 1; }
: > "$DIR/pids"

# Without a token the caller has nothing to stop, so a failed start stops what it started and says why.
READY=
finish() {
  [[ -z "$READY" ]] || return 0
  for log in "$DIR/relay.log" "$DIR/agent-$PLATFORM.log"; do
    [[ -f "$log" ]] && { echo "--- $log"; tail -20 "$log"; } >&2
  done
  while read -r pid; do kill "$pid" 2>/dev/null || true; done < "$DIR/pids"
}
trap finish EXIT
rm -f "$DIR/relay.log" "$DIR/agent-$PLATFORM.log"

node "$CLI" relay start --port "$PORT" > "$DIR/relay.log" 2>&1 &
RELAY=$!; echo "$RELAY" >> "$DIR/pids"
for _ in $(seq 60); do curl -sf -o /dev/null "$BASE" && break; sleep 0.5; done
kill -0 "$RELAY" 2>/dev/null || { echo "the relay did not stay up" >&2; exit 1; }

# A new install has no account; one that ran before keeps it, and its password is in the same directory.
[[ -f "$DIR/password" ]] || (umask 077; openssl rand -hex 16 > "$DIR/password")
LOGIN="{\"email\":\"ci@example.com\",\"password\":\"$(cat "$DIR/password")\"}"
curl -s -o /dev/null -X POST "$BASE/api/v1/auth/init" -H "$JSON" -d "$LOGIN"
curl -sf -o /dev/null -c "$DIR/cookies" -X POST "$BASE/api/v1/auth/login" -H "$JSON" -d "$LOGIN"
TOKEN=$(curl -sf -b "$DIR/cookies" -X POST "$BASE/api/v1/tokens" -H "$JSON" \
  -d '{"name":"check-flows","scope":"view,builds:write"}' | node -pe 'JSON.parse(require("fs").readFileSync(0, "utf8")).token')

ARGS=(agent start --platform "$PLATFORM" --relay "ws://localhost:$PORT")
[[ "$PLATFORM" == ios ]] && ARGS+=(--device "$DEVICE")
node "$CLI" "${ARGS[@]}" > "$DIR/agent-$PLATFORM.log" 2>&1 &
AGENT=$!; echo "$AGENT" >> "$DIR/pids"
for _ in $(seq 120); do
  kill -0 "$AGENT" 2>/dev/null || { echo "the $PLATFORM agent did not stay up" >&2; exit 1; }
  node "$CLI" status --relay "ws://localhost:$PORT" 2>/dev/null | grep -qF "$DEVICE" && { READY=1; echo "$TOKEN"; exit 0; }
  sleep 1
done
echo "the $PLATFORM agent did not report $DEVICE" >&2
exit 1

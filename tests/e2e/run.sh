#!/bin/sh
# Builds Holo, serves it on port 4391 against this checkout's Convex deployment
# (.env.local), runs one end-to-end script, then stops the server.
#   sh tests/e2e/run.sh tests/e2e/payments.mjs        (SKIP_BUILD=1 reuses the last build)
# Something else on this Mac stops stray Next.js servers now and then, so the
# server restarts itself, and the scripts retry a page that fails to load.
cd "$(dirname "$0")/../.." || exit 1
mkdir -p .run
[ -n "$SKIP_BUILD" ] || NEXT_TELEMETRY_DISABLED=1 npx next build > .run/next-e2e-build.log 2>&1 < /dev/null || exit 1
(
  while :; do
    NEXT_TELEMETRY_DISABLED=1 node node_modules/next/dist/bin/next start --port 4391 >> .run/next-e2e.log 2>&1 < /dev/null &
    echo $! > .run/e2e-server.pid
    wait $!
    echo "server stopped; restarting" >> .run/next-e2e.log
    sleep 1
  done
) &
LOOP=$!
trap 'kill $LOOP 2>/dev/null; kill "$(cat .run/e2e-server.pid)" 2>/dev/null; true' EXIT
for i in $(seq 1 60); do
  curl -s -o /dev/null http://localhost:4391/account && break
  sleep 1
done
node "${1:-tests/e2e/payments.mjs}" < /dev/null

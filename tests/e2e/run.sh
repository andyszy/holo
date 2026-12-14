#!/bin/sh
# Builds and starts Next.js on port 4391 against this checkout's Convex
# deployment (.env.local), runs one end-to-end script, then stops the server.
#   sh tests/e2e/run.sh tests/e2e/payments.mjs
set -e
cd "$(dirname "$0")/../.."
mkdir -p .run
# A production server: `npx convex run` stops a running `next dev` on this Mac.
NEXT_TELEMETRY_DISABLED=1 npx next build > .run/next-e2e-build.log 2>&1 < /dev/null
NEXT_TELEMETRY_DISABLED=1 npx next start --port 4391 > .run/next-e2e.log 2>&1 < /dev/null &
SERVER=$!
trap 'kill $SERVER 2>/dev/null || true' EXIT
for i in $(seq 1 60); do
  curl -s -o /dev/null http://localhost:4391/account && break
  sleep 1
done
node "${1:-tests/e2e/payments.mjs}" < /dev/null

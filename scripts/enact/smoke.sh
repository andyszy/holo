#!/usr/bin/env bash
# Checks the live site after a deploy: the front page answers 200, and
# /commit.txt (written by prepare-build.sh) names the commit just deployed.
# It tries for about three minutes, since the production address can take a
# moment to move to the new deployment.
#   SITE_URL  the production address, such as https://holo.build
#   SHA       the commit that should be live
set -euo pipefail

: "${SITE_URL:?SITE_URL is not set}"
: "${SHA:?SHA is not set}"
[[ "$SHA" =~ ^[0-9a-f]{40}$ ]] || { echo "SHA is not a full commit." >&2; exit 1; }
[[ "$SITE_URL" =~ ^https://[a-z0-9.-]+$ ]] || { echo "SITE_URL must be https:// and a host name, with no path." >&2; exit 1; }

for try in $(seq 1 18); do
  page="$(curl -s -o /dev/null -w '%{http_code}' --max-time 20 "$SITE_URL/")" || page="no answer"
  served="$(curl -sS --max-time 20 -H 'Cache-Control: no-cache' "$SITE_URL/commit.txt?check=$try-$RANDOM" | head -c 64 | tr -cd '0-9a-f' || true)"
  if [[ "$page" == "200" && "$served" == "$SHA" ]]; then
    echo "The site answers 200 and serves $SHA."
    exit 0
  fi
  echo "Try $try: the front page gave $page; commit.txt gave ${served:-nothing}."
  sleep 10
done

echo "The site did not answer 200 with this commit." >&2
exit 1

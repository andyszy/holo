#!/usr/bin/env bash
# Takes a snapshot of production before a deploy: every table and every
# stored file, exported by Convex, then encrypted with age to the sovereign's
# public key. The plain export is deleted at once, whatever happens, and the
# encrypted file goes to store-snapshot.sh. Any failure stops the deploy.
#
# Run from the repository root after `pnpm install`, by enact.yml.
#   CONVEX_DEPLOY_KEY       production deploy key (never printed)
#   SNAPSHOT_AGE_RECIPIENT  the sovereign's age public key, age1...
#   SHA                     the commit being deployed
#
# Only the sovereign holds the age identity that can read a snapshot. To
# restore one on his own machine:
#   age -d -i ~/holo-snapshot.key -o snap.zip holo-<time>-<sha>.zip.age
#   npx convex import --prod --replace-all snap.zip
set -euo pipefail

: "${CONVEX_DEPLOY_KEY:?CONVEX_DEPLOY_KEY is not set}"
: "${SNAPSHOT_AGE_RECIPIENT:?SNAPSHOT_AGE_RECIPIENT is not set}"
: "${SHA:?SHA is not set}"
: "${RUNNER_TEMP:?RUNNER_TEMP is not set}"

if [[ ! "$SHA" =~ ^[0-9a-f]{40}$ ]]; then
  echo "SHA is not a full commit." >&2
  exit 1
fi
# An age X25519 public key: "age1" and 58 more lowercase bech32 characters.
if [[ ! "$SNAPSHOT_AGE_RECIPIENT" =~ ^age1[02-9ac-hj-np-z]{58}$ ]]; then
  echo "SNAPSHOT_AGE_RECIPIENT is not an age public key (age1...)." >&2
  exit 1
fi
command -v age >/dev/null || { echo "age is not installed." >&2; exit 1; }

work="$RUNNER_TEMP/snapshot"
rm -rf "$work"
mkdir -m 700 "$work"
plain="$work/export.zip"
# The plain export never outlives this script, even when a step fails.
trap 'rm -f "$plain"' EXIT

stamp="$(date -u +%Y%m%dT%H%M%SZ)"
sealed="$work/holo-$stamp-$SHA.zip.age"

echo "Exporting production with its stored files."
./node_modules/.bin/convex export --include-file-storage --path "$plain"
if [[ ! -s "$plain" ]]; then
  echo "The export is missing or empty." >&2
  exit 1
fi

echo "Encrypting the export to the sovereign's key."
age -r "$SNAPSHOT_AGE_RECIPIENT" -o "$sealed" "$plain"
rm -f "$plain"

if [[ ! -s "$sealed" ]] || [[ "$(head -c 21 "$sealed")" != "age-encryption.org/v1" ]]; then
  echo "The encrypted snapshot is missing or not an age file." >&2
  exit 1
fi
echo "Snapshot sealed: $(basename "$sealed"), $(wc -c < "$sealed" | tr -d ' ') bytes."

bash "$(dirname "$0")/store-snapshot.sh" "$sealed"

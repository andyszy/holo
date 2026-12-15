#!/usr/bin/env bash
# Stores one encrypted snapshot (an .age file) where the sovereign keeps them.
#   store-snapshot.sh <path to the .age file>
#
# THE CHOICE: where snapshots are kept is the sovereign's decision, and he
# has not made it yet. For now they are kept as an Actions artifact of the
# enact run for 14 days. Anyone who can read this public repository may be
# able to download the artifact, which is why only encrypted files reach
# this script. To keep them in a private store instead, set DESTINATION
# below to a new case and write its upload there; enact.yml then skips its
# artifact step on its own.
set -euo pipefail

DESTINATION="actions-artifact"

sealed="${1:?usage: store-snapshot.sh <file.age>}"
[[ -s "$sealed" && "$sealed" == *.age ]] || { echo "Not an encrypted snapshot: $sealed" >&2; exit 1; }
: "${GITHUB_OUTPUT:?GITHUB_OUTPUT is not set}"

case "$DESTINATION" in
  actions-artifact)
    # A shell script cannot upload an artifact itself, so it hands the file
    # to the next step in enact.yml (actions/upload-artifact, 14 days).
    # That step fails the deploy if the upload fails.
    {
      echo "artifact_path=$sealed"
      echo "artifact_name=$(basename "$sealed" .zip.age)"
    } >> "$GITHUB_OUTPUT"
    echo "The snapshot goes to an Actions artifact for 14 days."
    ;;
  *)
    echo "Unknown snapshot destination: $DESTINATION" >&2
    exit 1
    ;;
esac

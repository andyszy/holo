#!/usr/bin/env bash
# Unpacks the prebuilt site that enact.yml's build job made, and checks it
# before the deploy job uploads it with the Vercel token in hand.
#   unpack-site.sh <site.tgz> <empty destination directory>
#
# The build ran a merged bill's code, so this file is treated as data from
# a stranger: it must hold only .vercel/output/, nothing in it may be a
# device or a link that points outside it, and nothing from it is run.
set -euo pipefail

archive="${1:?usage: unpack-site.sh <site.tgz> <directory>}"
dest="${2:?usage: unpack-site.sh <site.tgz> <directory>}"
[[ -s "$archive" ]] || { echo "The site archive is missing or empty." >&2; exit 1; }

rm -rf "$dest"
mkdir -p "$dest"

# Every name in the archive must sit under .vercel/output/ and climb nowhere.
while IFS= read -r name; do
  case "$name" in
    .vercel/output | .vercel/output/ | .vercel/output/*) ;;
    *) echo "The site archive holds a path outside .vercel/output/." >&2; exit 1 ;;
  esac
  case "/$name/" in
    */../*) echo "The site archive holds a path with '..'." >&2; exit 1 ;;
  esac
done < <(tar -tzf "$archive")

tar -xzf "$archive" -C "$dest" --no-same-owner --no-same-permissions

out="$(cd "$dest/.vercel/output" && pwd -P)"
[[ -f "$out/config.json" ]] || { echo "The site has no .vercel/output/config.json." >&2; exit 1; }

# Only directories, regular files and links that stay inside the output.
bad="$(find "$dest" ! -type d ! -type f ! -type l -print -quit)"
[[ -z "$bad" ]] || { echo "The site holds something that is not a file, folder or link." >&2; exit 1; }
while IFS= read -r -d '' link; do
  target="$(readlink -f "$link" || true)"
  case "$target" in
    "$out" | "$out"/*) ;;
    *) echo "The site holds a link that points outside it: ${link#"$dest"/}" >&2; exit 1 ;;
  esac
done < <(find "$dest" -type l -print0)

echo "Site unpacked: $(find "$out" -type f | wc -l | tr -d ' ') files."

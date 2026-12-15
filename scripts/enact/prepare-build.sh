#!/usr/bin/env bash
# Gets the checkout ready for `vercel build` in enact.yml's build job, which
# holds no secrets. It takes the project settings and the public values the
# settings job passed on, adds this commit, and writes public/commit.txt so
# the smoke test can see which commit the site serves.
#   prepare-build.sh <directory holding project.json and public.env>
#   SHA  the commit being built
set -euo pipefail

settings="${1:?usage: prepare-build.sh <settings directory>}"
: "${SHA:?SHA is not set}"
[[ "$SHA" =~ ^[0-9a-f]{40}$ ]] || { echo "SHA is not a full commit." >&2; exit 1; }
[[ -s "$settings/project.json" ]] || { echo "project.json is missing." >&2; exit 1; }
[[ -f "$settings/public.env" ]] || { echo "public.env is missing." >&2; exit 1; }

# The settings job let through only NEXT_PUBLIC_ lines. Check that again
# here, since this file is all the build is told.
while IFS= read -r line || [[ -n "$line" ]]; do
  [[ "$line" =~ ^NEXT_PUBLIC_[A-Z0-9_]+= ]] || { echo "public.env holds a line that is not a NEXT_PUBLIC_ value." >&2; exit 1; }
done < "$settings/public.env"

mkdir -p .vercel
cp "$settings/project.json" .vercel/project.json
{
  cat "$settings/public.env"
  echo "NEXT_PUBLIC_COMMIT=\"$SHA\""
} > .vercel/.env.production.local

printf '%s\n' "$SHA" > public/commit.txt
echo "Ready to build $SHA with: $(cut -d= -f1 .vercel/.env.production.local | tr '\n' ' ')"

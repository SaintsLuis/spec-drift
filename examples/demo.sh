#!/usr/bin/env bash
# Reproduces the README demo: a tiny shop repo plus one "pull request" that drifts.
#   npm run build && bash examples/demo.sh
set -euo pipefail
here="$(cd "$(dirname "$0")" && pwd)"
cli="$here/../dist/src/cli.js"
repo="$(mktemp -d)"
cp -r "$here/shop/." "$repo"
cd "$repo"
git init -q -b main && git add -A && git -c user.name=demo -c user.email=demo@example.com commit -qm "shop"

# The "pull request":
sed -i 's/Orders over \$50 ship free/Orders over $75 ship free/' docs/rules.md   # spec reworded, code left at $50
sed -i 's/<= 30 \* DAY/<= 14 * DAY/' src/returns.ts                              # code changed, spec still says 30 days
printf '\n// BR-06: restocking fee on opened items\nexport const RESTOCKING_FEE = 0.15;\n' >> src/returns.ts  # rule that does not exist

node "$cli" --base main "$@" || true

#!/usr/bin/env bash
# The checks CI runs (.github/workflows/ci.yml, the `test` job): lint,
# formatting, type-check, then the tests with coverage; then web/'s lint,
# type-check, tests and build (its node_modules from scripts/setup-worktree.sh).
# No Discord connection or secrets needed.
# Prints one line per step; the full output of each goes to
# .logs/<step>.log, and a failing step also prints its last 30 lines.
#
# Usage: scripts/check.sh
set -euo pipefail

root="$(cd "$(dirname "$0")/.." && pwd)"
logs="$root/.logs"
mkdir -p "$logs"
cd "$root"
failed=0

# run <name> <command...>
run() {
  local name=$1
  shift
  local log="$logs/$name.log"
  if "$@" >"$log" 2>&1; then
    echo "pass  $name"
  else
    echo "FAIL  $name  (full log: .logs/$name.log)"
    tail -n 30 "$log"
    failed=1
  fi
}

run lint npm run lint
run format npm run format:check
run typecheck npm run typecheck
run test npm run test:coverage
run web-lint npm --prefix web run lint
run web-typecheck npm --prefix web run typecheck
run web-test npm --prefix web test
run web-build npm --prefix web run build

exit "$failed"

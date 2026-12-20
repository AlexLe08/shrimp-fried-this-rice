#!/usr/bin/env bash
# The branch's size as decision 0037 counts it: changed lines of
# production code (src/, web/src/, scripts and config), leaving out
# tests, Markdown, fixtures, snapshots and lockfiles. Counted from where
# the branch left the base, so main's later commits don't count, and
# including uncommitted and untracked files, so it gives the size while
# the work is under way, not only once it is committed.
#
# Prints each file's added and deleted lines, then the total. Past 600 it
# says the plan must give the reason (AGENTS.md, Workflow); it is a guide,
# not a check, so it exits 0 either way. Read-only: it leaves the index
# and the working tree as they are.
#
# Usage: scripts/pr-size.sh [base]   (default origin/main)
set -euo pipefail

base="${1:-origin/main}"
limit=600
root="$(cd "$(dirname "$0")/.." && pwd)"
cd "$root"

# 0037's exclusions: Markdown, lockfiles, fixtures, snapshots and tests.
# Without `glob`, a pathspec's `**/` needs at least one folder, so
# ':!**/package-lock.json' left the root's lockfile counted; with it, `**/`
# matches none too. '*.md' stays plain, as plain `*` already crosses
# folders and under `glob` it would match the root's alone.
pathspec=(
  .
  ':!*.md'
  ':(exclude,glob)**/package-lock.json'
  ':(exclude,glob)**/fixtures/**'
  ':(exclude,glob)**/__snapshots__/**'
  ':(exclude,glob)test/**'
  ':(exclude,glob)web/test/**'
  ':(exclude,glob)**/*.test.*'
)

merge_base="$(git merge-base "$base" HEAD)"

{
  # Against the working tree: committed, staged and unstaged changes alike.
  git diff --numstat "$merge_base" -- "${pathspec[@]}"
  # A new file not yet added is missing from the diff; every line of it is
  # an added one. `git add -N` would list it too, but changes the index.
  git ls-files --others --exclude-standard -z -- "${pathspec[@]}" |
    while IFS= read -r -d '' file; do
      # '' rather than '.', so a file of blank lines counts as text; an
      # empty one matches nothing, but is no binary.
      if [ ! -s "$file" ] || grep -Iq '' "$file" 2>/dev/null; then
        # awk, not wc -l, counts a last line with no newline after it.
        printf '%s\t0\t%s\n' "$(awk 'END { print NR }' "$file")" "$file"
      else
        printf -- '-\t-\t%s\n' "$file"
      fi
    done
} | awk -F '\t' -v limit="$limit" -v base="$base" '
  $1 == "-" { printf "  binary  %s (not counted)\n", $3; next }
  { added += $1; deleted += $2; printf "%6d %6d  %s\n", $1, $2, $3 }
  END {
    total = added + deleted
    printf "production code against %s: %d changed lines (%d added, %d deleted)\n", base, total, added, deleted
    if (total > limit)
      printf "over %d: the plan says why this behaviour cannot be thinner, and the reviewer marks it a deep-read candidate (decision 0037)\n", limit
  }
'

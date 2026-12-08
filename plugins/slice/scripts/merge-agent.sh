#!/bin/sh
# Merges the agent branch into the run branch checked out in a run worktree.
# usage: merge-agent.sh <run-worktree> <agent-branch>
# Exit: 0 clean merge, 3 conflict (conflicting paths on stdout, merge left in progress for the builder), 1 other error.

if [ $# -ne 2 ]; then
  sed -n '3p' "$0" >&2
  exit 1
fi
wt=$1 br=$2

if ! git -C "$wt" rev-parse -q --verify "$br^{commit}" >/dev/null 2>&1; then
  echo "merge-agent: no branch $br in $wt" >&2
  exit 1
fi
if err=$(git -C "$wt" merge --no-edit "$br" 2>&1); then
  exit 0
fi
conflicts=$(git -C "$wt" diff --name-only --diff-filter=U)
if [ -n "$conflicts" ]; then
  printf '%s\n' "$conflicts"
  exit 3
fi
printf 'merge-agent: %s\n' "$err" >&2
exit 1

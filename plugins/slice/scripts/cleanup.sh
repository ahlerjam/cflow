#!/bin/sh
# Removes what slice runs leave behind. usage: cleanup.sh [--dry-run] <repo>
# - run worktrees (branch slice/run-<id>) of plans whose state on the agent branch is done, unless they hold
#   uncommitted changes (git then refuses and cleanup says "could not remove")
# - local slice/run-* branches merged into the agent branch, last commit older than 7 days, not checked out, whose
#   plan is done or gone (a halted or partial plan restarts from its branch)
# - live refs slice/live-<id> on origin that ended more than 7 days ago (live.sh ended and drop)
# - logs (*.jsonl *.err *.log *.json *.txt) older than 14 days directly in the slice cache of the repo
# Prints one line per removal; --dry-run only lists ("would remove"). Never touches the person's checkout, the default
# or agent branch, unmerged branches or the worktree of a plan that is not done (a partial one can be restarted).

dry=
[ "$1" = --dry-run ] && { dry=1; shift; }
if [ $# -ne 1 ]; then
  sed -n '2,10p' "$0" >&2
  exit 2
fi
top=$(git -C "$1" rev-parse --show-toplevel) || exit 1
agent=$(sed -n 's/.*"agentBranch" *: *"\([^"]*\)".*/\1/p' "$top/.claude/slice.json" 2>/dev/null)
agent=${agent:-agent}
out=${XDG_CACHE_HOME:-$HOME/.cache}/slice/$(basename "$top")
live="$(dirname "$0")/live.sh"
week=$(($(date +%s) - 7 * 86400))

g() { git -C "$top" "$@"; }

# remove <what> <command...>
remove() {
  what=$1
  shift
  if [ -n "$dry" ]; then
    echo "would remove $what"
  elif "$@" >/dev/null 2>&1; then
    echo "removed $what"
  else
    echo "could not remove $what" >&2
  fi
}

# state <branch>: the state of the branch's plan on the agent branch, empty when there is no such plan.
state() {
  g show "refs/heads/$agent:.slice/plans/${1#refs/heads/slice/run-}/state.json" 2>/dev/null |
    sed -n 's/.*"state" *: *"\([a-z]*\)".*/\1/p'
}

# removable <branch>: the run branch of a plan that is done; its worktree goes.
removable() {
  case $1 in refs/heads/slice/run-*) [ "$(state "$1")" = done ] ;; *) return 1 ;; esac
}

# Every worktree but the first (the person's checkout) and the one cleanup runs for: "<path>\t<branch>".
worktrees=$(g worktree list --porcelain | awk -v top="$top" '/^worktree /{ p = substr($0, 10); n++ }
  /^branch /{ if (n > 1 && p != top) print p "\t" substr($0, 8) }')
printf '%s\n' "$worktrees" | while IFS='	' read -r path branch; do
  [ -n "$path" ] && removable "$branch" && remove "worktree $path" g worktree remove "$path"
done

# Branches still checked out once those worktrees are gone (also in a dry run): the checkout's and kept worktrees'.
main=$(g symbolic-ref -q --short HEAD)
kept() {
  printf '%s\n' "$worktrees" | awk -F '\t' -v b="refs/heads/$1" '$2 == b { f = 1 } END { exit !f }' &&
    ! removable "refs/heads/$1"
}
g for-each-ref --format='%(refname:lstrip=2) %(committerdate:unix)' 'refs/heads/slice/run-*' | while read -r b ct; do
  [ "$ct" -lt "$week" ] || continue
  [ "$b" = "$main" ] && continue
  kept "$b" && continue
  case $(state "refs/heads/$b") in done|'') ;; *) continue ;; esac
  g merge-base --is-ancestor "refs/heads/$b" "refs/heads/$agent" 2>/dev/null || continue
  remove "branch $b" g branch -D "$b"
done

sh "$live" ended "$top" 7 | while read -r id; do
  [ "$id" = offline ] && { echo "origin unreachable: live refs kept" >&2; break; }
  remove "lock slice/live-$id" sh "$live" drop "$top" "$id"
done

[ -d "$out" ] && find "$out" -maxdepth 1 -type f \( -name '*.jsonl' -o -name '*.err' -o -name '*.log' -o -name '*.json' \
  -o -name '*.txt' \) -mmin +20160 | sort | while IFS= read -r f; do
  remove "log $f" rm -f "$f"
done
exit 0

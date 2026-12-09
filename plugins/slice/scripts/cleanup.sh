#!/bin/sh
# Removes what slice runs leave behind. usage: cleanup.sh [--dry-run] <repo>
# - run worktrees (branch slice/run-<id>) of plans whose state on the agent branch is done, or partial without
#   uncommitted changes (a partial plan can be restarted)
# - local slice/run-* branches merged into the agent branch, last commit older than 7 days, not checked out
# - live refs slice/live-<id> on origin that ended more than 7 days ago (live.sh ended and drop)
# - logs (*.jsonl *.err *.log *.json *.txt) older than 14 days directly in the slice cache of the repo
# Prints one line per removal; --dry-run only lists ("would remove"). Never touches the person's checkout, the default
# or agent branch, unmerged branches, uncommitted work in a partial plan or the worktree of any other plan.

dry=
[ "$1" = --dry-run ] && { dry=1; shift; }
if [ $# -ne 1 ]; then
  sed -n '2,9p' "$0" >&2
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

# removable <path> <branch>: the run worktree of a done plan, or of a partial plan with nothing uncommitted.
removable() {
  case $2 in refs/heads/slice/run-*) ;; *) return 1 ;; esac
  case $(g show "refs/heads/$agent:.slice/plans/${2#refs/heads/slice/run-}/state.json" 2>/dev/null |
    sed -n 's/.*"state" *: *"\([a-z]*\)".*/\1/p') in
    done) return 0 ;;
    partial) [ -z "$(git -C "$1" status --porcelain 2>/dev/null)" ] ;;
    *) return 1 ;;
  esac
}

# Every worktree but the first (the person's checkout) and the one cleanup runs for: "<path>\t<branch>".
worktrees=$(g worktree list --porcelain | awk '/^worktree /{ p = substr($0, 10); n++ } /^branch /{ if (n > 1) print p "\t" substr($0, 8) }')
printf '%s\n' "$worktrees" | while IFS='	' read -r path branch; do
  [ -n "$path" ] && [ "$path" != "$top" ] && removable "$path" "$branch" &&
    remove "worktree $path" g worktree remove --force "$path"
done

# Branches still checked out once those worktrees are gone (also in a dry run): the checkout's and kept worktrees'.
main=$(g symbolic-ref -q --short HEAD)
kept() {
  path=$(printf '%s\n' "$worktrees" | awk -F '\t' -v b="refs/heads/$1" '$2 == b { print $1 }')
  [ -n "$path" ] && { [ "$path" = "$top" ] || ! removable "$path" "refs/heads/$1"; }
}
g for-each-ref --format='%(refname:short) %(committerdate:unix)' 'refs/heads/slice/run-*' | while read -r b ct; do
  [ "$ct" -lt "$week" ] || continue
  [ "$b" = "$main" ] && continue
  kept "$b" && continue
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

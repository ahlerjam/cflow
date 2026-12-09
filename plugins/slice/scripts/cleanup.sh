#!/bin/sh
# Removes what slice runs leave behind. usage: cleanup.sh [--dry-run] <repo>
# - run worktrees (branch slice/run-<id>) of plans whose state on the agent branch is done or partial
# - local slice/run-* branches merged into the agent branch, last commit older than 7 days, not checked out
# - live refs slice/live-<id> on origin that ended more than 7 days ago (deleted only while unchanged)
# - logs (*.jsonl *.err *.log *.json *.txt) older than 14 days directly in the slice cache of the repo
# Prints one line per removal; --dry-run only lists ("would remove"). Never touches the person's checkout, the default
# or agent branch, unmerged branches or the worktree of a plan that is not done or partial.

dry=
[ "$1" = --dry-run ] && { dry=1; shift; }
if [ $# -ne 1 ]; then
  sed -n '2,8p' "$0" >&2
  exit 2
fi
top=$(git -C "$1" rev-parse --show-toplevel) || exit 1
agent=$(sed -n 's/.*"agentBranch" *: *"\([^"]*\)".*/\1/p' "$top/.claude/slice.json" 2>/dev/null)
agent=${agent:-agent}
out=${XDG_CACHE_HOME:-$HOME/.cache}/slice/$(basename "$top")
now=$(date +%s)
week=$((now - 7 * 86400))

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

state() {
  g show "refs/heads/$agent:.slice/plans/$1/state.json" 2>/dev/null | sed -n 's/.*"state" *: *"\([a-z]*\)".*/\1/p'
}

# "<path>\t<branch>" per worktree; the first is the person's checkout. Branches of worktrees that stay are kept.
worktrees=$(g worktree list --porcelain | awk '/^worktree /{ if (p != "") print p "\t" b; p = substr($0, 10); b = "" }
  /^branch /{ b = substr($0, 8) } END { if (p != "") print p "\t" b }')
checked=" $(printf '%s\n' "$worktrees" | sed -n '1s|.*	refs/heads/||p') "
while IFS='	' read -r path branch; do
  [ -n "$path" ] || continue
  case $branch in refs/heads/slice/run-*)
    case $(state "${branch#refs/heads/slice/run-}") in done|partial)
      remove "worktree $path" g worktree remove --force "$path"
      continue ;;
    esac ;;
  esac
  checked="$checked ${branch#refs/heads/} "
done <<EOF
$(printf '%s\n' "$worktrees" | sed 1d)
EOF

g for-each-ref --format='%(refname:short) %(committerdate:unix)' 'refs/heads/slice/run-*' | while read -r b ct; do
  case $checked in *" $b "*) continue ;; esac
  [ "$ct" -lt "$week" ] || continue
  g merge-base --is-ancestor "refs/heads/$b" "refs/heads/$agent" 2>/dev/null || continue
  remove "branch $b" g branch -D "$b"
done

drop_lock() {
  g push -q --force-with-lease="refs/heads/slice/live-$1:$2" origin ":refs/heads/slice/live-$1" &&
    g update-ref -d "refs/slice/live/$1"
}
if g config --get remote.origin.url >/dev/null 2>&1; then
  g ls-remote origin 'refs/heads/slice/live-*' | while read -r sha ref; do
    id=${ref#refs/heads/slice/live-}
    case $(sh "$(dirname "$0")/live.sh" status "$top" "$id") in ended\ *) ;; *) continue ;; esac
    [ "$(g log -1 --format=%ct "$sha")" -lt "$week" ] || continue
    remove "lock slice/live-$id" drop_lock "$id" "$sha"
  done
fi

[ -d "$out" ] && find "$out" -maxdepth 1 -type f \( -name '*.jsonl' -o -name '*.err' -o -name '*.log' -o -name '*.json' \
  -o -name '*.txt' \) -mmin +20160 | sort | while IFS= read -r f; do
  remove "log $f" rm -f "$f"
done
exit 0

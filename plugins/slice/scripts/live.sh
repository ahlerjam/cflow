#!/bin/sh
# Live ref of a slice plan: the lock against double starts, with heartbeat. Only git, pgrep, ps and coreutils.
# usage: live.sh status <dir> <id>
#        live.sh claim <dir> <id> <owner> <note>   beat <dir> <id> <owner>
#        live.sh end <dir> <id> <owner> <state>    watch <dir> <id> <owner> <seconds> [push-run]
#        live.sh alive <dir> <id> <process>        kill <dir> <id> <process>
#        live.sh ended <dir> <days>                 drop <dir> <id>
# State is the branch slice/live-<id> on origin: a chain of empty-tree commits (claim, beat, end).
# Pushes are plain, never forced (drop deletes with a lease); a rejected push is the lock.
# A claim or beat older than SLICE_STALE_S seconds (default 900) is stale.
# Exit: 0 ok, 1 drop failed, 2 usage, 3 held by another owner (drop: not ended), 5 run lost.
# watch looks for a process whose command line holds SLICE_WATCH_PROC (default <owner>); alive prints alive or
# gone for <process>, kill ends it. Other live.sh calls and the caller's own shells never count.
# With SLICE_WATCH_LOG (the builder's stream-json file) watch also counts the stop hook's rejections ("Stop hook
# feedback") since the last new commit in <dir>; at SLICE_STOP_LIMIT (default 3), or at SLICE_STOP_MAX (default 8)
# rejections in the log at all (one builder call; commits do not reset it), it ends the builder, writes the reason to
# <log without -worker.jsonl>-loop and prints looping <n>. The count lives in <log>.stops across calls.
# ended lists the ids whose ref ended more than <days> days ago (one fetch); drop deletes an ended ref on origin,
# only while it is unchanged (exit 3 when it is not ended).
# Without an origin remote nothing is held: status prints none.

STALE=${SLICE_STALE_S:-900}
POLL=${SLICE_POLL_S:-20}
STOP_LIMIT=${SLICE_STOP_LIMIT:-3}
STOP_MAX=${SLICE_STOP_MAX:-8}
BEAT=${SLICE_BEAT_S:-120}
RETRY=${SLICE_LIVE_RETRY_S:-5}
GIT_TERMINAL_PROMPT=0
# a hanging origin must not hang the run
GIT_HTTP_LOW_SPEED_LIMIT=1000 GIT_HTTP_LOW_SPEED_TIME=30
GIT_AUTHOR_NAME=slice GIT_AUTHOR_EMAIL=slice@localhost
GIT_COMMITTER_NAME=slice GIT_COMMITTER_EMAIL=slice@localhost
export GIT_HTTP_LOW_SPEED_LIMIT GIT_HTTP_LOW_SPEED_TIME
export GIT_TERMINAL_PROMPT GIT_AUTHOR_NAME GIT_AUTHOR_EMAIL GIT_COMMITTER_NAME GIT_COMMITTER_EMAIL

if [ $# -lt 3 ]; then
  sed -n '2,20p' "$0" >&2
  exit 2
fi
cmd=$1 dir=$2 id=$3
shift 3
RB=refs/heads/slice/live-$id
LREF=refs/slice/live/$id

g() { git -C "$dir" "$@"; }
oneline() { printf '%s' "$1" | tr '\n\r' '  '; }
has_remote() { g config --get remote.origin.url >/dev/null 2>&1; }

# Sets TIP (empty when the ref does not exist). Returns 1 when origin cannot be reached.
read_tip() {
  TIP=
  if g fetch -q origin "+$RB:$LREF" >/dev/null 2>&1; then
    TIP=$(g rev-parse -q --verify "$LREF^{commit}")
    return 0
  fi
  g ls-remote --exit-code --heads origin "slice/live-$id" >/dev/null 2>&1
  if [ $? -eq 2 ]; then
    g update-ref -d "$LREF" >/dev/null 2>&1
    return 0
  fi
  return 1
}

# Judges TIP by its latest claim, beat or end commit; the msg and stop commits of older slice versions, whose runs
# may still hold a ref, are skipped. Sets S_KIND, S_OWNER, S_REST, S_LINE and S_AGE (seconds).
describe() {
  S_KIND=none S_OWNER= S_REST= S_LINE=none S_AGE=
  [ -n "$TIP" ] || return 0
  line=$(g log --format='%ct %s' "$TIP" | grep -m1 -E '^[0-9]+ (claim|beat|end)( |$)')
  [ -n "$line" ] || return 0
  ct=${line%% *} subj=${line#* }
  S_AGE=$(( $(date +%s) - ct ))
  kind=${subj%% *}
  case $subj in *' '*) S_REST=${subj#* } ;; esac
  case $kind in
    claim|beat)
      if [ "$kind" = claim ]; then S_OWNER=${S_REST%% *}; else S_OWNER=$S_REST; fi
      held_note=$(g log --format='%ct %s' "$TIP" | grep -m1 -E '^[0-9]+ claim ')
      held_note=${held_note#* claim }
      case $held_note in *' '*) held_note=${held_note#* } ;; *) held_note= ;; esac
      S_KIND=live
      [ "$S_AGE" -gt "$STALE" ] && S_KIND=stale
      S_LINE="$S_KIND $S_OWNER $S_AGE${held_note:+ $held_note}"
      ;;
    end) S_KIND=ended; S_OWNER=${S_REST%% *}; S_LINE="ended $S_REST" ;;
  esac
}

# put <parent> <subject>: commits and pushes. Returns 0 pushed, 1 rejected (TIP is
# re-read), 2 origin unreachable or the push failed for another reason.
put() {
  tree=$(g hash-object -w -t tree /dev/null) || return 2
  NEW=$(g -c commit.gpgsign=false commit-tree "$tree" ${1:+-p "$1"} -m "$2")
  [ -n "$NEW" ] || return 2
  parent=$1
  if g push -q origin "$NEW:$RB" >/dev/null 2>&1; then
    g update-ref "$LREF" "$NEW" >/dev/null 2>&1
    return 0
  fi
  read_tip || return 2
  [ "$TIP" = "$NEW" ] && return 0
  [ "$TIP" = "$parent" ] && return 2
  return 1
}

# After describe: 5 with "lost <owner>", else 0.
guard() {
  case $S_KIND in
    live|stale|ended)
      if [ "$S_OWNER" != "$owner" ]; then printf 'lost %s\n' "$S_OWNER"; return 5; fi ;;
  esac
  return 0
}

beat_once() {
  has_remote || return 0
  read_tip || { echo offline; return 0; }
  describe
  guard || return $?
  [ "$S_KIND" = ended ] && return 0
  put "$TIP" "beat $owner"
  case $? in
    0) return 0 ;;
    2) echo offline; return 0 ;;
  esac
  describe
  guard || return $?
  return 0
}

kill_pids() {
  pids=$(builder_pids)
  [ -n "$pids" ] || return 0
  kill $pids 2>/dev/null
  n=0
  while [ -n "$(builder_pids)" ] && [ $n -lt 15 ]; do sleep 1; n=$((n + 1)); done
  pids=$(builder_pids)
  [ -n "$pids" ] && kill -9 $pids 2>/dev/null
  return 0
}

set_anc() {
  anc=" "
  p=$$
  while [ -n "$p" ] && [ "$p" -gt 1 ] 2>/dev/null; do
    anc="$anc$p "
    p=$(ps -o ppid= -p "$p" 2>/dev/null | tr -d ' ')
  done
}

# Pids whose command line names the process, minus this script, its ancestors and its descendants.
builder_pids() {
  pat=${SLICE_WATCH_PROC:-$owner}
  [ -n "$pat" ] || return 0
  for c in $(pgrep -f "$pat" 2>/dev/null); do
    case $anc in *" $c "*) continue ;; esac
    case $(ps -o args= -p "$c" 2>/dev/null) in *live.sh*) continue ;; esac
    p=$c
    rel=0
    while [ -n "$p" ] && [ "$p" -gt 1 ] 2>/dev/null; do
      if [ "$p" = "$$" ]; then rel=1; break; fi
      p=$(ps -o ppid= -p "$p" 2>/dev/null | tr -d ' ')
    done
    [ $rel = 0 ] && echo "$c"
  done
}

# Rejections of the stop hook: STOP_LIMIT in a row since the last new commit in <dir>, or STOP_MAX in the log at
# all (the log holds one builder call; a resume rewrites it). Prints looping <n> and returns 1 at either.
# <log>.stops holds "<HEAD> <count at that HEAD>"; a new HEAD or a shorter log resets it.
loop_check() {
  log=$SLICE_WATCH_LOG
  [ -n "$log" ] && [ -f "$log" ] || return 0
  head=$(g rev-parse -q --verify HEAD) || return 0
  n=$(grep -c '"text":"Stop hook feedback:' "$log")
  if [ "$n" -ge "$STOP_MAX" ]; then
    loop_stop "$n" "$n times in this builder call"
    return 1
  fi
  base_head= base_n=
  [ -f "$log.stops" ] && read -r base_head base_n < "$log.stops"
  case $base_n in ''|*[!0-9]*) base_head= ;; esac
  if [ "$base_head" != "$head" ] || [ "$n" -lt "$base_n" ]; then
    printf '%s %s\n' "$head" "$n" > "$log.stops"
    return 0
  fi
  [ $((n - base_n)) -ge "$STOP_LIMIT" ] || return 0
  loop_stop "$((n - base_n))" "$((n - base_n)) times without a new commit"
  return 1
}

# loop_stop <n> <how>: writes the loop mark with the hook's last reason and prints looping <n>.
loop_stop() {
  # The hook's last reason, after the repeated goal text: up to 300 characters, as one line.
  why=$(grep '"text":"Stop hook feedback:' "$log" | tail -1 | sed -e 's/.*"text":"Stop hook feedback:.*\]: *//' \
    -e 's/"}\].*//' -e 's/\\n/ /g' -e 's/\\"/"/g' | cut -c1-300)
  printf 'stop hook rejected the end %s: %s\n' "$2" "$why" > "${log%-worker.jsonl}-loop"
  printf 'looping %s\n' "$1"
}

case $cmd in
  status)
    has_remote || { echo none; exit 0; }
    read_tip || { echo offline; exit 0; }
    describe
    printf '%s\n' "$S_LINE"
    ;;

  claim)
    owner=$1 note=$(oneline "$2")
    if [ -z "$owner" ] || [ -z "$note" ]; then
      echo "usage: live.sh claim <dir> <id> <owner> <note>" >&2
      exit 2
    fi
    has_remote || { echo claimed; exit 0; }
    tries=0
    while :; do
      if read_tip; then
        describe
        case $S_KIND in
          none) how=claimed; put "$TIP" "claim $owner $note" ;;
          live)
            [ "$S_OWNER" = "$owner" ] || { printf '%s\n' "$S_LINE"; exit 3; }
            how=claimed; put "$TIP" "beat $owner" ;;
          *) how="took over $S_LINE"; put "$TIP" "claim $owner $note" ;;
        esac
        case $? in
          0) printf '%s\n' "$how"; exit 0 ;;
          1) continue ;;
        esac
      fi
      tries=$((tries + 1))
      [ $tries -ge 3 ] && { echo "claimed offline"; exit 0; }
      sleep "$RETRY"
    done
    ;;

  beat)
    owner=$1
    beat_once
    exit $?
    ;;

  end)
    owner=$1 state=$2
    has_remote || exit 0
    i=0
    while [ $i -lt 3 ]; do
      if read_tip; then
        put "$TIP" "end $owner $state"
        [ $? -eq 0 ] && { echo ended; exit 0; }
      else
        sleep "$RETRY"
      fi
      i=$((i + 1))
    done
    exit 0
    ;;

  alive)
    owner=$1
    set_anc
    if [ -n "$(builder_pids)" ]; then echo alive; else echo gone; fi
    ;;

  kill)
    owner=$1
    set_anc
    kill_pids
    ;;

  watch)
    owner=$1 secs=$2 push=$3
    set_anc
    start=$(date +%s)
    lastbeat=
    while :; do
      now=$(date +%s)
      [ -n "$(builder_pids)" ] || { echo exited; exit 0; }
      out=$(loop_check) || { kill_pids; printf '%s\n' "$out"; exit 0; }
      if [ -z "$lastbeat" ] || [ $((now - lastbeat)) -ge "$BEAT" ]; then
        lastbeat=$now
        out=$(beat_once)
        case $? in
          5) kill_pids; printf '%s\n' "$out"; exit 0 ;;
        esac
        if [ "$push" = push-run ]; then
          g push -q origin "HEAD:refs/heads/slice/run-$id" >/dev/null 2>&1
        fi
      fi
      [ $((now - start)) -ge "$secs" ] && { echo running; exit 0; }
      sleep "$POLL"
    done
    ;;

  ended)
    days=$id
    case $days in ''|*[!0-9]*) echo "usage: live.sh ended <dir> <days>" >&2; exit 2 ;; esac
    has_remote || exit 0
    g fetch -q --prune origin "+refs/heads/slice/live-*:refs/slice/live/*" >/dev/null 2>&1 || { echo offline; exit 0; }
    g for-each-ref --format='%(refname:lstrip=3) %(objectname)' refs/slice/live/ | while read -r lid TIP; do
      describe
      [ "$S_KIND" = ended ] && [ "$S_AGE" -gt $((days * 86400)) ] && echo "$lid"
    done
    exit 0
    ;;

  drop)
    has_remote || exit 0
    read_tip || { echo offline; exit 1; }
    describe
    [ "$S_KIND" = ended ] || { printf '%s\n' "$S_LINE"; exit 3; }
    g push -q --force-with-lease="$RB:$TIP" origin ":$RB" >/dev/null 2>&1 || exit 1
    g update-ref -d "$LREF"
    ;;

  *)
    sed -n '2,20p' "$0" >&2
    exit 2
    ;;
esac

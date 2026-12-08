#!/bin/sh
# Builds each fixture's plan with two slice versions and compares them.
# The builder reads the plugin from `git archive <ref>` without evals/, so it never sees the hidden checks.
set -eu

# Money arithmetic. awk follows the locale, so under de_DE it would write 4,00, which claude rejects as
# --max-budget-usd; LC_ALL (not LC_NUMERIC) because a set LC_ALL overrides LC_NUMERIC.
calc() { LC_ALL=C awk "$@"; }

usage() {
  echo "usage: run.sh [--dry-run] --base <ref> --head <ref> [--fixture cli|web|api] [--trials <n>] [--max-cost-usd <usd>] [--max-minutes <n>] [--model <model>] [--out <dir>]" >&2
  exit 1
}

here=$(cd "$(dirname "$0")" && pwd)
repo=$(git -C "$here" rev-parse --show-toplevel)
dry=0 base='' head='' fixtures='cli web api' trials=3 cap=100 minutes=0 model=sonnet out=''
while [ $# -gt 0 ]; do
  case $1 in
    --dry-run) dry=1; shift; continue ;;
    --base|--head|--fixture|--trials|--max-cost-usd|--max-minutes|--model|--out) [ $# -ge 2 ] || usage ;;
    *) usage ;;
  esac
  case $1 in
    --base) base=$2 ;; --head) head=$2 ;; --fixture) fixtures=$2 ;; --trials) trials=$2 ;;
    --max-cost-usd) cap=$2 ;; --max-minutes) minutes=$2 ;; --model) model=$2 ;; --out) out=$2 ;;
  esac
  shift 2
done
[ -n "$base" ] && [ -n "$head" ] || usage
case $trials in '' | *[!0-9]* | 0) usage ;; esac
case $minutes in '' | *[!0-9]*) usage ;; esac
calc -v c="$cap" 'BEGIN { exit !(c ~ /^[0-9]+(\.[0-9]+)?$/) }' || usage
for f in $fixtures; do [ -d "$here/fixtures/$f" ] || { echo "run.sh: no fixture $f" >&2; exit 1; }; done
for ref in "$base" "$head"; do
  git -C "$repo" rev-parse -q --verify "$ref^{commit}" >/dev/null || { echo "run.sh: unknown ref $ref" >&2; exit 1; }
done
out=${out:-${TMPDIR:-/tmp}/slice-harness-$(date +%Y%m%d-%H%M%S)}

# One line per run: fixture, version, ref, trial. Base and head alternate, so a run stopped by a cap stays comparable.
plan=$(for f in $fixtures; do
  seq "$trials" | while read -r t; do echo "$f base $base $t"; echo "$f head $head $t"; done
done)
total=$(echo "$plan" | wc -l)
# Below 0.50 $ per planned run the first run could not start (see the budget check in the loop).
if ! calc -v c="$cap" -v n="$total" 'BEGIN { exit !(c / n >= 0.5) }'; then
  echo "run.sh: --max-cost-usd $cap is too low for $total runs, at least 0.50 \$ per run" >&2
  exit 1
fi

if [ "$dry" = 1 ]; then
  echo "$plan" | while read -r f v ref t; do echo "$f $v ($ref) trial $t: $out/runs/$f-$v-$t"; done
  echo "$total planned runs, cost cap \$$cap, dry run: no model calls"
  exit 0
fi

command -v timeout >/dev/null || { echo "run.sh: needs timeout (GNU coreutils)" >&2; exit 1; }

# The run profile's sandbox needs a user namespace inside the one this script may already run in. Where that is
# refused (a nested slice session, CI runners), every Bash call of the builder fails, so use slice's cloud profile.
profile=run
if ! unshare -U unshare -U true 2>/dev/null; then
  profile=cloud
  echo "run.sh: nested sandboxes are not possible here, builders run without sandbox (profiles/cloud.json)" >&2
fi

export GIT_AUTHOR_NAME=harness GIT_AUTHOR_EMAIL=harness@localhost GIT_COMMITTER_NAME=harness GIT_COMMITTER_EMAIL=harness@localhost
mkdir -p "$out/runs" "$out/results" "$out/plugins/base" "$out/plugins/head"
git -C "$repo" archive "$base" plugins/slice ':(exclude)plugins/slice/evals' | tar -x -C "$out/plugins/base"
git -C "$repo" archive "$head" plugins/slice ':(exclude)plugins/slice/evals' | tar -x -C "$out/plugins/head"

spent=0 left=$total halted=0 started=0 idle_base=0 idle_head=0 skipped='' deadline=$(($(date +%s) + minutes * 60))
while read -r f v ref t; do
  name=$f-$v-$t work=$out/runs/$f-$v-$t plugin=$out/plugins/$v/plugins/slice id=harness-$f
  # 45 minutes per run at most, less when --max-minutes leaves less, so the report is written in time.
  limit=2700
  [ "$minutes" = 0 ] || limit=$(( deadline - $(date +%s) < limit ? deadline - $(date +%s) : limit ))
  if [ "$limit" -lt 300 ]; then
    echo "run.sh: time limit of $minutes minutes reached, $left runs skipped" >&2
    halted=1
    break
  fi
  budget=$(calc -v c="$cap" -v s="$spent" -v n="$left" 'BEGIN { printf "%.2f", (c - s) / n }')
  if calc -v b="$budget" 'BEGIN { exit !(b < 0.5) }'; then
    echo "run.sh: cost cap \$$cap reached after \$$spent, $left runs skipped" >&2
    halted=1
    break
  fi
  echo "$name: building with slice $ref, budget \$$budget" >&2
  started=$((started + 1))

  mkdir -p "$work/.claude" "$work/.slice/plans/$id"
  cp -R "$here/fixtures/$f/repo/." "$work/"
  printf '.claude/\n' > "$work/.gitignore"
  printf '{"agentBranch": "agent", "testCommand": "node --test", "maxTurns": 100}\n' > "$work/.claude/slice.json"
  cp "$plugin/profiles/$profile.json" "$work/.claude/slice-run.json"
  git -C "$work" init -q -b main
  git -C "$work" add -A
  git -C "$work" commit -qm base
  cp "$here/fixtures/$f/plan/"* "$work/.slice/plans/$id/"
  git -C "$work" add -A
  git -C "$work" commit -qm "slice: plan $id"

  set --
  grep -q '"ui": true' "$work/.slice/plans/$id/features.json" && set -- --mcp-config "$plugin/mcp/playwright.json"
  # Same text as <GOAL> in skills/run/SKILL.md step 5; the e2e test keeps them equal.
  goal="/goal Done means: every feature in .slice/plans/$id/features.json has passes true, and the finish steps of the slice skill ran: /simplify, /code-review on the plan's diff (and /security-review when the slice skill requires it), a full E2E run with its output shown after the last code change, and for screens a screenshot of each view at 360 and 1280 px. Follow the slice skill. Never change anything in .slice/plans/$id/features.json except passes. You have at most 100 turns."
  start=$(date +%s)
  rc=0
  (cd "$work" && SLICE_RUN=1 SLICE_PLAN=$id CLAUDE_CODE_DISABLE_ADVISOR_TOOL=1 timeout -k 60 "$limit" claude -p "$goal" \
    --output-format stream-json --verbose --model "$model" --max-turns 100 --max-budget-usd "$budget" \
    --permission-mode dontAsk --permission-prompts none --settings .claude/slice-run.json \
    --plugin-dir "$plugin" "$@" > "$out/runs/$name.jsonl" 2> "$out/runs/$name.err" < /dev/null) || rc=$?
  [ "$rc" = 0 ] || echo "$name: builder exited with $rc (124: time limit, 128+: killed), see $out/runs/$name.err" >&2
  # A builder stopped from outside (time limit, signal) or that did not end right after a result line may have spent
  # more than it reports; count at least its whole budget so the cap still holds.
  cost=$budget
  if node "$here/score.mjs" "$here/fixtures/$f" "$work" "$out/runs/$name.jsonl" "$v" "$ref" "$t" \
    $(($(date +%s) - start)) "$profile" > "$out/results/$name.json"; then
    # Not stopped from outside, no model answer and no cost: nothing was spent and there is nothing to score. Twice in
    # a row for one version means claude cannot work with it (a rejected argument or plugin, an unknown model, no
    # login), not a passing API error. Counted per version, since base and head runs alternate.
    if [ "$rc" != 124 ] && [ "$rc" -lt 128 ] &&
      jq -e '.modelCalled == false and .costUsd == 0' "$out/results/$name.json" >/dev/null; then
      echo "$name: claude made no model call ($(jq -r '.error // "no error result"' "$out/results/$name.json")), run left out, see $out/runs/$name.err" >&2
      rm -f "$out/results/$name.json"
      skipped="${skipped:+$skipped, }$name (no model call)"
      left=$((left - 1))
      eval "idle_$v=\$((idle_$v + 1)); idle=\$idle_$v"
      if [ "$idle" -ge 2 ]; then
        echo "run.sh: two $v runs in a row made no model call, harness stopped, $left runs skipped" >&2
        halted=1
        break
      fi
      continue
    fi
    eval "idle_$v=0"
    cost=$(jq -r --argjson b "$budget" --argjson rc "$rc" \
      'if (.endedWithResult | not) or $rc == 124 or $rc >= 128 then [$b, .costUsd] | max else .costUsd end' \
      "$out/results/$name.json") || cost=$budget
    echo "$name: scored, results $out/results/$name.json" >&2
  else
    echo "$name: scoring failed, run left out of the report" >&2
    rm -f "$out/results/$name.json"
    skipped="${skipped:+$skipped, }$name (scoring failed)"
    # Without a score, the log still tells whether claude got a real model answer (see modelCalled in score.mjs).
    if grep '"type":"assistant"' "$out/runs/$name.jsonl" 2>/dev/null | grep -qv '"model":"<synthetic>"'; then
      eval "idle_$v=0"
    else
      eval "idle_$v=\$((idle_$v + 1))"
    fi
  fi
  spent=$(calc -v s="$spent" -v c="$cost" 'BEGIN { printf "%.2f", s + c }')
  echo "$name: total \$$spent" >&2
  left=$((left - 1))
done <<EOF
$plan
EOF

notrun=$(echo "$plan" | tail -n +$((started + 1)) | while read -r f v ref t; do printf '%s, ' "$f-$v-$t"; done)
notrun=${notrun%, }
if [ -z "$(ls "$out/results")" ]; then
  echo "run.sh: no run was scored, no report, total cost \$$spent${notrun:+, not started: $notrun}" >&2
  exit 2
fi
node "$here/report.mjs" "$out/results" > "$out/report.md"
[ -z "$skipped" ] || printf '\nLeft out: %s.\n' "$skipped" >> "$out/report.md"
[ -z "$notrun" ] || printf '\nNot started (the harness stopped early): %s.\n' "$notrun" >> "$out/report.md"
cat "$out/report.md"
echo "report: $out/report.md, total cost \$$spent" >&2
# Exit 2: the report is partial (a cap or the idle stop ended the runs early, or runs were left out).
[ "$halted" = 0 ] && [ -z "$skipped" ] || exit 2

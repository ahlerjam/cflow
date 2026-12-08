#!/bin/sh
# Builds each fixture's plan with two slice versions and compares them.
# The builder reads the plugin from `git archive <ref>` without evals/, so it never sees the hidden checks.
set -eu

usage() {
  echo "usage: run.sh [--dry-run] --base <ref> --head <ref> [--fixture cli|web|api] [--trials <n>] [--max-cost-usd <usd>] [--model <model>] [--out <dir>]" >&2
  exit 1
}

here=$(cd "$(dirname "$0")" && pwd)
repo=$(git -C "$here" rev-parse --show-toplevel)
dry=0 base='' head='' fixtures='cli web api' trials=3 cap=100 model=sonnet out=''
while [ $# -gt 0 ]; do
  case $1 in
    --dry-run) dry=1 ;;
    --base|--head|--fixture|--trials|--max-cost-usd|--model|--out)
      [ $# -ge 2 ] || usage
      case $1 in
        --base) base=$2 ;; --head) head=$2 ;; --fixture) fixtures=$2 ;; --trials) trials=$2 ;;
        --max-cost-usd) cap=$2 ;; --model) model=$2 ;; --out) out=$2 ;;
      esac
      shift ;;
    *) usage ;;
  esac
  shift
done
[ -n "$base" ] && [ -n "$head" ] || usage
case $trials in '' | *[!0-9]* | 0) usage ;; esac
for f in $fixtures; do [ -d "$here/fixtures/$f" ] || { echo "run.sh: no fixture $f" >&2; exit 1; }; done
for ref in "$base" "$head"; do
  git -C "$repo" rev-parse -q --verify "$ref^{commit}" >/dev/null || { echo "run.sh: unknown ref $ref" >&2; exit 1; }
done
out=${out:-${TMPDIR:-/tmp}/slice-harness-$(date +%Y%m%d-%H%M%S)}

ref_of() { if [ "$1" = base ]; then echo "$base"; else echo "$head"; fi; }

total=0
for f in $fixtures; do for v in base head; do t=1; while [ "$t" -le "$trials" ]; do
  total=$((total + 1))
  [ "$dry" = 1 ] && echo "$f $v ($(ref_of $v)) trial $t: $out/runs/$f-$v-$t"
  t=$((t + 1))
done; done; done
if [ "$dry" = 1 ]; then
  echo "$total planned runs, cost cap \$$cap, dry run: no model calls"
  exit 0
fi

# The run profile's sandbox needs a user namespace inside the one this script may already run in. Where that is
# refused (a nested slice session, CI runners), every Bash call of the builder fails, so use slice's cloud profile.
profile=run.json
if ! unshare -U unshare -U true 2>/dev/null; then
  profile=cloud.json
  echo "run.sh: nested sandboxes are not possible here, builders run without sandbox (profiles/cloud.json)" >&2
fi

mkdir -p "$out/runs" "$out/results"
for v in base head; do
  mkdir -p "$out/plugins/$v"
  git -C "$repo" archive "$(ref_of $v)" plugins/slice ':(exclude)plugins/slice/evals' | tar -x -C "$out/plugins/$v"
done

spent=0 left=$total halted=0
for f in $fixtures; do for v in base head; do t=1; while [ "$t" -le "$trials" ]; do
  name=$f-$v-$t work=$out/runs/$f-$v-$t plugin=$out/plugins/$v/plugins/slice id=harness-$f
  budget=$(node -e 'const [c, s, n] = process.argv.slice(1).map(Number); console.log(((c - s) / n).toFixed(2))' "$cap" "$spent" "$left")
  if node -e 'process.exit(Number(process.argv[1]) < 0.5 ? 0 : 1)' "$budget"; then
    echo "run.sh: cost cap \$$cap reached after \$$spent, $left runs skipped" >&2
    halted=1
    break 3
  fi
  echo "$name: building with slice $(ref_of $v), budget \$$budget" >&2

  mkdir -p "$work/.claude" "$work/.slice/plans/$id"
  cp -R "$here/fixtures/$f/repo/." "$work/"
  printf '.claude/\n' > "$work/.gitignore"
  printf '{"agentBranch": "agent", "testCommand": "node --test", "maxTurns": 100}\n' > "$work/.claude/slice.json"
  cp "$plugin/profiles/$profile" "$work/.claude/slice-run.json"
  git -C "$work" init -q -b main
  git -C "$work" -c user.name=harness -c user.email=harness@localhost add -A
  git -C "$work" -c user.name=harness -c user.email=harness@localhost commit -qm base
  cp "$here/fixtures/$f/plan/"* "$work/.slice/plans/$id/"
  git -C "$work" add -A
  git -C "$work" -c user.name=harness -c user.email=harness@localhost commit -qm "slice: plan $id"

  mcp=''
  grep -q '"ui": true' "$work/.slice/plans/$id/features.json" && mcp="--mcp-config $plugin/mcp/playwright.json"
  goal="/goal Done means: every feature in .slice/plans/$id/features.json has passes true, and the finish steps of the slice skill ran: /simplify, /code-review on the plan's diff (and /security-review when the slice skill requires it), a full E2E run with its output shown after the last code change, and for screens a screenshot of each view at 360 and 1280 px. Follow the slice skill. Never change anything in .slice/plans/$id/features.json except passes. You have at most 100 turns."
  start=$(date +%s)
  # shellcheck disable=SC2086
  (cd "$work" && SLICE_RUN=1 SLICE_PLAN=$id CLAUDE_CODE_DISABLE_ADVISOR_TOOL=1 claude -p "$goal" \
    --output-format stream-json --verbose --model "$model" --max-turns 100 --max-budget-usd "$budget" \
    --permission-mode dontAsk --permission-prompts none --settings .claude/slice-run.json \
    --plugin-dir "$plugin" $mcp > "$out/runs/$name.jsonl" 2> "$out/runs/$name.err") ||
    echo "$name: builder exited with an error, see $out/runs/$name.err" >&2
  node "$here/score.mjs" "$here/fixtures/$f" "$work" "$out/runs/$name.jsonl" "$v" "$(ref_of $v)" "$t" \
    $(($(date +%s) - start)) > "$out/results/$name.json"
  spent=$(node -e 'const r = require(process.argv[1]); console.log((Number(process.argv[2]) + r.costUsd).toFixed(2))' \
    "$out/results/$name.json" "$spent")
  echo "$name: done, results $out/results/$name.json, total \$$spent" >&2
  left=$((left - 1))
  t=$((t + 1))
done; done; done

node "$here/report.mjs" "$out/results" | tee "$out/report.md"
echo "report: $out/report.md, total cost \$$spent" >&2
[ "$halted" = 0 ] || exit 2

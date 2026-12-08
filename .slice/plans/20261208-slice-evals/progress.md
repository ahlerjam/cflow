# Progress 20261208-slice-evals

## Notes
- The `claude plugin eval` case format was read from the installed Claude Code 2.1.311 (its zod schema), since the run
  has no web access and Context7 needs a sign-in here. `tool_used` with only `max: 0` keeps the default `min: 1` and
  can never pass; negative graders set `min: 0` too.
- Without `--scaffold` the cases that need `.claude/slice.json` (shape, taste) run in an empty workspace and fail; the
  f1 step leaves `--scaffold` out, CI passes it.
- The eval runner adds a no-plugin baseline arm by default (`--ablation with-without`), so one suite run is 2 x cases.
- First f1 run (Haiku, no scaffold): 10/10 cases loaded, 0.07 $, 168 s; `run` and `setup` were picked for their
  sentences.

## Decisions (reversible)
- CI eval step is `continue-on-error`: scores depend on the model and the suite is new, so it reports and does not
  block merges. Pinned models: `claude-sonnet-5-5` for the cases, `claude-haiku-5-5` as judge. A PR from a fork has
  no secret; the step then prints a notice and skips.
- The release runs the harness only for a plugin that has `evals/harness/run.sh` and an earlier tag; base is that
  tag, head is the release commit. A failed or capped comparison does not block the release; the (partial) report is
  attached when present. bubblewrap and socat are installed so the builders' sandbox from `profiles/run.json` works on
  the runner.
- Harness builders run with `--model sonnet` by default (`--model` to change), `--max-turns 100`, and each run gets
  the remaining cap divided by the remaining runs as `--max-budget-usd`; below 0.5 $ per run the harness stops with
  exit 2 and still writes the report.
- The builder loads the plugin from `git archive <ref>` without `evals/`, so the hidden checks are out of its reach.
- "Questions to the person" = `AskUserQuestion` calls plus `Needs decision` entries in the plan's `progress.md`.
- The f5 E2E test uses a fake `claude` on `PATH` (no cost); the real run of the f5 step is recorded below.

## Suggestions
- Grow the eval suite to 20–50 cases from later slice failures (decided, not part of this plan).

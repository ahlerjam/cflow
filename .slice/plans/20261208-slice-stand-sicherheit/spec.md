Type: library

# slice runs safely on current Claude Code (issue #20)

slice is a Claude Code plugin (this repo, folder `plugins/slice`). People who run slice want it to keep working on
current Claude Code versions and to not leak secrets or halt on avoidable problems. This plan brings slice 0.13.1 up to
date with Claude Code 2.1.319–2.1.339 and closes three safety gaps. Epic #22, plan doc decisions of 08.12.2026 (Jonas).

## What users get
- The plugin declares which Claude Code versions it supports, so an incompatible version refuses it cleanly.
- The headless Playwright server is pinned to one version instead of `@latest`.
- Cloud builders may run longer background commands (up to 2 hours) without being cut.
- A cloud run that ends because auto mode could not check an action is reported with that reason and not retried
  as if it had crashed.
- Before a run copies secrets into a run worktree, slice warns when a value looks like a live production key.
- A merge conflict between the agent branch and a run branch is handed to the builder for one resolution attempt
  before the run halts.

## Decisions
- `engines["claude-code"]` minimum = the lowest version slice is actually tested on in this run (`claude --version`
  on the build machine, 2.1.311 at planning time). The README states that version.
- Pin `@playwright/mcp` to the newest version that the builder can confirm exists via `npm view @playwright/mcp version`.
- Cloud: set `BASH_DEFAULT_BACKGROUND_TIMEOUT_MS=7200000` for builder sessions in `profiles/cloud.json` (Claude Code 2.1.336).
- Claude Code 2.1.337: `claude -p` ends with `is_error: true` and exit 1 when auto mode could not check an action.
  `scripts/cloud-run.sh` reads the last result line of the nested run control and reports
  `FAILED: auto mode could not check an action` without a retry in that case.
- Merge: a new script `scripts/merge-agent.sh <run-worktree> <agent-branch>` merges the agent branch into the run
  branch; exit 0 on a clean merge, exit 3 on a conflict with the conflicting paths on stdout (merge left in progress
  for the builder), exit 1 on other errors. The run skill resumes the builder once with the conflict list; after that
  attempt the gate (`testCommand`) runs again; a second conflict halts as today.
- Secrets: a new script `scripts/secrets-check.sh <file>...` prints one warning line per variable whose value looks
  like a live key (prefixes `sk-ant-api`, `sk_live_`, `rk_live_`, `ghp_`, `github_pat_`, `xoxb-`, `AKIA`) and never
  prints the value; exit 0 always. The run skill calls it on the files it copies and shows the warnings once.
- Skill text updates: `/code-review` now rates findings Important / Pre-existing / Nit (2.1.328): the builder fixes
  Important findings that affect correctness against the spec. `/security-review` asks before running since 2.1.323:
  in run sessions, call it only when allowed, otherwise have a subagent review the diff for security (as already
  done without a remote).
- Tests live in `plugins/slice/tests/*.test.mjs` (node:test), scripts get fixture-based tests there.
- No other behaviour changes; README and GUIDE mention every change in one or two lines.

## Quality bar
- `testCommand` (plugin validate --strict + node tests) green.
- Scripts are POSIX `sh` like the existing ones, short, with a usage line on wrong arguments.
- No secret value ever appears in output, logs or tests.

## Context
Existing scripts: `scripts/cloud-run.sh` (supervisor, test hooks `SLICE_ORCH_CMD`, `SLICE_RETRY_S`), `scripts/live.sh`,
`scripts/guard-features.mjs`, `scripts/inbox.mjs`. Profiles in `profiles/run.json` and `profiles/cloud.json`. Run
control instructions in `skills/run/SKILL.md`, builder rules in `skills/slice/SKILL.md`.

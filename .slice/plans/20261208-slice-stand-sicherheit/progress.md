# Progress 20261208-slice-stand-sicherheit

## Needs decision
- f4: Should the auto-mode check also look at the builder's and the acceptance's result lines, since the nested run control and both of them run with `--permission-mode dontAsk` and only the top cloud session runs in auto mode?
  Interim: as the spec decided, `cloud-run.sh` reads the last result line of the nested run control in its log
  (`/tmp/slice-<id>-orch.jsonl`). The `/code-review` noted that an auto-mode stop of the builder lands in
  `<id>-worker.jsonl`, which the run control treats as "any other error" (halt), so the new `FAILED` line may rarely fire.
  Options: A (recommended) keep it and add a halt reason "auto mode could not check an action" in step 6 of the run
  skill when the worker's result line says so | B keep as built | C drop the check

## Notes
- f2: pinned `@playwright/mcp@0.0.86`, the newest version `npm view @playwright/mcp version` printed on 08.12.2026.
- f3: the current Claude Code docs in Context7 only list `BASH_DEFAULT_TIMEOUT_MS` and `BASH_MAX_TIMEOUT_MS` for the
  background time limit, not `BASH_DEFAULT_BACKGROUND_TIMEOUT_MS`. I set the variable the spec decision names
  (2.1.336); if it turns out to be unknown, `BASH_MAX_TIMEOUT_MS` is the documented way to raise the 2-hour cap, but it
  does not change the 30-minute default.
- f4: the supervisor matches the last `"type":"result"` line of the current attempt with `"is_error":true` and the
  text "auto mode" (case-insensitive). The docs show several wordings ("Auto mode could not evaluate this action…",
  "Auto mode classifier…"), so the match is not on the exact sentence.
- f5: in the gate, the run control calls `merge-agent.sh`; on exit 3 it resumes the builder once and reruns the gate.
  The merge after a rejected push in step 8 is unchanged (still a halt), since the spec only names the gate.
- f6: `secrets-check.sh` with no arguments prints its usage line and also exits 0, as the spec says "exit 0 always".

## Replies
- [2026-12-09, resume note] D1 resolved with option A: the machine now runs Claude Code 2.1.332. f1 built with
  `engines: {"claude-code": ">=2.1.332"}` (the version tested in this run, as the spec decides), README "Tested with
  Claude Code 2.1.332", requirements in README and GUIDE, changelog line; the f1 E2E test is no longer skipped and
  `claude plugin validate --strict` passes.

## Later
- f1 (`/code-review` nit): the f1 test fails on a machine with Claude Code below the declared minimum, because step 2 of
  f1 asks that `claude --version` satisfies the range. A contributor on an older version could skip that one assertion
  if this gets in the way. The version compare also ignores prerelease suffixes.
- f1 (second `/code-review`, nits): the README's 2.1.336+ (background commands) and 2.1.337+ (auto-mode `FAILED`
  line) come from the spec's release-note decisions, not from a run on those versions; the current docs do not list
  `BASH_DEFAULT_BACKGROUND_TIMEOUT_MS`. Could be marked "per release notes, untested". The version compare in the f1
  test treats a prerelease of the minimum as satisfying it.

## Evidence
- 2026-12-09, Claude Code 2.1.332: `node --test --test-name-pattern='ausstattung f4' plugins/slice/tests/e2e.test.mjs`
  passed (not skipped) with frontend-design and superpowers installed; it backs the README line "the builder plugin
  list of 0.14.0 with 2.1.311 and 2.1.332". In the later full runs superpowers was no longer installed (removed outside
  this run), so that test skipped itself there.

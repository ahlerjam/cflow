# Progress 20261208-slice-stand-sicherheit

## Needs decision
- f1: Which Claude Code version should the build machine use, given that `engines` needs Claude Code 2.1.323+ while this machine runs 2.1.311?
  Interim: no `engines` field in `plugin.json`. Claude Code 2.1.311 warns "Unknown field 'engines'", so
  `claude plugin validate --strict` (step 3 of f1 and the `testCommand`) fails as soon as the field is there.
  The docs say `engines` "Requires Claude Code v2.1.323 or later" (code.claude.com/docs/en/plugins/marketplace-reference).
  The f1 E2E test is skipped with this reason, and the README still says "Tested with Claude Code 2.1.318".
  Options: A (recommended) update Claude Code in the dev-desktop image to >= 2.1.323 (npm has 2.1.337), then
  rerun f1 with `engines: {"claude-code": ">=<that version>"}` and the README line | B set `>=2.1.311` now and drop
  `--strict` from `testCommand` | C drop f1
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

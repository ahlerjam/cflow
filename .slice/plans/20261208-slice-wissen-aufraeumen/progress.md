# Progress 20261208-slice-wissen-aufraeumen

## Decisions (reversible)
- f2: a script cannot see that two notes contradict. `wissen-check.sh` flags two notes with the same summary (first
  non-empty) line instead, the likely duplicates or contradictions; the gardener then merges them or marks a
  `CONFLICT:` line. `CONFLICT:` lines themselves do not trigger the check, or the gardener would run before every plan
  until a builder resolves them. A note counts as dated with `YYYY-MM-DD` or `D.M.YYYY` anywhere in it and as having an
  origin with the word `origin` (or `Herkunft`); the format stays the builder's choice. Exit 1 is the usage error,
  since exit 2 means "needs the gardener".
- f2: evidence: `node --test --test-name-pattern='wissen f2' plugins/slice/tests/e2e.test.mjs`: 2 pass; the feature
  steps by hand printed `rc=0`, then `INDEX.md: 120 lines (max 100)`, `port.md: no date`, `rc=2`, then
  `no memory yet`, `rc=0`.
- f4: `cleanup.sh` treats a run worktree as stale when its plan is `done` or `partial` on the agent branch (step 8
  removes exactly those; `halted` worktrees are kept for the restart rule, `running` ones belong to a live plan).
  Branches: only local `slice/run-*` merged into the agent branch with a tip older than 7 days; run branches on origin
  are left alone (deleting on a shared remote is the person's call; see Suggestions). Live refs: only `ended` ones
  whose tip is older than 7 days, deleted with `--force-with-lease` on the read tip. A freshly deleted ref would let a
  lost holder's next beat recreate it as live (live.sh sees `none`, not `lost`), so the age keeps that window shut.
  Logs: `*.jsonl *.err *.log *.json *.txt` directly in `<out>`, over 14 days (`-mmin +20160`); stop marks
  (`<id>-stop`, no extension) and worktrees are never logs. The agent branch name comes from `agentBranch` in the
  marker, default `agent`. Housekeeping sits at the end of step 2 of the run skill, so the step numbers stay.
- f4: evidence: `node --test --test-name-pattern='wissen f4' plugins/slice/tests/e2e.test.mjs`: 2 pass; the dry run
  lists `would remove worktree …/run-p-done`, `would remove branch slice/run-old`, `would remove log
  …/p-old-worker.jsonl` and changes nothing; the real run prints the same as `removed …`, and `main`, `agent`,
  `slice/run-new`, `slice/run-open` and the running plan's worktree stay.
- f5: the run skill hands "Pflege starten" to `shape` in quick mode with a fixed brief (as "plan decision" does), so
  the maintenance plan gets the same readiness gate, start question and run as any plan. "Never on a schedule" also
  covers the check-in: it skips `parked` plans whose id ends in `-pflege`. `hooks.json` holds no phrases; it runs
  `session-context.sh`, which routes the phrase, so the f5 grep finds nothing in `hooks.json` itself.
  Evidence: `node --test --test-name-pattern='wissen f5' plugins/slice/tests/e2e.test.mjs` passes, including the
  hook's JSON output.

## Finish
- Review range: the base the slice skill names (parent of `slice: plan 20261208-slice-wissen-aufraeumen`,
  9b21501) predates three other plans merged into the agent branch since, so its diff holds 90 commits of their
  work. `/simplify` and `/code-review` ran on this run's own changes, `e533296..HEAD` (from `slice: state … running`).
- /simplify (4 review agents on sonnet: reuse, simplification, efficiency, altitude). Fixed: live refs are listed and
  deleted by `live.sh ended <dir> <days>` (one batched fetch instead of one per ref) and `live.sh drop <dir> <id>`
  (deletes only an ended ref, with a lease), so the ref layout stays in `live.sh`; `cleanup.sh` asks git whether a
  branch is checked out instead of keeping its own set; `wissen-check.sh` needs no temp file; the run skill's cleanup
  bullet points at the script header instead of repeating the thresholds; the `-pflege` rule is stated once per
  place; the acceptance no longer re-checks date and origin (the script does); the cleanup fixture is a table.
  Skipped: a `state.json` flag instead of the `-pflege` suffix (needs a change to `shape` and the state schema);
  cleanup at run teardown instead of a sweep (the spec decides the sweep before every plan); prompts as template
  files (the skill keeps its prompts inline like `<GOAL>`); one shared conventions file (the spec wants the format
  left to the builder); fewer phrase checks in the skill tests (the feature steps are grep checks on that text).

## Needs decision

## Suggestions
- Cleanup of merged `slice/run-*` branches on origin (cloud runs push them), behind its own consent.

## Fragen

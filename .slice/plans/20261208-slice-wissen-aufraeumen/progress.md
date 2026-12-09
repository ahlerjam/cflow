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
- /code-review medium e533296..HEAD: 10 findings. Fixed: the acceptance and the report diff `.slice/wissen/` against
  `<fork>` (`git merge-base <agentBranch> HEAD`), not the plan base, so other plans' and the gardener's notes are not
  judged or credited as this run's; the restore after a second `wissen FAIL` uses `git restore --source=<fork>
  --staged --worktree`, which also removes notes added since (checked by hand: works when the directory did not
  exist at the fork); the gardener check covers every commit since `<pre>` (HEAD before it started), not only a
  HEAD named `slice: wissen`; `live.sh drop` exits 1 when origin is unreachable, so cleanup does not report a removal
  that did not happen; a `queued` maintenance plan (the person started it) may run from a check-in, a `parked` one
  never, and the text says so; `--dry-run` lists the branch of a done or partial worktree it would remove, as the real
  run deletes it (new fixture plan `p-old-partial`); `wissen-check.sh dir/` with a trailing slash works.
  Skipped: force removal of a done worktree while another local session still finishes that plan (local runs are one
  after another; step 8 removes the same worktree with `--force` anyway); builders may delete a wrong note while the
  gardener and maintenance plans never delete (both are the spec's decisions); halted plans' logs older than 14 days
  go too (the spec names 14 days for all logs).
- Security review: the diff touches content builders write (notes, file names fed into the gardener's shell line)
  and deletions on origin, so it needed one. `/security-review` would review the whole branch against main (90
  commits of other plans); a subagent (opus) reviewed `git diff e533296..HEAD` instead. 3 Medium findings, all on the
  gardener, fixed: its check now also requires a clean `git status`, HEAD on the agent branch and `<pre>` still an
  ancestor, and undoes everything with `checkout -qf <agentBranch>`, `reset --hard <pre>`, `clean -fd` instead of a
  revert (a staged file outside `.slice/wissen/` would have ridden into the next `slice: state` commit; a branch reset
  made the revert range empty); its commits are named to the person at start and fall inside the acceptance's and the
  report's `.slice/wissen/` diff (`<fork>` is `<pre>` when the gardener committed). The undo sequence was checked by
  hand in a scratch repo (staged `Makefile`, branch reset, untracked file: all gone, HEAD back at `<pre>`). Checked
  without findings: cleanup's worktree, branch, live-ref and log deletion (fixed prefixes, `--force-with-lease`,
  `find -maxdepth 1 -type f`), wissen-check (read-only, prints file names only), `'\''` quoting in `<GARDEN>`.
  Below the bar, not changed: a log file name with a newline in `<out>`; repos with the same directory name share a cache.
- Rerun on the plan's diff as the skill names it, `9b21501..HEAD` (base = parent of `slice: plan
  20261208-slice-wissen-aufraeumen`; it also holds the merged work of plans evals, stand-sicherheit and nachrichten).
  /simplify (4 agents on sonnet). Fixed: `describe` in `live.sh` sets `S_AGE` as a named output and reads the log
  once (no second `git log` for the claim note), `live.sh ended` reads its days into `days`; `claim` has one
  retry-or-offline path instead of two copies; `cloud-run.sh` counts log lines without `cat` (redirect order so a
  missing log prints no error); the tests call `live.sh` for any plan id through `liveOf(id)`. Skipped: one shared
  `state.json` reader for `cleanup.sh` and `cloud-run.sh` (two lines each, different refs); a second fetch in `drop`
  (it is the check that the ref is still ended); parallel harness runs, parallel score checks and parallel real
  sessions in the tests (would change budgets and timing of finished plans); the `msg`/`stop` skip in `describe`
  (kept on purpose for runs of older versions, plan nachrichten); one `ps` snapshot in `builder_pids`; reading
  `<GOAL>` from SKILL.md in the harness; passing `profiles/cloud.json` to the cloud supervisor (unverified there); a
  structured retry classification in `cloud-run.sh`; splitting `score.mjs`.
- /code-review medium 9b21501..HEAD: 10 findings. Fixed: a restart that adds the run worktree again copies the
  person's gitignored files as in step 3 (before, only a fresh start did; cleanup now removes `partial` worktrees
  more often); `wissen-check.sh` accepts a plan id (`20261208-name`) as origin and skips YAML front matter when it
  takes the summary line, since the format is the builder's choice; `cleanup.sh` never removes the worktree it was
  called for. Skipped, decisions of finished plans: `crossSessionInbound: accept` in the profiles (plan nachrichten,
  security-reviewed there), the skip of old `stop` commits in `describe` (nachrichten), the auto-mode regex in
  `cloud-run.sh` and the release waiting for the eval comparison (plans stand-sicherheit, evals); `live.sh ended`
  with a non-numeric days argument (only caller passes 7). See Suggestions for CI.
- Spec check of the diff against `spec.md` and every feature's steps: `sh /tmp/slice-edit/spec-check.sh
  plugins/slice` (a grep per requirement) printed OK for all 28 requirements, REVIEW.md 24 lines, 4 fixture tests for
  the two scripts, 0 uses of Claude Code's auto memory. Nothing the spec asks for is missing.
- /security-review (slash command, the repo has origin) on the branch's changes against main: one finding subagent
  (opus) found no High or Medium issue at confidence 7 or more, so no filter round ran. Areas checked: ci.yml and
  release.yml (no pull_request_target, secrets only on same-repo PRs, outputs through jq), harness run.sh, live.sh
  ended/drop (ids from ref names only quoted, lease delete), cleanup.sh, merge-agent.sh, secrets-check.sh,
  wissen-check.sh, session-context.sh, cloud-run.sh, the skill recipes (message text through a file, `'\''` quoting,
  the gardener check and undo), profiles, hooks, mcp. Below the bar: builders may message any local session
  (SendMessage/ListAgents, plan nachrichten); the gardener check does not see gitignored files.
- Final E2E after the last code change (2268a5a): `claude plugin validate --strict plugins/slice` passed; `node --test
  plugins/slice/tests/*.test.mjs`: 62 tests, 61 pass, 0 fail, 1 skipped (engines test, D1).
- Second pass over the skipped review findings, fixing what affects correctness: `cleanup.sh` removes a `partial`
  plan's worktree only without uncommitted changes (a partial plan can be restarted; fixture plan `p-dirty` keeps its
  worktree and branch); the auto-mode check in `cloud-run.sh` also matches when the result text has escaped quotes
  before "auto mode" (new test; the old pattern missed such a line, checked by hand); `live.sh ended` refuses a
  non-numeric days argument with its usage line. Still not changed, with reason: `crossSessionInbound: accept` and
  the skip of old `stop` commits in `describe` are decisions of plan nachrichten, pinned by its tests (`messages f1`,
  `messages f5 … skips the msg and stop commits of older versions`); changing them here would weaken a test that
  the gate guards. The release waiting for the comparison is plan evals' design. CI running the `.mjs` tests is a
  suggestion (they include real `claude -p` sessions that need a login).
- Final E2E after the last code change (this commit): `claude plugin validate --strict plugins/slice` passed; `node --test plugins/slice/tests/*.test.mjs`: 63 tests, 62 pass, 0 fail, 1 skipped (engines test, D1).
- Third /code-review medium on 9b21501..HEAD (after 7f4c36d). Fixed in this plan's code: `cleanup.sh` removes only
  the worktrees of `done` plans (a `partial` one may be restarting right now and cleanup cannot tell without its
  session id; step 8 removes partial worktrees itself at the end of a run); this replaces the earlier notes on
  `partial`. `<fork>` is `<pre>` only when `<pre>` is an ancestor of the run branch (a restarted run branch does not
  hold the gardener commit). Notes without a summary line are no duplicates. Not changed: findings on code of plans
  nachrichten and evals (see Suggestions), the auto-mode text match and CI as above.
- /simplify on the final diff (4 agents, sonnet): `cleanup.sh` filters its own worktree once in the listing and
  `kept` asks only the remaining worktrees. Skipped: the shared `state.json` reader, process counts in cleanup and
  wissen-check (a few per plan), one worktree-creation step in the run skill (beyond this plan).
- Fourth /code-review medium on the final diff 9b21501..HEAD. Fixed: `cleanup.sh` deletes an old merged run branch
  only when its plan is `done` or gone (a halted or partial plan restarts from its branch; fixture `p-halted`
  keeps it); an origin needs `Origin:`/`Herkunft:` or a plan id, so "git fetch origin" in a note is none; `describe`
  streams the log into `grep -m1` again instead of buffering the whole chain. Not changed: generic first lines as
  duplicates (the gardener may reword a first line), `--force` for done worktrees (as step 8), and the findings on
  code of plans nachrichten and evals listed under Suggestions (profiles, score.mjs cost, release.yml, cloud-run.sh).
- /security-review (slash command) on the final state 821ba2e: the finding sub-task (opus) found no High or Medium
  issue at confidence 7 or more (focus on the commits since 2268a5a), so no filter round ran.
- Final E2E after the last code change (821ba2e): `claude plugin validate --strict plugins/slice` passed; `node --test
  plugins/slice/tests/*.test.mjs`: 63 tests, 62 pass, 0 fail, 1 skipped (engines test, D1). Spec check unchanged
  (28 OK; the later fixes narrowed cleanup and wissen-check without dropping a requirement).
- Last round on the final code (821ba2e; no code change after it, so the E2E run above is after the last code
  change). /simplify on 293b287..HEAD (4 agents, sonnet): reuse none new; simplification, efficiency and altitude
  named the second, early-stopping `git log` in `describe` (kept: the review asked not to buffer the whole chain),
  the separate state rules in `cleanup.sh` (kept on purpose: a worktree without a plan stays, a merged branch
  without a plan may go) and the origin heuristic (kept: the format is the builder's choice, a plan id also counts).
  /code-review medium on 9b21501..HEAD: on this plan's code, builders deleting wrong notes while the gardener never
  deletes (both spec decisions), the extra fetch in `drop` (the check that the ref is still ended) and glob
  characters in the cache path for `wissen-check.sh` (edge case, no spec requirement): no change. The other findings
  are on code of plans nachrichten and evals: cross-machine stop of a local run, old `.claude/slice-run.json` with
  `refuse`, check-in stop commit without `<call-start>`, eval cost per PR push, a fixed port in score.mjs, hidden
  checks readable without sandbox, the auto-mode check reading only the orchestrator log (see D2). They go to
  Suggestions.
- /code-review medium on 9b21501..HEAD after 1cd537f (glob fix in wissen-check). Fixed in this plan's code: the
  gardener starts only on a clean `<agent>` worktree, so its check sees only what it left and the undo never
  touches other files; `cleanup.sh` removes done worktrees without `--force` (git keeps one with the person's
  changes and cleanup says "could not remove"; checked by hand: a worktree holding only a gitignored `.env` is
  removed, one with a modified file stays); the branch loop uses `%(refname:lstrip=2)` so a same-named tag does not
  turn names into `heads/…`. Not changed: logs of halted plans older than 14 days (the spec's rule for all logs);
  findings on code of plans nachrichten, evals and stand-sicherheit (check-in stop commit, release concurrency,
  auto-mode check under dontAsk, harness `--out` reuse, secrets-check formats, harness builders and the API key):
  outside this plan's features, and the auto-mode one is open decision D2.
- Final /code-review medium on 9b21501..HEAD at b34e5fc (the last code change; the full E2E run on it: 63 tests,
  62 pass, 0 fail, 1 skipped). No change: done worktrees without `--force` keep untracked files such as screenshots
  and cleanup reports "could not remove" (the safe direction: no work is lost; step 8 still removes worktrees with
  `--force` at the end of a normal run); branch age by last commit and logs over 14 days are the spec's rules; a tab
  inside a summary line is an edge case. The rest is code of plans nachrichten (stop during acceptance or gate, the
  sender rule for "tell plan" from another session, `crossSessionInbound`), stand-sicherheit (auto mode, D2) and
  evals (release concurrency); see Suggestions.
- /simplify on the final code (821ba2e..HEAD in the plan diff, 4 agents on sonnet, all four results in): reuse
  none; simplification and altitude named the `sed -n '2,10p'` usage range (kept: the same idiom as live.sh and the
  other scripts) and the empty-line guard (the smallest form while `kept` reuses the list); altitude named the
  clean-worktree condition in the skill text (kept: wissen-check decides whether the gardener is needed, the run
  control whether it may run); efficiency named a repeated `git show` per checked-out branch (a few processes per
  plan). No code change, so the E2E run on b34e5fc stays the run after the last code change.
- /security-review (slash command) on the final code (2cba24a; code as of b34e5fc): the finding sub-task (opus) found no High or Medium issue at confidence 7 or more in the commits since 821ba2e or the whole diff, so no filter round ran. All finish steps now cover the last code change b34e5fc; its full E2E run: 63 tests, 62 pass, 0 fail, 1 skipped (D1).
- Feature steps run literally on the final code (b34e5fc; `sh /tmp/slice-edit/feature-steps.sh <repo>`): f1 the wissen lines in both skills; f2 rc=0, then `INDEX.md: 120 lines (max 100)` and `port.md: no date` with rc=2, then `no memory yet` rc=0; f3 the gardener paragraph; f4 dry run lists the done worktree, `slice/run-old` and the 20-day log and removes nothing, the real run removes them and keeps `agent main slice/run-new slice/run-open`, the run skill runs cleanup.sh before every plan; f5 the phrase in run SKILL.md and session-context.sh; f6 the REVIEW.md offer and the 24-line template. All as the steps expect.
- /simplify closed on the last code commits (821ba2e..b34e5fc, i.e. 1cd537f and b34e5fc), four agents on sonnet run in the foreground, all results in the transcript: reuse none; efficiency none; simplification: keep the INDEX.md skip in the loop (`! -path` was the glob bug, `! -name` would also skip INDEX.md in subfolders), one ref form across `state`/`removable` (optional refactor); altitude: the `sed -n '2,Np'` usage idiom (shared by all scripts), the exact-wording test regex (the feature steps grep that wording). No code change; the E2E run and the feature steps on b34e5fc stand.
- Altitude task a512d6ec63ec9c4c6 rechecked against the final code (b34e5fc) on request: both findings withdrawn by the agent (the clean-worktree condition belongs to the run control; the usage line range is the idiom of every script, a fix in one script would be a special case); nothing in 821ba2e..b34e5fc sits at the wrong depth. /simplify on the final code is closed with no change.
- Fresh altitude review in the foreground on 821ba2e..HEAD (the range of the old task a512d6ec63ec9c4c6): all four changes acceptable at their depth, "Verdict: no change needed". (The trailing-slash case it mentions is handled: `dir=${1%/}` since 2268a5a.) /simplify on the final code closed with no change.
- Final /simplify pass on 821ba2e..HEAD (all code since the last full pass), four foreground agents on sonnet: reuse, simplification, efficiency and altitude each end with "Verdict: no change needed"; every named point marked ACCEPTABLE by its agent. Fixed: none. Skipped: none needed. Code unchanged since b34e5fc.
- Screens: none. The plan is type library and no feature is marked ui, so no 360/1280 px screenshots apply.
- Final E2E after the last code change (b34e5fc, run again on aac35f1 with no code change since):
  `claude plugin validate --strict plugins/slice` passed; `node --test plugins/slice/tests/*.test.mjs`: 63 tests,
  62 pass, 0 fail, 1 skipped (engines test of plan stand-sicherheit, D1). All 8 tests of this plan (`wissen f1`–`f6`)
  pass.

## Needs decision

## Suggestions
- Code of plan nachrichten, from this plan's reviews: "check my plans" takes an old `slice: stopped` commit as a stop
  without the `<call-start>` check of step 6; the restart rule removes the stop mark before its claim, so a lost claim
  drops the holder's mark; "stop plan" for a cloud run held by a routine has no `cloudSession` to message; builders
  accept messages from any local session (`crossSessionInbound: accept`).
- Code of plan evals: report.mjs crashes on a malformed results JSON (its open f4).
- From the last review: a stop path for a local run held on another machine; repos set up before 0.14 keep
  `crossSessionInbound: refuse` (a migration or a gate instead of a warning); skill evals only when `plugins/**`
  changed; a free port per hidden check in score.mjs; hidden checks out of reach of unsandboxed harness builders;
  the cloud auto-mode check should also read `<id>-worker.jsonl` (D2).
- A stop that arrives while no builder runs (acceptance, gate, push) should still halt the run, e.g. by writing the
  stop mark whenever the plan is held here; "tell plan" from a session other than `SLICE_ORCH` should count as
  relayed from the person; `release.yml` could publish first and attach the comparison later.
- `cleanup.sh` could run `git worktree prune` first and remove done worktrees that hold only untracked build output.
- Cleanup of merged `slice/run-*` branches on origin (cloud runs push them), behind its own consent.
- CI (`.github/workflows/ci.yml`) runs `claude plugin test` only for `*.test.ts(x)`, so slice's `*.test.mjs` never run
  there; a step `node --test plugins/slice/tests/*.test.mjs` would catch script regressions before a release.

## Fragen

## Spec check output (on 5fb0fc2, after the last code change)
```
memory: INDEX.md max 100 lines, topic files                      OK
builders read INDEX.md at start                                  OK
builders write lessons while they work                           OK
purpose, not format (format is builder's choice)                 OK
light conventions: summary, date, origin                         OK
update not duplicate, delete wrong, nothing code shows           OK
evidence for progress and memory claims                          OK
human findings -> Needs decision for CLAUDE.md/docs              OK
poisoning: acceptance sees the .slice/wissen diff                OK
poisoning: merge report shows the .slice/wissen diff             OK
check script: exit 0 fine / exit 2 with reasons                  OK
gardener only on exit 2, before every plan                       OK
gardener: transcript, fix, merge, never delete, stub             OK
gardener: CONFLICT lines, commits slice: wissen                  OK
gardener never touches another plan's plan files                 OK
cleanup.sh <repo> runs before every plan                         OK
cleanup: --dry-run only lists                                    OK
cleanup: merged run branches older than 7 days                   OK
cleanup: ended live refs                                         OK
cleanup: logs older than 14 days                                 OK
cleanup: never checkout/default/agent/unmerged/running           OK
Pflege starten routed to the run skill                           OK
maintenance plan: dup code, rule drift, stale docs               OK
maintenance plan: small commits, normal gate                     OK
maintenance plan: never scheduled                                OK
maintenance plan: no deletes, no other plan's files              OK
setup offers REVIEW.md: Important, 5 Nits, skip                  OK
setup writes REVIEW.md only after consent                        OK
REVIEW.md template (< 40 lines)                                  24 lines
fixture tests for both scripts (test names)                      4
Claude Code auto memory used anywhere (should be 0)              0
```
28 OK, 0 MISSING. /security-review ran as the slash command (Skill tool); its own instructions run the search in a sub-task and drop findings below confidence 8.

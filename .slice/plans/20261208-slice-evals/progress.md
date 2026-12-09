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
  attached when present.
- Builders use `profiles/run.json` (sandboxed) only where a nested user namespace works (`unshare -U unshare -U
  true`); otherwise `profiles/cloud.json`, as slice does in cloud sessions. Found in the first real f5 run: inside a
  slice run session on the dev desktop only one level of user namespaces is allowed, so every Bash call of a
  sandboxed builder failed with `apply-seccomp: unshare(CLONE_NEWUSER): Operation not permitted` (also with the
  outer sandbox off). GitHub's Ubuntu runners restrict unprivileged user namespaces too, so the release harness
  will usually take the cloud profile.
- Harness builders run with `--model sonnet` by default (`--model` to change), `--max-turns 100`, and each run gets
  the remaining cap divided by the remaining runs as `--max-budget-usd`; below 0.5 $ per run the harness stops with
  exit 2 and still writes the report.
- The builder loads the plugin from `git archive <ref>` without `evals/`, so the hidden checks are out of its reach.
- "Questions to the person" = `AskUserQuestion` calls plus `Needs decision` entries in the plan's `progress.md`.
- The f5 E2E test uses a fake `claude` on `PATH` (no cost); the real run of the f5 step is recorded below.

## Real harness run (f5, 2026-12-08)
`sh plugins/slice/evals/harness/run.sh --base HEAD --head HEAD --fixture cli --trials 1 --max-cost-usd 8`, Sonnet,
cloud profile (see above): both builders committed f1 and f2, ran `/simplify` and `/code-review`; E2E 100 % / 100 %,
hidden requirements 75 % / 75 %, 1.14 $ and 0.85 $, 2.4 and 2.1 minutes, total 1.99 $, exit 0. Two earlier
attempts with the sandboxed profile cost about 0.4 $ and are what led to the fallback.
The `total_cost_usd` of every `result` line in a `/goal` session is the session total, so the score takes the last.

## Suggestions
- Grow the eval suite to 20–50 cases from later slice failures (decided, not part of this plan).

## Review
- Finish steps ran on `ea6c6b8..HEAD` (this plan's commits). The skill's base, the parent of the plan commit
  (81c3638), also holds the already reviewed stand-sicherheit work.
- `/simplify` ran (four review agents: reuse, simplification, efficiency, altitude); fixes in 238eb05: flat argument
  parsing and one run list in `run.sh`, awk/jq instead of `node -e`, git identity via env, builder profile recorded in
  results and report, a test that keeps the harness goal equal to the run skill's, workflow helpers in the tests, the
  eval step after the version check. Findings not applied: shared scaffold scripts (the eval runner gives each case
  only its own folder), parallel harness runs (fixed ports in the API fixture, budget per run), skipping evals for
  unchanged plugins (the spec says every PR), merging stdout and stderr in JS (`exec 2>&1` keeps their order, which
  the checks need). E2E rerun afterwards: 20 pass, 1 skipped.
- `/code-review medium ea6c6b8..HEAD` ran; fixes in 414eacb: release builders without `GH_TOKEN`, 45-minute limit per
  builder run, `curl -m 5` and a port of their own (4799) in the API checks, a CLI stderr check that fails when
  `count.mjs` is missing or crashes, a crashed builder's whole budget counted against the cap, `--mcp-config` passed
  safely, the CI eval result written to the job summary with failures as warnings. Kept as is: the f1 E2E test runs
  a real eval (about 0.07 $, 3 minutes, needs a logged-in Claude Code) inside `node --test`, so `testCommand` costs
  that much per run; the skill does not allow skipping the E2E test of a passing feature.
- Spec check of the diff (after the code review): `What users get`: 10 cases checking skill choice and required
  answer parts (interview first, plan id named, concrete AI tells); CI on every pull request with pinned
  `claude-sonnet-5-5` / `claude-haiku-5-5` and `--max-cost-usd 20`; harness with cli, web and api fixtures, each with
  a ready plan and hidden checks, two versions, 3 trials, report with E2E, hidden requirements, cost, duration,
  questions and diff size; release runs the harness with `--max-cost-usd 100` and attaches the report. `Decisions`:
  fully automatic, caps 20 $ / 100 $, 10 cases, noise under 3 points, any two refs comparable (`--base`/`--head`),
  secret `ANTHROPIC_API_KEY` never printed, marker written by scaffold scripts. `Quality bar`: suite loads with
  `--runs 1` (f1 test), `--dry-run` without model calls (f3 test), node tests of the report format (f4 test),
  workflows parse and only use the existing `actions/checkout@v7`. Feature steps f1-f6: each run by hand and covered
  by an `evals f<k>` test. Nothing missing.
- `/security-review`: no finding reached confidence 8. Applied the suggested hardening anyway: the harness runs in its
  own `compare` job (`contents: read`, `persist-credentials: false`), the release job (`contents: write`) gets the
  reports as a job output, so unsandboxed builders never share a job with a repo-write token.
- Second `/code-review medium 238eb05..HEAD` on the fixes; applied: CI writes a warning instead of failing when the
  eval result is missing, `--max-minutes` (release: 300, so the report is written before the 360-minute job limit),
  a builder stopped by the time limit is charged its whole budget, no empty report is uploaded, the CLI stderr check
  allows brackets in the message, `run.sh` stops early without `timeout`, release builders do not get the paths of
  the step's `GITHUB_*` files. Kept: child processes of a builder stopped by the time limit are not killed (the
  checks use a port of their own), the two release jobs repeat the skip rule.
- Third `/code-review medium 69ba509..HEAD`; applied: base and head runs alternate per trial so a capped run stays
  comparable, `timeout -k 60`, a halt before the first finished run exits 2 without a report, the CI summary is
  written only when jq succeeds, a test for the budget charged on a time limit. Kept: a last run that starts close to
  the deadline counts as a trial (it is listed under errors), the 300 minutes apply per plugin (only slice has a
  harness), `RUNNER_TEMP` stays visible to builders (no untrusted input reaches them; see the security review), a
  missing eval result is a warning (the second review asked for that), scoring time is outside `--max-minutes`
  (60 minutes of margin to the job limit). Review ends here: the remaining remarks are speculative or style.
- Fourth `/code-review medium b593916..HEAD` on the third fixes; applied the one finding that affects the cost cap:
  a builder killed by `timeout -k` exits 137, which now also charges its whole budget (test for 124 and 137). Not
  applied, as they concern balance or display of an already capped partial report or are speculative: fixture order
  under a cap, head getting less time near the deadline, `-k 60` past the deadline, reused `--out` folders, a CI
  summary for an eval JSON without aggregates. `/security-review` rerun on the final state: no findings.
- Fifth `/code-review medium 28de4da..HEAD`: no bug that breaks the cost cap. Applied its simpler form: every builder
  that does not end normally (`rc != 0`: time limit, kill, crash) is charged its whole budget, test for 124, 137
  and 1. Review ends here.
- Sixth `/code-review medium 8647ad3..HEAD` found that `rc != 0` was too coarse; replaced by the exact rule: a
  builder stopped by the time limit or a signal (124, 128+) or without a result line is charged the larger of its
  budget and its reported cost, a normal error end (exit 1 with a result line: max turns, budget) its reported cost.
  A failed `score.mjs` or `jq` charges the budget and leaves the run out of the report instead of stopping the
  harness. Tests for 124, 137, 124 over budget and 1.
- Seventh `/code-review medium e2eba9e..HEAD`; applied the two findings that touch the cap or the report: the
  reported cost counts only when the result line is the log's last message (checked on the real f5 logs, both end
  that way), so a crash after an intermediate result line in a `/goal` session is charged its budget; the report
  guard looks at the results folder, so a harness whose every scoring failed exits 2 with the total cost. Kept: test
  gaps for the scoring-failure branch, unequal trial counts after a scoring failure, exit codes 125-127. Review ends
  here.
- Eighth `/code-review medium 122a41c..HEAD`: clean pass, no fix needed. None of its nine findings shows a break of
  the cost cap or the spec: a reused `--out` folder (default and release use fresh ones), result lines followed by
  other messages or a cut-off line (the real f5 logs end on the result line; an OOM kill exits 137, which is
  covered), the report's cost column after a crash (display only), test gaps, structure and log wording.

## Acceptance fix (f5)
- Independent acceptance failed f5: under `de_DE` awk wrote the budget as `4,00`, claude rejected
  `--max-budget-usd 4,00`, no builder started and the harness still charged 8.00 $. f5 was set back to false.
  Fixed in 302ccc5: every awk call runs with `LC_ALL=C` (only there, so builders keep the person's locale);
  `--max-cost-usd` must be a positive number, else the usage line; `report.mjs` names a missing folder instead of
  throwing. Tests: budget under `de_DE.UTF-8`, invalid caps, missing report folder.
- Real f5 run again under `LC_ALL=de_DE.UTF-8`: budgets `4.00` and `7.04` reached the builders, both started and
  were scored, report printed, total 1.71 $, exit 0. f5 set to true again.
- `/simplify` on 6d60807..HEAD (four agents): one `calc()` wrapper for all awk money arithmetic (any later awk call
  gets the C locale too, builders keep the person's locale), one `harnessWithFakeClaude` test helper instead of three
  copies. Not applied: a helper for the two usage-line assertions (two lines saved).
- `/code-review medium 6d60807..HEAD`; applied: a builder without claude's init line (stopped before any model call,
  e.g. on a rejected argument, as in the failed acceptance) is charged 0 $; a cap below 0.50 $ prints the usage line
  (no run could start); `report.mjs` also names a path that is a file. Not applied: skipping the German-locale test
  where `de_DE.UTF-8` is not generated (it is here; CI does not run these tests), cent rounding of per-run budgets,
  `.5`/`5.` cap spellings. `/security-review` not needed for this diff: no sign-in, secrets, network input or user
  submissions, only locale, CLI argument checks and error messages.
- `/code-review medium 6050d57..HEAD`; applied: a builder that never started (no init line, not stopped from
  outside) stops the harness at once with exit 2, no charge and no 0 % row in a report, since every further run
  would fail the same way; a builder killed before its init line is still charged its budget; the cap is checked
  against the planned runs (at least 0.50 $ each, also in `--dry-run`); `report.mjs` says "not a folder". Not applied:
  EACCES/ELOOP on the report path, `null` lines in the builder log, cent rounding.
- Real runs on the final state, 2026-12-09, `LC_ALL=de_DE.UTF-8`: f5 step (budgets `4.00`/`6.79`, both builders
  started and scored, report printed, total 2.05 $, exit 0). A real run with `--model kein-modell` showed that claude
  prints its init line and then a 0 $ error result, so the harness did not stop and wrote a 0 % report. Fixed:
  `modelCalled` is false without an init line or with an error result that cost nothing; such a run stops the
  harness (exit 2, 0 $, no report, the error text in the message). Rerun with `kein-modell`: stopped after the first
  run as intended. The real f5 logs rescored with the new `score.mjs`: `modelCalled` true, costs unchanged.
- `/code-review medium 182dd98..HEAD`: the 0 $ heuristic could not tell a refused start from a passing API error.
  Now `modelCalled` means an assistant message with a real model id (claude's own errors carry `<synthetic>`, seen
  in the real `kein-modell` log); a run without a model call costs 0 $ and is left out of the report, and two such
  runs in a row stop the harness (exit 2). The error label is built in one expression. Real check: `kein-modell`
  run left both runs out and stopped with 0 $; the real f5 logs still count as model calls with unchanged costs.
- `/code-review medium ca8f870..HEAD`; applied: a run counts as "no model call" only when it also reports 0 $ (a
  reported cost is charged); the two-in-a-row stop counts per version, since base and head alternate and a broken
  base plugin would otherwise never stop the harness; left-out runs are listed in `report.md` and make the exit 2;
  tests for these. Not applied: scoring skipped for idle runs, merged jq calls, budget redistribution after an idle
  run (no money was spent).
- Real runs on the final harness (6def2d4), `LC_ALL=de_DE.UTF-8`: f5 step: budgets `4.00`/`7.17`, both builders made
  model calls and were scored, report printed, 1.56 $, exit 0. `--model kein-modell --trials 2`: every run left out
  without a model call, harness stopped after two base runs, 0 $, no report, exit 2.
- Last `/code-review medium 32027af..HEAD`: no finding breaks the cost cap or the spec (every run that costs money is
  charged). Applied only the wrong release comment on exit 2. Not applied: idle detection for runs that report a
  cost or hang until the time limit, a stop note in `report.md`, counter refactoring, more tests.
- `/simplify` on 182dd98..HEAD (four agents); applied: per-version idle counter via `eval` on the fixed version word
  instead of two copied if/else branches, left-out runs give exit 2 directly instead of reusing `halted`, the error
  label as a small function, shared `modelAnswer`/`syntheticAnswer` lines in the tests. Not applied: bash arrays
  (the script is POSIX sh), dropping the 0 $ check (the code review asked for it), stopping on the first idle run
  (one passing API error must not end a release comparison).
- `/code-review medium ff34471..HEAD` on the simplify commit; applied: a run whose scoring failed is listed in
  `report.md` too and gives exit 2 (the line is now "Left out: <run> (<reason>), ..."), it resets the idle count,
  the idle stop names how many runs it skipped, `eval` without a subshell, no shadowed name in `errorOf`. Not applied:
  guarding `eval` against version names other than base/head (the plan only makes those two), one hand-written init
  line in a test.
- Final state 57a0154: real f5 run under `LC_ALL=de_DE.UTF-8` (budgets `4.00`/`6.35`, both builders made model
  calls and were scored, report printed, 2.05 $, exit 0); real `kein-modell` run (stopped after two base runs,
  "1 runs skipped", 0 $, exit 2); `/security-review` on the final state: no findings.
- `/code-review medium b7ca0ad..HEAD` and `/simplify` (four agents) on the last code commit 57a0154: no fix needed.
  Review: no finding breaks the cost cap or the spec (a failed scoring is charged its whole budget on purpose; its
  idle reset was asked for by the previous review; the rest is report display, test gaps and wording). Simplify:
  `declare -A` is not POSIX sh, a `case` instead of `eval` on the fixed words base/head or a helper for two
  call sites would add nothing, the `errorOf` parameter name was asked for by the previous review.
- Applied the two remaining findings of the `b7ca0ad..HEAD` review after all: a run whose scoring failed counts as
  idle or not by its own log (an assistant message with a real model id), so neither review's case breaks the
  idle stop; runs never started because a cap or the idle stop ended the harness are named in `report.md`
  ("Not started (the harness stopped early): ...") and in the no-report message. Tests for the cost-cap stop, the
  idle stop and a failed scoring.
- `/code-review medium 6f0e9b4..HEAD` found the idle logic split over two branches that decided differently. Now
  one place: `score.mjs --log <jsonl>` reads only the builder log (cost, model call, final result line, error) with
  the same definitions as the full scoring; `run.sh` decides idle runs and cost from it before scoring, so a failed
  scoring changes neither, and idle runs are not scored at all. `notrun` comes from `left` (no second counter).
- `/code-review medium 35777fd..HEAD`; applied its root suggestion: `score.mjs --charge <log> <budget> <rc>` makes
  the whole decision in JS and prints one plain line (`idle|run <cost> <error>`), so no JSON passes through `echo`
  (dash changed backslashes) and no jq can abort the loop; a missing or unreadable log makes the call fail and the
  run costs its whole budget. Test with backslashes and a tab in the error text. Not applied: parsing the log once
  instead of twice per run.
- `/code-review medium d9e0d44..HEAD`; applied: the idle message goes through `printf '%s'` (dash's `echo` still
  changed backslashes in the error text, and the new test had pinned the changed text; it now checks the exact
  original), the charge line is split with one `read -r`, `--charge` prints the cost unrounded (rounding per run
  would let the total drift below the real cost), and an unreadable log is named on stderr when the budget is
  charged. Kept: a missing log costs the whole budget (cautious on purpose).
- Last `/code-review medium f741de2..HEAD`: no fix needed; nothing breaks the cost cap or the spec. Kept: `spent` is
  rounded to cents per run (at most about 0.09 $ over 18 runs against a 100 $ cap), whitespace at the edges of an
  error text is trimmed by `read`, message wording for an unreadable log, number format of the charge line,
  backslashes in a user-chosen `--out` path in echo messages.
- Final code 05e56f0: real f5 run under `LC_ALL=de_DE.UTF-8` (budgets `4.00`/`6.65`, both builders scored, report
  printed, 2.07 $, exit 0); real `kein-modell --trials 2` run (all runs left out as "no model call", stopped after
  two base runs, "not started: cli-head-2", 0 $, exit 2); `/security-review` on the final state: no findings.
- `/simplify` on 6f0e9b4..05e56f0 (four agents); applied: the result JSON no longer carries `endedWithResult` and
  `modelCalled` (nothing reads them since `--charge`), the fallback sets `kind`/`cost`/`error` directly. Not applied:
  `<<<` and `declare -A` (not POSIX sh), JSON instead of the charge line (would bring back echo/jq in the shell),
  `case` instead of `eval` on the fixed words base/head, not-started names from recorded runs instead of `left`
  (`left` is right at every stop and tested), a helper for the run name.
- `/code-review medium 05e56f0..HEAD` on the simplify commit: no fix needed, nothing breaks the cost cap or a run.
  Kept: the report's cost column shows the logged cost while a stopped run is charged at least its budget, the
  charge line is trusted when `--charge` exits 0, a missing log costs the whole budget, the log is parsed twice.
- Final code 2aa8298: real f5 run under `LC_ALL=de_DE.UTF-8`: budgets `4.00`/`7.21`, both builders scored, report
  printed, 1.57 $, exit 0. Full E2E after the last code change: 39 pass, 0 fail, 1 skipped (engines test of the
  previous plan).
- `/simplify` on 05e56f0..2aa8298 (four agents): two agents independently found the direct fallback restated the
  `--charge` line format; restored the single `read` path (the reviewed 05e56f0 form). Not applied: moving the
  unreadable-log fallback into `score.mjs` (a node crash must still be covered in the shell). The removed result
  fields stay removed.
- Final code 50da51d (`run.sh` identical to 05e56f0, `score.mjs` as in 2aa8298): full E2E right after its commit,
  39 pass, 0 fail, 1 skipped; acceptance paths checked again: `--max-cost-usd x` gives the usage line and exit 1,
  `report.mjs /tmp/gibt-es-nicht` says "not a folder" and exits 1, and a real f5 run under `LC_ALL=de_DE.UTF-8`
  (see the run's output in the session) passed; `/code-review medium 2aa8298..50da51d`: no new bug (the remaining
  points were kept before); `/security-review` on 50da51d: no findings.
- The real f5 run on 50da51d reported 8.00 $ (real cost 1.78 $): claude wrote a `command_lifecycle` line after its
  final result line, so the head run counted as "not ended on its result line" and was charged its whole budget
  (7.08 $). f5 set back to false. Fix: `endedWithResult` looks at the last conversation message (assistant, user or
  result), not at status lines after it; the real log now charges 0.86 $. Test for a status line after the result.
- `/code-review medium 9adcc9a..HEAD`: the allow-list (assistant/user/result) treated every unknown line after a
  result as harmless, the unsafe direction for a cost cap. Now a deny-list: only known trailing status lines
  (`command_lifecycle`, the only type seen after a final result in all 17 real logs of this session) are skipped,
  anything else still means the session went on. Test for an `api_retry` line after the result.
- `/code-review medium 692297b..HEAD`: no fix to the rule. It now worries about overcharging (a new harmless status
  type after the result costs the whole budget), the previous round about undercharging; for a cost cap the
  overcharge side is the safe one, and the deny-list is easy to extend when a new type shows up in a real log.
  Applied: the `--charge` comment names the rule, the api_retry test ends with exit 0 and checks the exit code.
- Final code 284d429: real f5 run under `LC_ALL=de_DE.UTF-8`: budgets `4.00`/`7.06`, both builders scored, report
  printed, total 1.89 $ (under 8 $), exit 0; both logs end on their result line. `/security-review` on 284d429: no
  findings. Full E2E after the last code change: 41 pass, 0 fail, 1 skipped. f5 set to true again.
- `/simplify` on 9adcc9a..284d429 (four agents): no change. Altitude and efficiency: none. Not applied: a shared
  result-line helper (would mostly refactor older tests outside this diff), inlining the one-element
  `TRAILING_STATUS` set (it is the place to add a status type a real log shows), merging the two new tests (they
  expect opposite charges).

## Acceptance fix (f4)
- Independent acceptance failed f4: a malformed result JSON made `report.mjs` crash with a raw `SyntaxError` stack
  trace that did not name the file. Reproduced with a cut-off `cli-head-3.json`. Fixed: each result file is read
  on its own; invalid JSON or a file without fixture, version base|head and e2e/hidden scores stops the report
  with one line `report.mjs: <file> is not valid JSON (...)` / `... is not a harness result (...)` and exit 1. All
  error exits go through one `fail()`. Tests for a cut-off and a non-result file (one line, file named, exit 1, no
  stack). f4 step rerun: table as before, exit 0; the real results of the last f5 run still report. f4 true again.
- `/simplify` on the f4 fix (four agents; the range cd9596c..HEAD also holds the merged wissen-aufraeumen plan,
  whose findings are out of scope here): a read error is now named as such, not as invalid JSON; the test copies
  the fixtures with `cpSync`. Not applied: dropping the field check (a valid but wrong file would otherwise crash
  later with a raw TypeError, the acceptance failure again), writing results via a temp file in `run.sh`
  (`run.sh` already removes the file when scoring fails).
- `/code-review medium 3b58914..HEAD`; applied: V8 quotes the broken source with its newlines in the parse error,
  so a multi-line broken file gave a multi-line message; whitespace is now collapsed, the error stays one line.
  Tests for a multi-line broken file and a valid object with a wrongly typed score. Correction to the note above:
  the usage line keeps its own form without the `report.mjs:` prefix; every other error goes through `fail()`.
  Not applied: skipping a broken file instead of stopping (acceptance asks for a non-zero exit), checking every
  field `score.mjs` writes, value ranges of the scores.
- `/code-review medium 50a2989..HEAD`; applied: a valid file with a text `costUsd` still crashed with a raw
  TypeError, so the check now also requires `trial`, `costUsd`, `minutes`, `questions`, `changedLines` as numbers;
  the one-line rule moved into `fail()` and replaces only line breaks (spaces in quoted JSON stay). Tests pin the
  exact one-line text and cover a text cost. Not applied: escaping `|` in fixture names (the harness names them).
- `/code-review medium 8ca742e..HEAD`; applied: `fail()` also folds a lone carriage return; the multi-line test no
  longer pins V8's wording (Node versions differ) and uses CRLF; the wrongly-typed and text-cost cases are built
  from a parsed fixture, so they test only the one bad field, with a check that the unchanged fixture reports.
  Not applied: a file missing a number field stops the report (acceptance asks for a non-zero exit on a broken
  file), type checks for `ref`/`profile` (the harness writes them), line breaks in file paths.
- `/code-review medium 6b9bf14..HEAD`; applied: a CR-only case (checked: it fails with the old LF-only folding),
  the broken-source cases check that the quoted source is on the one line, the control test checks that the
  fixture-built file is counted, one constant for the fixture folder, `[\r\n]` without a redundant `+`. Not
  applied: U+2028/U+2029 folding, building the test table lazily.
- `/simplify` on 50a2989..HEAD (four agents); applied: the CRLF and CR-only cases are one mixed case (checked: it
  still fails with the old LF-only folding), the non-result case no longer pins the whole field list. Not applied:
  dropping the number check (a text cost would crash with a raw TypeError again), a temp file in `run.sh`
  (outside this diff; it already removes the file when scoring fails), a shared setup helper for two tests.
- `/code-review medium 7072e3e..HEAD`; applied (tests only): the line-break case holds a lone LF, a CRLF and a lone
  CR (checked: it fails with LF-only and with CR-only folding, passes with the real one) and its expectation no
  longer depends on V8's wording. Not applied: U+2028/NEL folding and whitespace in paths (the harness writes
  neither), per-field messages in the type cases (they build on a fixture the control test shows to be valid).
- `/code-review medium ca7b3b6..HEAD`: the wording-free expectation no longer showed that the quoted source survives
  the folding. New test: it takes node's own JSON.parse message for the same content, folds it, and compares the
  whole output line exactly, so it holds on any Node version (checked: fails when fail() keeps only the first line
  and when it joins lines without a space). Not applied: U+2028/NEL (the harness does not write them).
- `/code-review medium d5079ed..HEAD`; applied: the exact-message test runs report.mjs with `process.execPath`
  (same node as the test, so "any Node version" holds) and asserts the content is really broken; `fail()` also
  folds U+0085, U+2028 and U+2029 (checked: a raw U+2028 no longer reaches the output). Not applied: an
  independent literal expectation (the mutation checks above show the comparison catches wrong folds), stderr
  noise from NODE_OPTIONS, merging the two tests that share the broken content.
- `/code-review medium 89eaffb..HEAD`; applied (tests only): the exact-message test folds with the same separator
  set as `fail()`, a U+2028 case was added (checked: it fails with the old CR/LF-only folding) and the one-line
  check counts U+0085/U+2028/U+2029 as breaks. Not applied: `process.execPath` in the other report tests, stderr
  noise from NODE_OPTIONS, folding paths differently from parse messages, exporting the fold helper.
- `/code-review medium c92c95e..HEAD`: no code bug; test-coverage remarks only (U+0085/U+2029 cases, mirror check)
  kept as they are. `/simplify` on 89eaffb..HEAD: the test's two copies of the separator set are one `lineBreaks`
  constant now. Not applied: dropping `assert.ok(parseError)` (the code review asked for it), exporting `fail()`
  (report.mjs runs on import). `/security-review` on d5079ed..HEAD: no findings.
- `/code-review medium 255b18b..HEAD`: the shared `lineBreaks` constant had made the one-line check swallow
  whitespace-only lines (its `\s*` around a break). Now one list of break characters with two regexes: `folded`
  (as `fail()` applies it) and `breakRuns` (to count lines; a line of spaces counts). Not applied: a module shared
  with report.mjs (report.mjs runs on import), NEL/U+2029 cases, the mirror nature of the exact test (the one-line
  check covers it independently).
- `/code-review medium 4ef4b1f..HEAD` on the last code commit 33492c1: no correctness bug; the remaining points
  (shared module, mirror check, NEL/U+2029 cases, string-built regexes, leading break) are cleanup or coverage and
  stay as they are. Full E2E after 33492c1: 70 pass, 0 fail, 1 skipped. report.mjs unchanged since c92c95e, which
  `/security-review` (d5079ed..HEAD) covered: no findings.
- `/simplify` on 255b18b..33492c1 (test file only): reuse, efficiency and simplification found only the separator
  set shared with `fail()` (cannot be imported, report.mjs runs on import) and suggested going back to two inline
  literals (the previous round asked for one list; kept). The altitude agent reported late (see the next entry);
  meanwhile judged directly: one list, two regexes (fold and count) is the right depth. No change.
- The altitude agent reported after all: it suggests sharing the fold with the test. Not applied: report.mjs runs on
  import, and a separate module only for a test copy of one regex would change production code for no behaviour.
- `/simplify` on 255b18b..HEAD, all four agents awaited before this note: reuse none, efficiency none,
  simplification only the known export from report.mjs (not importable), altitude only "literals instead of a
  string-built class" (minor; would bring back two copies). No change; code unchanged since 33492c1.
- `/code-review medium 255b18b..9244962` on the final state: no correctness bug in the changed code. Kept: the exact
  test mirrors fail()'s fold (the one-line check is the independent part), \v/\f and NEL/U+2029 cases (the harness
  writes no such result files), the `g` flag on `folded` (used only with replace), an `import.meta.url` guard in
  report.mjs to share the fold (a production change only for a test copy). Fixed the contradictory note on the late
  altitude agent above.

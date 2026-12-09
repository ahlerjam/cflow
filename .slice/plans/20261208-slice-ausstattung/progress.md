# Progress 20261208-slice-ausstattung

## Done
- f1 `scripts/run-settings.mjs`; the run skill writes `<out>/<id>-settings.json` with it before the builder starts
  (step 4) and uses it for builder, resumes, acceptance and gardener. Tests: `ausstattung f1` (3) in e2e.test.mjs.
- f2 setup proposes `builderPlugins`; README marker table, profile section. Test: `ausstattung f2`.
- f3, f6 builder skill: design knowledge for screens, one fix round in the finish. Tests: `ausstattung f3`, `f6`.
- f4 real `claude -p` start on haiku with generated settings (sandbox off, as the other session tests): init line
  lists slice and frontend-design, no superpowers, no cockpit. Claude Code 2.1.311. Test: `ausstattung f4`.
- f5 changelog section in README, pointer in GUIDE; version 0.14.0 was already set; CI version check against
  `git merge-base main HEAD` passes (0.13.1 -> 0.14.0); `claude plugin validate --strict` passes.

## Decisions (reversible)
- A marker without `builderPlugins` keeps every installed plugin except superpowers and cockpit, so repos set up before
  0.14.0 keep their language servers; `[]` means slice alone. Plugins listed explicitly stay on even if they are
  superpowers or cockpit (the eval harness can measure with and without).
- `slice` stays on by name, whatever marketplace it comes from.
- Profile entries in `enabledPlugins` (Playwright false) are kept; `builderPlugins` never switches a plugin on.

## Later
- Altitude: the builder rules name `frontend-design` instead of leaving it to `taste`; the spec and f3 ask for it in
  the builder skill, so it stays.
- Altitude: the default-off plugins are names in `run-settings.mjs` rather than `enabledPlugins` entries in the
  profiles; profile keys need the exact `name@marketplace`, names catch every marketplace.
- Efficiency: the f4 test starts a real haiku session (about 0.01 $), because that is the feature's step.

- Review: the readiness check warns about a missing language server only by the enabled plugins; it could also
  check that `builderPlugins` keeps the `*-lsp` plugin.
- Second review: a `builderPlugins` value that is not a list (a string) falls back to the pre-0.14.0 default without a
  warning; a failed `run-settings.mjs` leaves `<id>-settings.tmp` and the previous `<id>-settings.json`; the f5 test
  prefers `origin/main` over a local `main` that may be ahead.
- Suggestion: `evals/harness/run.sh` starts its builders with `.claude/slice-run.json` directly, without
  `run-settings.mjs` and `--strict-mcp-config`; to measure 0.14.0 as real runs behave (and "with and without
  superpowers", as the spec's decision says), the harness should write its settings the same way.

## Finish
- Review base: `49c28b3` (the run's start). The parent of the `slice: plan` commit also holds the evals merge that came
  in after the plan commit (`report.mjs`), which is not this plan's work.
- /simplify: gardener writes `<settings>` before step 4 reuses it (it pointed at a file not yet written); tests share
  `baseProfile()` and `builderSettings()`. Full E2E afterwards: 1 regression, the changelog named the removed mailbox
  script and broke `messages f5`; reworded, rerun green.
- /code-review medium 49c28b3..HEAD, one fix round: `<settings>` is written fresh before every start and restart (via a
  temp file and `mv`), the gardener uses the base settings again as before 0.14.0; bare names in `builderPlugins` match
  any marketplace; a wrong `plugin list` shape gives a `run-settings:` message; f4 skips when `claude plugin list`
  fails, f5 skips its version comparison on main, `section()` asserts its markers.
- Second review (9bcabeb..HEAD, fixes only): the gardener writes the filtered `<settings>` itself again (with the base
  it would have run with superpowers on), the restart rule writes `<settings>` before it branches, the bare-name test
  checks the whole `enabledPlugins`, setup and README match. The rest went to `## Later`.
- /security-review not needed: the diff touches no authentication, secrets, network input or user-submitted data;
  `run-settings.mjs` reads local JSON files only.
- Spec check after the review: "MCP stays minimal … more servers only per project in the marker" had no feature and
  was missing; builders loaded every server of the person, about 35 claude.ai connectors included. Now builder and
  acceptance run with `--strict-mcp-config` (docs: cli-reference, agent-sdk `strictMcpConfig`): Context7 always,
  Playwright for screens, plus the new marker field `builderMcp`. The f4 session test shows `mcp_servers` = context7
  only on Claude Code 2.1.311. The gardener still has no `--mcp-config` and loads the person's servers (unchanged).
- Final full E2E (node --test plugins/slice/tests/*.test.mjs) after the last code change: 81 tests, 80 pass, 1 skipped
  (stand-sicherheit f1, engines), 0 fail. No screens in this plan (type library, no `ui` feature), so no screenshots.

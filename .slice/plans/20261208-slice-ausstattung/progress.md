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

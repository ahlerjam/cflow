Type: library

# Builders get a controlled set of skills and tools, and slice ships as 0.14.0 (issue #19)

Today a local builder inherits every plugin installed on the machine (slice never uses `--bare`), including plugins
whose hooks ask questions (superpowers wants "brainstorming before any creative work"), while cloud builders get none.
This plan gives builders a chosen list and finishes the 0.14.0 release. Epic #22.

## What users get
- A marker field `builderPlugins` (list of `name@marketplace`). `setup` proposes it from the installed plugins
  (e.g. frontend-design, context7, the language servers). Builders run with exactly these plus slice; all other
  installed plugins are disabled in the builder's settings.
- Plugins with conversational or UI hooks (superpowers, cockpit) are off in builders by default.
- Features with screens load the frontend-design skill (when listed) and `taste`, and read `DESIGN.md` and the design
  notes in `.slice/wissen/`.
- MCP stays minimal: the pinned headless Playwright server and Context7; more servers only per project in the marker.
- Cloud builders get the same plugin list (Claude Code 2.1.335 loads plugins from the repo's `.claude/skills` in cloud
  sessions); the README marks this as untested until a cloud run confirms it.
- The builder's finish step stops polishing: after `/simplify` and `/code-review` it fixes the findings once; a
  second review only checks those fixes for correctness. Remaining style or edge-case remarks go to `progress.md`
  under `## Later` instead of new commits. (Observed 09.12.2026: plan evals spent about an hour and 36 $ on 17
  small commits for one feature, each review round finding a new detail.)
- Version 0.14.0 with README, GUIDE and a short changelog of everything in epic #22.

## Decisions (Jonas, 08.12.2026)
- Skills generously, MCP servers minimally (tool definitions always cost context, skills only their description).
- superpowers and cockpit off in builders by default; the eval harness measures with and without.
- MCP skills are not used: they do not run in `claude -p`.
- A script `scripts/run-settings.mjs <marker> <base-profile> <installed.json>` writes the builder settings: the base
  profile plus `enabledPlugins` false for every installed plugin not in `builderPlugins` (slice always stays on).
  `installed.json` is the output of `claude plugin list --json`.
- Version: 0.14.0 in plugin.json; the CI version check must pass.
- Finish rule (Jonas, 09.12.2026): one fix round after review, then only correctness; added to this plan before it started.

## Quality bar
- `testCommand` green; fixture tests for run-settings.mjs.
- README states the tested Claude Code version and every not-yet-tested part (cloud messages, cloud plugin list).

## Context
`skills/setup/SKILL.md`, `skills/run/SKILL.md` (builder command, profiles), `skills/slice/SKILL.md`, `skills/taste/`,
`profiles/*.json`, `mcp/*.json`, README.md, GUIDE.md.

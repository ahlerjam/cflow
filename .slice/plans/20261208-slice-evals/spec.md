Type: library

# Evals show whether a slice version is better (issue #21)

slice 0.13's README admits that "better than Claude Code alone" is not proven (one pair, 16 vs 15 points). This plan
adds automatic evals. Epic #22.

## What users get
- A `claude plugin eval` suite in `plugins/slice/evals/` that checks the skills cheaply: the right skill answers the
  right sentence (e.g. "baue mir ein CLI" in a set-up repo goes to `shape`, "zeig meine Pläne" to `run`, a UI file to
  `taste`) and their output has the required parts.
- CI runs that suite on every pull request in cflow, with pinned model and judge model and a cost cap of 20 $ per run
  as an emergency brake.
- A fixture harness `plugins/slice/evals/harness/` that builds small fixture repos (one CLI, one web page, one HTTP API,
  each with a ready plan and a hidden reference spec) with two slice versions, 3 trials each, and writes a comparison
  report: passing E2E steps, hidden requirements met, cost, duration, questions to the person, diff size.
- The release workflow runs the harness automatically before a release and attaches the report.

## Decisions (Jonas, 08.12.2026)
- Everything runs automatically; no manual eval step. Costs still arise (every run is real model calls); caps are only
  emergency brakes: 20 $ per CI eval run, 100 $ per release comparison.
- Start with 10 cases from real slice failures and grow to 20–50 later.
- Differences under 3 percentage points count as noise (Anthropic measured 6 points from infrastructure alone).
- Each later plan (messages, memory, cleanup, equipment) can be measured with and without via harness flags.
- CI secret name: `ANTHROPIC_API_KEY`. The harness never prints it.
- `claude plugin eval` runs in an empty workspace without `.claude/`; cases that need the marker write it with the
  case's scaffold script.

## Quality bar
- `claude plugin eval plugins/slice --runs 1` loads every case without error.
- The harness has a `--dry-run` that lists what it would run without model calls; node tests cover its report format.
- Workflows parse as YAML and use pinned action versions like the existing ones.

## Access
- ANTHROPIC_API_KEY (CI only; locally the logged-in Claude Code is used)

## Context
`.github/workflows/ci.yml` (validate, plugin tests, version check), `.github/workflows/release.yml`.
Docs: https://code.claude.com/docs/en/plugin-evals, https://www.anthropic.com/research/demystifying-evals-for-ai-agents,
https://www.anthropic.com/engineering/infrastructure-noise

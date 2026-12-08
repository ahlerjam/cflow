Type: library

# Builders learn across plans and slice cleans up after itself (issues #17, #18)

Today every builder starts from zero: it only knows the plan's `progress.md` and `.slice/decisions.md`. And slice
leaves run branches, live refs and logs behind forever. This plan adds a small shared memory and a cleanup. Epic #22.

## What users get
- A shared memory `.slice/wissen/` on the agent branch: an `INDEX.md` of at most 100 lines (current state, where
  things are, verified rules) plus a few topic files. Builders read `INDEX.md` at start and write to it while they work.
  The second plan in a repo starts the app from it without searching again.
- Before every plan, a script removes stale run worktrees, merged run branches older than 7 days, ended lock refs and
  logs older than 14 days under the slice cache. It prints what it removed; `--dry-run` only lists.
- A gardener session runs only when `.slice/wissen/` needs it (`INDEX.md` over 100 lines, or notes without date and
  origin, or two notes that contradict): it checks notes against the last run's transcript, fixes wrong ones, merges
  duplicates, never deletes (leaves a one-line "moved to <file>" stub), marks contradictions, and commits
  `slice: wissen` on its own.
- "Pflege starten" creates a maintenance plan for code and docs (duplicate code, rule drift, stale docs) that runs
  through the normal gate. It never runs on a schedule.
- `setup` offers a `REVIEW.md` for the project (what counts as Important, at most five Nits, what to skip), which
  `/code-review` reads since Claude Code 2.1.333.

## Decisions (Jonas, 08.12.2026)
- Memory is the minimal version; its effect is measured by the eval plan. If it brings no measurable gain it is removed.
- Builder instructions say what the memory is for (knowledge the next builder needs that the code does not show), not
  how to format it. Light conventions only: one lesson per file with a summary line, a date and the origin (plan id,
  commit), update instead of duplicate, delete notes that turn out wrong, nothing the code already shows. Progress and
  memory claims need a command or test result from the session as evidence.
- Findings that matter to humans (e.g. a new start command) become a `## Needs decision` entry proposing a change to
  `CLAUDE.md` or `docs/`; builders cannot write `.claude/`.
- Not Claude Code's auto memory (machine-local, not in the cloud, unclear in `-p`).
- Risk of memory poisoning: every note carries its origin; the acceptance sees the diff of `.slice/wissen/` before
  the merge; the gardener checks notes against transcripts.
- A check script `scripts/wissen-check.sh <dir>` decides whether the gardener runs: exit 0 fine, exit 2 needs the
  gardener, with one reason per line.
- Cleanup script: `scripts/cleanup.sh [--dry-run] <repo>`; it never touches the person's checkout, the default branch,
  the agent branch, unmerged branches or a running plan's worktree.

## Quality bar
- `testCommand` green with fixture tests for both scripts.
- The gardener and the maintenance plan never change `features.json` of another plan and never delete files.

## Context
`skills/run/SKILL.md` (run steps, worktree removal), `skills/slice/SKILL.md` (Start, Rules), `skills/setup/SKILL.md`,
`scripts/live.sh`. Sources: https://www.anthropic.com/research/components-of-agent-memory,
https://code.claude.com/docs/en/memory, https://openai.com/index/harness-engineering/,
https://platform.claude.com/cookbook/managed-agents-cma-dreaming-with-a-dynamic-workflow

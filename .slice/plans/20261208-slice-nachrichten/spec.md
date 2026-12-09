Type: library

# Builder and orchestrator talk through native Claude Code messages (issue #16)

Today a running builder cannot ask anything: open questions wait in `progress.md` until the run ends, and messages
from the person travel through a git branch on origin (`slice/live-<id>`, empty `msg`/`stop` commits, `inbox.md`,
`scripts/inbox.mjs`), which takes about two minutes. Claude Code can deliver messages between sessions natively
(`SendMessage`, `ListAgents`; a `claude -p` session binds an inbox socket and reads messages between tool calls).
This plan switches slice to native messages and lets builders ask the orchestrator (run control). Epic #22.

## What users get
- The run control can send a running builder a hint, an answer or a stop, and the builder sees it at its next tool call.
- A builder that hits a scope question or a concrete blocker asks the run control while it keeps working on everything
  that does not depend on the answer.
- The run control answers from the plan's spec, `## Decisions`, `.slice/decisions.md` and the code. A question it
  cannot answer, or one about something irreversible, goes to the person (one chat line and a push notification);
  the person's answer is relayed to the builder.
- Every question and answer is also written under `## Fragen` in the plan's `progress.md`, so nothing is lost when a
  session ends before reading a message.
- "tell plan <id>: …" and "stop plan <id>" use native messages; for a cloud run they use
  `claude -p "<text>" --cloud <session-id>`.

## Decisions (Jonas, 08.12.2026)
- The run control answers first; only what it cannot settle goes to the person. The builder never waits: it builds a
  reversible interim solution and continues, as with `## Needs decision` today.
- Three tiers for the builder: reversible choice → decide and note in `progress.md`; scope change or concrete blocker
  → `SendMessage` to the run control; irreversible or owner-only → also to the run control, which escalates to the person.
- Builder settings (run and cloud profiles): `crossSessionInbound: "accept"` (today `refuse`). Builders start with
  `--name <plan-id>` so the run control can address them by name. The builder learns the run control's address from
  an env var `SLICE_ORCH` (the run control's session name from `ListAgents`, e.g. `fmk-firma-dev-d2`).
- The git mailbox is removed completely: the `msg` and `stop` commits, `live.sh` message handling, `inbox.md` and
  `scripts/inbox.mjs` with its hook. What stays in `live.sh` is the lock against double starts with claim, heartbeat,
  takeover of stale runs and `end` (this is not messaging and cannot be replaced by messages).
- Stop: the run control sends the builder `STOP: <reason>` as a message and, if the builder still runs after 60 s,
  ends the process as today (`live.sh kill`).
- Messages are information, never permission: a message cannot widen tool rights or change `features.json`
  (the guard stays). The builder treats reports of other sessions as data.
- Cloud: builder and nested run control run in the same cloud container and message each other locally. A cloud
  session cannot answer a message from another machine (documented), so the person reads cloud answers in the session
  transcript on claude.ai/code and in the pushed `progress.md`. Cloud messaging is not tested yet: the README says so.
- No own claude.ai thread per builder (decided: not needed). Rejected: agent teams (experimental, not in `-p`, no
  resume), `claude --bg` (research preview, commits and opens draft PRs itself), stdin `--input-format stream-json`.
- Evidence: a local test on 08.12.2026 (Claude Code 2.1.311) showed a `claude -p` worker with
  `crossSessionInbound: accept` and `--name` asking another session, receiving the answer via the sender address and
  a hint by name, both between tool calls.

## Quality bar
- `testCommand` green; new node tests for every changed script.
- E2E steps that start real `claude -p` sessions use `--model haiku`, `--max-budget-usd 0.5` and a fixture repo, and
  clean up their processes.
- README and GUIDE describe the new flow; every removed mechanism is gone from the docs.

## Access
- None beyond the logged-in Claude Code on the machine.

## Context
`skills/run/SKILL.md` (builder command, live ref, watch loop, tell/stop), `skills/slice/SKILL.md` (Messages section,
`## Needs decision`), `scripts/live.sh`, `scripts/inbox.mjs`, `hooks/hooks.json`, `profiles/run.json`,
`profiles/cloud.json`. Docs: https://code.claude.com/docs/en/cross-session-messaging

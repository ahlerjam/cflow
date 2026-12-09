# Progress 20261208-slice-nachrichten

## Notes
- Real-session E2E tests (f2, f3) start the fixture sessions with `profiles/run.json` but with the sandbox switched
  off (written to a settings file in the fixture). Reason: a sandboxed `claude -p` started from inside this run's
  sandbox hangs on its first Bash call (tried with the plain profile, also as a bare `claude …` command). Everything
  else of the profile, including `crossSessionInbound: accept`, applies.
- Stop without the live ref: the builder ends a `STOP:` message with a last commit `slice: stopped <reason>`; a stopper
  that has to kill a local builder after 60 s writes that commit itself. The run control reads it on exit (step 6)
  and halts instead of resuming; "check my plans" does the same. This replaces the `stopping` state.
- `## Fragen` in progress.md replaces `## Replies`: questions the builder asks and messages it gets, with answers.
  The builder is the only writer of progress.md while it runs; the run control's answers land there through it.
- `<orch>` is read from the header line of `ListAgents` ("This session is <name>"), checked on 2026-12-09.
- Cloud: `cloud-run.sh` starts the nested run control as `slice-run-<id>` with `crossSessionInbound: accept` and
  `SendMessage`/`ListAgents` allowed; the launcher task forwards messages from the person to the builder (and a STOP
  also to the run control).
- Both run profiles now allow `SendMessage` and `ListAgents`; without them a `dontAsk` builder could not ask.
- Found and fixed in `live.sh`: a takeover claim wrote the previous holder's note instead of its own (`describe`
  overwrote the `note` variable of `claim`).

## Suggestions
- Repos set up before this version keep `crossSessionInbound: refuse` in `.claude/slice-run.json`; the readiness gate
  now names `setup` for them. An automatic migration could be a later change.

## Fragen

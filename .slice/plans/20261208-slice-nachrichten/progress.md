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

## Finish
- Review range: `34f9129..HEAD`, this run's own commits. The base commit of `slice: plan 20261208-slice-nachrichten`
  (7a1df71) lies before the evals plan, whose 70 commits were merged and reviewed in that plan's run.
- /simplify (4 agents): applied the reuse of `cloudFixture`/`run`, one git call in `describe`, `put` in one line, the
  halt recipe only in step 6, a stop mark written before the kill (it removed a race between kill and the stop
  commit), a single STOP path in the cloud, the f4 test over its whole section. Skipped: readiness polling and
  parallel live-session tests (more flakiness than gain), naming the local run control by a fixed name (an
  interactive session cannot set its own), a general profile check in `setup` (outside this plan).
- /code-review medium: applied the stop commit counting only from the current builder call, removing a leftover stop
  mark on restart, both stop signs in "check my plans", a warning when the run control itself refuses messages,
  skipping `msg`/`stop` commits of older versions in `live.sh` (a cloud run pinned to an older release can still hold
  a ref; new test), the cloud start wording and the delays in the README. Not fixable here: a builder under `/goal`
  may go on after `STOP:`; the 60 s kill (local) and the run control (cloud) end it; documented.
- Security (subagent, since `/security-review` asks before it runs and cannot under `dontAsk`): applied no secrets or
  outside files in run-control answers, the launcher forwards only messages from another machine, the builder acts
  only on `SLICE_ORCH` or the person, free text goes to the cloud through a file instead of the command line, and the
  stop reason is written with the Write tool or stripped of quotes. Not applied: a hard stop through the live ref for
  cloud runs, since the spec removes the stop commits; a `SendMessage` deny cannot be scoped to one recipient.

- /security-review (slash command) ran on 2026-12-09 after the last code change (9f0c868), on this run's changes:
  no findings at High or Medium with confidence 8 or more. Areas checked: run and cloud profiles (accept,
  SendMessage, ListAgents), builder to run control messages, cloud-run.sh arguments, live.sh describe and put on
  commit subjects from origin, removed mailbox code, hooks.json.
- Screens: none. The plan is type library and no feature is marked ui, so no 360/1280 px screenshots apply.
- Final E2E after the last code change: `claude plugin validate --strict plugins/slice` passed; `node --test
  plugins/slice/tests/*.test.mjs`: 54 tests, 53 pass, 0 fail, 1 skipped (engines test of plan stand-sicherheit, D1).

## Recipe changes
- f2 and f3 start real `claude -p` sessions. Inside the sandboxed acceptance, a session started with
  `--settings plugins/slice/profiles/run.json` hangs on its first Bash call (nested sandbox). Run those steps with
  `node --test --test-name-pattern='messages f[23]' plugins/slice/tests/e2e.test.mjs`, which derives the run profile
  with the sandbox off, or by hand with `jq '.sandbox={"enabled":false}' plugins/slice/profiles/run.json > /tmp/run-nosb.json`
  and `--settings /tmp/run-nosb.json` (README, Messages, questions and stop).

## Suggestions
- A hard emergency stop for cloud runs that does not depend on the launcher forwarding a message.
- Repos set up before this version keep `crossSessionInbound: refuse` in `.claude/slice-run.json`; the readiness gate
  now names `setup` for them. An automatic migration could be a later change.

## Fragen

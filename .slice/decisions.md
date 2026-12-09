# Decisions

- D1 (plan 20261208-slice-stand-sicherheit) f1: Which Claude Code version should the build machine use, given that `engines` needs Claude Code 2.1.323+ while this machine runs 2.1.311?
  Interim: no `engines` field in `plugin.json`; `claude plugin validate --strict` on 2.1.311 rejects the unknown field. README still says "Tested with Claude Code 2.1.318"; the f1 E2E test is skipped with this reason.
  Options: A (recommended) update Claude Code in the dev-desktop image to >= 2.1.323 (npm has 2.1.337), then rerun f1 | B set `>=2.1.311` now and drop `--strict` from `testCommand` | C drop f1
- D2 (plan 20261208-slice-stand-sicherheit) f4: Should the auto-mode check also look at the builder's and the acceptance's result lines, since only the top cloud session runs in auto mode?
  Interim: `cloud-run.sh` reads the last result line of the nested run control only; an auto-mode stop of the builder lands in `<id>-worker.jsonl` and is treated as any other error (halt).
  Options: A (recommended) keep it and add a halt reason "auto mode could not check an action" in step 6 of the run skill when the worker's result line says so | B keep as built | C drop the check

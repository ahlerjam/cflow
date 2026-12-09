# Progress 20261208-slice-wissen-aufraeumen

## Decisions (reversible)
- f2: a script cannot see that two notes contradict. `wissen-check.sh` flags two notes with the same summary (first
  non-empty) line instead, the likely duplicates or contradictions; the gardener then merges them or marks a
  `CONFLICT:` line. `CONFLICT:` lines themselves do not trigger the check, or the gardener would run before every plan
  until a builder resolves them. A note counts as dated with `YYYY-MM-DD` or `D.M.YYYY` anywhere in it and as having an
  origin with the word `origin` (or `Herkunft`); the format stays the builder's choice. Exit 1 is the usage error,
  since exit 2 means "needs the gardener".
- f2: evidence: `node --test --test-name-pattern='wissen f2' plugins/slice/tests/e2e.test.mjs`: 2 pass; the feature
  steps by hand printed `rc=0`, then `INDEX.md: 120 lines (max 100)`, `port.md: no date`, `rc=2`, then
  `no memory yet`, `rc=0`.

## Needs decision

## Suggestions

## Fragen

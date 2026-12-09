# Review instructions

## What Important means here

Reserve Important for findings that break behavior the spec or the tests promise, lose or leak data, open a
security hole, or block a rollback: wrong logic, unhandled errors at input, file, network or process boundaries,
secrets in code, logs or error messages, and tests that were deleted, skipped or weakened. Style, naming and
refactoring suggestions are Nit at most.

## Cap the nits

Report at most five Nits per review.

## Do not report

- Anything CI or the formatter already enforces: lint, formatting, type errors
- Generated files, lockfiles and vendored code
- Plan files under `.slice/plans/`
- Speculative cases the spec does not name, and abstractions without a second caller

## Always check

- Every behavior change has a test that would fail without it
- Claims about behavior cite `file:line`, not an inference from names

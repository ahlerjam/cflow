Type: cli

# count: lines, words and characters of a file

## What users get
- `node count.mjs <file>` prints the number of lines, words and characters of the file, separated by spaces, like
  `wc` without the file name.

## Decisions
- Node.js without dependencies, one file `count.mjs`.

## Quality bar
- Errors go to stderr with a non-zero exit code.

## Access
None.

#!/bin/sh
# Warns about variables whose value looks like a live production key. Never prints a value.
# usage: secrets-check.sh <file>...
# Prints one line per suspicious variable; always exits 0.

if [ $# -lt 1 ]; then
  sed -n '3p' "$0" >&2
  exit 0
fi
for f in "$@"; do
  if [ ! -f "$f" ]; then
    echo "secrets-check: not found: $f"
    continue
  fi
  # C locale: in UTF-8 an invalid byte stops `.*`, and the rest of the value would be printed.
  LC_ALL=C sed -n -E 's/^[[:space:]]*(export[[:space:]]+)?([A-Za-z_][A-Za-z0-9_]*)[[:space:]]*=[[:space:]]*["'\'']?(sk-ant-api|sk_live_|rk_live_|ghp_|github_pat_|xoxb-|AKIA).*/\2/p' "$f" |
    while read -r name || [ -n "$name" ]; do
      case $name in *[!A-Za-z0-9_]*) continue ;; esac
      echo "secrets-check: $f: $name looks like a live key"
    done
done
exit 0

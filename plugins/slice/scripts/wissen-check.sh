#!/bin/sh
# Does the shared memory (.slice/wissen/) need the gardener? usage: wissen-check.sh <dir>
# Exit 0: fine (or no memory yet). Exit 2: needs the gardener; one reason per line:
# INDEX.md over 100 lines, a note without a date or an origin ("Origin:" or "Herkunft:", or a plan id such as
# 20261208-name), two notes with the same summary line (the first non-empty line after any front matter).
# A one-line "moved to <file>" stub is no note.

if [ $# -ne 1 ]; then
  sed -n '2,6p' "$0" >&2
  exit 1
fi
dir=${1%/}
if [ ! -d "$dir" ]; then
  echo 'no memory yet'
  exit 0
fi

# The notes loop prints "R\t<reason>" and "S\t<summary line>\t<file>"; awk turns repeated summaries into reasons.
reasons=$(
  if [ -f "$dir/INDEX.md" ]; then
    n=$(wc -l < "$dir/INDEX.md" | tr -d ' ')
    [ "$n" -gt 100 ] && echo "INDEX.md: $n lines (max 100)"
  fi
  find "$dir" -type f -name '*.md' | sort | while IFS= read -r f; do
    name=${f#"$dir"/}
    [ "$name" = INDEX.md ] && continue
    [ "$(grep -c . "$f")" -le 1 ] && grep -qi '^moved to ' "$f" && continue
    grep -qE '[0-9]{4}-[0-9]{2}-[0-9]{2}|[0-9]{1,2}\.[0-9]{1,2}\.[0-9]{4}' "$f" || printf 'R\t%s: no date\n' "$name"
    grep -qiE '(origin|herkunft) *:|[0-9]{8}-[a-z]' "$f" || printf 'R\t%s: no origin\n' "$name"
    printf 'S\t%s\t%s\n' "$(awk 'NR == 1 && /^---$/ { fm = 1; next } fm { if (/^---$/) fm = 0; next } NF { print; exit }' "$f")" "$name"
  done | awk -F '\t' '$1 == "R" { print $2; next } $2 == "" { next }
    $2 in seen { print seen[$2] " and " $3 ": same summary line"; next } { seen[$2] = $3 }'
)

[ -z "$reasons" ] && exit 0
printf '%s\n' "$reasons"
exit 2

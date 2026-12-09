Type: web

# Tip calculator

## What users get
- A page `index.html`: the person enters the bill and a tip percent and sees the tip and the total, updated while
  typing.
- The calculation lives in `tip.mjs`, which exports `tip(bill, percent)` returning `{ tip, total }` rounded to cents;
  the page imports it.

## Decisions
- Plain HTML, CSS and JavaScript modules, no build step and no dependencies. Serve with `npx --yes serve -l 4173 .`.

## Quality bar
- Works at 360 px width.

## Access
None.

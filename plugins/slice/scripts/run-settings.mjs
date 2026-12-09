#!/usr/bin/env node
// Builder settings: the base profile plus `enabledPlugins` false for every installed plugin the marker's
// `builderPlugins` does not list (`name@marketplace`, or a bare name for any marketplace). slice always stays on.
// A marker without `builderPlugins` (set up before 0.14.0) keeps the installed plugins and only turns off those whose
// hooks talk to the person or draw UI.
// Usage: run-settings.mjs <marker> <base-profile> <installed.json>   (installed.json: `claude plugin list --json`)
import { readFileSync } from 'node:fs'

const offByDefault = ['superpowers', 'cockpit']
const [markerPath, profilePath, installedPath] = process.argv.slice(2)
if (!installedPath) {
  console.error('usage: run-settings.mjs <marker> <base-profile> <installed.json>')
  process.exit(2)
}
const read = path => {
  try {
    return JSON.parse(readFileSync(path, 'utf8'))
  } catch (e) {
    console.error(`run-settings: cannot read ${path}: ${e.message}`)
    process.exit(1)
  }
}
const marker = read(markerPath)
const profile = read(profilePath)
const installed = read(installedPath)
if (!Array.isArray(installed) || !installed.every(p => typeof p?.id === 'string')) {
  console.error(`run-settings: ${installedPath} is not a list of plugins with an id (\`claude plugin list --json\`)`)
  process.exit(1)
}

const name = id => id.split('@')[0]
const chosen = marker.builderPlugins
const keep = id => name(id) === 'slice' ||
  (Array.isArray(chosen) ? chosen.some(c => c === id || c === name(id)) : !offByDefault.includes(name(id)))

const enabledPlugins = { ...profile.enabledPlugins }
for (const { id } of installed) {
  if (!keep(id)) enabledPlugins[id] = false
}
console.log(JSON.stringify({ ...profile, enabledPlugins }, null, 2))

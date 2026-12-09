// Turns the result files of run.sh into a Markdown comparison of the base and head slice versions.
import { readFileSync, readdirSync, statSync } from 'node:fs'
import { join } from 'node:path'

const NOISE_PP = 3

// One line even when a message quotes broken source (V8's JSON errors keep its line breaks).
function fail (message) {
  console.error(`report.mjs: ${message.replace(/\s*[\r\n\u0085\u2028\u2029]\s*/g, ' ')}`)
  process.exit(1)
}

const dir = process.argv[2]
if (!dir) {
  console.error('usage: report.mjs <results-dir>')
  process.exit(1)
}

if (!statSync(dir, { throwIfNoEntry: false })?.isDirectory()) fail(`not a folder: ${dir}`)

const isScore = s => Number.isFinite(s?.passed) && Number.isFinite(s?.total)

function readResult (file) {
  let text, r
  try {
    text = readFileSync(file, 'utf8')
  } catch (e) {
    fail(`${file} cannot be read (${e.code ?? e.message})`)
  }
  try {
    r = JSON.parse(text)
  } catch (e) {
    fail(`${file} is not valid JSON (${e.message})`)
  }
  const numbers = ['trial', 'costUsd', 'minutes', 'questions', 'changedLines']
  if (typeof r?.fixture !== 'string' || !['base', 'head'].includes(r.version) || !isScore(r.e2e) || !isScore(r.hidden) ||
    !numbers.every(k => Number.isFinite(r[k]))) {
    fail(`${file} is not a harness result (needs fixture, version base|head, e2e and hidden scores, ${numbers.join(', ')})`)
  }
  return r
}

const results = readdirSync(dir).filter(f => f.endsWith('.json')).sort().map(f => readResult(join(dir, f)))
if (results.length === 0) fail(`no result files in ${dir}`)

const mean = xs => xs.length ? xs.reduce((a, b) => a + b, 0) / xs.length : NaN
const pct = s => s.total ? 100 * s.passed / s.total : 0
const refOf = v => results.find(r => r.version === v)?.ref ?? '-'
const trialsOf = v => new Set(results.filter(r => r.version === v).map(r => r.trial)).size

function stats (fixture, version) {
  const rs = results.filter(r => r.fixture === fixture && r.version === version)
  return {
    e2e: mean(rs.map(r => pct(r.e2e))),
    hidden: mean(rs.map(r => pct(r.hidden))),
    cost: mean(rs.map(r => r.costUsd)),
    minutes: mean(rs.map(r => r.minutes)),
    questions: mean(rs.map(r => r.questions)),
    lines: mean(rs.map(r => r.changedLines))
  }
}

const show = (n, digits = 0) => Number.isNaN(n) ? '-' : n.toFixed(digits)
const pp = (a, b) => {
  if (Number.isNaN(a) || Number.isNaN(b)) return '-'
  const d = b - a
  return `${d >= 0 ? '+' : ''}${d.toFixed(1)}${Math.abs(d) < NOISE_PP ? ' (noise)' : ''}`
}

const lines = [
  `# slice harness: base ${refOf('base')} vs head ${refOf('head')}`,
  '',
  `${trialsOf('base')} trial(s) for base, ${trialsOf('head')} for head; scores in %, other columns are means per run. ` +
    `Builder profile: ${[...new Set(results.map(r => r.profile ?? 'unknown'))].join(', ')}.`,
  '',
  '| Fixture | E2E steps passed base | head | Δ pp | Hidden requirements met base | head | Δ pp | Cost $ base | head | Minutes base | head | Questions base | head | Changed lines base | head |',
  '|---|--:|--:|--:|--:|--:|--:|--:|--:|--:|--:|--:|--:|--:|--:|'
]
for (const fixture of [...new Set(results.map(r => r.fixture))]) {
  const b = stats(fixture, 'base')
  const h = stats(fixture, 'head')
  lines.push(`| ${fixture} | ${show(b.e2e)} | ${show(h.e2e)} | ${pp(b.e2e, h.e2e)} | ${show(b.hidden)} | ${show(h.hidden)} | ` +
    `${pp(b.hidden, h.hidden)} | ${show(b.cost, 2)} | ${show(h.cost, 2)} | ${show(b.minutes, 1)} | ${show(h.minutes, 1)} | ` +
    `${show(b.questions, 1)} | ${show(h.questions, 1)} | ${show(b.lines)} | ${show(h.lines)} |`)
}
const failed = results.filter(r => r.error)
lines.push('', `Differences under ${NOISE_PP} percentage points are noise (infrastructure alone moves scores by about 6 points).`)
if (failed.length) {
  lines.push('', `Runs that ended in an error: ${failed.map(r => `${r.fixture}-${r.version}-${r.trial} (${r.error})`).join(', ')}.`)
}
console.log(lines.join('\n'))

// Scores one harness run: the fixture's E2E and hidden checks against the built repo, plus cost, time, questions
// and diff size from the builder's stream-json log. Prints the result as JSON.
import { readFileSync, existsSync } from 'node:fs'
import { spawnSync } from 'node:child_process'
import { basename, join } from 'node:path'

const [fixtureDir, work, log, version, ref, trial, seconds, profile] = process.argv.slice(2)
if (!profile) {
  console.error('usage: score.mjs <fixture-dir> <work-dir> <builder.jsonl> <base|head> <ref> <trial> <seconds> <run|cloud>')
  process.exit(1)
}

const git = (...args) => spawnSync('git', ['-C', work, ...args], { encoding: 'utf8' }).stdout

const messages = existsSync(log)
  ? readFileSync(log, 'utf8').split('\n').flatMap(line => {
    try { return [JSON.parse(line)] } catch { return [] }
  })
  : []
const result = messages.findLast(m => m.type === 'result')
// In a /goal session every turn ends with a result line; only a final one holds the session's whole cost.
const endedWithResult = messages.at(-1)?.type === 'result'
// No init line, or an error result that cost nothing: claude stopped before its first model call (a rejected
// argument, an unknown model, no login).
const modelCalled = messages.some(m => m.type === 'system' && m.subtype === 'init') &&
  !(result?.is_error && !(result.total_cost_usd > 0))
const asked = messages
  .filter(m => m.type === 'assistant')
  .flatMap(m => m.message?.content ?? [])
  .filter(c => c.type === 'tool_use' && c.name === 'AskUserQuestion').length
const progress = join(work, '.slice/plans', `harness-${basename(fixtureDir)}`, 'progress.md')
const decisions = existsSync(progress)
  ? (readFileSync(progress, 'utf8').split(/^## Needs decision\s*$/m)[1] ?? '').split(/^## /m)[0].match(/^- f\d+:/gm)?.length ?? 0
  : 0

const plan = git('log', '--format=%H', '--grep=^slice: plan ', '-1').trim()
git('add', '-A')
const changedLines = git('diff', '--cached', '--numstat', plan, '--', '.', ':(exclude).slice')
  .split('\n').filter(Boolean)
  .reduce((sum, line) => sum + line.split('\t').slice(0, 2).reduce((s, n) => s + (Number(n) || 0), 0), 0)

const checks = JSON.parse(readFileSync(join(fixtureDir, 'hidden.json'), 'utf8'))
const score = list => ({
  passed: list.filter(c => {
    const r = spawnSync('sh', ['-c', `exec 2>&1\n${c.run}`], { cwd: work, encoding: 'utf8', timeout: 30000 })
    return new RegExp(c.expect).test(r.stdout ?? '')
  }).length,
  total: list.length
})

console.log(JSON.stringify({
  fixture: basename(fixtureDir),
  version,
  ref,
  trial: Number(trial),
  profile,
  e2e: score(checks.e2e),
  hidden: score(checks.hidden),
  costUsd: result?.total_cost_usd ?? 0,
  minutes: Number((Number(seconds) / 60).toFixed(1)),
  questions: asked + decisions,
  changedLines,
  endedWithResult,
  modelCalled,
  ...(!result ? { error: 'no result line' } : {}),
  ...(result?.is_error ? { error: result.subtype === 'success' ? String(result.result).split('\n')[0].slice(0, 120) : result.subtype } : {})
}, null, 2))

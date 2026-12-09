// Scores one harness run: the fixture's E2E and hidden checks against the built repo, plus cost, time, questions
// and diff size from the builder's stream-json log. Prints the result as JSON.
import { readFileSync, existsSync } from 'node:fs'
import { spawnSync } from 'node:child_process'
import { basename, join } from 'node:path'

const TRAILING_STATUS = new Set(['command_lifecycle'])

// What the builder's stream-json log says, independent of the built repo.
function readLog (log) {
  const messages = existsSync(log)
    ? readFileSync(log, 'utf8').split('\n').flatMap(line => {
      try { return [JSON.parse(line)] } catch { return [] }
    })
    : []
  const result = messages.findLast(m => m.type === 'result')
  return {
    messages,
    costUsd: result?.total_cost_usd ?? 0,
    // In a /goal session every turn ends with a result line; only a final one holds the session's whole cost. Known
    // status lines may follow it (command_lifecycle, seen in a real run); any other line means the session went on.
    endedWithResult: messages.findLast(m => !TRAILING_STATUS.has(m.type))?.type === 'result',
    // A real model answer names its model; claude's own error messages (unknown model, API errors) say <synthetic>.
    modelCalled: messages.some(m => m.type === 'assistant' && m.message?.model && m.message.model !== '<synthetic>'),
    error: errorOf(result)
  }
}

function errorOf (r) {
  if (!r) return 'no result line'
  if (!r.is_error) return undefined
  // An error with subtype "success" (unknown model, API error) only names its cause in the result text.
  if (r.subtype === 'success') return String(r.result ?? '').split('\n')[0].slice(0, 120) || 'error'
  return r.subtype ?? 'error'
}

// --charge prints one line for run.sh: "idle 0 <error>" for a run that made no model call and cost nothing (left
// out of the report), else "run <cost> <error>". A builder stopped from outside (time limit 124, signal 128+) or one
// whose log goes on after its last result line (other than TRAILING_STATUS lines) may have spent more than it
// reports, so it costs at least its budget.
if (process.argv[2] === '--charge') {
  const [log, budget, rc] = [process.argv[3], Number(process.argv[4]), Number(process.argv[5])]
  if (!existsSync(log) || Number.isNaN(budget) || Number.isNaN(rc)) {
    console.error('usage: score.mjs --charge <builder.jsonl> <budget> <exit-code>')
    process.exit(1)
  }
  const { costUsd, endedWithResult, modelCalled, error } = readLog(log)
  const stopped = rc === 124 || rc >= 128
  const idle = !stopped && !modelCalled && costUsd === 0
  const cost = idle ? 0 : stopped || !endedWithResult ? Math.max(budget, costUsd) : costUsd
  console.log(`${idle ? 'idle' : 'run'} ${cost} ${error ?? ''}`.trimEnd())
  process.exit(0)
}

const [fixtureDir, work, log, version, ref, trial, seconds, profile] = process.argv.slice(2)
if (!profile) {
  console.error('usage: score.mjs <fixture-dir> <work-dir> <builder.jsonl> <base|head> <ref> <trial> <seconds> <run|cloud>')
  console.error('       score.mjs --charge <builder.jsonl> <budget> <exit-code>')
  process.exit(1)
}

const git = (...args) => spawnSync('git', ['-C', work, ...args], { encoding: 'utf8' }).stdout

const { messages, costUsd, error } = readLog(log)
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
  costUsd,
  minutes: Number((Number(seconds) / 60).toFixed(1)),
  questions: asked + decisions,
  changedLines,
  error
}, null, 2))

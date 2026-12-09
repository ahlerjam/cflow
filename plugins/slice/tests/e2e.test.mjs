import { test } from 'node:test'
import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import { mkdtempSync, writeFileSync, readFileSync, rmSync, readdirSync, existsSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

const root = new URL('..', import.meta.url).pathname
const script = name => join(root, 'scripts', name)
const gitEnv = {
  ...process.env,
  GIT_AUTHOR_NAME: 't', GIT_AUTHOR_EMAIL: 't@localhost', GIT_COMMITTER_NAME: 't', GIT_COMMITTER_EMAIL: 't@localhost',
  GIT_CONFIG_GLOBAL: '/dev/null', GIT_CONFIG_NOSYSTEM: '1', LC_ALL: 'C'
}

function run (cmd, args, opts = {}) {
  const r = spawnSync(cmd, args, { encoding: 'utf8', env: gitEnv, ...opts })
  return { code: r.status, out: r.stdout + r.stderr, stdout: r.stdout }
}

function git (dir, ...args) {
  const r = run('git', ['-C', dir, ...args])
  assert.equal(r.code, 0, `git ${args.join(' ')}: ${r.out}`)
  return r.stdout.trim()
}

function tmp (t) {
  const d = mkdtempSync(join(tmpdir(), 'slice-e2e-'))
  t.after(() => rmSync(d, { recursive: true, force: true }))
  return d
}

function repo (dir) {
  git(dir, 'init', '-q', '-b', 'main')
  writeFileSync(join(dir, 'a.txt'), 'one\n')
  git(dir, 'add', '.')
  git(dir, 'commit', '-qm', 'base')
  return dir
}

test('f1 plugin declares supported Claude Code versions', {
  skip: 'engines needs Claude Code >= 2.1.323; the build machine has 2.1.311 (see progress.md, Needs decision)'
}, () => {
  const range = run('jq', ['-r', '.engines["claude-code"]', join(root, '.claude-plugin/plugin.json')]).stdout.trim()
  const min = range.match(/^>=(\d+\.\d+\.\d+)$/)?.[1]
  assert.ok(min, range)
  const have = run('claude', ['--version']).stdout.match(/\d+\.\d+\.\d+/)[0]
  const n = v => v.split('.').map(Number)
  const [a, b] = [n(have), n(min)]
  assert.ok((a[0] - b[0] || a[1] - b[1] || a[2] - b[2]) >= 0, `${have} satisfies ${range}`)
  assert.match(run('claude', ['plugin', 'validate', '--strict', root]).out, /Validation passed/)
  assert.match(readFileSync(join(root, 'README.md'), 'utf8'), new RegExp(`Tested with Claude Code ${min.replace(/\./g, '\\.')}`))
})

test('f2 headless Playwright server is pinned', () => {
  const arg = run('jq', ['-r', '.mcpServers.playwright.args[0]', join(root, 'mcp/playwright.json')]).stdout.trim()
  const version = arg.match(/^@playwright\/mcp@(\d+\.\d+\.\d+)$/)?.[1]
  assert.ok(version, arg)
  assert.equal(run('npm', ['view', `@playwright/mcp@${version}`, 'version']).stdout.trim(), version)
})

test('f3 cloud builders may run long background commands', () => {
  const key = '.env.BASH_DEFAULT_BACKGROUND_TIMEOUT_MS // "unset"'
  assert.equal(run('jq', ['-r', key, join(root, 'profiles/cloud.json')]).stdout.trim(), '7200000')
  assert.equal(run('jq', ['-r', key, join(root, 'profiles/run.json')]).stdout.trim(), 'unset')
})

function cloudFixture (t) {
  const d = tmp(t)
  const origin = join(d, 'origin.git')
  const clone = join(d, 'clone')
  git(d, 'init', '-q', '--bare', origin)
  git(d, 'clone', '-q', origin, clone)
  const id = `e2e-${process.pid}-${Date.now()}`
  t.after(() => {
    for (const f of readdirSync('/tmp').filter(n => n.startsWith(`slice-${id}`))) rmSync(join('/tmp', f), { force: true })
  })
  run('mkdir', ['-p', join(clone, '.slice/plans', id)])
  writeFileSync(join(clone, '.slice/plans', id, 'state.json'), '{"state": "running"}\n')
  git(clone, 'checkout', '-qb', 'agent')
  git(clone, 'add', '.')
  git(clone, 'commit', '-qm', 'plan')
  git(clone, 'push', '-q', 'origin', 'agent')
  return { clone, id, count: join(d, 'count') }
}

function supervise ({ clone, id, count }, fake) {
  const env = { ...gitEnv, SLICE_ORCH_CMD: `echo x >> '${count}'; ${fake}`, SLICE_RETRY_S: '0', SLICE_WAIT_POLL_S: '1' }
  assert.equal(run('sh', [script('cloud-run.sh'), 'start', id, 'agent'], { cwd: clone, env }).stdout.trim(), 'started')
  const out = run('sh', [script('cloud-run.sh'), 'wait', id, 'agent', '60'], { cwd: clone, env }).stdout
  return { out, starts: readFileSync(count, 'utf8').split('\n').filter(Boolean).length }
}

test('f4 cloud run reports an unchecked auto-mode action instead of retrying', t => {
  const fake = `printf '{"type":"result","is_error":true,"result":"auto mode could not check an action"}\\n'; exit 1`
  const { out, starts } = supervise(cloudFixture(t), fake)
  assert.match(out, /FAILED: auto mode could not check an action/)
  assert.equal(starts, 1)
})

test('f4 a crash without that result line is still retried', t => {
  const { out, starts } = supervise(cloudFixture(t), 'exit 1')
  assert.match(out, /^FAILED: /)
  assert.doesNotMatch(out, /auto mode/)
  assert.equal(starts, 3)
})

function runWorktree (t) {
  const dir = repo(tmp(t))
  git(dir, 'branch', 'agent')
  const wt = join(dir, 'run')
  git(dir, 'worktree', 'add', '-q', '-b', 'slice/run-x', wt, 'main')
  return { dir, wt }
}

test('f5 a conflict leaves the merge in progress and lists the paths', t => {
  const { dir, wt } = runWorktree(t)
  git(dir, 'checkout', '-q', 'agent')
  writeFileSync(join(dir, 'a.txt'), 'agent\n')
  git(dir, 'commit', '-qam', 'agent')
  writeFileSync(join(wt, 'a.txt'), 'run\n')
  git(wt, 'commit', '-qam', 'run')
  const r = run('sh', [script('merge-agent.sh'), wt, 'agent'])
  assert.equal(r.stdout, 'a.txt\n')
  assert.equal(r.code, 3)
  assert.match(git(wt, 'status'), /You have unmerged paths/)
})

test('f5 a clean merge exits 0', t => {
  const { dir, wt } = runWorktree(t)
  git(dir, 'checkout', '-q', 'agent')
  writeFileSync(join(dir, 'b.txt'), 'agent\n')
  git(dir, 'add', 'b.txt')
  git(dir, 'commit', '-qm', 'agent')
  const r = run('sh', [script('merge-agent.sh'), wt, 'agent'])
  assert.equal(r.code, 0, r.out)
  assert.equal(readFileSync(join(wt, 'b.txt'), 'utf8'), 'agent\n')
})

test('f5 wrong arguments print the usage line', () => {
  const r = run('sh', [script('merge-agent.sh')])
  assert.equal(r.code, 1)
  assert.match(r.out, /usage: merge-agent\.sh <run-worktree> <agent-branch>/)
})

test('f5 the run skill resumes the builder once on a conflict and reruns the gate', () => {
  const skill = readFileSync(join(root, 'skills/run/SKILL.md'), 'utf8')
  const line = skill.split('\n').find(l => l.includes('merge-agent.sh'))
  assert.ok(line, 'run skill calls merge-agent.sh')
  const para = skill.slice(skill.indexOf(line), skill.indexOf(line) + 1500)
  assert.match(para, /exit(s)? 3/)
  assert.match(para, /resume/i)
  assert.match(para, /once/)
  assert.match(para, /testCommand/)
})

test('f6 live-looking secrets are flagged without their value', t => {
  const d = tmp(t)
  const env = join(d, '.env')
  writeFileSync(env, 'ANTHROPIC_API_KEY=sk-ant-api03-abc\nSTRIPE_KEY=sk_test_123\nEMPTY=\n')
  const r = run('sh', [script('secrets-check.sh'), env])
  assert.equal(r.code, 0)
  const lines = r.out.split('\n').filter(Boolean)
  assert.equal(lines.length, 1, r.out)
  assert.match(lines[0], /ANTHROPIC_API_KEY/)
  assert.doesNotMatch(r.out, /STRIPE_KEY|EMPTY|sk-ant-api03-abc/)
})

test('f6 a value with invalid UTF-8 bytes is not printed in a UTF-8 locale', t => {
  const env = join(tmp(t), '.env')
  writeFileSync(env, Buffer.concat([Buffer.from('KEY=AKIA'), Buffer.from([0xff]), Buffer.from('SECRETVALUE123\r\n')]))
  const r = run('sh', [script('secrets-check.sh'), env], { env: { ...gitEnv, LC_ALL: 'C.UTF-8' } })
  assert.equal(r.out, `secrets-check: ${env}: KEY looks like a live key\n`)
})

test('f6 a missing file is reported and exits 0', t => {
  const missing = join(tmp(t), 'nope.env')
  const r = run('sh', [script('secrets-check.sh'), missing])
  assert.equal(r.code, 0)
  assert.equal(r.out, `secrets-check: not found: ${missing}\n`)
})

const evals = join(root, 'evals')
const harness = name => join(evals, 'harness', name)
const caseDirs = () => readdirSync(evals).filter(n => existsSync(join(evals, n, 'case.yaml')))
const workflow = name => readFileSync(join(root, '../../.github/workflows', name), 'utf8')
const validYaml = name => run('python3', ['-c', 'import yaml,sys; yaml.safe_load(open(sys.argv[1]))', join(root, '../../.github/workflows', name)]).code === 0

test('evals f1 every skill eval case loads and runs', t => {
  assert.ok(caseDirs().length >= 10, caseDirs().join(' '))
  const json = join(tmp(t), 'eval.json')
  const r = run('claude', ['plugin', 'eval', root, '--trust-plugin', '--runs', '1', '--json', json, '--max-cost-usd', '3',
    '--model', 'haiku', '--judge-model', 'haiku', '--no-publish'], { env: process.env })
  assert.doesNotMatch(r.out, /invalid case\.yaml|could not (load|parse)|No eval cases found/i, r.out)
  const result = JSON.parse(readFileSync(json, 'utf8'))
  assert.equal(result.schemaVersion, 1)
  assert.deepEqual(result.cases.map(c => c.name).sort(), caseDirs().sort())
})

test('evals f2 CI runs the skill evals on pull requests with a cost cap', () => {
  const ci = workflow('ci.yml')
  assert.match(ci, /plugin eval/)
  assert.match(ci, /max-cost-usd 20/)
  assert.match(ci, /ANTHROPIC_API_KEY/)
  assert.match(ci, /--model claude-[a-z0-9-]+ --judge-model claude-[a-z0-9-]+/)
  assert.ok(validYaml('ci.yml'))
})

test('evals f3 the harness dry run lists 18 runs without model calls', t => {
  const bin = tmp(t)
  writeFileSync(join(bin, 'claude'), `#!/bin/sh\ntouch '${bin}/called'\n`, { mode: 0o755 })
  const r = run('sh', [harness('run.sh'), '--dry-run', '--base', 'slice--v0.13.1', '--head', 'HEAD', '--trials', '3'],
    { env: { ...gitEnv, PATH: `${bin}:${process.env.PATH}` } })
  assert.equal(r.code, 0, r.out)
  assert.ok(!existsSync(join(bin, 'called')), 'no model call')
  const lines = r.stdout.split('\n').filter(l => / trial \d: /.test(l))
  assert.equal(lines.length, 18)
  for (const f of ['cli', 'web', 'api']) for (const v of ['base', 'head']) {
    assert.equal(lines.filter(l => l.startsWith(`${f} ${v} `)).length, 3, `${f} ${v}`)
  }
  assert.ok(lines.every(l => /: \/\S+\/runs\/(cli|web|api)-(base|head)-[123]$/.test(l)), lines.join('\n'))
  assert.match(r.stdout, /18 planned runs.*no model calls/)
})

test('evals f3 the harness without arguments prints the usage line', () => {
  const r = run('sh', [harness('run.sh')])
  assert.equal(r.code, 1)
  assert.match(r.out, /^usage: run\.sh /)
})

test('evals f4 the report compares both versions per fixture', () => {
  const r = run('node', [harness('report.mjs'), join(root, 'tests/fixtures/harness-results')])
  assert.equal(r.code, 0, r.out)
  assert.match(r.stdout, /\| Fixture \| E2E steps passed base \| head \| Δ pp \| Hidden requirements met base \| head \| Δ pp \| Cost \$ base \| head \| Minutes base \| head \| Questions base \| head \| Changed lines base \| head \|/)
  assert.match(r.stdout, /^\| cli \| 75 \| 100 \| \+25\.0 \| 50 \| 75 \| \+25\.0 \| 1\.30 \| 1\.20 \| 6\.5 \| 5\.5 \| 0\.5 \| 0\.0 \| 85 \| 72 \|$/m)
  assert.match(r.stdout, /^\| web \| 100 \| 100 \| \+0\.0 \(noise\) \|/m)
  assert.match(r.stdout, /^\| api \| 100 \| 50 \| -50\.0 \|/m)
  assert.match(r.stdout, /Differences under 3 percentage points are noise/)
  assert.match(r.stdout, /Builder profile: cloud\./)
  assert.match(r.stdout, /api-head-1 \(error_max_budget_usd\)/)
})

// What claude prints when it starts and gets a model answer, and the answer it makes up itself for its own errors.
const modelAnswer = `echo '{"type":"system","subtype":"init"}'
echo '{"type":"assistant","message":{"model":"claude-test","content":[]}}'`
const syntheticAnswer = `echo '{"type":"assistant","message":{"model":"<synthetic>","content":[]}}'`

// Runs the harness on the cli fixture, one trial per version, $8 cap, with a fake claude made from script(dir) that
// first prints claude's init line and a model answer unless modelCall is false.
function harnessWithFakeClaude (t, script, env = {}, { modelCall = true, trials = 1 } = {}) {
  const d = tmp(t)
  const bin = join(d, 'bin')
  run('mkdir', ['-p', bin])
  const init = modelCall ? `${modelAnswer}\n` : ''
  writeFileSync(join(bin, 'claude'), `#!/bin/sh\n${init}${script(d)}`, { mode: 0o755 })
  const out = join(d, 'out')
  const r = run('sh', [harness('run.sh'), '--base', 'HEAD', '--head', 'HEAD', '--fixture', 'cli', '--trials', String(trials),
    '--max-cost-usd', String(8 * trials), '--out', out], { env: { ...gitEnv, ...env, PATH: `${bin}:${process.env.PATH}` } })
  return { d, out, r }
}

test('evals f5 a harness run builds, scores and reports each version (fake builder)', t => {
  const { d, out, r } = harnessWithFakeClaude(t, d => `printf '%s\\n' "$SLICE_RUN $SLICE_PLAN $*" >> '${d}/calls'
cat > count.mjs <<'JS'
import { readFileSync } from 'node:fs'
const file = process.argv[2]
try {
  const s = readFileSync(file, 'utf8')
  console.log(s.split('\\n').length - 1, s.split(/\\s+/).filter(Boolean).length, s.length)
} catch {
  console.error('count: cannot read ' + file)
  process.exit(2)
}
JS
echo '{"type":"assistant","message":{"content":[{"type":"tool_use","name":"AskUserQuestion","input":{}}]}}'
echo '{"type":"result","subtype":"success","is_error":false,"total_cost_usd":0.75}'
`)
  assert.equal(r.code, 0, r.out)
  const calls = readFileSync(join(d, 'calls'), 'utf8').trim().split('\n')
  assert.equal(calls.length, 2)
  assert.ok(calls.every(c => c.startsWith('1 harness-cli -p /goal ') && /--plugin-dir \S+\/plugins\/(base|head)\/plugins\/slice/.test(c)), calls.join('\n'))
  assert.ok(!existsSync(join(out, 'plugins/head/plugins/slice/evals')), 'the builder cannot read the hidden checks')
  for (const v of ['base', 'head']) {
    const res = JSON.parse(readFileSync(join(out, 'results', `cli-${v}-1.json`), 'utf8'))
    assert.deepEqual([res.e2e, res.costUsd, res.questions], [{ passed: 2, total: 2 }, 0.75, 1])
    assert.equal(res.hidden.total, 4)
    assert.ok(res.changedLines > 0)
  }
  assert.match(r.stdout, /^\| cli \| 100 \| 100 \| \+0\.0 \(noise\) \|/m)
  assert.match(r.out, /total cost \$1\.50/)
})

test('evals f6 the release runs the harness comparison with a cost cap', () => {
  const release = workflow('release.yml')
  assert.match(release, /harness\/run.sh/)
  assert.match(release, /max-cost-usd 100/)
  assert.match(release, /gh release upload/)
  assert.ok(validYaml('release.yml'))
})

test('evals f5 harness builders get the same goal as real run builders', () => {
  const skillGoal = readFileSync(join(root, 'skills/run/SKILL.md'), 'utf8').match(/^ {3}`(\/goal Done means: .*)`$/m)?.[1]
  const harnessGoal = readFileSync(harness('run.sh'), 'utf8').match(/^ {2}goal="(.*)"$/m)?.[1]
  assert.ok(skillGoal && harnessGoal)
  assert.equal(harnessGoal.replaceAll('$id', '<id>').replace('at most 100 turns', 'at most <maxTurns> turns'), skillGoal)
})

// Budget per run with --max-cost-usd 8 and two runs: 4.00, then 8 minus what the first was charged.
for (const [rc, cost, total, after = ''] of [[124, 0.1, '8.00'], [137, 0.1, '8.00'], [124, 5, '10.00'], [1, 0.1, '0.20'],
  [1, 0.1, '8.00', '{"type":"assistant","message":{"content":[]}}']]) {
  test(`evals f5 a builder that exits ${rc} after reporting ${cost} $${after && ' and going on'} is charged correctly`, t => {
    const { r } = harnessWithFakeClaude(t, () => `echo '{"type":"result","subtype":"error_max_turns","is_error":true,"total_cost_usd":${cost}}'
echo '${after}'
exit ${rc}
`)
    assert.equal(r.code, 0, r.out)
    assert.match(r.out, new RegExp(`builder exited with ${rc} \\(124: time limit, 128\\+: killed\\)`))
    assert.match(r.out, new RegExp(`total cost \\$${total.replace('.', '\\.')}`), r.out)
  })
}

test('evals f5 the budget reaches the builder with a decimal point under a German locale', t => {
  const { d, r } = harnessWithFakeClaude(t, d => `printf '%s\\n' "$*" | grep -o -- '--max-budget-usd [^ ]*' >> '${d}/budgets'
echo '{"type":"result","subtype":"success","is_error":false,"total_cost_usd":0.5}'
`, { LC_ALL: 'de_DE.UTF-8' })
  assert.equal(r.code, 0, r.out)
  assert.equal(readFileSync(join(d, 'budgets'), 'utf8'), '--max-budget-usd 4.00\n--max-budget-usd 7.50\n')
  assert.match(r.out, /total cost \$1\.00/)
})

test('evals f3 a cost cap that is not a positive number prints the usage line', () => {
  for (const cap of ['x', '-1', '1.2.3', '']) {
    const r = run('sh', [harness('run.sh'), '--dry-run', '--base', 'HEAD', '--head', 'HEAD', '--max-cost-usd', cap])
    assert.equal(r.code, 1, cap)
    assert.match(r.out, /^usage: run\.sh /, cap)
  }
})

test('evals f4 the report names a missing results folder', t => {
  const missing = join(tmp(t), 'nope')
  const r = run('node', [harness('report.mjs'), missing])
  assert.equal(r.code, 1)
  assert.equal(r.out, `report.mjs: not a folder: ${missing}\n`)
})

test('evals f5 runs without a model call leave no charge and no report', t => {
  const { out, r } = harnessWithFakeClaude(t, () => `echo "error: option '--max-budget-usd <amount>' argument '4,00' is invalid" >&2
exit 1
`, {}, { modelCall: false })
  assert.equal(r.code, 2, r.out)
  assert.match(r.out, /cli-base-1: claude made no model call \(no result line\), run left out/)
  assert.match(r.out, /cli-head-1: claude made no model call \(no result line\), run left out/)
  assert.match(r.out, /no run was scored, no report, total cost \$0/)
  assert.ok(!existsSync(join(out, 'report.md')))
})

test('evals f5 one run without a model call is left out, listed, and the harness goes on', t => {
  const { r } = harnessWithFakeClaude(t, d => `if [ ! -f '${d}/once' ]; then
  touch '${d}/once'
  ${syntheticAnswer}
  echo '{"type":"result","subtype":"success","is_error":true,"total_cost_usd":0,"result":"API Error: Overloaded"}'
  exit 1
fi
${modelAnswer}
echo '{"type":"result","subtype":"success","is_error":false,"total_cost_usd":0.5}'
`, {}, { modelCall: false })
  assert.equal(r.code, 2, r.out)
  assert.match(r.out, /cli-base-1: claude made no model call \(API Error: Overloaded\), run left out/)
  assert.match(r.out, /^\| cli \| - \| 0 \| - \|/m)
  assert.match(r.out, /^Left out: cli-base-1 \(no model call\)\.$/m)
  assert.match(r.out, /total cost \$0\.50/)
})

test('evals f5 a builder killed before its init line is still charged its budget', t => {
  const { r } = harnessWithFakeClaude(t, () => 'exit 124\n', {}, { modelCall: false })
  assert.equal(r.code, 0, r.out)
  assert.match(r.out, /total cost \$8\.00/)
})

test('evals f3 a cost cap below 0.50 $ per planned run is refused', () => {
  const r = run('sh', [harness('run.sh'), '--dry-run', '--base', 'HEAD', '--head', 'HEAD', '--max-cost-usd', '5'])
  assert.equal(r.code, 1)
  assert.equal(r.out, 'run.sh: --max-cost-usd 5 is too low for 18 runs, at least 0.50 $ per run\n')
  const ok = run('sh', [harness('run.sh'), '--dry-run', '--base', 'HEAD', '--head', 'HEAD', '--max-cost-usd', '9'])
  assert.equal(ok.code, 0, ok.out)
})

test('evals f4 the report names a results path that is a file', t => {
  const file = join(tmp(t), 'results.json')
  writeFileSync(file, '{}')
  const r = run('node', [harness('report.mjs'), file])
  assert.equal(r.code, 1)
  assert.equal(r.out, `report.mjs: not a folder: ${file}\n`)
})

test('evals f5 a refused model is named when the harness stops', t => {
  const { r } = harnessWithFakeClaude(t, () => `echo '{"type":"system","subtype":"init"}'
${syntheticAnswer}
echo '{"type":"result","subtype":"success","is_error":true,"total_cost_usd":0,"result":"There is an issue with the selected model (kein-modell)."}'
exit 1
`, {}, { modelCall: false })
  assert.equal(r.code, 2, r.out)
  assert.match(r.out, /cli-base-1: claude made no model call \(There is an issue with the selected model \(kein-modell\)\.\)/)
  assert.match(r.out, /total cost \$0/)
})

test('evals f5 a run that reports a cost without a model answer is still charged', t => {
  const { r } = harnessWithFakeClaude(t, () => `echo '{"type":"result","subtype":"success","is_error":true,"total_cost_usd":1.2}'
exit 1
`, {}, { modelCall: false })
  assert.match(r.out, /total cost \$2\.40/)
})

test('evals f5 a version that never makes a model call stops the harness although the other works', t => {
  const { r } = harnessWithFakeClaude(t, () => `case "$*" in
  */plugins/base/*) exit 1 ;;
esac
${modelAnswer}
echo '{"type":"result","subtype":"success","is_error":false,"total_cost_usd":0.1}'
`, {}, { modelCall: false, trials: 2 })
  assert.equal(r.code, 2, r.out)
  assert.match(r.out, /cli-head-1: scored/)
  assert.match(r.out, /cli-base-2: claude made no model call .*\n.*two base runs in a row made no model call, harness stopped, 1 runs skipped/)
  assert.doesNotMatch(r.out, /cli-head-2: building/)
  assert.match(r.out, /^Not started \(the harness stopped early\): cli-head-2\.$/m)
})

test('evals f5 runs stopped by the cost cap are named in the report', t => {
  const { r } = harnessWithFakeClaude(t, () => `echo '{"type":"result","subtype":"success","is_error":false,"total_cost_usd":7.8}'
`)
  assert.equal(r.code, 2, r.out)
  assert.match(r.out, /cost cap \$8 reached after \$7\.80, 1 runs skipped/)
  assert.match(r.out, /^Not started \(the harness stopped early\): cli-head-1\.$/m)
})

test('evals f5 a run whose scoring fails is listed as left out', t => {
  const { r } = harnessWithFakeClaude(t, () => `mkdir -p .slice/plans/harness-cli/progress.md
echo '{"type":"result","subtype":"success","is_error":false,"total_cost_usd":0.5}'
`)
  assert.equal(r.code, 2, r.out)
  assert.match(r.out, /cli-base-1: scoring failed, run left out of the report/)
  assert.match(r.out, /cli-head-1: scoring failed, run left out of the report/)
  assert.match(r.out, /no run was scored, no report, total cost \$1\.00/)
})

test('evals f5 an error text with backslashes and tabs does not break the harness', t => {
  const { r } = harnessWithFakeClaude(t, () => `printf '%s\\n' '{"type":"result","subtype":"success","is_error":true,"total_cost_usd":0,"result":"bad path C:\\\\\\\\x\\\\tend\\\\\\\\"}'
exit 1
`, {}, { modelCall: false })
  assert.equal(r.code, 2, r.out)
  assert.ok(r.out.includes('cli-base-1: claude made no model call (bad path C:\\\\x\\tend\\\\), run left out'), r.out)
  assert.match(r.out, /no run was scored, no report, total cost \$0/)
})

test('evals f5 status lines after the final result line keep the reported cost', t => {
  const { r } = harnessWithFakeClaude(t, () => `echo '{"type":"result","subtype":"success","is_error":false,"total_cost_usd":0.5}'
echo '{"type":"command_lifecycle"}'
`)
  assert.equal(r.code, 0, r.out)
  assert.match(r.out, /total cost \$1\.00/)
})

test('evals f5 any other line after the result still means the session went on', t => {
  const { r } = harnessWithFakeClaude(t, () => `echo '{"type":"result","subtype":"success","is_error":false,"total_cost_usd":0.5}'
echo '{"type":"system","subtype":"api_retry"}'
`)
  assert.equal(r.code, 0, r.out)
  assert.match(r.out, /total cost \$8\.00/)
})

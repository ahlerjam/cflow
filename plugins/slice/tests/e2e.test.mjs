import { test } from 'node:test'
import assert from 'node:assert/strict'
import { spawn, spawnSync } from 'node:child_process'
import { mkdtempSync, writeFileSync, readFileSync, rmSync, readdirSync, existsSync, openSync, cpSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'

const root = new URL('..', import.meta.url).pathname
const script = name => join(root, 'scripts', name)
const gitEnv = {
  ...process.env,
  GIT_AUTHOR_NAME: 't', GIT_AUTHOR_EMAIL: 't@localhost', GIT_COMMITTER_NAME: 't', GIT_COMMITTER_EMAIL: 't@localhost',
  GIT_CONFIG_GLOBAL: '/dev/null', GIT_CONFIG_NOSYSTEM: '1', LC_ALL: 'C'
}

function run (cmd, args, opts = {}) {
  const r = spawnSync(cmd, args, { encoding: 'utf8', env: gitEnv, ...opts })
  return { code: r.status, out: r.stdout + r.stderr, stdout: r.stdout, error: r.error }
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

test('f1 plugin declares supported Claude Code versions', () => {
  const range = run('jq', ['-r', '.engines["claude-code"]', join(root, '.claude-plugin/plugin.json')]).stdout.trim()
  const min = range.match(/^>=(\d+\.\d+\.\d+)$/)?.[1]
  assert.ok(min, range)
  const version = run('claude', ['--version'])
  const have = version.stdout?.match(/\d+\.\d+\.\d+/)?.[0]
  assert.ok(have, `claude --version: ${version.error?.message ?? version.out}`)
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

test('f4 an auto-mode result with quoted words before it is still recognised', t => {
  const fake = `printf '%s\\n' '{"type":"result","is_error":true,"result":"Could not run \\"git push\\": auto mode could not check it"}'; exit 1`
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

test('f6 a live key in a last line without a newline is flagged', t => {
  const env = join(tmp(t), '.env')
  writeFileSync(env, 'EMPTY=\nGITHUB_TOKEN=ghp_abc')
  const r = run('sh', [script('secrets-check.sh'), env])
  assert.equal(r.code, 0)
  assert.equal(r.out, `secrets-check: ${env}: GITHUB_TOKEN looks like a live key\n`)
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

// Native messages between builder and run control (plan 20261208-slice-nachrichten).
const runSkill = () => readFileSync(join(root, 'skills/run/SKILL.md'), 'utf8')
const sliceSkill = () => readFileSync(join(root, 'skills/slice/SKILL.md'), 'utf8')
const sleep = ms => new Promise(resolve => setTimeout(resolve, ms))
const readOr = file => existsSync(file) ? readFileSync(file, 'utf8') : ''

async function until (check, ms) {
  for (const end = Date.now() + ms; Date.now() < end; await sleep(2000)) {
    if (check()) return true
  }
  return Boolean(check())
}

// The run profile with the sandbox off: a sandboxed session cannot start its own sandbox inside the sandbox of the
// run that executes these tests (its Bash calls hang).
const baseProfile = () => JSON.parse(readFileSync(join(root, 'profiles/run.json'), 'utf8'))

function runSettings (dir) {
  const settings = baseProfile()
  settings.sandbox = { enabled: false }
  const file = join(dir, 'run-settings.json')
  writeFileSync(file, JSON.stringify(settings))
  return file
}

// A real `claude -p` session on haiku with a cost cap; its process group ends with the test.
function session (t, dir, log, args, env = {}) {
  const p = spawn('claude', ['-p', ...args, '--model', 'haiku', '--max-budget-usd', '0.5'], {
    cwd: dir,
    env: { ...process.env, ...env },
    detached: true,
    stdio: ['ignore', openSync(join(dir, `${log}.out`), 'w'), openSync(join(dir, `${log}.err`), 'w')]
  })
  t.after(() => { try { process.kill(-p.pid, 'SIGKILL') } catch {} })
  return p
}

const exited = p => new Promise(resolve => p.exitCode !== null ? resolve() : p.on('exit', resolve))

test('messages f1 builders accept messages and carry the plan id as their name', () => {
  for (const p of ['run.json', 'cloud.json']) {
    const s = JSON.parse(readFileSync(join(root, 'profiles', p), 'utf8'))
    assert.equal(s.crossSessionInbound, 'accept', p)
    for (const tool of ['SendMessage', 'ListAgents']) assert.ok(s.permissions.allow.includes(tool), `${p} allows ${tool}`)
  }
  const cmd = runSkill().split('\n').find(l => l.includes("claude --name <id> -p '<GOAL>'"))
  assert.ok(cmd, 'builder command with --name <id>')
  assert.match(cmd, /SLICE_ORCH=<orch>/)
  assert.match(runSkill(), /`claude --name <id> -p --resume <uuid> '<GOAL>'`/)
  assert.match(readFileSync(script('cloud-run.sh'), 'utf8'), /--name "slice-run-\$id"/)
})

test('messages f1 the cloud run control gets its name and may send and receive messages', t => {
  const fixture = cloudFixture(t)
  const bin = tmp(t)
  const args = join(bin, 'args')
  writeFileSync(join(bin, 'claude'), `#!/bin/sh\nprintf '%s\\n' "$@" >> '${args}'\n`, { mode: 0o755 })
  const env = { ...gitEnv, PATH: `${bin}:${process.env.PATH}`, SLICE_RETRY_S: '0', SLICE_WAIT_POLL_S: '1' }
  run('sh', [script('cloud-run.sh'), 'start', fixture.id, 'agent'], { cwd: fixture.clone, env })
  run('sh', [script('cloud-run.sh'), 'wait', fixture.id, 'agent', '60'], { cwd: fixture.clone, env })
  const a = readOr(args).split('\n')
  assert.equal(a[a.indexOf('--name') + 1], `slice-run-${fixture.id}`)
  assert.equal(a[a.indexOf('--settings') + 1], '{"crossSessionInbound":"accept"}')
  const tools = a[a.indexOf('--allowedTools') + 1].split(',')
  for (const tool of ['SendMessage', 'ListAgents', 'PushNotification']) assert.ok(tools.includes(tool), tool)
})

test('messages f2 run control reaches a running builder by name',{ timeout: 300000 }, async t => {
  const dir = repo(tmp(t))
  const builder = session(t, dir, 'builder', [
    'Run sleep 10 six times, one at a time. When a message from another session arrives, write its text to got.txt.',
    '--name', 'slice-e2e-builder', '--permission-mode', 'dontAsk', '--allowedTools', 'Bash(sleep *)', 'Write',
    '--settings', runSettings(dir)])
  await sleep(10000)
  const sender = session(t, dir, 'sender', [
    'Send the text "HINT: use port 4180" to the session named slice-e2e-builder with the SendMessage tool (load it with ToolSearch first). Then report the result in one line.',
    '--permission-mode', 'dontAsk', '--allowedTools', 'SendMessage', 'ListAgents', 'ToolSearch'])
  await exited(sender)
  const got = join(dir, 'got.txt')
  assert.ok(await until(() => readOr(got).includes('HINT: use port 4180'), 60000),
    `got.txt: ${readOr(got)}\nsender: ${readOr(join(dir, 'sender.out'))}\nbuilder: ${readOr(join(dir, 'builder.err'))}`)
  builder.kill()
})

test('messages f3 the builder rules say to ask the run control and log under ## Fragen', () => {
  const lines = sliceSkill().split('\n').filter(l => l.includes('## Fragen'))
  assert.ok(lines.some(l => /SLICE_ORCH/.test(l) && /SendMessage/.test(l) && /keep working/.test(l)), lines.join('\n'))
  assert.ok(lines.some(l => /each question/.test(l) && /answer/.test(l)), lines.join('\n'))
})

test('messages f3 a builder asks the run control about an open point and logs it', { timeout: 420000 }, async t => {
  const dir = repo(tmp(t))
  const plan = join(dir, '.slice/plans/p1')
  run('mkdir', ['-p', plan])
  writeFileSync(join(plan, 'spec.md'), 'Type: cli\n\n# Export the contact list\n\n`contacts export` writes the contacts of contacts.json to a file.\nWhich file format the export uses is still open: the owner has not said.\n\n## Decisions\nNone yet.\n')
  writeFileSync(join(plan, 'features.json'), JSON.stringify({ features: [{ id: 'f1', title: 'Export the contacts', steps: ['Run `contacts export`', 'Sees the export file'], passes: false }] }))
  writeFileSync(join(dir, 'contacts.json'), '[{"name": "Ada"}]\n')
  git(dir, 'add', '.slice', 'contacts.json')
  git(dir, 'commit', '-qm', 'slice: plan p1')
  const settings = runSettings(dir)
  session(t, dir, 'orch', [
    'Run sleep 10 eighteen times, one at a time, and nothing else. Whenever a message from another session arrives, append its full text as one line to asked.txt (Read it first if it exists). Do not answer the message.',
    '--name', 'slice-e2e-orch', '--permission-mode', 'dontAsk', '--allowedTools', 'Bash(sleep *)', 'Read', 'Write', 'Edit',
    '--settings', settings])
  await sleep(10000)
  const builder = session(t, dir, 'builder', [
    'You are a slice builder session. Invoke the slice skill with the Skill tool, read the plan, and handle what its spec leaves open exactly as the section "Messages and questions" of the skill says. Do not build the feature; stop once the open point is handled.',
    '--name', 'slice-e2e-b3', '--plugin-dir', root, '--max-turns', '30', '--permission-mode', 'dontAsk', '--settings', settings],
  { SLICE_RUN: '1', SLICE_PLAN: 'p1', SLICE_ORCH: 'slice-e2e-orch' })
  const asked = join(dir, 'asked.txt')
  assert.ok(await until(() => /format/i.test(readOr(asked)), 300000),
    `asked.txt: ${readOr(asked)}\nbuilder: ${readOr(join(dir, 'builder.out')).slice(-600)}`)
  const progress = join(plan, 'progress.md')
  assert.ok(await until(() => /## Fragen[^]*format/i.test(readOr(progress)), 60000), readOr(progress))
})

test('messages f4 the run control answers from the plan or escalates to the person', () => {
  const s = runSkill()
  const i = s.indexOf('## Questions from the builder')
  assert.ok(i >= 0)
  const section = s.slice(i, s.indexOf('\n## ', i + 1))
  for (const re of [/spec\.md/, /## Decisions/, /decisions\.md/, /code/, /one chat line/, /push notification/i,
    /relay\s+the person's answer to the builder by name/, /## Fragen/, /never grants tool rights/, /features\.json/]) {
    assert.match(section, re)
  }
})

test('messages f5 the git mailbox is gone', () => {
  assert.equal(existsSync(script('inbox.mjs')), false)
  for (const f of ['hooks/hooks.json', 'skills/run/SKILL.md', 'skills/slice/SKILL.md', 'README.md']) {
    assert.doesNotMatch(readFileSync(join(root, f), 'utf8'), /inbox/, f)
  }
  const r = run('sh', [script('live.sh')])
  assert.equal(r.code, 2)
  for (const c of ['claim', 'beat', 'end', 'alive', 'kill']) assert.match(r.out, new RegExp(`\\b${c} <dir> <id>`), c)
  assert.doesNotMatch(r.out, /\bmsg\b|\btell\b|live\.sh stop|inbox/)
})

const liveOf = id => (dir, env, cmd, ...args) => run('sh', [script('live.sh'), cmd, dir, id, ...args], { env: { ...gitEnv, ...env } })
const live = liveOf('p1')

test('messages f5 live.sh claims, beats and refuses a second owner', t => {
  const dir = cloudFixture(t).clone
  assert.equal(live(dir, {}, 'claim', 'o1', 'local').out.trim(), 'claimed')
  assert.match(live(dir, {}, 'status').out, /^live o1 \d+ local$/m)
  const second = live(dir, {}, 'claim', 'o2', 'local')
  assert.equal(second.code, 3)
  assert.match(second.out, /^live o1 /)
  assert.equal(live(dir, {}, 'beat', 'o1').code, 0)
  const lost = live(dir, {}, 'beat', 'o2')
  assert.equal(lost.code, 5)
  assert.equal(lost.out.trim(), 'lost o1')
})

test('messages f5 live.sh takes over a stale run and ends it', t => {
  const dir = cloudFixture(t).clone
  live(dir, {}, 'claim', 'o1', 'local')
  const took = live(dir, { SLICE_STALE_S: '-1' }, 'claim', 'o2', 'cloud')
  assert.equal(took.code, 0, took.out)
  assert.match(took.out, /^took over stale o1 \d+ local$/m)
  assert.match(live(dir, {}, 'status').out, /^live o2 \d+ cloud$/m)
  assert.equal(live(dir, {}, 'end', 'o2', 'done').out.trim(), 'ended')
  assert.equal(live(dir, {}, 'status').out.trim(), 'ended o2 done')
  assert.equal(live(dir, {}, 'claim', 'o3', 'local').out.trim(), 'took over ended o2 done')
})

test('messages f5 live.sh skips the msg and stop commits of older versions', t => {
  const dir = cloudFixture(t).clone
  live(dir, {}, 'claim', 'o1', 'local')
  git(dir, 'fetch', '-q', 'origin', 'slice/live-p1')
  const tree = git(dir, 'hash-object', '-w', '-t', 'tree', '/dev/null')
  let tip = git(dir, 'rev-parse', 'FETCH_HEAD')
  for (const subject of ['msg', 'stop by an old version']) tip = git(dir, 'commit-tree', tree, '-p', tip, '-m', subject)
  git(dir, 'push', '-q', 'origin', `${tip}:refs/heads/slice/live-p1`)
  assert.match(live(dir, {}, 'status').out, /^live o1 \d+ local$/m)
  assert.equal(live(dir, {}, 'claim', 'o2', 'local').code, 3)
})

test('messages f5 live.sh without a remote holds nothing', t => {
  const dir = repo(tmp(t))
  assert.equal(live(dir, {}, 'status').out.trim(), 'none')
  assert.equal(live(dir, {}, 'claim', 'o1', 'local').out.trim(), 'claimed')
})

test('messages f6 tell and stop work locally and for cloud runs', () => {
  const item = start => {
    const s = runSkill()
    const i = s.indexOf(start)
    assert.ok(i >= 0, start)
    return s.slice(i, s.indexOf('\n- ', i + 1))
  }
  const tell = item('- "tell plan <id>')
  assert.match(tell, /local run: `SendMessage` with the text to the builder `<id>`/)
  assert.match(tell, /claude -p "<text>" --cloud <session-id>/)
  const stop = item('- "stop" / "stopp" / "stop plan <id>"')
  assert.match(stop, /send `STOP: <reason>`/)
  assert.match(stop, /wait 60 s/)
  assert.match(stop, /<live> kill/)
  assert.match(readFileSync(join(root, 'README.md'), 'utf8'), /[Cc]loud messaging is not tested yet/)
})

// Shared memory, gardener, cleanup, maintenance plan and REVIEW.md (plan 20261208-slice-wissen-aufraeumen).
const grepLines = (file, word) => readFileSync(join(root, file), 'utf8').split('\n').filter(l => l.includes(word)).join('\n')

test('wissen f1 builders read and write a shared memory', () => {
  const s = grepLines('skills/slice/SKILL.md', 'wissen')
  for (const re of [/Read `\.slice\/wissen\/INDEX\.md` at Start/, /Write to `\.slice\/wissen\/` while you work/,
    /knowledge the next builder needs that the code does not show/, /format of `\.slice\/wissen\/` is your choice/,
    /one lesson per file with a summary line, a date and its origin/, /update a note instead of writing a duplicate/,
    /delete a note that turned out wrong/, /nothing the code or the git log already shows/,
    /Evidence: every claim in `\.slice\/wissen\/` and in `progress\.md`/, /`## Needs decision` entry proposing the change to `CLAUDE\.md` or `docs\/`/]) {
    assert.match(s, re)
  }
  const r = grepLines('skills/run/SKILL.md', 'wissen')
  assert.match(r, /'\/verify .*show `git diff <fork> -- \.slice\/wissen\/`/)
  assert.match(r, /Shared memory: the diff of `\.slice\/wissen\/` in this run/)
})

const lines = n => Array.from({ length: n }, (_, i) => `line ${i + 1}`).join('\n') + '\n'
const note = (summary, extra = '') => `${summary}\n${extra}\nDate: 2026-12-08\nOrigin: plan 20261208-x, commit abc1234\n`
const wissenCheck = dir => run('sh', [script('wissen-check.sh'), dir])

test('wissen f2 the memory check says when the gardener is needed', t => {
  const d = tmp(t)
  const w = join(d, 'wissen')
  run('mkdir', ['-p', w])
  writeFileSync(join(w, 'INDEX.md'), lines(40))
  writeFileSync(join(w, 'start.md'), note('Start the app with make run'))
  writeFileSync(join(w, 'tests.md'), note('Tests need LC_ALL=C'))
  let r = wissenCheck(w)
  assert.equal(r.code, 0, r.out)
  assert.equal(r.out, '')
  assert.equal(wissenCheck(`${w}/`).out, '', 'a trailing slash changes nothing')

  writeFileSync(join(w, 'INDEX.md'), lines(120))
  writeFileSync(join(w, 'port.md'), 'The dev server uses port 5173\nOrigin: plan 20261208-x\n')
  r = wissenCheck(w)
  assert.equal(r.code, 2)
  assert.deepEqual(r.out.trim().split('\n'), ['INDEX.md: 120 lines (max 100)', 'port.md: no date'])

  r = wissenCheck(join(d, 'missing'))
  assert.equal(r.code, 0)
  assert.equal(r.out.trim(), 'no memory yet')
})

test('wissen f2 notes without origin or with the same summary need the gardener, moved stubs do not', t => {
  const w = tmp(t)
  writeFileSync(join(w, 'a.md'), note('Run the E2E file with node --test'))
  run('mkdir', ['-p', join(w, 'topics')])
  writeFileSync(join(w, 'topics/b.md'), note('Run the E2E file with node --test', 'a second take'))
  writeFileSync(join(w, 'old.md'), 'moved to a.md\n')
  writeFileSync(join(w, 'c.md'), 'Builds need make: git fetch origin first\nchecked 2026-12-08\n')
  const r = wissenCheck(w)
  assert.equal(r.code, 2)
  assert.deepEqual(r.out.trim().split('\n'), ['c.md: no origin', 'a.md and topics/b.md: same summary line'])

  const f = tmp(t)
  writeFileSync(join(f, 'x.md'), '---\ntags: build\n---\nBuilds need make\n2026-12-08, plan 20261208-x\n')
  writeFileSync(join(f, 'y.md'), '---\ntags: build\n---\nTests need LC_ALL=C\n2026-12-08, plan 20261208-x\n')
  assert.equal(wissenCheck(f).code, 0, 'front matter is no summary, a plan id is an origin')
  writeFileSync(join(f, 'z.md'), '---\nplan 20261208-x, 2026-12-08\n---\n')
  writeFileSync(join(f, 'w.md'), '---\nplan 20261208-y, 2026-12-08\n---\n')
  assert.equal(wissenCheck(f).code, 0, 'notes without a summary line are no duplicates')
})

test('wissen f3 the gardener tidies the memory only when the check asks for it', () => {
  const s = runSkill()
  const i = s.indexOf('   - Gardener, before every plan:')
  assert.ok(i >= 0 && i < s.indexOf('\n3. Run worktree.'), 'gardener runs in step 2, before the run worktree')
  const g = s.slice(i, s.indexOf('\n3. ', i))
  for (const re of [/scripts\/wissen-check\.sh" <agent>\/\.slice\/wissen`\. Exit 0: skip it\./, /Exit 2, and `git -C <agent> status --porcelain` prints nothing \(else skip it and say why\): its lines are the reasons/,
    /claude -p '<GARDEN>' --model sonnet --max-turns 30/, /fix wrong notes, merge duplicates/, /Never delete a file/,
    /moved to <file>/, /CONFLICT: <file> <file>: <what>/, /never a features\.json/, /Commit as slice: wissen\./,
    /--no-renames --name-status <pre> HEAD/, /status\s+--porcelain/, /merge-base --is-ancestor <pre> HEAD/,
    /reset -q --hard <pre>/, /diff --stat <pre> HEAD/]) {
    assert.match(g, re)
  }
  assert.doesNotMatch(g.match(/`You are the slice gardener[^`]*`/)[0], /'/, 'the prompt goes in single quotes')
})

const daysAgo = n => `${Math.floor(Date.now() / 1000) - n * 86400} +0000`

// A repo `cflowfix` with main, agent and run branches, a done and a running plan's worktree, old and new logs in its
// slice cache under <d>/cache.
function cleanupFixture (t) {
  const d = tmp(t)
  const dir = join(d, 'cflowfix')
  run('mkdir', ['-p', dir])
  repo(dir)
  const out = join(d, 'cache/slice/cflowfix')
  const env = { ...gitEnv, XDG_CACHE_HOME: join(d, 'cache') }
  git(dir, 'checkout', '-qb', 'agent')
  for (const [name, days, merged] of [['old', 10, true], ['new', 0, true], ['open', 10, false]]) {
    const date = daysAgo(days)
    git(dir, 'checkout', '-qb', `slice/run-${name}`, 'agent')
    assert.equal(run('git', ['-C', dir, 'commit', '-q', '--allow-empty', '-m', name], { env: { ...gitEnv, GIT_COMMITTER_DATE: date } }).code, 0)
    git(dir, 'checkout', '-q', 'agent')
    if (merged) git(dir, 'merge', '-q', '--ff-only', `slice/run-${name}`)
  }
  // p-old-done's run branch is merged and 10 days old, so its branch goes too once its worktree is gone; a partial
  // plan can be restarted and keeps both.
  const plans = [['p-done', 'done', 'agent'], ['p-run', 'running', 'agent'], ['p-old-done', 'done', 'slice/run-old'],
    ['p-partial', 'partial', 'slice/run-old']]
  // p-halted's merged, 10 days old branch has no worktree; its plan restarts from it, so it stays.
  for (const [id, state] of plans) {
    run('mkdir', ['-p', join(dir, '.slice/plans', id)])
    writeFileSync(join(dir, '.slice/plans', id, 'state.json'), `{"state": "${state}"}\n`)
  }
  run('mkdir', ['-p', join(dir, '.slice/plans/p-halted')])
  writeFileSync(join(dir, '.slice/plans/p-halted/state.json'), '{"state": "halted"}\n')
  git(dir, 'add', '.')
  git(dir, 'commit', '-qm', 'plans')
  git(dir, 'checkout', '-q', 'main')
  run('mkdir', ['-p', out])
  for (const [id, , from] of plans) git(dir, 'worktree', 'add', '-q', '-b', `slice/run-${id}`, join(out, `run-${id}`), from)
  git(dir, 'branch', 'slice/run-p-halted', 'slice/run-old')
  for (const [f, days] of [['p-old-worker.jsonl', 20], ['p-new-worker.jsonl', 1], ['p-old-stop', 20]]) {
    writeFileSync(join(out, f), 'x\n')
    run('touch', ['-d', `${days} days ago`, join(out, f)])
  }
  return { dir, out, env }
}

const branches = dir => git(dir, 'for-each-ref', '--format=%(refname:short)', 'refs/heads').split('\n').sort()

test('wissen f4 cleanup removes stale worktrees, branches and logs, and lists them first with --dry-run', t => {
  const { dir, out, env } = cleanupFixture(t)
  const before = branches(dir)
  const expected = [`worktree ${join(out, 'run-p-done')}`, `worktree ${join(out, 'run-p-old-done')}`, 'branch slice/run-old',
    'branch slice/run-p-old-done', `log ${join(out, 'p-old-worker.jsonl')}`]

  let r = run('sh', [script('cleanup.sh'), '--dry-run', dir], { env })
  assert.equal(r.code, 0, r.out)
  assert.deepEqual(r.out.trim().split('\n'), expected.map(e => `would remove ${e}`))
  assert.deepEqual(branches(dir), before)
  assert.ok(existsSync(join(out, 'run-p-done')) && existsSync(join(out, 'p-old-worker.jsonl')))

  r = run('sh', [script('cleanup.sh'), dir], { env })
  assert.equal(r.code, 0, r.out)
  assert.deepEqual(r.out.trim().split('\n'), expected.map(e => `removed ${e}`))
  assert.deepEqual(branches(dir), ['agent', 'main', 'slice/run-new', 'slice/run-open', 'slice/run-p-done', 'slice/run-p-halted', 'slice/run-p-partial', 'slice/run-p-run'])
  for (const w of ['run-p-done', 'run-p-old-done']) assert.equal(existsSync(join(out, w)), false, w)
  for (const f of ['run-p-run', 'run-p-partial', 'p-new-worker.jsonl', 'p-old-stop']) assert.ok(existsSync(join(out, f)), f)
  assert.equal(git(dir, 'rev-parse', '--abbrev-ref', 'HEAD'), 'main')
  assert.equal(git(dir, 'status', '--porcelain'), '')
  assert.equal(run('sh', [script('cleanup.sh'), dir], { env }).out, '', 'a second run finds nothing')

  const s = runSkill()
  assert.match(grepLines('skills/run/SKILL.md', 'cleanup.sh'), /- Cleanup, before every plan: `sh "\$\{SLICE_PLUGIN_DIR:-\$\{CLAUDE_PLUGIN_ROOT\}\}\/scripts\/cleanup\.sh" <repo>`/)
  assert.ok(s.indexOf('- Cleanup,') > s.indexOf('Housekeeping, locally and in the cloud'))
})

test('wissen f4 cleanup deletes live refs on origin that ended over 7 days ago', t => {
  const { clone: dir } = cloudFixture(t)
  const env = { ...gitEnv, XDG_CACHE_HOME: tmp(t) }
  const end = (id, days) => {
    const e = { GIT_COMMITTER_DATE: daysAgo(days) }
    liveOf(id)(dir, e, 'claim', 'o1', 'local')
    assert.equal(liveOf(id)(dir, e, 'end', 'o1', 'done').out.trim(), 'ended')
  }
  end('p-ended-old', 10)
  end('p-ended-new', 1)
  liveOf('p-live')(dir, { GIT_COMMITTER_DATE: daysAgo(10) }, 'claim', 'o1', 'local')
  assert.deepEqual(run('sh', [script('cleanup.sh'), '--dry-run', dir], { env }).out.trim().split('\n'), ['would remove lock slice/live-p-ended-old'])
  assert.deepEqual(run('sh', [script('cleanup.sh'), dir], { env }).out.trim().split('\n'), ['removed lock slice/live-p-ended-old'])
  const left = git(dir, 'ls-remote', 'origin', 'refs/heads/slice/live-*').split('\n').map(l => l.split('refs/heads/')[1]).sort()
  assert.deepEqual(left, ['slice/live-p-ended-new', 'slice/live-p-live'])
})

test('wissen f5 "Pflege starten" writes a maintenance plan and never schedules it', t => {
  const project = tmp(t)
  run('mkdir', ['-p', join(project, '.claude')])
  writeFileSync(join(project, '.claude/slice.json'), '{}\n')
  const hook = JSON.parse(run('sh', [script('session-context.sh')], { env: { ...gitEnv, CLAUDE_PROJECT_DIR: project, SLICE_RUN: '' } }).stdout)
  assert.match(hook.hookSpecificOutput.additionalContext, /"Pflege starten" \(a maintenance plan, never scheduled\) and "set up a check-in routine" map to the `run` skill/)
  assert.match(readFileSync(join(root, 'hooks/hooks.json'), 'utf8'), /scripts\/session-context\.sh/)

  const s = runSkill()
  assert.match(s.split('\n')[3], /"Pflege starten", "start maintenance"/)
  const i = s.indexOf('- "Pflege starten" / "start maintenance"')
  assert.ok(i >= 0)
  const item = s.slice(i, s.indexOf('\n- ', i + 1))
  for (const re of [/Invoke the `shape`\s+skill in quick mode/, /duplicate\s+code/, /rule drift/, /stale docs/, /Small commits/,
    /normal\s+gate \(`testCommand`, acceptance\)/, /no file is deleted, no file of another plan changes/, /Never schedule it/, /"check my plans" starts it only once the person started it \(`queued`\), never while `parked`/]) {
    assert.match(item, re)
  }
  assert.match(s, /but never a `parked` maintenance plan\s+\(`-pflege`\)/)
})

test('wissen f6 setup offers a REVIEW.md from a short template, written only after consent', () => {
  const s = grepLines('skills/setup/SKILL.md', 'REVIEW.md')
  for (const re of [/propose a `REVIEW\.md` with what counts as Important, at most five Nits/, /what to skip/,
    /templates\/REVIEW\.md/, /write it only after consent/]) {
    assert.match(s, re)
  }
  const template = readFileSync(join(root, 'templates/REVIEW.md'), 'utf8')
  assert.ok(template.split('\n').length < 40)
  for (const h of ['## What Important means here', '## Cap the nits', '## Do not report']) assert.ok(template.includes(h), h)
  assert.match(template, /at most five Nits/)
})

const harnessFixtures = join(root, 'tests/fixtures/harness-results')
// The line separators report.mjs folds into one space (see fail()): `folded` as fail() applies it, `breakRuns` to count
// output lines (whitespace-only lines count too).
const breakChars = '[\\r\\n\\u0085\\u2028\\u2029]'
const folded = new RegExp(`\\s*${breakChars}\\s*`, 'g')
const breakRuns = new RegExp(`${breakChars}+`)
const harnessResult = changes => JSON.stringify({
  ...JSON.parse(readFileSync(join(harnessFixtures, 'cli-head-1.json'), 'utf8')), ...changes
})

for (const [what, content, message] of [
  ['cut off', '{"fixture": "cli", "versi', /is not valid JSON \(/],
  ['LF, CRLF and CR broken', '{\n"fixture":\r\n x\r}', /is not valid JSON \(.+\)$/],
  ['U+2028 broken', '{"fixture":\u2028 x}', /is not valid JSON \(.+\)$/],
  ['non-result', '[1]', /is not a harness result \(needs /],
  ['wrongly typed', harnessResult({ e2e: { passed: '2', total: 2 } }), /is not a harness result/],
  ['cost as text', harnessResult({ costUsd: '0.5' }), /is not a harness result/]
]) {
  test(`evals f4 a ${what} result file is named in one line, exit 1`, t => {
    const d = tmp(t)
    cpSync(harnessFixtures, d, { recursive: true })
    const bad = join(d, 'cli-head-3.json')
    writeFileSync(bad, content)
    const r = run('node', [harness('report.mjs'), d])
    assert.equal(r.code, 1)
    assert.equal(r.out.split(breakRuns).filter(Boolean).length, 1, JSON.stringify(r.out))
    assert.ok(r.out.startsWith(`report.mjs: ${bad} `), r.out)
    assert.match(r.out.trim(), message)
    assert.doesNotMatch(r.out, /\n\s+at /)
  })
}

test('evals f4 a broken result file is quoted as node reports it, line breaks folded to spaces', t => {
  const d = tmp(t)
  cpSync(harnessFixtures, d, { recursive: true })
  const content = '{\n"fixture":\r\n x\r}'
  const bad = join(d, 'cli-head-3.json')
  writeFileSync(bad, content)
  let parseError
  try { JSON.parse(content) } catch (e) { parseError = e.message }
  assert.ok(parseError, 'the test content must be broken JSON')
  // The same node binary as this test, so both produce the same parse message.
  const r = run(process.execPath, [harness('report.mjs'), d])
  assert.equal(r.code, 1)
  assert.equal(r.out, `report.mjs: ${bad} is not valid JSON (${parseError.replace(folded, ' ')})\n`)
})

test('evals f4 a valid harness result built from a fixture still reports', t => {
  const d = tmp(t)
  cpSync(harnessFixtures, d, { recursive: true })
  writeFileSync(join(d, 'cli-head-3.json'), harnessResult({ trial: 3 }))
  const r = run('node', [harness('report.mjs'), d])
  assert.equal(r.code, 0, r.out)
  assert.match(r.stdout, /2 trial\(s\) for base, 3 for head/)
})

const builderSettings = (marker, installed = 'installed.json') => {
  const fx = name => resolve(root, 'tests/fixtures/run-settings', name)
  return run('node', [script('run-settings.mjs'), fx(marker), join(root, 'profiles/run.json'), fx(installed)])
}

test('ausstattung f1 builder settings enable only the chosen plugins and slice', () => {
  const r = builderSettings('marker-chosen.json')
  assert.equal(r.code, 0, r.out)
  assert.deepEqual(JSON.parse(r.stdout), {
    ...baseProfile(),
    enabledPlugins: {
      'playwright@claude-plugins-official': false,
      'superpowers@anthropic-plugin-directory': false,
      'cockpit@cflow': false,
      'humanizer@cflow': false
    }
  })
})

test('ausstattung f1 a marker without builderPlugins turns off superpowers and cockpit only', () => {
  const r = builderSettings('marker-plain.json')
  assert.equal(r.code, 0, r.out)
  assert.deepEqual(JSON.parse(r.stdout).enabledPlugins, {
    'playwright@claude-plugins-official': false,
    'superpowers@anthropic-plugin-directory': false,
    'cockpit@cflow': false
  })
})

test('ausstattung f1 an unreadable input is named, wrong arguments print the usage line', () => {
  const r = builderSettings('marker-chosen.json', 'missing.json')
  assert.equal(r.code, 1)
  assert.match(r.out, /cannot read .*missing\.json/)
  const bad = builderSettings('marker-chosen.json', 'marker-plain.json')
  assert.equal(bad.code, 1)
  assert.match(bad.out, /marker-plain\.json is not a list of plugins with an id/)
  const u = run('node', [script('run-settings.mjs')])
  assert.equal(u.code, 2)
  assert.match(u.out, /^usage: run-settings\.mjs <marker> <base-profile> <installed\.json>/)
})

test('ausstattung f2 setup proposes the builder plugin list after consent, the README documents the field', () => {
  const s = grepLines('skills/setup/SKILL.md', 'builderPlugins')
  for (const re of [/claude plugin list --json/, /only skills/, /language server plugins/,
    /Leave out plugins with hooks that ask the person or draw UI \(superpowers, cockpit/, /only after consent/]) {
    assert.match(s, re)
  }
  assert.match(grepLines('README.md', 'builderPlugins'), /\| `builderPlugins` \| none \| Installed plugins/)
})

const section = (file, from, to) => {
  const s = readFileSync(join(root, file), 'utf8')
  const start = s.indexOf(from)
  const end = s.indexOf(to, start)
  assert.ok(start >= 0 && end > start, `${file}: ${from} ... ${to}`)
  return s.slice(start, end)
}

test('ausstattung f3 screens load frontend-design, taste, DESIGN.md and the design notes first', () => {
  const s = section('skills/slice/SKILL.md', '## Build', '## Shared memory')
  assert.match(s, /before building the screen of a feature marked `ui`, invoke the `frontend-design` skill when it is available and the `taste` skill, and read `DESIGN\.md` .* and the design notes in `\.slice\/wissen\/`/)
})

test('ausstattung f6 the finish step fixes findings in one round, later remarks go to ## Later', () => {
  const s = section('skills/slice/SKILL.md', '## Finish', '## Rules').replace(/\s+/g, ' ')
  assert.match(s, /fix the findings of `\/simplify` and `\/code-review` in one round/)
  assert.match(s, /A second review only checks those fixes for correctness/)
  assert.match(s, /Remaining style or edge-case remarks go to `<plan>\/progress\.md` under `## Later`, not into new commits/)
})

test('ausstattung f4 a builder with the generated settings starts with slice, the chosen plugins and Context7 only', { timeout: 180000 }, async t => {
  const list = run('claude', ['plugin', 'list', '--json'])
  if (list.code !== 0) {
    t.skip(`claude plugin list failed: ${list.out}`)
    return
  }
  const installed = JSON.parse(list.stdout)
  const ids = installed.map(p => p.id)
  const design = 'frontend-design@anthropic-plugin-directory'
  if (!ids.includes(design) || !ids.some(id => id.startsWith('superpowers@'))) {
    t.skip(`needs ${design} and superpowers installed`)
    return
  }
  const dir = tmp(t)
  writeFileSync(join(dir, 'installed.json'), JSON.stringify(installed))
  writeFileSync(join(dir, 'marker.json'), JSON.stringify({ builderPlugins: [design] }))
  const r = builderSettings(join(dir, 'marker.json'), join(dir, 'installed.json'))
  assert.equal(r.code, 0, r.out)
  // Sandbox off for the same reason as runSettings(): a nested sandbox hangs.
  writeFileSync(join(dir, 'settings.json'), JSON.stringify({ ...JSON.parse(r.stdout), sandbox: { enabled: false } }))
  const p = session(t, dir, 'builder', ['say ok', '--settings', join(dir, 'settings.json'),
    '--strict-mcp-config', '--mcp-config', join(root, 'mcp/context7.json'), '--output-format', 'stream-json', '--verbose'])
  const initLine = () => readOr(join(dir, 'builder.out')).split('\n').find(l => l.includes('"subtype":"init"'))
  assert.ok(await until(initLine, 120000), readOr(join(dir, 'builder.err')))
  p.kill()
  const init = JSON.parse(initLine())
  assert.deepEqual(init.mcp_servers.map(s => s.name), ['context7'])
  const plugins = init.plugins.map(x => x.name)
  assert.ok(plugins.includes('slice'), plugins.join(' '))
  assert.ok(plugins.includes('frontend-design'), plugins.join(' '))
  assert.ok(!plugins.includes('superpowers'), plugins.join(' '))
  assert.ok(!plugins.includes('cockpit'), plugins.join(' '))
})

test('ausstattung f5 slice ships as 0.14.0 with a changelog of epic #22 and a new version against main', t => {
  const manifest = join(root, '.claude-plugin/plugin.json')
  const version = JSON.parse(readFileSync(manifest, 'utf8')).version
  assert.match(version, /^0\.14\.\d+$/)
  const changelog = section('README.md', '### 0.14.0', '## Evidence and limits')
  assert.match(changelog, /epic #22: messages, memory, cleanup, equipment, compatibility and evals/)
  for (const part of ['Messages (#16)', 'Memory (#17)', 'Cleanup (#18)', 'Equipment (#19)', 'Compatibility (#20)', 'Evals (#21)',
    'Not tested yet', 'Cloud messaging', 'The plugin list in cloud builders']) {
    assert.ok(changelog.includes(part), part)
  }
  assert.match(readFileSync(join(root, 'GUIDE.md'), 'utf8'), /New in 0\.14\.0: .*\(README\.md#changelog\)/)
  // As the CI version check on a pull request: against the fork point from main; nothing to compare on main itself.
  const head = run('git', ['-C', root, 'rev-parse', 'HEAD']).stdout.trim()
  const base = ['origin/main', 'main'].map(ref => run('git', ['-C', root, 'merge-base', ref, 'HEAD']).stdout.trim()).find(Boolean)
  if (!base || base === head) {
    t.skip('no main branch to compare with, or HEAD is on main')
    return
  }
  const old = run('git', ['-C', root, 'show', `${base}:plugins/slice/.claude-plugin/plugin.json`])
  assert.equal(old.code, 0, old.out)
  assert.notEqual(JSON.parse(old.stdout).version, version)
})

test('ausstattung f1 a bare plugin name in builderPlugins keeps that plugin from any marketplace', () => {
  const r = builderSettings('marker-names.json')
  assert.equal(r.code, 0, r.out)
  assert.deepEqual(JSON.parse(r.stdout).enabledPlugins, {
    'playwright@claude-plugins-official': false,
    'superpowers@anthropic-plugin-directory': false,
    'cockpit@cflow': false,
    'humanizer@cflow': false
  })
})

test('ausstattung MCP stays minimal: builders start with --strict-mcp-config, Context7, Playwright and builderMcp', () => {
  const s = section('skills/run/SKILL.md', '4. Settings file', '5. Start the builder').replace(/\s+/g, ' ')
  assert.match(s, /`<mcp>` is ` --strict-mcp-config --mcp-config <files>`/)
  assert.match(s, /always `"\$\{CLAUDE_PLUGIN_ROOT\}\/mcp\/context7\.json"`/)
  assert.match(s, /each file the marker's `builderMcp` lists/)
  assert.match(grepLines('README.md', 'builderMcp'), /\| `builderMcp` \| none \|/)
})

// Stop hook loop and the security review by a subagent (cflow #25).
const feedback = reason => JSON.stringify({ type: 'user', message: { role: 'user', content: [{ type: 'text',
  text: `Stop hook feedback:\n[Done means: every feature … You … [+141 chars]]: ${reason}` }] }, isSynthetic: true })

// A fake builder whose command line holds the marker, a log with <n> rejections and, optionally, a stored count.
function loopFixture (t, n, stored) {
  const d = tmp(t)
  const dir = join(d, 'run')
  run('mkdir', [dir])
  repo(dir)
  const log = join(d, 'p1-worker.jsonl')
  writeFileSync(log, ['{"type":"system","subtype":"init"}',
    ...Array.from({ length: n }, (_, i) => feedback(`round ${i + 1}: the f10 test is still "red"`))].join('\n') + '\n')
  if (stored !== undefined) writeFileSync(`${log}.stops`, `${stored === 'head' ? git(dir, 'rev-parse', 'HEAD') : stored} 0\n`)
  const marker = `fake-builder-${process.pid}-${Math.random().toString(36).slice(2)}`
  const builder = spawn('sh', ['-c', `sleep 30; : ${marker}`], { stdio: 'ignore' })
  t.after(() => builder.kill('SIGKILL'))
  const watch = env => live(dir, { SLICE_WATCH_PROC: marker, SLICE_WATCH_LOG: log, SLICE_POLL_S: '1', ...env },
    'watch', 'o1', '0')
  return { d, dir, log, builder, watch }
}

test('loop f1 watch ends a builder after 3 rejected ends without a new commit', t => {
  const { d, log, builder, watch } = loopFixture(t, 3, 'head')
  const r = watch()
  assert.equal(r.out.trim(), 'looping 3')
  assert.equal(readFileSync(join(d, 'p1-loop'), 'utf8'),
    'stop hook rejected the end 3 times without a new commit: round 3: the f10 test is still "red"\n')
  assert.ok(existsSync(`${log}.stops`))
  const deadline = Date.now() + 20000
  const alive = () => { try { process.kill(builder.pid, 0); return run('ps', ['-o', 'stat=', '-p', String(builder.pid)]).stdout.trim()[0] !== 'Z' } catch { return false } }
  while (alive() && Date.now() < deadline) spawnSync('sleep', ['0.2'])
  assert.equal(alive(), false, 'the builder was ended')
})

test('loop f1 rejections before a new commit, below the limit or without a log do not count', t => {
  let f = loopFixture(t, 3, 'deadbeef')
  assert.equal(f.watch().out.trim(), 'running', 'a new HEAD resets the count')
  assert.match(readFileSync(`${f.log}.stops`, 'utf8'), /^[0-9a-f]{40} 3\n$/)
  assert.equal(existsSync(join(f.d, 'p1-loop')), false)
  f = loopFixture(t, 2, 'head')
  assert.equal(f.watch().out.trim(), 'running')
  assert.equal(f.watch({ SLICE_STOP_LIMIT: '2' }).out.trim(), 'looping 2')
  f = loopFixture(t, 5, 'head')
  assert.equal(f.watch({ SLICE_WATCH_LOG: '' }).out.trim(), 'running')
  writeFileSync(`${f.log}.stops`, `${git(f.dir, 'rev-parse', 'HEAD')} 9\n`)
  assert.equal(f.watch().out.trim(), 'running', 'a shorter log (a resume) resets the count')
  assert.match(readFileSync(`${f.log}.stops`, 'utf8'), / 5\n$/)
})

test('loop f4 watch stops at 8 rejections in one builder call, even with commits in between', t => {
  const f = loopFixture(t, 8)
  writeFileSync(`${f.log}.stops`, 'deadbeef 7\n')
  assert.equal(f.watch().out.trim(), 'looping 8', 'a new HEAD does not reset the cap')
  assert.match(readFileSync(join(f.d, 'p1-loop'), 'utf8'), /^stop hook rejected the end 8 times in this builder call: round 8: /)
  const g = loopFixture(t, 7)
  assert.equal(g.watch().out.trim(), 'running')
  assert.equal(g.watch({ SLICE_STOP_MAX: '7' }).out.trim(), 'looping 7')
  const readme = readFileSync(join(root, 'README.md'), 'utf8')
  assert.match(readme, /\| `SLICE_STOP_MAX` \| you, optional \|.*default 8 \|/)
  assert.match(runSkill(), /or 8 in this builder call, it ends the builder/)
})

test('loop f2 the run control halts on the loop mark and never resumes it', () => {
  const s = runSkill()
  assert.match(s, /SLICE_WATCH_LOG=<out>\/<id>-worker\.jsonl <live> watch/)
  assert.match(s, /`exited`, `looping <n>` or\s+`lost <owner>`/)
  const i = s.indexOf('Stop hook loop: when the loop mark `<out>/<id>-loop` exists')
  assert.ok(i >= 0)
  const para = s.slice(i, s.indexOf('Otherwise, on exit', i))
  for (const re of [/"stop hook loop: <content>"/, /`halted`/, /no acceptance, no gate, no merge, no resume/,
    /check-in only reports it/]) assert.match(para, re)
  assert.match(s, /loop mark `<out>\/<id>-loop` and count `<out>\/<id>-worker\.jsonl\.stops`/)
  const readme = readFileSync(join(root, 'README.md'), 'utf8')
  assert.match(readme, /\| Stop hook loop: .* \| `halted` \| no \|/)
  assert.match(readme, /\| `SLICE_STOP_LIMIT` \| you, optional \|.*default 3 \|/)
})

test('loop f3 the goal accepts /security-review with its own subagents, and a subagent review only after an error', () => {
  const goal = runSkill().match(/^ {3}`(\/goal Done means: .*)`$/m)?.[1]
  assert.ok(goal)
  assert.match(goal, /\/security-review: its own steps hand the analysis to subagents, so it counts when its report ends with a line starting with Security review \(\/security-review\):/)
  assert.match(goal, /only when the skill returned an error, a subagent review ending with a line starting with Security review \(subagent\):/)
  assert.doesNotMatch(goal, /'/)
  const builder = readFileSync(join(root, 'skills/slice/SKILL.md'), 'utf8')
  assert.match(builder, /Add `\/security-review` when the diff touches/)
  assert.match(builder, /invoke it with the Skill tool and follow its steps/)
  assert.match(builder, /those subagents are part of the skill, not a substitute/)
  assert.match(builder, /`Security review \(\/security-review\): <findings and what you fixed, or no findings>`/)
  assert.match(builder, /Only when the skill cannot\s+run \(the Skill tool returns an error/)
  assert.match(builder, /`Security review \(subagent\): <the skill's error>; <findings and what you fixed, or no findings>`/)
  assert.doesNotMatch(builder, /asks before it runs|do not invoke it here/)
  assert.match(builder, /halts the\s+run after 3 rejections in a row without a new commit/)
  const readme = readFileSync(join(root, 'README.md'), 'utf8')
  assert.ok(readme.includes(goal), 'README shows the same goal')
  assert.match(section('README.md', '### 0.14.3', '### 0.14.2'), /dontAsk --permission-prompts none/)
})

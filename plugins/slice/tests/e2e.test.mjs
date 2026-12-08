import { test } from 'node:test'
import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import { mkdtempSync, writeFileSync, readFileSync, rmSync, readdirSync } from 'node:fs'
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

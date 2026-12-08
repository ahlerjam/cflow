import { test } from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync, readdirSync } from 'node:fs'
import { join } from 'node:path'

const root = new URL('..', import.meta.url).pathname

test('every JSON file of the plugin parses', () => {
  for (const dir of ['.claude-plugin', 'hooks', 'mcp', 'profiles']) {
    for (const f of readdirSync(join(root, dir)).filter(n => n.endsWith('.json'))) {
      assert.doesNotThrow(() => JSON.parse(readFileSync(join(root, dir, f), 'utf8')), `${dir}/${f}`)
    }
  }
})

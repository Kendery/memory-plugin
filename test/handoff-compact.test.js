import test from 'node:test'
import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import { mkdtempSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'

import { openStore } from '../src/store/index.js'

const SCRIPT = fileURLToPath(new URL('../scripts/compact-handoffs.mjs', import.meta.url))

test('compact-handoffs：每项目保留最近 N 条，其余打 handoff-archived 软指针', () => {
  const root = mkdtempSync(join(tmpdir(), 'dsh-handoff-compact-'))
  const path = join(root, 'memories.json')
  const store = openStore({ path })
  for (let index = 1; index <= 25; index += 1) {
    store.add({
      text: `项目 S:\\ws\\proj 的交接正文 ${index}`,
      summary: `交接 ${index}`,
      tags: 'handoff,交接',
    })
  }
  const dry = spawnSync(process.execPath, [SCRIPT, '--root', root, '--keep', '20'], { encoding: 'utf8' })
  assert.equal(dry.status, 0, dry.stderr)
  assert.match(dry.stdout, /计划归档 5 条/)
  assert.equal(store.list().filter((item) => (item.tags ?? []).includes('handoff-archived')).length, 0)

  const run = spawnSync(process.execPath, [SCRIPT, '--root', root, '--keep', '20', '--write'], { encoding: 'utf8' })
  assert.equal(run.status, 0, run.stderr)
  const after = openStore({ path })
  const archived = after.list().filter((item) => (item.tags ?? []).includes('handoff-archived'))
  assert.equal(archived.length, 5)
  assert.ok(archived.every((item) => item.possibleSupersededBy))
  assert.equal(after.list().length, 25, '只打软指针，不删除正文')
})

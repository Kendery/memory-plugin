import test from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { mkdtemp } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

import { openStore } from '../src/store/index.js'

const fixture = JSON.parse(readFileSync(new URL('./fixtures/memories-2026-11-10-1430.json', import.meta.url), 'utf8'))

function querySets() {
  const out = []
  for (const name of ['grading-queries-2026-11-10.json', 'grading-holdout-2026-11-10.json', 'grading-adversarial-2026-11-10.json']) {
    const data = JSON.parse(readFileSync(new URL(`./fixtures/${name}`, import.meta.url), 'utf8'))
    for (const query of data.queries ?? []) out.push(query.query)
  }
  return [...new Set(out)]
}

test('SQLite 与 JSON 在合成 fixture 上的 top-10 检索一致', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'dsh-memory-parity-real-'))
  const json = openStore({ path: join(dir, 'memories.json') })
  const sqlite = openStore({ adapter: 'sqlite', sqlitePath: join(dir, 'memories.sqlite') })
  const imported = sqlite.importItems(fixture.items, { maxTextChars: 10_000 })
  assert.equal(imported.imported, fixture.items.length)
  const jsonImported = json.importItems(fixture.items, { maxTextChars: 10_000 })
  assert.equal(jsonImported.imported, fixture.items.length)
  const now = Math.max(...fixture.items.map((item) => Number(item.updatedAt) || 0)) + 3_600_000
  for (const query of querySets()) {
    const left = json.search(query, { limit: 10 }).map((row) => row.item.id)
    const right = sqlite.search(query, { limit: 10 }).map((row) => row.item.id)
    assert.deepEqual(right, left, `查询「${query}」结果不一致`)
  }
  json.close?.()
  sqlite.close()
})

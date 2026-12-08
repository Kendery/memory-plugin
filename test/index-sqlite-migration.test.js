import test from 'node:test'
import assert from 'node:assert/strict'
import { existsSync, readFileSync, readdirSync } from 'node:fs'
import { mkdtemp } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

import { apply } from '../src/index.js'
import { openStore } from '../src/store/index.js'

function fakeCtx() {
  const sections = []
  const tools = []
  const effects = []
  return {
    sections,
    registered: tools,
    tools: { register: (tool) => tools.push(tool), guard: (fn) => { effects.push(fn); return () => {} } },
    systemPrompt: { section: (section) => { sections.push(section); return section } },
    inject: () => {},
    effect: (fn) => { effects.push(fn); try { return fn() } catch { return () => {} } },
    on: () => {},
    logger: { info() {}, warn() {} },
  }
}

test('插件启动：auto 模式把已有 JSON 迁到 SQLite', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'dsh-memory-index-migrate-'))
  const jsonPath = join(dir, 'memories.json')
  const source = openStore({ path: jsonPath })
  source.add({ text: '启动迁移记忆一', summary: '迁移一' })
  source.add({ text: '启动迁移记忆二', summary: '迁移二' })

  const ctx = fakeCtx()
  apply(ctx, { path: jsonPath, modules: { jiri: false, wechat: false } })

  assert.equal(existsSync(join(dir, 'memories.sqlite')), true)
  assert.equal(existsSync(jsonPath), false)
  const snapshots = readdirSync(dir).filter((name) => name.startsWith('memories.json.migrated-'))
  assert.equal(snapshots.length, 1)
  const meta = JSON.parse(readFileSync(join(dir, 'storage-meta.json'), 'utf8'))
  assert.equal(meta.adapter, 'sqlite')
  assert.equal(meta.sourceCount, 2)
  const sqlite = openStore({ adapter: 'sqlite', sqlitePath: join(dir, 'memories.sqlite') })
  assert.equal(sqlite.list().length, 2)
  sqlite.close()
})

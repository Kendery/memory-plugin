import test from 'node:test'
import assert from 'node:assert/strict'
import { mkdtemp } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

import { openStore } from '../src/store/index.js'
import { createCandidateStore } from '../src/candidates.js'
import { createSettingsStore } from '../src/settings.js'
import { resolveConfig } from '../src/config.js'
import { createApi } from '../src/api.js'
import { createTrashStore } from '../src/trash.js'

async function setup() {
  const dir = await mkdtemp(join(tmpdir(), 'dsh-memory-api-sqlite-'))
  const store = openStore({ adapter: 'sqlite', sqlitePath: join(dir, 'memories.sqlite') })
  const candidates = createCandidateStore(join(dir, 'candidates.json'))
  const settings = createSettingsStore(join(dir, 'settings.json'))
  const trash = createTrashStore(join(dir, 'trash.json'))
  const options = resolveConfig({ path: join(dir, 'memories.json'), adapter: 'sqlite' })
  const api = createApi({
    store, candidates, settings, options, trash,
    personas: {}, sessions: {}, contacts: {},
    context: () => ({ sessionId: '', workspace: '' }),
    lastSession: () => '',
  })
  async function call(body) {
    const response = await api(new Request('http://localhost/api', {
      method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body),
    }))
    return { status: response.status, body: await response.json() }
  }
  return { dir, store, call }
}

test('API + SQLite：写入/列表/检索/删除/状态', async () => {
  const { store, call } = await setup()
  const written = await call({ action: 'write', text: 'SQLite API 写入的记忆', summary: 'SQLite API' })
  assert.equal(written.status, 200)
  assert.equal(written.body.item.source, 'manual')
  const list = await call({ action: 'list', limit: 10 })
  assert.equal(list.body.items.length, 1)
  const search = await call({ action: 'search', query: 'SQLite' })
  assert.equal(search.body.rows.length, 1)
  const status = await call({ action: 'storage.status' })
  assert.equal(status.body.storage.adapter, 'sqlite')
  const metrics = await call({ action: 'storage.metrics' })
  assert.ok(metrics.body.metrics.bytes > 0)
  const removed = await call({ action: 'delete', id: written.body.item.id })
  assert.equal(removed.body.removed, true)
  assert.equal(store.count(), 0)
})

test('API + SQLite：分页/计数排除每日记忆（source=diary）', async () => {
  const { store, call } = await setup()
  store.add({ text: '普通记忆一条', summary: '普通记忆' })
  store.add({ text: '每日记忆 11-24：这天聊了 22 句', summary: '11 月 24 日 周二', source: 'diary', scope: 'global', namespace: 'owner' })

  const list = await call({ action: 'list', limit: 10 })
  assert.equal(list.body.total, 1)
  assert.equal(list.body.counts.all, 1)
  assert.ok(list.body.items.every((item) => item.source !== 'diary'))

  const search = await call({ action: 'search', query: '这天聊了' })
  assert.equal(search.body.rows.length, 0)
  assert.equal(store.list().filter((item) => item.source === 'diary').length, 1)
})

test('API + SQLite：时间筛选 updatedAfter 走 SQL 下推', async () => {
  const { store, call } = await setup()
  const now = Date.now()
  store.importItems([
    { id: 'mem_sqlite_old', text: 'SQLite 十天前', summary: '十天前', createdAt: now - 10 * 86400000, updatedAt: now - 10 * 86400000 },
    { id: 'mem_sqlite_new', text: 'SQLite 一小时前', summary: '一小时前', createdAt: now - 3600000, updatedAt: now - 3600000 },
  ])
  const res = await call({ action: 'list', updatedAfter: now - 5 * 86400000 })
  assert.equal(res.body.total, 1)
  assert.equal(res.body.items[0].summary, '一小时前')
  assert.equal(res.body.counts.all, 2)
})


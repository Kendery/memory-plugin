import test from 'node:test'
import assert from 'node:assert/strict'
import { mkdtemp, readFile } from 'node:fs/promises'
import { existsSync, statSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

import { openStore } from '../src/store/index.js'
import { prepareStorage, rollbackStorage } from '../src/store/sqlite-migrate.js'

async function setup() {
  const dir = await mkdtemp(join(tmpdir(), 'dsh-memory-sqlite-'))
  const store = openStore({ adapter: 'sqlite', sqlitePath: join(dir, 'memories.sqlite') })
  return { dir, store }
}

const FIXTURE = [
  { text: '部署脚本统一放 scripts 目录，改完先跑 npm test 再打包。', summary: '部署脚本放 scripts', tags: ['部署', '脚本'], kind: 'procedural' },
  { text: '用户只喝美式咖啡，不加糖不加奶。', summary: '用户只喝美式', tags: ['饮食', '咖啡'] },
  { text: '项目数据默认放 S 盘，不碰 C 盘。', summary: '项目数据放 S 盘', tags: ['存储'] },
  { text: '上周五把备份脚本的路径 bug 修好了。', summary: '修好备份脚本', tags: ['备份'] },
  { text: 'waterfall 模式必须 return next()，否则下游拿到 undefined。', summary: 'waterfall next', tags: ['dsh'] },
]

test('sqlite：CRUD / 去重 / 搜索 / 统计', async () => {
  const { store } = await setup()
  const first = store.add(FIXTURE[0])
  assert.equal(first.deduped, false)
  assert.equal(first.item.source, 'manual')
  const again = store.add(FIXTURE[0])
  assert.equal(again.deduped, true)
  assert.equal(store.count(), 1)

  const second = store.add(FIXTURE[1])
  store.add(FIXTURE[4])
  assert.equal(store.get(second.item.id).summary, '用户只喝美式')
  const updated = store.update(second.item.id, { text: '用户只喝拿铁，不加糖。' })
  assert.equal(updated.summary, '用户只喝拿铁，不加糖。')
  assert.match(updated.text, /拿铁/)

  const hits = store.search('部署脚本')
  assert.equal(hits[0].item.id, first.item.id)
  assert.ok(store.search('waterfal').length > 0)
  assert.equal(store.search('完全无关的查询词').length, 0)

  assert.equal(store.touch([first.item.id], Date.now(), 'read'), 1)
  assert.ok(store.get(first.item.id).useCount >= 1)
  assert.equal(store.remove(second.item.id), true)
  assert.equal(store.count(), 2)
  const stats = store.stats()
  assert.equal(stats.adapter, 'sqlite')
  assert.ok(stats.writeCount >= 3)
  store.close()
})

test('sqlite：topicKey 幂等 / factKey 软指针 / 导入', async () => {
  const { store } = await setup()
  const daily = store.add({ text: '【每日记忆】11 月 21 日：第一版', topicKey: 'daily_2026-11-21', source: 'diary', preserveCreatedAt: true, createdAt: 1000 })
  const daily2 = store.add({ text: '【每日记忆】11 月 21 日：第二版', topicKey: 'daily_2026-11-21', source: 'diary', preserveCreatedAt: true, createdAt: 1000 })
  assert.equal(daily2.updated, true)
  assert.equal(daily2.item.id, daily.item.id)
  assert.equal(store.count(), 1)

  const old = store.add({ text: '咖啡偏好：拿铁', summary: '拿铁', kind: 'semantic', factKey: '用户.咖啡' })
  const fresh = store.add({ text: '咖啡偏好：美式', summary: '美式', kind: 'semantic', factKey: '用户.咖啡' })
  assert.ok(fresh.superseded.includes(old.item.id))
  assert.equal(store.get(old.item.id).possibleSupersededBy, fresh.item.id)

  const imported = store.importItems([
    { id: 'imp_1', text: '导入条目一', summary: '导入一' },
    { id: 'imp_2', text: '导入条目二', summary: '导入二' },
    { id: 'imp_1', text: '重复 id', summary: '重复' },
  ])
  assert.equal(imported.imported, 2)
  assert.equal(store.count(), 5)
  store.close()
})

test('sqlite 与 JSON 检索结果一致（同 fixture、同查询）', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'dsh-memory-parity-'))
  const json = openStore({ path: join(dir, 'memories.json') })
  const sqlite = openStore({ adapter: 'sqlite', sqlitePath: join(dir, 'memories.sqlite') })
  for (const item of FIXTURE) {
    json.add(item)
    sqlite.add(item)
  }
  const queries = ['部署脚本', '咖啡', 'S 盘', '备份 bug', 'waterfall', 'npm test', '不存在']
  for (const query of queries) {
    const left = json.search(query, { limit: 5 }).map((row) => row.item.summary)
    const right = sqlite.search(query, { limit: 5 }).map((row) => row.item.summary)
    assert.deepEqual(right, left, `查询「${query}」结果不一致`)
  }
  json.close?.()
  sqlite.close()
})

test('迁移：自动从 JSON 建 SQLite，保留 .migrated 快照，可回滚', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'dsh-memory-migrate-'))
  const jsonPath = join(dir, 'memories.json')
  const json = openStore({ path: jsonPath })
  json.add({ text: '迁移条目一', summary: '迁移一' })
  json.add({ text: '迁移条目二', summary: '迁移二' })

  const prepared = prepareStorage({ requested: 'auto', layout: 'single', jsonPath, dir })
  assert.equal(prepared.adapter, 'sqlite')
  assert.equal(prepared.migrated, true)
  assert.equal(prepared.count, 2)
  assert.equal(existsSync(prepared.sqlitePath), true)
  assert.equal(existsSync(jsonPath), false)
  assert.match(prepared.jsonBackup[0].to, /\.migrated-/)
  const meta = JSON.parse(await readFile(join(dir, 'storage-meta.json'), 'utf8'))
  assert.equal(meta.adapter, 'sqlite')

  const migrated = openStore({ adapter: 'sqlite', sqlitePath: prepared.sqlitePath })
  assert.equal(migrated.list().length, 2)
  migrated.close()

  const rolled = rollbackStorage({ dir, jsonPath })
  assert.equal(rolled.ok, true)
  assert.equal(existsSync(jsonPath), true)
  const restored = openStore({ path: jsonPath })
  assert.equal(restored.list().length, 2)
})

test('迁移：已有 SQLite 时不重复迁移；显式 json 不迁移', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'dsh-memory-migrate2-'))
  const jsonPath = join(dir, 'memories.json')
  const first = prepareStorage({ requested: 'auto', layout: 'single', jsonPath, dir })
  assert.equal(first.adapter, 'sqlite')
  assert.equal(first.migrated, false) // 空目录新装，不写迁移元信息
  const second = prepareStorage({ requested: 'auto', layout: 'single', jsonPath, dir })
  assert.equal(second.migrated, false)
  const forceJson = prepareStorage({ requested: 'json', layout: 'single', jsonPath, dir })
  assert.equal(forceJson.adapter, 'json')
})

test('sqlite page：层级/共享筛选下推，counts 按全库算', async () => {
  const { store } = await setup()
  const active = store.add({ text: '普通记忆', summary: '普通', namespace: 'owner', originChannel: 'chat' })
  const core = store.add({ text: '置顶记忆', summary: '置顶', namespace: 'owner', pinned: true, originChannel: 'chat' })
  const wrong = store.add({ text: '标错记忆', summary: '标错', namespace: 'owner', originChannel: 'chat' })
  store.update(wrong.item.id, { feedback: { kind: 'wrong', at: Date.now() } })
  const shared = store.add({ text: '共享记忆', summary: '共享', namespace: 'owner', sharedWithContacts: true, originChannel: 'wechat' })
  const page = store.page({ layer: 'core', limit: 10 })
  assert.deepEqual(page.counts, { all: 4, core: 1, active: 2, archive: 1, shared: 1 })
  assert.equal(page.total, 1)
  assert.equal(page.items[0].id, core.item.id)
  const sharedPage = store.page({ sharedOnly: true, limit: 10 })
  assert.equal(sharedPage.total, 1)
  assert.equal(sharedPage.items[0].id, shared.item.id)
  const channelPage = store.page({ originChannel: 'wechat', limit: 10 })
  assert.equal(channelPage.total, 1)
  const paged = store.page({ limit: 2, offset: 1 })
  assert.equal(paged.total, 4)
  assert.equal(paged.items.length, 2)
  assert.equal(active.item.id !== core.item.id, true)
  store.close()
})

test('sqlite：touch 只改计数，不重写词元；文件 0600；词元表 WITHOUT ROWID', async () => {
  const { store } = await setup()
  const item = store.add({ text: '一条用于 touch 测试的记忆，包含足够多的中文词元。', summary: 'touch 测试' })
  const before = store.db.prepare('SELECT COUNT(*) AS c FROM memory_tokens').get().c
  store.touch([item.item.id], Date.now(), 'read')
  const after = store.db.prepare('SELECT COUNT(*) AS c FROM memory_tokens').get().c
  assert.equal(after, before)
  const sqlRow = store.db.prepare("SELECT sql FROM sqlite_master WHERE type='table' AND name='memory_tokens'").get()
  assert.match(sqlRow.sql, /WITHOUT ROWID/i)
  const index = store.db.prepare("SELECT name FROM sqlite_master WHERE type='index' AND name='idx_tokens_token'").get()
  assert.equal(index, undefined)
  if (process.platform !== 'win32') {
    const mode = statSync(store.path).mode & 0o777
    assert.equal(mode, 0o600)
  }
  store.close()
})

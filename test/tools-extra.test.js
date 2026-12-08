import test from 'node:test'
import assert from 'node:assert/strict'
import { mkdtemp } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

import { openStore } from '../src/store/index.js'
import { createCandidateStore } from '../src/candidates.js'
import { createSettingsStore } from '../src/settings.js'
import { resolveConfig } from '../src/config.js'
import { buildTools } from '../src/tools.js'
import { createTrashStore } from '../src/trash.js'
import { createMissStore } from '../src/miss.js'
import { createDailyMemoryService } from '../src/daily.js'
import { createPyramidService } from '../src/pyramid.js'

const defineTool = (definition) => definition

async function setup() {
  const dir = await mkdtemp(join(tmpdir(), 'dsh-memory-tools-extra-'))
  const store = openStore({ path: join(dir, 'memories.json') })
  const candidates = createCandidateStore(join(dir, 'candidates.json'))
  const settings = createSettingsStore(join(dir, 'settings.json'))
  const trash = createTrashStore(join(dir, 'trash.json'))
  const missLog = createMissStore(join(dir, 'miss-log.json'))
  const daily = createDailyMemoryService({ settings, store, candidates, dir })
  const pyramid = createPyramidService({ store, settings })
  const tools = buildTools({
    defineTool, store, candidates, options: resolveConfig({ path: join(dir, 'memories.json') }),
    consolidator: null, contacts: null, audit: { append() {} },
    context: () => ({ sessionId: 's1', workspace: '' }),
    trash, missLog, daily, pyramid,
  })
  return { dir, store, candidates, trash, missLog, tools }
}

test('memory_forget → memory_trash → memory_restore 全链路', async () => {
  const { store, tools } = await setup()
  const item = store.add({ text: '部署走 S 盘', summary: '部署走 S 盘' }).item
  const forgotten = await tools.forget.execute({ id: item.id })
  assert.equal(forgotten.forgotten, true)
  assert.equal(forgotten.trashed, true)
  assert.equal(store.count(), 0)

  const list = await tools.trash.execute({ action: 'list' })
  assert.equal(list.count, 1)
  assert.match(list.message, /部署走 S 盘/)

  const restored = await tools.restore.execute({ id: item.id })
  assert.equal(restored.restored, true)
  assert.equal(store.count(), 1)
  assert.equal(store.list()[0].text, '部署走 S 盘')
})

test('memory_miss / memory_daily / memory_timeline 可调用', async () => {
  const { missLog, tools } = await setup()
  missLog.record({ query: '上次端口是多少', kind: 'phrase' })
  const miss = await tools.miss.execute({ action: 'list' })
  assert.equal(miss.count, 1)
  const status = await tools.daily.execute({ action: 'status' })
  assert.equal(status.ok, true)
  const day = await tools.timeline.execute({ action: 'on-this-day' })
  assert.equal(day.ok, true)
})

test('memory_search 空命中自动记一条漏召回', async () => {
  const { missLog, tools } = await setup()
  await tools.search.execute({ query: '完全不存在的主题词' })
  const items = missLog.list()
  assert.equal(items.length, 1)
  assert.equal(items[0].kind, 'empty')
})

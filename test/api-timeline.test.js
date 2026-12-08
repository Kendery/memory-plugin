import test from 'node:test'
import assert from 'node:assert/strict'
import { mkdtemp } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

import { openStore } from '../src/store/index.js'
import { createSettingsStore } from '../src/settings.js'
import { resolveConfig } from '../src/config.js'
import { createApi } from '../src/api.js'
import { createTrashStore } from '../src/trash.js'
import { createMissStore } from '../src/miss.js'
import { createDailyMemoryService, dayRange } from '../src/daily.js'
import { createWeeklyService } from '../src/weekly.js'
import { createPyramidService } from '../src/pyramid.js'

async function setup() {
  const dir = await mkdtemp(join(tmpdir(), 'dsh-memory-api-time-'))
  const store = openStore({ path: join(dir, 'memories.json') })
  const settings = createSettingsStore(join(dir, 'settings.json'))
  const trash = createTrashStore(join(dir, 'trash.json'))
  const missLog = createMissStore(join(dir, 'miss-log.json'))
  const daily = createDailyMemoryService({ settings, store, dir, machine: 'TESTPC', now: () => new Date(2026, 10, 22, 9).getTime() })
  const pyramid = createPyramidService({ store, settings, now: () => new Date(2026, 10, 22, 9).getTime() })
  const weekly = createWeeklyService({ store, dir, now: () => new Date(2026, 10, 22, 9).getTime() })
  const options = resolveConfig({ path: join(dir, 'memories.json') })
  const api = createApi({
    store, settings, options, trash, missLog, daily, pyramid, weekly,
    candidates: { list: () => [], count: () => 0 },
    personas: {}, sessions: {}, contacts: {},
    context: () => ({ sessionId: '', workspace: '' }),
    lastSession: () => '',
  })
  async function call(body) {
    const response = await api(new Request('http://localhost/api', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify(body),
    }))
    return { status: response.status, body: await response.json() }
  }
  return { dir, store, settings, trash, missLog, daily, pyramid, call }
}

test('API：删除进回收站，trash.restore 取回原 id', async () => {
  const { store, call } = await setup()
  const item = store.add({ text: '部署走 S 盘', summary: '部署走 S 盘' }).item
  const removed = await call({ action: 'delete', id: item.id })
  assert.equal(removed.status, 200)
  assert.equal(removed.body.trashed, true)
  assert.equal(store.count(), 0)

  const list = await call({ action: 'trash.list' })
  assert.equal(list.body.items.length, 1)
  const restored = await call({ action: 'trash.restore', id: item.id })
  assert.equal(restored.status, 200)
  assert.equal(restored.body.item.id, item.id)
  assert.equal(store.count(), 1)
})

test('API：漏召回 list/handle/export', async () => {
  const { missLog, call } = await setup()
  const entry = missLog.record({ query: '上次的端口是多少', sessionId: 's1', kind: 'phrase' })
  const list = await call({ action: 'miss.list' })
  assert.equal(list.body.items.length, 1)
  const handled = await call({ action: 'miss.handle', id: entry.id })
  assert.equal(handled.body.item.handled, true)
  const exported = await call({ action: 'miss.export' })
  assert.equal(exported.body.questions.length, 1)
})

test('API：年轮 refresh/get/onThisDay', async () => {
  const { store, call } = await setup()
  store.importItems([
    { id: 'm1', text: '去年今天在跑步', summary: '去年今天在跑步', createdAt: new Date(2025, 10, 22).getTime(), updatedAt: new Date(2025, 10, 22).getTime() },
    { id: 'm2', text: '这个月在做记忆插件', summary: '这个月在做记忆插件', createdAt: new Date(2026, 10, 21).getTime(), updatedAt: new Date(2026, 10, 21).getTime() },
  ])
  const refresh = await call({ action: 'pyramid.refresh' })
  assert.equal(refresh.body.ok, true)
  const month = await call({ action: 'pyramid.get', level: 'month', key: '2026-11' })
  assert.match(month.body.item.text, /记忆插件/)
  const onThisDay = await call({ action: 'pyramid.onThisDay' })
  assert.equal(onThisDay.body.items[0].year, 2025)
})

test('API：daily.status 在未生成时也可用', async () => {
  const { call } = await setup()
  const status = await call({ action: 'daily.status' })
  assert.equal(status.status, 200)
  assert.equal(status.body.status.enabled, true)
  assert.equal(status.body.status.dailyCount, 0)
  assert.equal(status.body.status.currentMachine, 'TESTPC')
})

test('API：daily.list/get 带日期与机器；两台机器同一天都返回', async () => {
  const { store, call } = await setup()
  for (const machine of ['TESTPC', 'OTHER']) {
    store.add({
      text: `【每日记忆】11 月 21 日 周六：${machine} 的记录`,
      summary: `11 月 21 日 周六 ${machine}`,
      source: 'diary',
      scope: 'global',
      namespace: 'owner',
      topicKey: `daily_2026-11-21@${machine}`,
      createdAt: dayRange('2026-11-21').end - 1,
    })
  }
  const list = await call({ action: 'daily.list' })
  assert.equal(list.body.items.length, 2)
  assert.deepEqual(list.body.items.map((item) => item.machine).sort(), ['OTHER', 'TESTPC'])
  assert.ok(list.body.items.every((item) => item.dayKey === '2026-11-21'))
  const got = await call({ action: 'daily.get', day: '2026-11-21' })
  assert.equal(got.body.items.length, 2)
  assert.equal(got.body.item.machine, 'TESTPC')
})

test('API：daily.list 时间筛选与分页', async () => {
  const { store, call } = await setup()
  for (const day of ['2026-11-21', '2026-11-20', '2026-11-10']) {
    store.add({
      text: `【每日记忆】${day}：内容`,
      summary: `${day} 记录`,
      source: 'diary',
      scope: 'global',
      namespace: 'owner',
      topicKey: `daily_${day}@TESTPC`,
      createdAt: dayRange(day).end - 1,
    })
  }
  const week = await call({ action: 'daily.list', days: 7 })
  assert.equal(week.body.total, 2)
  assert.equal(week.body.items.length, 2)
  assert.ok(week.body.items.every((item) => item.dayKey >= '2026-11-16'))

  const firstPage = await call({ action: 'daily.list', days: 0, limit: 2 })
  assert.equal(firstPage.body.total, 3)
  assert.equal(firstPage.body.items.length, 2)
  assert.equal(firstPage.body.hasMore, true)
  const secondPage = await call({ action: 'daily.list', days: 0, limit: 2, offset: 2 })
  assert.equal(secondPage.body.items.length, 1)
  assert.equal(secondPage.body.hasMore, false)
})

test('API：周报 generate/list/get/delete', async () => {
  const { store, call } = await setup()
  store.add({
    text: '【每日记忆】11 月 18 日 周三：这天把周报做了\n决定：按周汇总\n待办：补测试\n主题：周报',
    summary: '11 月 18 日 周三',
    source: 'diary',
    scope: 'global',
    namespace: 'owner',
    topicKey: 'daily_2026-11-18@TESTPC',
    createdAt: dayRange('2026-11-18').end - 1,
  })
  store.add({ text: '周内的一条记忆', summary: '周内的一条记忆', createdAt: new Date(2026, 10, 19, 9).getTime(), updatedAt: new Date(2026, 10, 19, 9).getTime(), preserveCreatedAt: true })

  const generated = await call({ action: 'weekly.generate', week: '2026-11-16', force: true })
  assert.equal(generated.status, 200)
  assert.equal(generated.body.item.weekStart, '2026-11-16')
  assert.match(generated.body.item.text, /周报/)
  assert.equal(generated.body.item.stats.dailies, 1)
  assert.equal(generated.body.item.stats.memories, 1)

  const list = await call({ action: 'weekly.list' })
  assert.equal(list.body.items.length, 1)
  assert.equal(list.body.total, 1)
  assert.equal(list.body.hasMore, false)
  const got = await call({ action: 'weekly.get', week: '2026-11-18' })
  assert.equal(got.body.item.weekStart, '2026-11-16')

  const empty = await call({ action: 'weekly.generate', week: '2026-10-05' })
  assert.equal(empty.status, 400)
  assert.equal(empty.body.error.code, 'no-material')

  const removed = await call({ action: 'weekly.delete', week: '2026-11-16' })
  assert.equal(removed.body.removed, true)
  const status = await call({ action: 'weekly.status' })
  assert.equal(status.body.status.count, 0)
})

test('API：settings.set 能热更新 daily/pyramid/missLog/trash', async () => {
  const { settings, call } = await setup()
  const res = await call({
    action: 'settings.set',
    daily: { enabled: false, injectMaxChars: 500, startup: { enabled: false, mode: 'yesterday', maxDays: 5 } },
    pyramid: { onThisDay: false },
    missLog: { enabled: false },
    trash: { retentionDays: 7 },
  })
  assert.equal(res.status, 200)
  assert.equal(settings.get().daily.enabled, false)
  assert.equal(settings.get().daily.injectMaxChars, 500)
  assert.equal(settings.get().daily.startup.enabled, false)
  assert.equal(settings.get().daily.startup.mode, 'yesterday')
  assert.equal(settings.get().daily.startup.maxDays, 5)
  assert.equal(settings.get().pyramid.onThisDay, false)
  assert.equal(settings.get().missLog.enabled, false)
  assert.equal(settings.get().trash.retentionDays, 7)
})

test('API：storage.metrics 返回条数/字节/阈值', async () => {
  const { store, call } = await setup()
  store.add({ text: '指标测试记忆', summary: '指标测试' })
  const res = await call({ action: 'storage.metrics' })
  assert.equal(res.status, 200)
  assert.equal(res.body.metrics.count, 1)
  assert.ok(res.body.metrics.bytes > 0)
  assert.equal(res.body.metrics.thresholds.maxEntries, 5000)
  assert.equal(res.body.metrics.level, 'ok')
})

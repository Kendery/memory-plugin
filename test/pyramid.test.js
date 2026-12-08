import test from 'node:test'
import assert from 'node:assert/strict'
import { mkdtemp } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

import { openStore } from '../src/store/index.js'
import { createSettingsStore } from '../src/settings.js'
import { createPyramidService } from '../src/pyramid.js'

function at(dayKey, hour = 12) {
  const [year, month, day] = dayKey.split('-').map(Number)
  return new Date(year, month - 1, day, hour, 0, 0, 0).getTime()
}

async function setup() {
  const dir = await mkdtemp(join(tmpdir(), 'dsh-memory-pyramid-'))
  const store = openStore({ path: join(dir, 'memories.json') })
  const settings = createSettingsStore(join(dir, 'settings.json'))
  const now = at('2026-11-22', 9)
  const service = createPyramidService({ store, settings, now: () => now })
  return { dir, store, settings, service, now }
}

test('年轮：日/月/年按规则生成，重复 refresh 不重复写', async () => {
  const { store, service } = await setup()
  store.importItems([
    { id: 'm1', text: '搬到了新城市，开始跑步', summary: '搬家并开始跑步', createdAt: at('2024-11-21'), updatedAt: at('2024-11-21') },
    { id: 'm2', text: '项目上线，团队一起吃饭', summary: '项目上线', createdAt: at('2025-11-21'), updatedAt: at('2025-11-21') },
    { id: 'm3', text: '把每日记忆写完了', summary: '写完每日记忆', createdAt: at('2026-11-21'), updatedAt: at('2026-11-21') },
  ])
  const first = service.refresh()
  assert.equal(first.ok, true)
  assert.ok(first.days >= 3)
  assert.ok(first.months >= 3)
  assert.equal(first.years, 3)
  const again = service.refresh()
  assert.equal(again.changed, 0)
  assert.match(service.get('day', '2024-11-21').text, /搬家/)
  assert.match(service.get('year', '2025').text, /项目上线/)
})

test('那年的今天：只取往年同月日，按年份新到旧', async () => {
  const { store, service } = await setup()
  store.importItems([
    { id: 'a', text: '去年今天在跑步', summary: '去年今天在跑步', createdAt: at('2025-11-22'), updatedAt: at('2025-11-22') },
    { id: 'b', text: '前年今天在搬家', summary: '前年今天在搬家', createdAt: at('2024-11-22'), updatedAt: at('2024-11-22') },
    { id: 'c', text: '今天的事', summary: '今天的事', createdAt: at('2026-11-22'), updatedAt: at('2026-11-22') },
  ])
  const items = service.onThisDay()
  assert.deepEqual(items.map((item) => item.year), [2025, 2024])
  assert.match(items[0].summary, /跑步/)
})

test('年轮注入：每天第一轮给「那年的今天」，历史提问给最近月摘要', async () => {
  const { store, service } = await setup()
  store.importItems([
    { id: 'a', text: '去年今天在跑步', summary: '去年今天在跑步', createdAt: at('2025-11-22'), updatedAt: at('2025-11-22') },
    { id: 'b', text: '这个月在做记忆插件', summary: '这个月在做记忆插件', createdAt: at('2026-11-21'), updatedAt: at('2026-11-21') },
  ])
  service.refresh()
  const first = service.injectText('s1', { query: '' })
  assert.match(first, /记忆年轮/)
  assert.match(first, /2025 年的今天/)
  assert.equal(service.injectText('s1', { query: '' }), '')
  const historical = service.injectText('s2', { query: '去年这个时候在做什么' })
  assert.match(historical, /2026 年 11 月|记忆年轮/)
})

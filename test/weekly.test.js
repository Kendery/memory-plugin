import test from 'node:test'
import assert from 'node:assert/strict'
import { mkdtemp } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { writeFileSync } from 'node:fs'

import { openStore } from '../src/store/index.js'
import {
  createWeeklyService,
  displayWeek,
  normalizeWeekStart,
  weekStartOf,
} from '../src/weekly.js'
import { dayRange } from '../src/daily.js'

function at(dayKey, hour = 10) {
  const [year, month, day] = dayKey.split('-').map(Number)
  return new Date(year, month - 1, day, hour, 0, 0, 0).getTime()
}

function daily(store, dayKey, machine, body) {
  return store.add({
    text: `【每日记忆】${dayKey}：${body.summary}\n决定：${body.decisions || ''}\n待办：${body.openThreads || ''}\n主题：${body.themes || ''}`,
    summary: `${dayKey} ${machine}`,
    source: 'diary',
    scope: 'global',
    namespace: 'owner',
    topicKey: `daily_${dayKey}@${machine}`,
    tags: ['daily', '每日记忆', dayKey, `机器:${machine}`],
    createdAt: dayRange(dayKey).end - 1,
  }).item
}

async function setup({ now = at('2026-12-01', 10) } = {}) {
  const dir = await mkdtemp(join(tmpdir(), 'dsh-memory-weekly-'))
  const store = openStore({ path: join(dir, 'memories.json') })
  daily(store, '2026-11-24', 'LPCX', {
    summary: 'A 机这天的摘要', decisions: '采用方案 B；周报按周汇总', openThreads: '补周报测试', themes: '项目、周报',
  })
  daily(store, '2026-11-24', 'Mac', {
    summary: 'B 机这天的摘要', decisions: '采用方案 B', openThreads: '同步每日记忆', themes: '同步、项目',
  })
  daily(store, '2026-11-26', 'LPCX', {
    summary: 'A 机周四的摘要', decisions: '', openThreads: '', themes: '文档',
  })
  store.add({ text: '周内新增记忆', summary: '周内新增记忆', kind: 'semantic', createdAt: at('2026-11-25', 9), updatedAt: at('2026-11-25', 9), preserveCreatedAt: true })
  store.add({ text: '更早一周的记忆', summary: '更早一周的记忆', createdAt: at('2026-11-10', 9), updatedAt: at('2026-11-10', 9), preserveCreatedAt: true })
  const service = createWeeklyService({ store, dir, now: () => now })
  return { dir, store, service }
}

test('周报：周一为界、跨月显示正确', () => {
  assert.equal(weekStartOf(at('2026-11-25', 9)), '2026-11-23') // 周三 → 周一
  assert.equal(weekStartOf(at('2026-11-23', 0)), '2026-11-23') // 周一本身
  assert.equal(weekStartOf(at('2026-11-29', 23)), '2026-11-23') // 周日
  assert.equal(displayWeek('2026-11-30'), '11 月 30 日–12 月 6 日')
  assert.equal(displayWeek('2026-12-28'), '2026 年 12 月 28 日–2027 年 1 月 3 日')
  assert.equal(normalizeWeekStart('last', at('2026-12-01', 9)), '2026-11-23')
  assert.equal(normalizeWeekStart('this', at('2026-12-01', 9)), '2026-11-30')
  assert.equal(normalizeWeekStart('2026-11-25', at('2026-12-01', 9)), '2026-11-23')
  assert.equal(normalizeWeekStart('not-a-date', at('2026-12-01', 9)), '')
})

test('周报：汇总两台机器的每日记忆与周内新增记忆', async () => {
  const { service } = await setup()
  const result = service.generate({ week: 'last' })
  assert.equal(result.ok, true)
  assert.equal(result.created, true)
  assert.equal(result.item.weekStart, '2026-11-23')
  assert.equal(result.item.weekEnd, '2026-11-29')
  assert.equal(result.item.stats.days, 2)
  assert.equal(result.item.stats.dailies, 3)
  assert.equal(result.item.stats.memories, 1)
  assert.deepEqual(result.item.stats.machines.map((entry) => entry.name).sort(), ['LPCX', 'Mac'])
  assert.match(result.item.text, /【周报】11 月 23 日–11 月 29 日/)
  assert.match(result.item.text, /LPCX 2 \/ Mac 1/)
  assert.match(result.item.text, /这周有 2 天记录、3 条每日记忆/)
  assert.match(result.item.text, /新增记忆 1 条/)
  assert.match(result.item.text, /决定：/)
  assert.match(result.item.text, /采用方案 B/)
  assert.match(result.item.text, /补周报测试/)
  assert.match(result.item.text, /A 机这天的摘要/)
  assert.match(result.item.text, /B 机这天的摘要/)
  assert.ok(result.item.text.includes('周内新增记忆'))
  assert.ok(!result.item.text.includes('更早一周的记忆'))
})

test('周报：生成幂等，force 才覆盖；list/get/remove', async () => {
  const { service } = await setup()
  const first = service.generate({ week: 'last' })
  const second = service.generate({ week: 'last' })
  assert.equal(second.skipped, 'exists')
  assert.equal(second.item.createdAt, first.item.createdAt)

  const forced = service.generate({ week: 'last', force: true })
  assert.equal(forced.ok, true)
  assert.equal(service.status().count, 1)
  assert.equal(service.list().length, 1)
  assert.equal(service.get('2026-11-25').weekStart, '2026-11-23')

  const removed = service.remove('2026-11-25')
  assert.equal(removed.removed, true)
  assert.equal(service.status().count, 0)
})

test('周报：page 按周筛选与分页', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'dsh-memory-weekly-page-'))
  const store = openStore({ path: join(dir, 'memories.json') })
  const items = {}
  for (const weekStart of ['2026-11-23', '2026-11-16', '2026-11-09']) {
    items[weekStart] = {
      weekStart,
      weekEnd: weekStart,
      title: weekStart + ' 周报',
      text: weekStart,
      source: 'rule',
      stats: { days: 1, dailies: 1, memories: 0, machines: [] },
      createdAt: 1,
      updatedAt: 1,
    }
  }
  writeFileSync(join(dir, 'weekly.json'), `${JSON.stringify({ version: 1, items }, null, 2)}\n`, 'utf8')
  const service = createWeeklyService({ store, dir, now: () => at('2026-12-01', 10) })

  const all = service.page({ weeks: 0, limit: 2 })
  assert.equal(all.total, 3)
  assert.equal(all.items.length, 2)
  assert.equal(all.hasMore, true)
  const next = service.page({ weeks: 0, offset: 2, limit: 2 })
  assert.equal(next.items.length, 1)
  assert.equal(next.hasMore, false)

  // 2026-12-01 所在周是 11-30；近 4 周的截止是 11-09，三周都在；近 2 周截止 11-23，只剩最后一条。
  assert.equal(service.page({ weeks: 4 }).total, 3)
  const recent = service.page({ weeks: 2 })
  assert.equal(recent.total, 1)
  assert.ok(recent.items.every((item) => item.weekStart >= '2026-11-23'))
})

test('周报：没有材料时不生成', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'dsh-memory-weekly-empty-'))
  const store = openStore({ path: join(dir, 'memories.json') })
  const service = createWeeklyService({ store, dir, now: () => at('2026-12-01', 10) })
  const result = service.generate({ week: 'last' })
  assert.equal(result.ok, false)
  assert.equal(result.skipped, 'no-material')
  assert.equal(service.status().count, 0)
})

test('周报：存储文件权限与内容可读', async () => {
  const { dir, service } = await setup()
  service.generate({ week: 'last' })
  const { readFileSync, statSync } = await import('node:fs')
  const raw = readFileSync(join(dir, 'weekly.json'), 'utf8')
  const parsed = JSON.parse(raw)
  assert.equal(parsed.version, 1)
  assert.ok(parsed.items['2026-11-23'])
  if (process.platform !== 'win32') assert.equal(statSync(join(dir, 'weekly.json')).mode & 0o777, 0o600)
})

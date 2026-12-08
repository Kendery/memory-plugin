/**
 * 合成数据回归：fixture 是可公开的 22 条合成记忆。
 *
 * 这里不做「精确到分的分数」断言，只锁定使用建议：
 *   - 最新交接可引用，同项目旧交接被取代；
 *   - 历史查询把旧交接留在需谨慎，而不是直接仅联想；
 *   - 只命中正文的精确词不判可引用；
 *   - 项目状态不能因为「自动提炼 + 新鲜」就判可引用；
 *   - 压缩快照/失效条目不会误判可引用。
 */

import test from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'

import { normalizeEntry } from '../src/store/entry.js'
import { searchItems } from '../src/score.js'
import { detectIntent, gradeHits } from '../src/grade.js'

const raw = JSON.parse(readFileSync(new URL('./fixtures/memories-2026-11-10.json', import.meta.url), 'utf8'))
const items = raw.items.map((item) => normalizeEntry(item))
const LATEST = Math.max(...items.map((item) => Number(item.updatedAt) || 0))
const NOW = LATEST + 8 * 3_600_000

function gradeQuery(query, { pool = items, limit = 20, context = {} } = {}) {
  const rows = searchItems(pool, query, { limit, now: NOW })
  const grades = gradeHits({ rows, query, pool, context, now: NOW })
  return rows.map((row, index) => ({ ...row, grade: grades[index] }))
}

function byId(results) {
  return new Map(results.map((result) => [result.item.id, result.grade]))
}

test('实时回归：最新交接可引用，同项目旧交接仅联想', () => {
  const results = gradeQuery('最新交接')
  const grades = byId(results)
  assert.equal(grades.get('mem_pub01').grade, 'cite')
  assert.equal(grades.get('mem_pub02').grade, 'associate')
  assert.ok(grades.get('mem_pub02').flags.includes('superseded'))
  assert.match(grades.get('mem_pub02').reason, /#mem_pub01/)
  // 另一个项目的交接不该被这个项目的交接取代。
  const wechat = gradeQuery('微信').find((result) => result.item.id === 'mem_pub04')
  assert.ok(wechat)
  assert.ok(!wechat.grade.flags.includes('superseded'))
})

test('实时回归：问「以前 P0」时旧交接至少需谨慎', () => {
  assert.equal(detectIntent('以前 P0 做了什么'), 'historical')
  const results = gradeQuery('以前 P0 做了什么')
  const oldHandoffs = results.filter((result) => result.item.tags.includes('handoff')
    && result.item.id !== 'mem_pub01'
    && result.grade.grade !== 'associate')
  assert.ok(oldHandoffs.length >= 1, '至少应有一条历史交接进入需谨慎')
  for (const result of oldHandoffs) {
    assert.equal(result.grade.grade, 'cautious')
  }
  // 最新交接不该因为「历史上的 P0」被判可引用；没进结果也算没误判。
  const current = byId(results).get('mem_pub01')
  assert.ok(!current || current.grade !== 'cite')
})

test('实时回归：部署类记忆可引用，正文精确词不越级', () => {
  const results = gradeQuery('部署')
  const grades = byId(results)
  assert.equal(grades.get('mem_pub05').grade, 'cite')
  // 最新交接正文里只是举了「部署」这个查询例子，不能因此判可引用。
  assert.notEqual(grades.get('mem_pub01').grade, 'cite')
  assert.ok(results.some((result) => result.grade.grade === 'associate'))
})

test('实时回归：自动提炼的项目现状不判可引用', () => {
  const results = gradeQuery('项目现状')
  const result = results.find((entry) => entry.item.id === 'mem_pub06')
  assert.equal(result.item.source, 'auto')
  assert.notEqual(result.grade.grade, 'cite')
  assert.ok(result.grade.flags.includes('auto'))
})

test('实时回归：压缩快照/失效条目不误判可引用', () => {
  const snapshot = normalizeEntry({
    id: 'mem_snapshot_fixture',
    kind: 'episodic',
    scope: 'global',
    summary: '会话压缩快照 2026-11-10 05:00',
    text: '压缩摘要：合成评测集的实现过程。',
    tags: ['compaction', 'snapshot'],
    source: 'auto',
    createdAt: NOW - 60_000,
    updatedAt: NOW - 60_000,
    invalidAt: NOW - 60_000,
  })
  const pool = [...items, snapshot]
  const results = gradeQuery('压缩快照', { pool })
  const grade = byId(results).get('mem_snapshot_fixture')
  assert.equal(grade.grade, 'associate')
  assert.equal(grade.confidence, 0)
  assert.ok(grade.flags.includes('snapshot'))
  assert.ok(grade.flags.includes('expired'))

  // 库里「讲压缩快照这件事」的普通记忆最多需谨慎，不能因为 exact 就 cite。
  const explanation = byId(results).get('mem_pub07')
  assert.notEqual(explanation.grade, 'cite')
})

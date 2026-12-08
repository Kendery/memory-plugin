import test from 'node:test'
import assert from 'node:assert/strict'

import { searchItems } from '../src/score.js'
import { gradeHits } from '../src/grade.js'

const DAY = 86_400_000
const NOW = 1_000_000_000_000

function mem(over = {}) {
  return {
    id: over.id ?? 'mem_x',
    kind: over.kind ?? 'semantic',
    scope: 'global',
    workspace: '',
    sessionId: '',
    summary: over.summary ?? '摘要',
    text: over.text ?? over.summary ?? '正文',
    tags: over.tags ?? [],
    aliases: [],
    links: [],
    evidence: null,
    feedback: null,
    feedbackHistory: [],
    pinned: false,
    strength: 1,
    source: over.source ?? 'chat',
    createdAt: over.createdAt ?? NOW - 2 * DAY,
    updatedAt: over.updatedAt ?? NOW - 2 * DAY,
    invalidAt: null,
    useCount: 0,
    usedAt: 0,
    lastUsedAt: 0,
  }
}

function gradesFor(items, query) {
  const rows = searchItems(items, query, { limit: 10, now: NOW })
  const grades = gradeHits({ rows, query, pool: items, now: NOW })
  return new Map(rows.map((row, index) => [row.item.id, grades[index]]))
}

test('关系标记：duplicate / possible-conflict / superseded 的命中与不误报', () => {
  const items = [
    // 完全重复：旧条应标 duplicate。
    mem({ id: 'mem_dup_old', summary: '部署事实旧', text: '部署走 S 盘，端口 8080', createdAt: NOW - 3 * DAY, updatedAt: NOW - 3 * DAY }),
    mem({ id: 'mem_dup_new', summary: '部署事实新', text: '部署走 S 盘，端口 8080', createdAt: NOW - DAY, updatedAt: NOW - DAY }),
    // 强匹配 + 数字口径不同：两条都应标 possible-conflict。
    mem({ id: 'mem_conflict_s', summary: '服务端口 8080', text: '服务部署端口是 8080，走 S 盘', tags: ['部署'], createdAt: NOW - 3 * DAY, updatedAt: NOW - 3 * DAY }),
    mem({ id: 'mem_conflict_c', summary: '服务端口 9090', text: '服务部署端口是 9090，走 S 盘', tags: ['部署'], createdAt: NOW - DAY, updatedAt: NOW - DAY }),
    // 同项目旧交接应标 superseded。
    mem({
      id: 'mem_handoff_old', kind: 'procedural', summary: '交接：dsh-memory v0.7，下一步做分级',
      text: '项目：<PROJECT_ROOT>，旧交接正文。', tags: ['handoff'],
      createdAt: NOW - 3 * DAY, updatedAt: NOW - 3 * DAY,
    }),
    mem({
      id: 'mem_handoff_new', kind: 'procedural', summary: '最新交接：dsh-memory v0.8，分级完成',
      text: '项目：<PROJECT_ROOT>，新交接正文。', tags: ['handoff'],
      createdAt: NOW - DAY, updatedAt: NOW - DAY,
    }),
    // 对照：不应被标重复/冲突/取代。
    mem({ id: 'mem_control', summary: '猫叫芝麻', text: '猫的名字叫芝麻', tags: ['生活'] }),
  ]

  const dup = gradesFor(items, '部署走 S 盘 端口 8080')
  assert.ok(dup.get('mem_dup_old')?.flags.includes('duplicate'), '旧重复条应标 duplicate')
  assert.ok(!dup.get('mem_dup_new')?.flags.includes('duplicate'), '新重复条不应标 duplicate')

  const conflict = gradesFor(items, '服务部署端口 8080 9090')
  assert.ok(conflict.get('mem_conflict_s')?.flags.includes('possible-conflict'), 'S 端口条应标冲突')
  assert.ok(conflict.get('mem_conflict_c')?.flags.includes('possible-conflict'), 'C 端口条应标冲突')
  assert.equal(conflict.get('mem_conflict_s')?.conflictWith, 'mem_conflict_c')
  assert.equal(conflict.get('mem_conflict_c')?.conflictWith, 'mem_conflict_s')

  const handoff = gradesFor(items, '最新交接 dsh-memory')
  assert.ok(handoff.get('mem_handoff_old')?.flags.includes('superseded'), '旧交接应标 superseded')
  assert.ok(!handoff.get('mem_handoff_new')?.flags.includes('superseded'), '新交接不应标 superseded')

  const control = gradesFor(items, '猫叫芝麻')
  assert.ok(!control.get('mem_control')?.flags.includes('duplicate'))
  assert.ok(!control.get('mem_control')?.flags.includes('possible-conflict'))
})

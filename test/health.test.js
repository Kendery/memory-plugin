import test from 'node:test'
import assert from 'node:assert/strict'

import { analyzeHealth } from '../src/health.js'

const DAY = 86_400_000
const NOW = 1_000_000_000_000

const item = (over = {}) => ({
  id: over.id ?? 'mem_x',
  summary: over.summary ?? '摘要',
  text: over.text ?? `正文-${over.id ?? 'x'}`,
  tags: over.tags ?? [],
  pinned: over.pinned ?? false,
  useCount: over.useCount ?? 0,
  updatedAt: over.updatedAt ?? NOW,
  usedAt: over.usedAt ?? 0,
  lastUsedAt: over.lastUsedAt ?? 0,
  invalidAt: over.invalidAt ?? null,
  source: over.source ?? 'manual',
  strength: over.strength ?? 1,
  evidence: over.evidence ?? null,
  originSessionId: over.originSessionId ?? '',
  factKey: over.factKey ?? '',
  exposeCount: over.exposeCount ?? 0,
  lastExposedAt: over.lastExposedAt ?? 0,
  readCount: over.readCount ?? 0,
  lastReadAt: over.lastReadAt ?? 0,
})

test('体检：重复正文、过期、长期未用分组', () => {
  const report = analyzeHealth([
    item({ id: 'mem_dup1', text: '同一条', updatedAt: NOW }),
    item({ id: 'mem_dup2', text: '同一条', updatedAt: NOW - 40 * DAY }),
    item({ id: 'mem_exp', summary: '过期的', invalidAt: NOW - 1 }),
    item({ id: 'mem_stale', summary: '很久没用', updatedAt: NOW - 100 * DAY }),
    item({ id: 'mem_pin', summary: '置顶但很老', pinned: true, updatedAt: NOW - 200 * DAY }),
    item({ id: 'mem_handoff', summary: '交接', tags: ['handoff'], updatedAt: NOW - 200 * DAY }),
    item({ id: 'mem_used', summary: '用过', useCount: 3, updatedAt: NOW - 200 * DAY }),
  ], { now: NOW })

  assert.equal(report.total, 7)
  assert.equal(report.duplicates.count, 1)
  assert.deepEqual(report.duplicates.groups[0].ids, ['mem_dup1', 'mem_dup2'])
  assert.deepEqual(report.expired.items.map((x) => x.id), ['mem_exp'])
  assert.deepEqual(report.stale.items.map((x) => x.id), ['mem_stale'])
  assert.ok(report.stale.items[0].ageDays >= 100)
})

test('体检：快照类记忆不参与，避免自动内容淹没报告', () => {
  const report = analyzeHealth([
    item({ id: 'mem_snap', tags: ['compaction', 'snapshot'], invalidAt: NOW - 1, updatedAt: NOW - 200 * DAY }),
    item({ id: 'mem_normal', text: '正常', updatedAt: NOW }),
  ], { now: NOW })
  assert.equal(report.total, 1)
  assert.equal(report.ignoredSnapshots, 1)
  assert.equal(report.expired.count, 0)
  assert.equal(report.stale.count, 0)
})

test('体检 R3：近似重复、同键、无出处、超长、衰减候选', () => {
  const base = '部署脚本统一放 scripts 目录，改完先跑 npm test 再打包，上次跳过测试直接打包构建失败'
  const report = analyzeHealth([
    item({ id: 'mem_a', summary: '部署流程', text: base, source: 'auto' }),
    item({ id: 'mem_b', summary: '部署流程', text: `${base}。`, source: 'auto', evidence: { quote: '用户说的', sessionId: 's1' } }),
    item({ id: 'mem_c', summary: '另一件事', text: '完全不同的正文，和上面没有关系', source: 'auto', originSessionId: 's2' }),
    item({ id: 'mem_long', summary: '超长', text: 'x'.repeat(30), source: 'manual' }),
    item({ id: 'mem_weak', summary: '弱条目', text: '强度很低', strength: 0.2, source: 'manual' }),
  ], { now: NOW, maxTextChars: 20 })

  assert.equal(report.nearDuplicates.count, 1)
  assert.deepEqual(report.nearDuplicates.groups[0].ids.sort(), ['mem_a', 'mem_b'])
  assert.equal(report.sameKey.count, 1)
  assert.equal(report.sameKey.groups[0].key, '部署流程')
  // mem_a 没有 evidence/originSessionId；mem_b/mem_c 有出处。
  assert.deepEqual(report.noEvidence.items.map((row) => row.id), ['mem_a'])
  assert.ok(report.tooLong.items.some((row) => row.id === 'mem_long'))
  assert.ok(report.decay.items.some((row) => row.id === 'mem_weak'))
})

test('体检 S3：从未召回、7 天覆盖、搜到但没读分开计数', () => {
  const report = analyzeHealth([
    item({ id: 'mem_never', summary: '从未出现' }),
    item({ id: 'mem_exposed', summary: '搜到没读', exposeCount: 2, readCount: 0, lastExposedAt: NOW - DAY, useCount: 2 }),
    item({ id: 'mem_read', summary: '读过', exposeCount: 1, readCount: 1, lastReadAt: NOW - 2 * DAY, useCount: 2 }),
    item({ id: 'mem_old', summary: '很久以前搜过', exposeCount: 1, lastExposedAt: NOW - 10 * DAY, useCount: 1 }),
  ], { now: NOW })

  assert.equal(report.recall.total, 4)
  assert.equal(report.recall.neverRecalled.count, 1)
  assert.equal(report.recall.neverRecalled.items[0].id, 'mem_never')
  assert.equal(report.recall.coverage7d.count, 2)
  assert.equal(report.recall.coverage7d.ratio, 0.5)
  assert.equal(report.recall.searchedNotRead.count, 2)
  assert.deepEqual(report.recall.searchedNotRead.items.map((row) => row.id).sort(), ['mem_exposed', 'mem_old'])
})

test('体检：已失效条目不再参与重复/近似重复', () => {
  const report = analyzeHealth([
    item({ id: 'mem_live', text: '同一条正文', updatedAt: NOW }),
    item({ id: 'mem_dead', text: '同一条正文', invalidAt: NOW - DAY, updatedAt: NOW - DAY }),
    item({ id: 'mem_dead2', text: '同一条正文，仅多一个逗号', invalidAt: NOW - DAY }),
  ], { now: NOW })

  assert.equal(report.duplicates.count, 0)
  assert.equal(report.nearDuplicates.count, 0)
  assert.equal(report.expired.count, 2)
})

test('体检：跨机每日记忆不参与近似重复/同键', () => {
  const report = analyzeHealth([
    item({
      id: 'mem_d1', source: 'diary', tags: ['daily', '机器:lpcx'],
      summary: '11 月 26 日 周四', text: '今天聊了 28 句，主题是示例项目的排期讨论。',
    }),
    item({
      id: 'mem_d2', source: 'diary', tags: ['daily', '机器:mac'],
      summary: '11 月 26 日 周四', text: '今天聊了 5 句，主题是示例项目的排期讨论。',
    }),
  ], { now: NOW })

  assert.equal(report.nearDuplicates.count, 0)
  assert.equal(report.sameKey.count, 0)
})

test('体检：无数据时返回空报告', () => {
  const report = analyzeHealth([], { now: NOW })
  assert.equal(report.total, 0)
  assert.equal(report.duplicates.count, 0)
  assert.equal(report.expired.count, 0)
  assert.equal(report.stale.count, 0)
  assert.equal(report.staleDays, 90)
})

test('体检 B：近重复阈值可配——默认 0.62 能识别改写，0.95 只认同文', () => {
  const a = '部署脚本统一放 scripts 目录，改完先跑 npm test 再打包，上次跳过测试直接打包构建失败'
  const b = '部署脚本放 scripts 目录，改完先跑 npm test 再打包；上次跳过测试直接打包导致构建失败'
  const items = [item({ id: 'mem_x', text: a }), item({ id: 'mem_y', text: b })]

  const byDefault = analyzeHealth(items, { now: NOW })
  assert.equal(byDefault.nearDuplicates.threshold, 0.62)
  assert.equal(byDefault.nearDuplicates.count, 1)
  assert.deepEqual(byDefault.nearDuplicates.groups[0].ids.sort(), ['mem_x', 'mem_y'])

  const strict = analyzeHealth(items, { now: NOW, nearDuplicateThreshold: 0.95 })
  assert.equal(strict.nearDuplicates.threshold, 0.95)
  assert.equal(strict.nearDuplicates.count, 0)
})

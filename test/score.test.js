import test from 'node:test'
import assert from 'node:assert/strict'

import { searchItems, searchItemsExperimental, scoreText, tokenize } from '../src/score.js'

const mem = (over = {}) => ({
  id: over.id ?? 'mem_test01',
  summary: over.summary ?? '',
  text: over.text ?? '',
  tags: over.tags ?? [],
  aliases: over.aliases ?? [],
  pinned: over.pinned ?? false,
  createdAt: over.createdAt ?? 1,
  updatedAt: over.updatedAt ?? 1,
  source: 'manual',
  useCount: 0,
  usedAt: 0,
})

test('R4 实验版：IDF/标题权重/长度惩罚/近失兜底可跑，默认检索不受影响', () => {
  const items = [
    mem({ id: 'mem_rare', summary: '冷门部署词', text: '把 zod 接进配置校验，部署脚本在 scripts 下' }),
    mem({ id: 'mem_common', summary: '部署', text: '部署部署部署，通用说明，没有别的信息' }),
  ]
  const normal = searchItems(items, 'zod 部署', { now: 1000 })
  const experimental = searchItemsExperimental(items, 'zod 部署', { now: 1000 })
  assert.ok(normal.length)
  assert.ok(experimental.length)
  assert.ok(experimental[0].features.idf.zod > experimental[0].features.idf['部署'])
  assert.ok(experimental[0].features.lengthPenalty > 0)
  assert.ok('nearMissBonus' in experimental[0].features)
  // 默认检索仍返回原来的 features（没有实验字段）
  assert.ok(!('idf' in normal[0].features))
})

test('切词：中文出双字，英文标识符出原形与片段', () => {
  const tokens = tokenize('部署 lib/index.js 的时候')
  assert.ok(tokens.includes('部署'))
  assert.ok(tokens.includes('lib/index.js'))
  assert.ok(tokens.includes('index'))
  assert.ok(!tokens.includes('什么'))
})

test('问句碎片不占覆盖率：现在什么版本 / 做了什么', () => {
  const version = tokenize('记忆插件现在什么版本')
  assert.ok(version.includes('记忆'))
  assert.ok(version.includes('忆插'))
  assert.ok(version.includes('插件'))
  assert.ok(version.includes('版本'))
  assert.ok(!version.includes('件现'))
  assert.ok(!version.includes('在什'))
  assert.ok(!version.includes('么版'))

  const did = tokenize('以前 P0 做了什么')
  assert.deepEqual(did, ['以前', 'p0'])
})

test('别名命中：中文问法也能召回英文名条目，并写进 features', () => {
  const item = mem({ id: 'mem_alias', summary: 'dsh-memory 项目现状', text: '当前版本 v0.8.2' })
  const [row] = searchItems([item], '记忆插件现在什么版本', { now: 1_000_000_000_000 })
  assert.ok(row)
  assert.equal(row.item.id, 'mem_alias')
  assert.equal(row.features.aliasHit, true)
  assert.ok(row.score > 0)
})

test('每条记忆自己的别名也参与命中，并写进 matchedBy', () => {
  const item = mem({
    id: 'mem_own_alias',
    summary: '项目部署走 S 盘',
    text: '细节',
    aliases: ['部署盘', '数据盘'],
  })
  const [row] = searchItems([item], '数据盘放哪', { now: 1_000_000_000_000 })
  assert.ok(row)
  assert.equal(row.features.aliasHit, true)
  assert.ok(row.matchedBy.some((entry) => entry.startsWith('别名:数据盘')))
})

test('searchItems 返回可解释的 features，score 仍保留', () => {
  const item = mem({
    id: 'mem_features',
    summary: '部署走 S 盘',
    text: '部署脚本在 scripts 目录',
    tags: ['部署'],
    pinned: true,
    updatedAt: 1_000_000_000_000 - 3 * 86_400_000,
  })
  const [row] = searchItems([item], '部署脚本', { now: 1_000_000_000_000 })
  assert.ok(row.score > 0)
  assert.equal(row.features.queryTokens, 3)
  assert.equal(row.features.summaryCoverage, Number((1 / 3).toFixed(4)))
  assert.equal(row.features.bodyCoverage, 1)
  assert.equal(row.features.exact, true)
  assert.equal(row.features.pinned, true)
  assert.equal(row.features.tagExact, true)
  assert.equal(row.features.ageDays, 3)
  assert.ok(row.features.charCoverage > 0)
})

test('轻量模糊：5 字母以上 ASCII 错别字也能命中', () => {
  const item = mem({ id: 'mem_typo', summary: 'deployment pipeline', text: 'deployment pipeline runs on S' })
  const [row] = searchItems([item], 'deploymnt pipeline', { now: 1_000_000_000_000 })
  assert.ok(row)
  assert.equal(row.features.fuzzyHit, true)
  assert.ok(row.matchedBy.some((entry) => entry.startsWith('近似:deploymnt')))
})

test('别名表可替换：自定义组在检索里生效', () => {
  const item = mem({ id: 'mem_custom_alias', summary: '存储盘位置在 S 盘', text: '细节' })
  assert.equal(searchItems([item], '数据盘放哪', { now: 1_000_000_000_000 }).length, 0)
  const [row] = searchItems([item], '数据盘放哪', {
    now: 1_000_000_000_000,
    aliasGroups: [['数据盘', '存储盘']],
  })
  assert.ok(row)
  assert.equal(row.features.aliasHit, true)
})

test('中文查询命中摘要，无关记忆不入选', () => {
  const items = [
    mem({ id: 'mem_a', summary: '部署走 S 盘', text: '细节一' }),
    mem({ id: 'mem_b', summary: '猫叫芝麻', text: '细节二' }),
  ]
  const rows = searchItems(items, '部署')
  assert.equal(rows.length, 1)
  assert.equal(rows[0].item.id, 'mem_a')
  const none = searchItems(items, '数据库迁移')
  assert.equal(none.length, 0)
})

test('摘要命中排在只有正文命中的前面', () => {
  const items = [
    mem({ id: 'mem_body', summary: '别的', text: '部署脚本在 scripts 目录' }),
    mem({ id: 'mem_summary', summary: '部署脚本的位置', text: '无关正文' }),
  ]
  const rows = searchItems(items, '部署脚本')
  assert.equal(rows[0].item.id, 'mem_summary')
})

test('精确子串与置顶各加一点分', () => {
  const base = mem({ id: 'mem_1', summary: '日期用 ISO', text: '日期用 ISO 8601' })
  const pinned = mem({ id: 'mem_2', summary: '日期用 ISO', text: '日期用 ISO 8601', pinned: true })
  const rows = searchItems([base, pinned], '日期用 ISO')
  assert.equal(rows[0].item.id, 'mem_2')
  assert.ok(rows[0].score > rows[1].score)
})

test('重要度参与排序：标错/过时降权，确认与常用加权', () => {
  const now = 1_000_000_000_000
  const base = {
    summary: '部署走 S 盘', text: '部署脚本在 scripts 目录', tags: [], aliases: [],
    pinned: false, createdAt: now - 86_400_000, updatedAt: now - 86_400_000,
    source: 'manual', useCount: 0, usedAt: 0, strength: 1,
  }
  const rows = searchItems([
    { ...base, id: 'mem_wrong', feedback: { kind: 'wrong' }, strength: 0 },
    { ...base, id: 'mem_stale', feedback: { kind: 'stale' }, strength: 0 },
    { ...base, id: 'mem_plain' },
    { ...base, id: 'mem_used', useCount: 8 },
    { ...base, id: 'mem_confirm', feedback: { kind: 'confirm' }, useCount: 2 },
  ], '部署脚本', { now })
  const byId = Object.fromEntries(rows.map((row) => [row.item.id, row]))
  assert.ok(byId.mem_used.score > byId.mem_plain.score)
  assert.ok(byId.mem_confirm.score > byId.mem_plain.score)
  assert.ok(byId.mem_plain.score > byId.mem_stale.score)
  assert.ok(byId.mem_stale.score > byId.mem_wrong.score)
  assert.equal(byId.mem_used.features.useCount, 8)
  assert.equal(byId.mem_confirm.features.feedback, 'confirm')
})

test('按 kind 的新鲜度衰减：交接比长期事实衰减快', () => {
  const now = 1_000_000_000_000
  const common = {
    summary: '版本口径', text: '当前版本 v0.22', aliases: [], pinned: false,
    createdAt: now - 60 * 86_400_000, updatedAt: now - 60 * 86_400_000,
    source: 'manual', useCount: 0, usedAt: 0, strength: 1,
  }
  const [semantic] = searchItems([{ ...common, id: 'mem_sem', kind: 'semantic', tags: [] }], '版本口径', { now })
  const [handoff] = searchItems([{
    ...common, id: 'mem_hand', kind: 'episodic', tags: ['handoff'],
  }], '版本口径', { now })
  assert.ok(semantic.features.freshness > handoff.features.freshness)
})

test('空白查询与纯停用词返回空', () => {
  assert.deepEqual(searchItems([mem({ summary: 'x', text: 'x' })], '   '), [])
  assert.deepEqual(searchItems([mem({ summary: '的了吗呢' })], '的了吗呢'), [])
})

test('scoreText 给出命中词，用于解释为什么搜到', () => {
  const { coverage, matched } = scoreText(tokenize('部署脚本'), '部署脚本在 scripts 目录')
  assert.equal(coverage, 1)
  assert.ok(matched.includes('部署'))
})

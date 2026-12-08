import test from 'node:test'
import assert from 'node:assert/strict'

import { searchItems, tokenize } from '../src/score.js'
import { queryCandidates, indexStats, resetIndex } from '../src/inverted-index.js'

function item(index, over = {}) {
  return {
    id: `mem_${String(index).padStart(4, '0')}`,
    summary: `部署约定 ${index}：S 盘记忆库走原子写`,
    text: `第 ${index} 条正文：dsh-memory 的检索和记忆插件部署说明，包含部署脚本 deploy.sh 与回滚步骤。`,
    tags: ['部署', '记忆'],
    aliases: ['dsh-memory'],
    kind: 'semantic',
    scope: 'global',
    pinned: index % 17 === 0,
    strength: 1,
    useCount: index % 3,
    feedback: null,
    createdAt: 1_700_000_000_000 - index * 1000,
    updatedAt: 1_700_000_000_000 - index * 1000,
    ...over,
  }
}

function ids(rows) {
  return rows.map((row) => row.item.id)
}

function compare(items, query, options = {}) {
  resetIndex()
  const indexed = ids(searchItems(items, query, { limit: 10, ...options, useIndex: true }))
  const scanned = ids(searchItems(items, query, { limit: 10, ...options, useIndex: false }))
  assert.deepEqual(indexed, scanned, `索引与全量结果不一致：${query}`)
  return indexed
}

test('S5 倒排索引：中文/ASCII/近似/标签查询与全量扫描结果一致', () => {
  const items = Array.from({ length: 120 }, (_, index) => item(index))
  items.push(item(500, { summary: '咖啡偏好', text: '用户喜欢美式咖啡，不加糖。', tags: ['偏好'], aliases: ['咖啡'] }))
  items.push(item(501, { summary: '记忆插件版本', text: 'dsh-memory 版本是 0.36.0-dev.20。', tags: ['版本'], aliases: ['记忆系统'] }))

  assert.ok(compare(items, '部署约定').length > 0)
  assert.ok(compare(items, 'dsh-memory').length > 0)
  assert.ok(compare(items, 'deply').length > 0, 'ASCII 编辑距离兜底应由索引扩展命中')
  assert.ok(compare(items, '咖啡').length > 0)
  assert.ok(compare(items, '偏好').length > 0)
  assert.deepEqual(compare(items, '完全不存在的词xyz'), [])
})

test('S5 索引：owner/联系人不同可见池不会复用同一份缓存', () => {
  // 两个池同长度、同首尾 id、同 max 时间，只有中间条目不同；旧签名会撞车。
  const A = [
    item(1),
    item(2, { summary: '咖啡偏好', text: '用户喜欢美式咖啡', tags: ['偏好'], aliases: [] }),
    item(3, { summary: '无关', text: '无关内容', tags: [], aliases: [] }),
    item(4),
  ]
  const B = [
    item(1),
    item(3, { summary: '无关', text: '无关内容', tags: [], aliases: [] }),
    item(2, { summary: '咖啡偏好', text: '用户喜欢美式咖啡', tags: ['偏好'], aliases: [] }),
    item(4),
  ]
  resetIndex()
  const first = ids(searchItems(A, '咖啡', { limit: 10 }))
  assert.ok(first.includes('mem_0002'))
  resetIndex()
  const indexed = ids(searchItems(B, '咖啡', { limit: 10 }))
  resetIndex()
  const scanned = ids(searchItems(B, '咖啡', { limit: 10, useIndex: false }))
  assert.deepEqual(indexed, scanned)
  assert.ok(indexed.includes('mem_0002'), `B 池漏了咖啡条目：${indexed.join(',')}`)
})

test('S5 索引：ASCII 子串命中与全量一致（git ⊂ digital）', () => {
  const items = [
    item(1, { summary: 'git', text: 'git 命令', tags: [], aliases: [] }),
    item(2, { summary: 'digital skills', text: 'digital skills', tags: [], aliases: [] }),
  ]
  const indexed = compare(items, 'git')
  assert.ok(indexed.includes('mem_0002'), `ASCII 子串漏召回：${indexed.join(',')}`)
})

test('S5 索引：别名组查询回退全量，结果不变', () => {  const items = Array.from({ length: 30 }, (_, index) => item(index))
  items.push(item(99, { summary: '记忆插件部署', text: '记忆插件（dsh-memory）的部署说明。', aliases: ['dsh-memory'] }))
  const aliasGroups = [['dsh-memory', '记忆插件', '记忆系统']]
  resetIndex()
  const indexed = ids(searchItems(items, '记忆插件', { limit: 10, aliasGroups }))
  resetIndex()
  const scanned = ids(searchItems(items, '记忆插件', { limit: 10, aliasGroups, useIndex: false }))
  assert.deepEqual(indexed, scanned)
  assert.ok(indexed.length > 0)
})

test('S5 索引：候选集明显小于全量，统计可用', () => {
  const items = Array.from({ length: 400 }, (_, index) => item(index, {
    summary: `主题 ${index % 20} 的普通记录`,
    text: `记录 ${index} 的正文，只有少量词会命中目标查询。`,
    tags: [`g${index % 10}`],
    aliases: [],
  }))
  items.push(item(999, { summary: '唯一目标：部署约定 X', text: '这里出现了独特的部署约定 X。', tags: ['唯一'], aliases: [] }))
  resetIndex()
  const candidates = queryCandidates(items, '部署约定 X', { tokenize, queryChars: (value) => [...new Set(String(value).split('').filter((ch) => ch === '部' || ch === '署' || ch === '约' || ch === '定'))] })
  assert.ok(candidates, '应有索引候选')
  assert.ok(candidates.length < items.length * 0.2, `候选过多：${candidates.length}/${items.length}`)
  const stats = indexStats()
  assert.ok(stats.tokens > 0)
  assert.ok(stats.buildMs >= 0)
})

test('S5 索引：2000 条构建与查询在预算内', () => {
  const items = Array.from({ length: 2000 }, (_, index) => item(index, {
    summary: `批量记录 ${index}：第 ${index % 40} 类部署约定`,
    text: `批量正文 ${index}，dsh-memory 检索测试，第 ${index % 25} 组。`,
  }))
  resetIndex()
  const started = Date.now()
  const first = searchItems(items, '第 39 类部署约定', { limit: 10 })
  const buildMs = Date.now() - started
  const queries = Date.now()
  for (let i = 0; i < 20; i += 1) searchItems(items, `第 ${i % 40} 类部署约定`, { limit: 10 })
  const queryMs = Date.now() - queries
  assert.ok(first.length > 0)
  assert.ok(buildMs < 3000, `构建过慢：${buildMs}ms`)
  // 单进程连跑 1000 项时 GC 压力明显，20 次查询会从 ~700ms 涨到 ~2600ms；
  // 4000ms 仍能拦住数量级回退，又不至于让整套测试偶发变红。
  assert.ok(queryMs < 4000, `20 次查询过慢：${queryMs}ms`)
  const stats = indexStats()
  assert.ok(stats.vocab > 0)
})

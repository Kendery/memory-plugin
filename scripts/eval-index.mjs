/**
 * S5 评测：倒排索引 vs 全量扫描。
 *   - 真实库：随机摘要/标签查询，比较 top-10 是否完全一致；
 *   - 合成 2000 / 5000 条：构建耗时、查询耗时、候选比例。
 * 用法：node scripts/eval-index.mjs [--write]
 * 输出：docs/EVAL_INDEX.md + docs/EVAL_INDEX.json（--write 时）
 */

import { existsSync, mkdirSync, writeFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'

import { openStore } from '../src/store/index.js'
import { searchItems } from '../src/score.js'
import { indexStats, resetIndex } from '../src/inverted-index.js'

const ROOT = dirname(dirname(fileURLToPath(import.meta.url)))
const STORE = '<DSH_HOME>/storages/dsh-memory/memories.json'
const WRITE = process.argv.includes('--write')

function ids(rows) {
  return rows.map((row) => row.item.id)
}

function percentile(values, p) {
  if (!values.length) return 0
  const sorted = values.slice().sort((a, b) => a - b)
  return sorted[Math.min(sorted.length - 1, Math.floor(sorted.length * p))]
}

function time(fn, times = 1) {
  const started = process.hrtime.bigint()
  let result = null
  for (let i = 0; i < times; i += 1) result = fn()
  const ms = Number(process.hrtime.bigint() - started) / 1e6
  return { result, totalMs: ms, avgMs: Math.round((ms / times) * 1000) / 1000 }
}

function synthetic(count) {
  const kinds = ['semantic', 'procedural', 'episodic']
  return Array.from({ length: count }, (_, index) => ({
    id: `mem_syn_${String(index).padStart(5, '0')}`,
    summary: `合成记录 ${index}：第 ${index % 40} 类部署约定与记忆检索说明`,
    text: `合成正文 ${index}。dsh-memory 的倒排索引测试，包含 deploy.sh、回滚、${
      ['咖啡', '项目', '交接', '备份', '缓存'][index % 5]
    } 等词。`,
    kind: kinds[index % 3],
    scope: 'global',
    tags: [`g${index % 25}`, index % 7 === 0 ? 'handoff' : 'topic'],
    aliases: index % 11 === 0 ? ['记忆插件', 'memory'] : [],
    pinned: index % 97 === 0,
    strength: 1,
    useCount: index % 5,
    feedback: null,
    createdAt: 1_700_000_000_000 - index * 1000,
    updatedAt: 1_700_000_000_000 - index * 1000,
  }))
}

function benchSynthetic(count) {
  const items = synthetic(count)
  resetIndex()
  const first = time(() => searchItems(items, '第 39 类部署约定', { limit: 10 }))
  const queries = [`第 ${0} 类部署约定`, '咖啡', 'dsh-memory 检索', '交接', 'deploy.sh', '缓存 备份']
  const indexed = time(() => {
    for (let i = 0; i < 30; i += 1) searchItems(items, queries[i % queries.length], { limit: 10 })
  }, 1)
  const stats = indexStats()
  resetIndex()
  const scanned = time(() => {
    for (let i = 0; i < 30; i += 1) searchItems(items, queries[i % queries.length], { limit: 10, useIndex: false })
  }, 1)
  return {
    count,
    buildAndFirstMs: Math.round(first.totalMs * 100) / 100,
    indexed30Ms: Math.round(indexed.avgMs * 100) / 100,
    scanned30Ms: Math.round(scanned.avgMs * 100) / 100,
    speedup: Math.round((scanned.avgMs / Math.max(0.01, indexed.avgMs)) * 100) / 100,
    tokens: stats.tokens,
    vocab: stats.vocab,
    lastCandidates: stats.lastCandidates,
    firstResult: ids(first.result).length,
  }
}

function benchReal() {
  const layout = existsSync(join(dirname(STORE), 'owner', 'memories.json')) ? 'physical' : 'single'
  const store = openStore({ path: STORE, layout })
  const items = store.list()
  const queries = []
  for (let i = 0; i < Math.min(20, items.length); i += 1) {
    const item = items[(i * 17) % items.length]
    const parts = String(item.summary || '').split(/[：:，,。；\s]+/).filter((part) => part.length >= 2)
    if (parts.length) queries.push(parts.slice(0, 2).join(' '))
    if (item.tags?.length) queries.push(item.tags[0])
  }
  queries.push('dsh-memory', '部署', '交接', '微信', '备份', '不存在的查询xyz')
  const unique = [...new Set(queries)]
  let mismatches = 0
  const rows = []
  for (const query of unique) {
    resetIndex()
    const indexed = ids(searchItems(items, query, { limit: 10, useIndex: true }))
    resetIndex()
    const scanned = ids(searchItems(items, query, { limit: 10, useIndex: false }))
    if (indexed.join(',') !== scanned.join(',')) {
      mismatches += 1
      rows.push({ query, indexed, scanned })
    }
  }
  resetIndex()
  const indexedTime = time(() => {
    for (const query of unique) searchItems(items, query, { limit: 10 })
  })
  const stats = indexStats()
  resetIndex()
  const scannedTime = time(() => {
    for (const query of unique) searchItems(items, query, { limit: 10, useIndex: false })
  })
  return {
    memories: items.length,
    queries: unique.length,
    mismatches,
    mismatchSamples: rows.slice(0, 3),
    indexedMs: Math.round(indexedTime.avgMs * 100) / 100,
    scannedMs: Math.round(scannedTime.avgMs * 100) / 100,
    tokens: stats.tokens,
    vocab: stats.vocab,
  }
}

const real = benchReal()
const small = benchSynthetic(2000)
const large = benchSynthetic(5000)
const report = {
  measuredAt: new Date().toISOString(),
  store: STORE,
  real,
  synthetic: [small, large],
  pass: real.mismatches === 0 && small.speedup >= 1 && large.speedup >= 1 && large.lastCandidates < large.count,
}

const lines = [
  '# S5 倒排索引评测',
  '',
  `- 时间：${report.measuredAt}`,
  `- 真实库：${real.memories} 条，查询 ${real.queries} 条，**top-10 不一致 ${real.mismatches} 条**`,
  `- 真实库耗时：索引 ${real.indexedMs}ms / 全量 ${real.scannedMs}ms（同一组查询总和）`,
  '',
  '| 规模 | 构建+首查 | 30 次查询（索引） | 30 次查询（全量） | 加速 | 词元/词表 | 最后候选 |',
  '|---|---|---|---|---|---|---|',
  ...[small, large].map((row) => `| ${row.count} | ${row.buildAndFirstMs}ms | ${row.indexed30Ms}ms | ${row.scanned30Ms}ms | ${row.speedup}x | ${row.tokens}/${row.vocab} | ${row.lastCandidates} |`),
  '',
  `结论：${report.pass ? '通过（结果与全量扫描一致，索引查询不慢于全量）' : '未通过，需要检查候选集/性能'}`,
  '',
  '> 说明：索引只做候选预筛，打分仍走 `searchItems`；别名组命中和空候选会回退全量，保证与旧结果一致。`DSH_MEMORY_DISABLE_INDEX=1` 可关闭索引。',
  '',
]

if (WRITE) {
  mkdirSync(join(ROOT, 'docs'), { recursive: true })
  writeFileSync(join(ROOT, 'docs/EVAL_INDEX.json'), `${JSON.stringify(report, null, 2)}\n`, 'utf8')
  writeFileSync(join(ROOT, 'docs/EVAL_INDEX.md'), `${lines.join('\n')}\n`, 'utf8')
}
console.log(lines.join('\n'))
if (!report.pass) process.exitCode = 1

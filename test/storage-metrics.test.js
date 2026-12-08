import test from 'node:test'
import assert from 'node:assert/strict'
import { mkdtemp, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'

import { openStore } from '../src/store/index.js'
import { collectStorageMetrics, STORAGE_THRESHOLDS } from '../src/storage-metrics.js'

async function setup() {
  const dir = await mkdtemp(join(tmpdir(), 'dsh-memory-metrics-'))
  const store = openStore({ path: join(dir, 'memories.json') })
  store.add({ text: '一条用于统计的记忆', summary: '统计' })
  return { dir, store }
}

test('存储指标：统计条数与 memories.json 字节', async () => {
  const { dir, store } = await setup()
  const metrics = collectStorageMetrics({ store, root: dir })
  assert.equal(metrics.count, 1)
  assert.ok(metrics.bytes > 0)
  assert.equal(metrics.level, 'ok')
  assert.equal(metrics.files.length, 1)
  assert.equal(metrics.thresholds.maxEntries, 5000)
  assert.equal(metrics.thresholds.maxBytes, STORAGE_THRESHOLDS.maxBytes)
})

test('存储指标：超过阈值给出可读警告', async () => {
  const { dir, store } = await setup()
  const metrics = collectStorageMetrics({
    store,
    root: dir,
    thresholds: { maxEntries: 0, maxBytes: 1, maxWriteMs: 999999, maxLoadMs: 999999 },
  })
  assert.equal(metrics.level, 'warn')
  assert.equal(metrics.warnings.length, 2)
  assert.match(metrics.warnings[0], /超过 0 条阈值/)
  assert.match(metrics.warnings[1], /超过 10MB|超过 1 字节|memories\.json/)
})

test('JSON store 暴露写入/加载统计', async () => {
  const { store } = await setup()
  const stats = store.stats()
  assert.equal(stats.adapter, 'json')
  assert.ok(stats.writeCount >= 1)
  assert.ok(stats.lastWriteMs >= 0)
  assert.ok(stats.initialLoadMs >= 0)
  assert.ok(stats.avgWriteMs >= 0)
})

test('物理分目录只统计 memories.json，不算备份/导出', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'dsh-memory-metrics-physical-'))
  await writeFile(join(dir, 'memories.json'), JSON.stringify({ version: 1, items: [] }), 'utf8')
  const metrics = collectStorageMetrics({ store: { count: () => 0 }, root: dir })
  assert.equal(metrics.bytes > 0, true)
  assert.equal(metrics.files.some((file) => file.path.includes('backups')), false)
})

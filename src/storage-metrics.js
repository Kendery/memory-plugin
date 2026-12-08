/**
 * 存储规模指标（0.43.0-dev.2）：不换存储，先把「什么时候该换」量化。
 *
 * 阈值来自 0.42 审计与 5k 压测：JSON 单文件在 5,000 条 / 10MB 之前完全够用；
 * 超过后再评估 SQLite（增量写 + FTS5）。这里只读文件与 store 计数，不改数据。
 */

import { readdirSync, statSync } from 'node:fs'
import { basename, join } from 'node:path'

export const STORAGE_THRESHOLDS = Object.freeze({
  maxEntries: 5000,
  maxBytes: 10 * 1024 * 1024,
  maxWriteMs: 200,
  maxLoadMs: 500,
})

const SKIP_DIRS = new Set(['backups', 'exports', 'purge-manifests', 'archive', 'jiri', 'wechat', 'personas', 'attachments'])

/** 只统计 memories.json：备份/导出/记日不算记忆库体积。 */
function memoryFiles(root, depth = 0) {
  if (!root || depth > 3) return []
  let entries = []
  try {
    entries = readdirSync(root, { withFileTypes: true })
  } catch {
    return []
  }
  const files = []
  for (const entry of entries) {
    const path = join(root, entry.name)
    if (entry.isDirectory()) {
      if (SKIP_DIRS.has(entry.name)) continue
      files.push(...memoryFiles(path, depth + 1))
      continue
    }
    if (!['memories.json', 'memories.sqlite', 'memories.sqlite-wal'].includes(basename(entry.name))) continue
    try {
      const stat = statSync(path)
      files.push({ path, bytes: stat.size })
    } catch { /* 读不到就跳过 */ }
  }
  return files
}

/**
 * @returns {{count:number, bytes:number, files:Array, thresholds:object, warnings:string[], level:string, store:object|null}}
 */
export function collectStorageMetrics({ store, root, thresholds = STORAGE_THRESHOLDS } = {}) {
  const count = Number(store?.count?.()) || 0
  const files = memoryFiles(root)
  const bytes = files.reduce((sum, file) => sum + (Number(file.bytes) || 0), 0)
  const stats = typeof store?.stats === 'function' ? store.stats() : null
  const warnings = []
  if (count > thresholds.maxEntries) {
    warnings.push(`记忆 ${count} 条，超过 ${thresholds.maxEntries} 条阈值：建议评估 SQLite`)
  }
  if (bytes > thresholds.maxBytes) {
    warnings.push(`记忆文件共 ${(bytes / 1024 / 1024).toFixed(1)}MB，超过 10MB 阈值：建议评估 SQLite`)
  }
  if (stats && Number(stats.maxWriteMs) > thresholds.maxWriteMs) {
    warnings.push(`单次写入最长 ${Math.round(stats.maxWriteMs)}ms，超过 ${thresholds.maxWriteMs}ms 阈值`)
  }
  if (stats && Number(stats.initialLoadMs) > thresholds.maxLoadMs) {
    warnings.push(`启动加载 ${Math.round(stats.initialLoadMs)}ms，超过 ${thresholds.maxLoadMs}ms 阈值`)
  }
  return {
    count,
    bytes,
    files: files.map((file) => ({ path: file.path, bytes: file.bytes })),
    thresholds: { ...thresholds },
    warnings,
    level: warnings.length ? 'warn' : 'ok',
    store: stats,
  }
}

/**
 * JSON → SQLite 一次性迁移（0.44.0）。
 *
 * 安全原则：
 *   - 迁移前先拿 JSON 数据文件的锁，避免旧进程正在写；
 *   - 临时库 + 事务 + 条数/id/正文 hash 校验；
 *   - 成功后才改名 JSON 为 *.migrated-*，保留 30 天可回滚；
 *   - 任一步失败：删临时库，继续用 JSON，不让插件启动失败。
 */

import { createHash } from 'node:crypto'
import { existsSync, mkdirSync, readFileSync, readdirSync, renameSync, rmSync, writeFileSync } from 'node:fs'
import { basename, dirname, join, resolve } from 'node:path'

import { createJsonStore } from './json.js'
import { createPhysicalStore } from './physical.js'
import { createSqliteStore } from './sqlite.js'
import { withFileLock } from '../fslock.js'
import { renameWithRetry } from '../jsonx.js'

const META_FILE = 'storage-meta.json'
const STAMP = () => new Date().toISOString().replace(/[:.]/g, '-')

export function sqlitePathFor(jsonPath) {
  return resolve(String(jsonPath ?? '').replace(/\.json$/i, '.sqlite'))
}

export function storageMetaPath(dir) {
  return join(dir, META_FILE)
}

export function readStorageMeta(dir) {
  try {
    const raw = JSON.parse(readFileSync(join(dir, META_FILE), 'utf8'))
    return raw && typeof raw === 'object' ? raw : null
  } catch {
    return null
  }
}

function hashItems(items) {
  const hash = createHash('sha256')
  const rows = (items ?? []).map((item) => `${item.id}\u0000${item.text ?? ''}`).sort()
  for (const row of rows) hash.update(`${row}\n`)
  return { count: rows.length, hash: hash.digest('hex') }
}

function hasPhysicalMemory(dir) {
  for (const name of ['owner', 'shared', 'contacts', 'rooms']) {
    const root = join(dir, name)
    if (!existsSync(root)) continue
    try {
      const walk = (current) => {
        for (const entry of readdirSync(current, { withFileTypes: true })) {
          const path = join(current, entry.name)
          if (entry.isDirectory()) {
            if (walk(path)) return true
            continue
          }
          if (entry.name === 'memories.json') return true
        }
        return false
      }
      if (walk(root)) return true
    } catch { /* ignore */ }
  }
  return false
}

function readSourceItems({ jsonPath, dir, layout }) {
  if (layout === 'physical' || hasPhysicalMemory(dir)) {
    const store = createPhysicalStore({ root: dir, legacyPath: jsonPath, includeLegacy: true })
    return store.list()
  }
  if (!existsSync(jsonPath)) return []
  return createJsonStore(jsonPath).list()
}

function snapshotJsonFiles({ jsonPath, dir, layout, stamp }) {
  const renamed = []
  if (existsSync(jsonPath)) {
    const target = `${jsonPath}.migrated-${stamp}`
    renameSync(jsonPath, target)
    renamed.push({ from: jsonPath, to: target })
  }
  if (layout === 'physical' || hasPhysicalMemory(dir)) {
    for (const name of ['owner', 'shared', 'contacts', 'rooms']) {
      const root = join(dir, name)
      if (!existsSync(root)) continue
      const walk = (current) => {
        for (const entry of readdirSync(current, { withFileTypes: true })) {
          const path = join(current, entry.name)
          if (entry.isDirectory()) { walk(path); continue }
          if (entry.name !== 'memories.json') continue
          const target = `${path}.migrated-${stamp}`
          renameSync(path, target)
          renamed.push({ from: path, to: target })
        }
      }
      walk(root)
    }
  }
  return renamed
}

function writeMeta(dir, meta) {
  mkdirSync(dir, { recursive: true })
  const tmp = join(dir, `${META_FILE}.tmp-${process.pid}`)
  writeFileSync(tmp, `${JSON.stringify(meta, null, 2)}\n`, { encoding: 'utf8', mode: 0o600 })
  renameWithRetry(tmp, storageMetaPath(dir))
}

/**
 * 决定本次启动用哪个适配器；auto 时优先已有 SQLite，否则从 JSON/物理目录迁移。
 * @returns {{adapter:'json'|'sqlite', sqlitePath:string, migrated:boolean, count:number, warning?:string, jsonBackup?:Array}}
 */
export function prepareStorage({
  requested = 'auto',
  layout = 'single',
  jsonPath,
  dir,
  now = () => Date.now(),
} = {}) {
  const sqlitePath = sqlitePathFor(jsonPath)
  const wanted = String(requested ?? 'auto').toLowerCase()
  if (wanted === 'json') {
    return { adapter: 'json', sqlitePath, migrated: false, count: 0 }
  }
  if (existsSync(sqlitePath)) {
    return { adapter: 'sqlite', sqlitePath, migrated: false, count: 0 }
  }
  // 只有显式 sqlite/auto 才迁移；非法值按 auto 处理，配置层会先归一。
  const sourceItems = readSourceItems({ jsonPath, dir, layout })
  if (!sourceItems.length && !existsSync(jsonPath) && !hasPhysicalMemory(dir)) {
    // 新装：让 openStore 创建空 SQLite 库，不写迁移元信息。
    return { adapter: 'sqlite', sqlitePath, migrated: false, count: 0 }
  }
  const startedAt = Date.now()
  const temp = `${sqlitePath}.tmp-${process.pid}-${Math.random().toString(36).slice(2, 8)}`
  try {
    return withFileLock(sqlitePath, () => {
      if (existsSync(sqlitePath)) return { adapter: 'sqlite', sqlitePath, migrated: false, count: 0 }
      let store = null
      try {
        store = createSqliteStore(temp, { now })
        const imported = store.importItems(sourceItems, {
          maxTextChars: 1_000_000,
          dedupeText: false,
          skipSecretCheck: true,
        })
        if (imported.imported !== sourceItems.length) {
          throw new Error(`迁移条数不一致：源 ${sourceItems.length}，导入 ${imported.imported}`)
        }
        const actual = hashItems(store.list())
        const expected = hashItems(sourceItems)
        if (actual.count !== expected.count || actual.hash !== expected.hash) {
          throw new Error('迁移校验失败：条数或正文 hash 不一致')
        }
        const integrity = store.db.prepare('PRAGMA integrity_check').get()
        if (!integrity || integrity.integrity_check !== 'ok') {
          throw new Error(`SQLite integrity_check 失败：${JSON.stringify(integrity)}`)
        }
        try { store.db.exec('PRAGMA optimize') } catch { /* 统计优化失败不影响迁移 */ }
        store.close()
        store = null
        // SQLite 主文件先落位，再改名 JSON 快照；即使快照改名失败，SQLite 也可用。
        renameSync(temp, sqlitePath)
        let jsonBackup = []
        const warnings = []
        try {
          jsonBackup = snapshotJsonFiles({ jsonPath, dir, layout, stamp: STAMP() })
        } catch (error) {
          warnings.push(`SQLite 已迁移，但 JSON 快照改名失败（原文件仍在）：${error?.message ?? error}`)
        }
        try {
          writeMeta(dir, {
            version: 1,
            adapter: 'sqlite',
            schema: 1,
            migratedAt: now(),
            sourceCount: actual.count,
            jsonBackup,
          })
        } catch (error) {
          warnings.push(`SQLite 已迁移，但 storage-meta 写入失败：${error?.message ?? error}`)
        }
        return {
          adapter: 'sqlite', sqlitePath, migrated: true, count: actual.count, jsonBackup,
          ...(warnings.length ? { warning: warnings.join('；') } : {}),
        }
      } finally {
        if (store) {
          try { store.close() } catch { /* ignore */ }
        }
        try { if (existsSync(temp)) rmSync(temp, { force: true }) } catch { /* ignore */ }
        try { if (existsSync(`${temp}-wal`)) rmSync(`${temp}-wal`, { force: true }) } catch { /* ignore */ }
        try { if (existsSync(`${temp}-shm`)) rmSync(`${temp}-shm`, { force: true }) } catch { /* ignore */ }
      }
    })
  } catch (error) {
    // 迁移失败绝不删源文件；退回 JSON 并让日志/UI 看到原因。
    try { if (existsSync(temp)) rmSync(temp, { force: true }) } catch { /* ignore */ }
    return {
      adapter: 'json',
      sqlitePath,
      migrated: false,
      count: sourceItems.length,
      warning: `SQLite 迁移失败，继续使用 JSON：${error?.message ?? error}`,
    }
  }
}

/** 回滚：把最近一次 .migrated-* 恢复回去，并删/改名 SQLite。 */
export function rollbackStorage({ dir, jsonPath }) {
  const sqlitePath = sqlitePathFor(jsonPath)
  const meta = readStorageMeta(dir)
  const backups = Array.isArray(meta?.jsonBackup) ? meta.jsonBackup : []
  if (!backups.length) return { ok: false, reason: 'no-backup' }
  const stamp = STAMP()
  if (existsSync(sqlitePath)) renameSync(sqlitePath, `${sqlitePath}.rollback-${stamp}`)
  const restored = []
  for (const row of backups) {
    if (!row?.to || !row?.from) continue
    if (!existsSync(row.to)) continue
    mkdirSync(dirname(row.from), { recursive: true })
    renameSync(row.to, row.from)
    restored.push(row.from)
  }
  writeMeta(dir, { version: 1, adapter: 'json', rolledBackAt: Date.now(), restored })
  return { ok: true, restored }
}

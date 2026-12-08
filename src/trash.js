/**
 * 回收站：memory_forget 不再物理删除，先落这里，30 天内可恢复。
 *
 * 为什么不给 memories.json 加 deletedAt：
 *   - 检索/注入/统计的每条路径都要记得过滤，漏一处就会「删了还出现」；
 *   - 物理回收站只有一个入口，恢复时还能把 id/时间戳/证据原样带回。
 * 隐私相关的整主体清除（contacts.purge / 遗忘权）仍然直接物理删除，不进回收站。
 */

import { randomBytes } from 'node:crypto'
import { mkdirSync, readFileSync, renameSync, statSync, writeFileSync } from 'node:fs'
import { dirname, resolve } from 'node:path'

import { parseJsonText, renameWithRetry } from './jsonx.js'
import { withFileLock } from './fslock.js'

const SCHEMA = 1
const DAY = 86_400_000
const MAX_ENTRIES = 500

function emptyState() {
  return { version: SCHEMA, items: [] }
}

function fileStamp(file) {
  try {
    const stat = statSync(file)
    return `${stat.mtimeMs}:${stat.size}`
  } catch {
    return ''
  }
}

function normalizeTrash(raw, { now, retentionDays }) {
  if (!raw || typeof raw !== 'object') return null
  const id = String(raw.id ?? '').trim()
  if (!id) return null
  const deletedAt = Number(raw.deletedAt) > 0 ? Number(raw.deletedAt) : now()
  if (deletedAt < now() - retentionDays * DAY) return null
  const { deletedAt: _at, deletedBy: _by, deletedReason: _reason, ...rest } = raw
  return {
    ...rest,
    id,
    deletedAt,
    deletedBy: String(raw.deletedBy ?? '').slice(0, 60),
    deletedReason: String(raw.deletedReason ?? '').slice(0, 120),
  }
}

export function createTrashStore(file, { now = () => Date.now(), retentionDays = 30, maxEntries = MAX_ENTRIES } = {}) {
  const path = resolve(file)
  mkdirSync(dirname(path), { recursive: true })

  function readState() {
    let raw
    try {
      raw = readFileSync(path, 'utf8')
    } catch (error) {
      if (error.code === 'ENOENT') return emptyState()
      throw error
    }
    try {
      const parsed = parseJsonText(raw)
      const items = Array.isArray(parsed?.items)
        ? parsed.items.map((item) => normalizeTrash(item, { now, retentionDays })).filter(Boolean)
        : []
      return { version: Number(parsed?.version) || SCHEMA, items }
    } catch {
      try { renameSync(path, `${path}.broken-${Date.now()}`) } catch { /* 坏文件不阻塞 */ }
      return emptyState()
    }
  }

  let state = readState()
  let stamp = fileStamp(path)

  function refresh() {
    const next = fileStamp(path)
    if (next === stamp) return
    state = readState()
    stamp = next
  }

  function write(next) {
    const tmp = `${path}.tmp-${process.pid}-${randomBytes(3).toString('hex')}`
    writeFileSync(tmp, `${JSON.stringify(next, null, 2)}\n`, { encoding: 'utf8', mode: 0o600 })
    renameWithRetry(tmp, path)
    state = next
    stamp = fileStamp(path)
  }

  function pruneAndWrite(at = now()) {
    const items = state.items.filter((item) => item.deletedAt >= at - retentionDays * DAY).slice(0, maxEntries)
    if (items.length !== state.items.length) write({ version: SCHEMA, items })
    return items
  }

  return {
    path,
    retentionDays,
    add(item, { by = '', reason = '' } = {}) {
      if (!item || !item.id) return null
      return withFileLock(path, () => {
        refresh()
        const entry = normalizeTrash({ ...item, deletedAt: now(), deletedBy: by, deletedReason: reason }, { now, retentionDays })
        if (!entry) return null
        const items = [entry, ...state.items.filter((row) => row.id !== entry.id)]
          .filter((row) => row.deletedAt >= now() - retentionDays * DAY)
          .slice(0, maxEntries)
        write({ version: SCHEMA, items })
        return entry
      })
    },
    list({ limit = 100 } = {}) {
      refresh()
      const items = pruneAndWrite()
        .slice()
        .sort((a, b) => b.deletedAt - a.deletedAt)
      return items.slice(0, Math.max(1, Math.min(maxEntries, Number(limit) || 100)))
    },
    count() {
      refresh()
      return pruneAndWrite().length
    },
    get(id) {
      refresh()
      return pruneAndWrite().find((item) => item.id === String(id ?? '')) ?? null
    },
    /** 从回收站取回原始条目并从队列移除；调用方负责重新写回记忆库。 */
    take(id) {
      return withFileLock(path, () => {
        refresh()
        const item = state.items.find((row) => row.id === String(id ?? '')) ?? null
        if (!item) return null
        write({ version: SCHEMA, items: state.items.filter((row) => row.id !== item.id) })
        const { deletedAt: _at, deletedBy: _by, deletedReason: _reason, ...rest } = item
        return rest
      })
    },
    purge(id) {
      return withFileLock(path, () => {
        refresh()
        const items = state.items.filter((row) => row.id !== String(id ?? ''))
        if (items.length === state.items.length) return false
        write({ version: SCHEMA, items })
        return true
      })
    },
    purgeExpired(at = now()) {
      return withFileLock(path, () => {
        refresh()
        const items = state.items.filter((row) => row.deletedAt >= at - retentionDays * DAY)
        const removed = state.items.length - items.length
        if (!removed) return 0
        write({ version: SCHEMA, items })
        return removed
      })
    },
    clear() {
      return withFileLock(path, () => {
        refresh()
        const count = state.items.length
        write({ version: SCHEMA, items: [] })
        return count
      })
    },
  }
}

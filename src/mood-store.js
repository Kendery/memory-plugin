/**
 * mood.json：按 principal 存 v/a/d 状态。
 *
 * 量小、频率低；每次读-改-写都加跨进程锁，写临时文件再 rename。
 * 损坏文件改名备份后从空开始，不阻塞启动（和 personas 一致）。
 */

import { mkdirSync, readFileSync, renameSync, statSync, writeFileSync } from 'node:fs'
import { dirname, resolve } from 'node:path'

import { parseJsonText, renameWithRetry } from './jsonx.js'
import { withFileLock } from './fslock.js'
import { normalizeMoodState } from './mood.js'

export const MOOD_SCHEMA = 1

function principalOf(value) {
  return String(value ?? '').replace(/\s+/g, ' ').trim().slice(0, 160)
}

function emptyState() {
  return { version: MOOD_SCHEMA, principals: {} }
}

function normalizePrincipal(raw) {
  if (!raw || typeof raw !== 'object') return null
  return {
    v: Number.isFinite(Number(raw.v)) ? Number(raw.v) : 0,
    a: Number.isFinite(Number(raw.a)) ? Number(raw.a) : 0.25,
    d: Number.isFinite(Number(raw.d)) ? Number(raw.d) : 0,
    updatedAt: Number(raw.updatedAt) > 0 ? Number(raw.updatedAt) : 0,
    holdUntil: Number(raw.holdUntil) > 0 ? Number(raw.holdUntil) : 0,
    samples: Array.isArray(raw.samples) ? raw.samples : [],
    events: Array.isArray(raw.events) ? raw.events : [],
  }
}

function normalizeState(raw) {
  const value = raw && typeof raw === 'object' ? raw : {}
  const principals = {}
  for (const [key, entry] of Object.entries(value.principals && typeof value.principals === 'object' ? value.principals : {})) {
    const id = principalOf(key)
    const normalizedEntry = normalizePrincipal(entry)
    if (id && normalizedEntry) principals[id] = normalizeMoodState(normalizedEntry)
  }
  return { version: MOOD_SCHEMA, principals }
}

function fileStamp(file) {
  try {
    const stat = statSync(file)
    return `${stat.mtimeMs}:${stat.size}`
  } catch {
    return ''
  }
}

export function createMoodStore(file) {
  const path = resolve(file)
  mkdirSync(dirname(path), { recursive: true })

  function readUnlocked() {
    try {
      return normalizeState(parseJsonText(readFileSync(path, 'utf8')))
    } catch (error) {
      if (error?.code === 'ENOENT') return emptyState()
      // 坏文件不阻塞：先改名留证据，再从空开始。
      try { renameSync(path, `${path}.broken-${Date.now()}`) } catch { /* 改不了就继续空读 */ }
      return emptyState()
    }
  }

  let cache = readUnlocked()
  let stamp = fileStamp(path)

  function refresh() {
    const next = fileStamp(path)
    if (next === stamp) return
    cache = readUnlocked()
    stamp = next
  }

  function write(data) {
    const tmp = `${path}.tmp-${process.pid}-${Date.now()}`
    writeFileSync(tmp, `${JSON.stringify(data, null, 2)}\n`, { encoding: 'utf8', mode: 0o600 })
    renameWithRetry(tmp, path)
    cache = data
    stamp = fileStamp(path)
  }

  const api = {
    path,
    version: MOOD_SCHEMA,
    file: path,
    has(principal) {
      refresh()
      return Boolean(cache.principals[principalOf(principal)])
    },
    get(principal) {
      refresh()
      return cache.principals[principalOf(principal)] ?? null
    },
    list() {
      refresh()
      return Object.entries(cache.principals).map(([principal, state]) => ({ principal, ...state }))
    },
    set(principal, state) {
      const id = principalOf(principal)
      if (!id) throw new Error('缺 principal')
      return withFileLock(path, () => {
        refresh()
        const data = normalizeState(cache)
        const next = normalizeMoodState(state)
        data.principals[id] = next
        write(data)
        return next
      })
    },
    /** 读-改-写；mutator 返回新状态。 */
    update(principal, mutator) {
      const id = principalOf(principal)
      if (!id) throw new Error('缺 principal')
      if (typeof mutator !== 'function') throw new Error('缺 mutator')
      return withFileLock(path, () => {
        refresh()
        const data = normalizeState(cache)
        const current = data.principals[id] ?? normalizeMoodState({})
        const next = normalizeMoodState(mutator(current))
        data.principals[id] = next
        write(data)
        return next
      })
    },
    remove(principal) {
      const id = principalOf(principal)
      if (!id) return false
      return withFileLock(path, () => {
        refresh()
        const data = normalizeState(cache)
        if (!data.principals[id]) return false
        delete data.principals[id]
        write(data)
        return true
      })
    },
    reset(principal) {
      return api.remove(principal)
    },
    /** 测试/迁移用：清空整份文件。 */
    clear() {
      return withFileLock(path, () => {
        write(emptyState())
        return true
      })
    },
  }
  return api
}

export function defaultMoodPath() {
  const home = process.env.DSH_HOME
  if (home) return resolve(home, 'storages', 'dsh-memory', 'mood.json')
  return resolve(process.cwd(), '.dsh-memory', 'mood.json')
}

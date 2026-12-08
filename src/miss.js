/**
 * 漏召回日志（P0-3）：把「该翻没翻」变成可复盘的输入。
 *
 * 两种来源：
 *   1. memory_search 空命中/只有联想级命中 —— 说明这次检索没帮上忙；
 *   2. 用户说「你不记得 / 我不是说过 / 我上次跟你说过」—— 说明模型该想起来却没想起来。
 *
 * 这里只记「问句 + 会话 + 时间」，不复制记忆正文；90 天后自动过期，最多 200 条。
 * 待审页可以逐条标记已处理，导出后补上期望命中 id 就是检索回归题。
 */

import { randomBytes } from 'node:crypto'
import { mkdirSync, readFileSync, renameSync, statSync, writeFileSync } from 'node:fs'
import { dirname, resolve } from 'node:path'

import { parseJsonText, renameWithRetry } from './jsonx.js'
import { withFileLock } from './fslock.js'

const SCHEMA = 1
const DAY = 86_400_000
const MAX_ENTRIES = 200
const DEFAULT_TTL_DAYS = 90
const DEDUPE_WINDOW_MS = 60_000

/** 用户明确表达「你应该记得」的说法；命中才记，避免把普通提问都收进来。 */
export const MISS_PHRASES = Object.freeze([
  '你不记得',
  '你忘了',
  '你没记住',
  '你记错了',
  '我不是说过',
  '我不是告诉过你',
  '我上次跟你说过',
  '我之前说过',
  '我跟你说过',
  '你怎么不记得',
])

export function matchMissPhrase(text) {
  const value = String(text ?? '')
  return MISS_PHRASES.find((phrase) => value.includes(phrase)) ?? ''
}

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

function normalizeItem(raw, { now, ttlDays }) {
  if (!raw || typeof raw !== 'object') return null
  const query = String(raw.query ?? '').replace(/\s+/g, ' ').trim().slice(0, 500)
  if (!query) return null
  const at = Number(raw.at) > 0 ? Number(raw.at) : now()
  if (at < now() - ttlDays * DAY) return null
  return {
    id: typeof raw.id === 'string' && raw.id ? raw.id : `miss_${randomBytes(5).toString('hex')}`,
    at,
    query,
    sessionId: String(raw.sessionId ?? '').slice(0, 120),
    principal: String(raw.principal ?? 'owner').slice(0, 120),
    kind: ['empty', 'weak', 'phrase'].includes(raw.kind) ? raw.kind : 'empty',
    topScore: Number(raw.topScore) || 0,
    text: String(raw.text ?? '').slice(0, 300),
    handled: raw.handled === true,
    handledAt: Number(raw.handledAt) || 0,
  }
}

export function createMissStore(file, { now = () => Date.now(), maxEntries = MAX_ENTRIES, ttlDays = DEFAULT_TTL_DAYS } = {}) {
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
        ? parsed.items.map((item) => normalizeItem(item, { now, ttlDays })).filter(Boolean)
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

  function live(at = now()) {
    return state.items
      .filter((item) => item.at >= at - ttlDays * DAY)
      .slice(0, maxEntries)
  }

  return {
    path,
    record({ query, sessionId = '', principal = 'owner', kind = 'empty', topScore = 0, text = '' } = {}) {
      const value = String(query ?? '').replace(/\s+/g, ' ').trim().slice(0, 500)
      if (value.length < 2) return null
      return withFileLock(path, () => {
        refresh()
        const at = now()
        const duplicate = state.items.find((item) => item.query === value
          && item.sessionId === String(sessionId ?? '')
          && at - item.at < DEDUPE_WINDOW_MS)
        if (duplicate) return duplicate
        const entry = normalizeItem({
          query: value,
          sessionId,
          principal,
          kind,
          topScore: Number(topScore) || 0,
          text,
          at,
          handled: false,
        }, { now, ttlDays })
        if (!entry) return null
        const items = [entry, ...live(at).filter((item) => item.id !== entry.id)].slice(0, maxEntries)
        write({ version: SCHEMA, items })
        return entry
      })
    },
    list({ handled = null, limit = 100 } = {}) {
      refresh()
      let items = live()
      if (handled === true) items = items.filter((item) => item.handled)
      else if (handled === false) items = items.filter((item) => !item.handled)
      return items.slice(0, Math.max(1, Math.min(maxEntries, Number(limit) || 100)))
    },
    count() {
      refresh()
      return live().length
    },
    get(id) {
      refresh()
      return live().find((item) => item.id === String(id ?? '')) ?? null
    },
    mark(id, handled = true) {
      return withFileLock(path, () => {
        refresh()
        const index = state.items.findIndex((item) => item.id === String(id ?? ''))
        if (index === -1) return null
        const next = {
          ...state.items[index],
          handled: handled === true,
          handledAt: handled === true ? now() : 0,
        }
        const items = state.items.slice()
        items[index] = next
        write({ version: SCHEMA, items })
        return next
      })
    },
    remove(id) {
      return withFileLock(path, () => {
        refresh()
        const items = state.items.filter((item) => item.id !== String(id ?? ''))
        if (items.length === state.items.length) return false
        write({ version: SCHEMA, items })
        return true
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
    /** 导出成「待补期望引用」的回归题；mustFind/cite 留空，人工补。 */
    exportQuestions() {
      refresh()
      return live().map((item) => ({
        query: item.query,
        sessionId: item.sessionId,
        at: new Date(item.at).toISOString(),
        handled: item.handled,
        mustFind: [],
        cite: [],
        notCite: [],
      }))
    },
  }
}

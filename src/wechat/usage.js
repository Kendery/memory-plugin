/**
 * Token 用量账本（P1：只记 tokens，不估算费用）。
 *
 * 数据来源：
 *   - 会话日志回填：`sessionQuery.readSession()` 里 `assistant/message.data.usage`；
 *   - 插件直调：`streamText()` 的 usage 分片（proactive / diary / consolidate）；
 *   - 桥回复：后续由 bridge 写入同一份文件（按 principal 归属）。
 *
 * 一条 usage 一个 entry，幂等键优先用 `sessionId:seq`；聚合在读取时计算，
 * 不维护多份嵌套汇总，跨日/跨月时不会写错。只保留 90 天明细。
 */

import { randomBytes } from 'node:crypto'
import { mkdirSync, readFileSync, renameSync, statSync, writeFileSync } from 'node:fs'
import { dirname, resolve } from 'node:path'

import { parseJsonText, renameWithRetry } from '../jsonx.js'
import { withFileLock } from '../fslock.js'

const SCHEMA = 1
const DAY_MS = 86_400_000
export const DEFAULT_RETAIN_DAYS = 90
export const DEFAULT_BACKFILL_DAYS = 30
const MAX_ENTRIES = 50_000

export function localDayKey(ts) {
  const date = new Date(Number(ts) || 0)
  const year = date.getFullYear()
  const month = String(date.getMonth() + 1).padStart(2, '0')
  const day = String(date.getDate()).padStart(2, '0')
  return `${year}-${month}-${day}`
}

export function localMonthKey(ts) {
  return localDayKey(ts).slice(0, 7)
}

function cleanText(value, max = 120) {
  return typeof value === 'string' ? value.trim().slice(0, max) : ''
}

function count(value) {
  const number = Number(value)
  return Number.isFinite(number) && number > 0 ? Math.floor(number) : 0
}

export function normalizeUsage(raw = {}) {
  const inputTokens = count(raw.inputTokens)
  const outputTokens = count(raw.outputTokens)
  const cacheReadTokens = count(raw.cacheReadTokens)
  const cacheWriteTokens = count(raw.cacheWriteTokens)
  const totalTokens = count(raw.totalTokens) || inputTokens + outputTokens + cacheReadTokens + cacheWriteTokens
  return { inputTokens, outputTokens, cacheReadTokens, cacheWriteTokens, totalTokens }
}

export function normalizePrincipal(value) {
  const principal = cleanText(value, 200)
  if (!principal) return ''
  if (principal === 'owner') return 'owner'
  if (principal.startsWith('contact:') || principal.startsWith('contact-session:') || principal.startsWith('room:')) {
    return principal
  }
  return ''
}

function normalizeDay(value, at) {
  const day = cleanText(value, 10)
  if (/^\d{4}-\d{2}-\d{2}$/.test(day)) return day
  return localDayKey(at)
}

export function normalizeUsageEntry(raw = {}) {
  if (!raw || typeof raw !== 'object') return null
  const id = cleanText(raw.id, 200)
  const principal = normalizePrincipal(raw.principal)
  const at = count(raw.at)
  if (!id || !principal || !at) return null
  const usage = normalizeUsage(raw)
  const day = normalizeDay(raw.day, at)
  return {
    id,
    principal,
    day,
    month: day.slice(0, 7),
    at,
    provider: cleanText(raw.provider, 80),
    model: cleanText(raw.model, 80),
    source: cleanText(raw.source, 32) || 'unknown',
    ...usage,
    calls: 1,
  }
}

function emptyTotals() {
  return {
    inputTokens: 0,
    outputTokens: 0,
    cacheReadTokens: 0,
    cacheWriteTokens: 0,
    totalTokens: 0,
    calls: 0,
    entries: 0,
  }
}

function addTotals(target, entry) {
  target.inputTokens += entry.inputTokens
  target.outputTokens += entry.outputTokens
  target.cacheReadTokens += entry.cacheReadTokens
  target.cacheWriteTokens += entry.cacheWriteTokens
  target.totalTokens += entry.totalTokens
  target.calls += entry.calls
  target.entries += 1
  return target
}

function fileStamp(file) {
  try {
    const stat = statSync(file)
    return `${stat.mtimeMs}:${stat.size}`
  } catch {
    return ''
  }
}

function normalizedState(raw) {
  const entries = []
  for (const item of Array.isArray(raw?.entries) ? raw.entries : []) {
    const entry = normalizeUsageEntry(item)
    if (entry) entries.push(entry)
  }
  return {
    version: SCHEMA,
    updatedAt: count(raw?.updatedAt),
    meta: {
      lastBackfilledAt: count(raw?.meta?.lastBackfilledAt),
    },
    entries,
  }
}

/**
 * @param {string} file wechat-usage.json
 * @param {{ now?: Function, retainDays?: number, maxEntries?: number }} options
 */
export function createUsageStore(file, {
  now = () => Date.now(),
  retainDays = DEFAULT_RETAIN_DAYS,
  maxEntries = MAX_ENTRIES,
} = {}) {
  const path = resolve(file)
  mkdirSync(dirname(path), { recursive: true })

  let state = { version: SCHEMA, updatedAt: 0, meta: { lastBackfilledAt: 0 }, entries: [] }
  try {
    state = normalizedState(parseJsonText(readFileSync(path, 'utf8')))
  } catch (error) {
    if (error?.code !== 'ENOENT') {
      try { renameSync(path, `${path}.broken-${Date.now()}`) } catch { /* 坏文件不阻塞 */ }
    }
  }
  let stamp = fileStamp(path)

  function refresh() {
    const next = fileStamp(path)
    if (next === stamp) return
    stamp = next
    try {
      state = normalizedState(parseJsonText(readFileSync(path, 'utf8')))
    } catch { /* 外部写坏时保持内存快照 */ }
  }

  function prune(entries, at) {
    const cutoff = at - Math.max(1, Number(retainDays) || DEFAULT_RETAIN_DAYS) * DAY_MS
    const kept = entries.filter((entry) => entry.at >= cutoff)
    if (kept.length <= maxEntries) return kept
    return kept.slice(kept.length - maxEntries)
  }

  function write(next) {
    const tmp = `${path}.tmp-${process.pid}-${randomBytes(3).toString('hex')}`
    writeFileSync(tmp, `${JSON.stringify(next, null, 2)}\n`, { encoding: 'utf8', mode: 0o600 })
    renameWithRetry(tmp, path)
    state = next
    stamp = fileStamp(path)
  }

  function addMany(rawEntries = [], { at = now() } = {}) {
    const incoming = (Array.isArray(rawEntries) ? rawEntries : [rawEntries])
      .map((item) => normalizeUsageEntry(item))
      .filter(Boolean)
    if (!incoming.length) {
      refresh()
      return { added: 0, duplicates: 0, total: state.entries.length }
    }
    return withFileLock(path, () => {
      refresh()
      const seen = new Set(state.entries.map((entry) => entry.id))
      let added = 0
      let duplicates = 0
      const nextEntries = state.entries.slice()
      for (const entry of incoming) {
        if (seen.has(entry.id)) {
          duplicates += 1
          continue
        }
        seen.add(entry.id)
        nextEntries.push(entry)
        added += 1
      }
      if (!added) return { added: 0, duplicates, total: state.entries.length }
      const entries = prune(nextEntries, at)
      write({
        version: SCHEMA,
        updatedAt: at,
        meta: { ...state.meta },
        entries,
      })
      return { added, duplicates, total: entries.length }
    })
  }

  function markBackfilled(at = now()) {
    return withFileLock(path, () => {
      refresh()
      write({
        version: SCHEMA,
        updatedAt: state.updatedAt,
        meta: { ...state.meta, lastBackfilledAt: count(at) },
        entries: state.entries,
      })
      return state.meta.lastBackfilledAt
    })
  }

  function lastBackfilledAt() {
    refresh()
    return count(state.meta.lastBackfilledAt)
  }

  /**
   * 聚合。所有时间窗口基于 `now()` 的本地日/月。
   * `principal` 为空时返回全局；传 principal 时只统计该主体。
   */
  function summary({ principal = '', at = now() } = {}) {
    refresh()
    const wanted = normalizePrincipal(principal)
    const day = localDayKey(at)
    const month = localMonthKey(at)
    const total = emptyTotals()
    const today = emptyTotals()
    const thisMonth = emptyTotals()
    const byPrincipal = new Map()
    const byDay = new Map()
    const byModel = new Map()
    let firstAt = 0
    let lastAt = 0
    for (const entry of state.entries) {
      if (wanted && entry.principal !== wanted) continue
      addTotals(total, entry)
      if (entry.day === day) addTotals(today, entry)
      if (entry.month === month) addTotals(thisMonth, entry)
      const principalRow = byPrincipal.get(entry.principal) ?? { principal: entry.principal, ...emptyTotals() }
      addTotals(principalRow, entry)
      byPrincipal.set(entry.principal, principalRow)
      const dayRow = byDay.get(entry.day) ?? { day: entry.day, ...emptyTotals() }
      addTotals(dayRow, entry)
      byDay.set(entry.day, dayRow)
      const modelKey = `${entry.provider}\u0000${entry.model}`
      const modelRow = byModel.get(modelKey) ?? { provider: entry.provider, model: entry.model, ...emptyTotals() }
      addTotals(modelRow, entry)
      byModel.set(modelKey, modelRow)
      if (!firstAt || entry.at < firstAt) firstAt = entry.at
      if (entry.at > lastAt) lastAt = entry.at
    }
    return {
      principal: wanted,
      day,
      month,
      total,
      today,
      monthTotal: thisMonth,
      byPrincipal: [...byPrincipal.values()].sort((a, b) => b.totalTokens - a.totalTokens),
      byDay: [...byDay.values()].sort((a, b) => (a.day < b.day ? -1 : 1)),
      byModel: [...byModel.values()].sort((a, b) => b.totalTokens - a.totalTokens),
      firstAt,
      lastAt,
      updatedAt: state.updatedAt,
      lastBackfilledAt: count(state.meta.lastBackfilledAt),
    }
  }

  /**
   * 按主体 + 时间窗口求和；预算用。传 principals 数组是因为群的历史记账有
   * `room:<sessionId>` 与 `room:<wxid>` 两种形式，两种都要算。
   */
  function sum({ principal = '', principals = [], since = 0 } = {}) {
    refresh()
    const wanted = new Set()
    const single = normalizePrincipal(principal)
    if (single) wanted.add(single)
    for (const item of Array.isArray(principals) ? principals : []) {
      const normalized = normalizePrincipal(item)
      if (normalized) wanted.add(normalized)
    }
    const from = Math.max(0, Number(since) || 0)
    let totalTokens = 0
    let calls = 0
    let entries = 0
    for (const entry of state.entries) {
      if (wanted.size && !wanted.has(entry.principal)) continue
      if (entry.at < from) continue
      totalTokens += entry.totalTokens
      calls += entry.calls
      entries += 1
    }
    return { totalTokens, calls, entries, since: from, principals: [...wanted] }
  }

  return {
    path,
    add: (entry, options) => addMany([entry], options),
    addMany,
    summary,
    sum,
    markBackfilled,
    lastBackfilledAt,
    get size() {
      refresh()
      return state.entries.length
    },
  }
}

/**
 * 从持久化会话日志回填微信联系人/群的 usage。
 *
 * 只扫 `wechat-` 前缀的会话（联系人/群都在这个范围）；principal 优先取注册表
 * 的 wxid，拿不到就退 `contact-session:<sessionId>`，避免把未知会话合并到 owner。
 */
export async function backfillSessionUsage({
  usage,
  sessionQuery,
  contacts,
  sinceDays = DEFAULT_BACKFILL_DAYS,
  now = Date.now(),
  includeUnknown = false,
  isContactSession = (id) => String(id || '').startsWith('wechat-'),
} = {}) {
  if (!usage || !sessionQuery || typeof sessionQuery.listSessions !== 'function') {
    return { ok: false, reason: 'not-ready', added: 0, duplicates: 0, sessions: 0, scanned: 0, unknown: 0 }
  }
  const list = await sessionQuery.listSessions()
  const since = now - Math.max(1, Number(sinceDays) || DEFAULT_BACKFILL_DAYS) * DAY_MS
  const entries = []
  let sessions = 0
  let skipped = 0
  let scanned = 0
  let unknown = 0
  for (const record of Array.isArray(list) ? list : []) {
    const sessionId = record?.header?.id
    if (!sessionId || !isContactSession(sessionId)) continue
    scanned += 1
    const createdAt = Number(record.header.createdAt) || 0
    if (createdAt && createdAt < since) continue
    const contact = contacts?.get?.(sessionId)
    // 注册表是主体归属的唯一权威：不认识的 wechat-* 会话（测试/已删除联系人）
    // 默认跳过，避免把它们混进账本；需要审计时显式 includeUnknown。
    if (!contact && !includeUnknown) {
      unknown += 1
      continue
    }
    // 群主体与 principalOf 一致用群 wxid；缺 wxid 才退回会话 id。
    const principal = contact?.kind === 'room'
      ? `room:${contact.wxid || sessionId}`
      : contact?.wxid
        ? `contact:${contact.wxid}`
        : `contact-session:${sessionId}`
    let snapshot = null
    try {
      snapshot = await sessionQuery.readSession(sessionId)
    } catch {
      skipped += 1
      continue
    }
    const events = Array.isArray(snapshot?.events) ? snapshot.events : []
    for (const event of events) {
      if (event?.type !== 'assistant/message') continue
      const usageData = event?.data?.usage
      if (!usageData) continue
      const source = event?.data?.message?.source ?? {}
      const at = Number(event.time) || Number(snapshot?.session?.createdAt) || createdAt
      if (!at) continue
      entries.push({
        id: `${sessionId}:${event.seq}`,
        principal,
        at,
        provider: source.provider ?? '',
        model: source.model ?? '',
        source: 'session-log',
        ...usageData,
      })
    }
    sessions += 1
  }
  const result = usage.addMany(entries, { at: now })
  usage.markBackfilled(now)
  return {
    ok: true,
    added: result.added,
    duplicates: result.duplicates,
    sessions,
    skipped,
    scanned,
    unknown,
    sinceDays,
  }
}

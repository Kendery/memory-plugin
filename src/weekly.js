/**
 * 周报：把一周的每日记忆与新增记忆汇总成一条「这周做了什么」。
 *
 * 为什么存 weekly.json 而不是记忆条目：
 *   - 周报是派生视图，重算成本低，不需要进检索/注入；
 *   - 两台电脑各自从已同步的每日记忆生成，不写记忆库就不会再出现 topicKey 冲突。
 *
 * 默认规则版：不调模型，只做汇总（主题/决定/待办/逐日/重要记忆），
 * 保证没有 Key/断网也能出周报。每周一为界，weekStart 记周一日期。
 */

import { randomBytes } from 'node:crypto'
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { dirname, resolve } from 'node:path'

import { parseJsonText, renameWithRetry } from './jsonx.js'
import { KIND_LABELS } from './store/entry.js'
import {
  dayRange,
  displayDay,
  localDayKey,
  parseDailyTopicKey,
} from './daily.js'

const DAY = 86_400_000
const SCHEMA = 1
const MAX_TEXT = 2000

function pad(value) {
  return String(value).padStart(2, '0')
}

/** 本地时间下，包含 at 的那一周的周一（YYYY-MM-DD）。 */
export function weekStartOf(at = Date.now()) {
  const date = new Date(at)
  const start = new Date(date.getFullYear(), date.getMonth(), date.getDate())
  const offset = (start.getDay() + 6) % 7 // 周一=0
  start.setDate(start.getDate() - offset)
  return localDayKey(start.getTime())
}

/** 周三等任意一天都归一到那一周的周一。 */
export function normalizeWeekStart(value, now = Date.now()) {
  const raw = String(value ?? '').trim()
  if (!raw || raw === 'last') return weekStartOf(now - 7 * DAY)
  if (raw === 'this' || raw === 'current') return weekStartOf(now)
  if (!/^\d{4}-\d{2}-\d{2}$/.test(raw)) return ''
  const [year, month, day] = raw.split('-').map(Number)
  const date = new Date(year, month - 1, day)
  if (date.getFullYear() !== year || date.getMonth() !== month - 1 || date.getDate() !== day) return ''
  return weekStartOf(date.getTime())
}

export function weekRange(weekStart) {
  const start = dayRange(weekStart).start
  return { start, end: start + 7 * DAY }
}

export function weekEndKey(weekStart) {
  return localDayKey(dayRange(weekStart).start + 6 * DAY)
}

/** 11 月 23 日–11 月 29 日；跨月/跨年也能读。 */
export function displayWeek(weekStart) {
  const endKey = weekEndKey(weekStart)
  const [sy, sm, sd] = String(weekStart).split('-').map(Number)
  const [ey, em, ed] = String(endKey).split('-').map(Number)
  const left = `${sy === ey ? '' : `${sy} 年 `}${sm} 月 ${sd} 日`
  const right = `${ey === sy ? '' : `${ey} 年 `}${em} 月 ${ed} 日`
  return `${left}–${right}`
}

function stateFile(dir) {
  return resolve(dir, 'weekly.json')
}

function readState(file) {
  try {
    const parsed = parseJsonText(readFileSync(file, 'utf8'))
    const items = parsed?.items && typeof parsed.items === 'object' ? parsed.items : {}
    return { version: SCHEMA, items }
  } catch {
    return { version: SCHEMA, items: {} }
  }
}

function writeState(file, state) {
  mkdirSync(dirname(file), { recursive: true })
  const tmp = `${file}.tmp-${process.pid}-${randomBytes(3).toString('hex')}`
  writeFileSync(tmp, `${JSON.stringify(state, null, 2)}\n`, { encoding: 'utf8', mode: 0o600 })
  renameWithRetry(tmp, file)
}

/**
 * 从日记忆正文里拆出「决定/待办/主题」。
 * 注意：存储层 normalizeText 会把换行压成空格，所以这里按空格 + 标记切，
 * 不能按行解析；旧格式没有这些标记就只留摘要。
 */
function partsOfDaily(item) {
  const raw = String(item.text ?? item.summary ?? '').replace(/\s+/g, ' ').trim()
  const body = raw.replace(/^【每日记忆】\s*/, '')
  const summary = body.replace(/^[^：]*：/, '').split(/\s(?:决定|待办|主题)：/)[0].trim()
  const take = (label, separator) => {
    const match = body.match(new RegExp(`${label}：([\\s\\S]*?)(?=\\s(?:决定|待办|主题)：|$)`))
    if (!match) return []
    return match[1].split(separator).map((entry) => entry.trim()).filter(Boolean)
  }
  return {
    summary,
    decisions: take('决定', '；'),
    openThreads: take('待办', '；'),
    themes: take('主题', '、'),
  }
}

function uniquePush(target, values, limit) {
  for (const value of values) {
    const text = String(value ?? '').trim()
    if (!text || target.includes(text)) continue
    target.push(text)
    if (target.length >= limit) break
  }
}

export function createWeeklyService({ store, dir, now = () => Date.now() }) {
  const file = stateFile(dir)
  let state = readState(file)

  function list({ limit = 12 } = {}) {
    return Object.values(state.items)
      .filter(Boolean)
      .sort((a, b) => String(b.weekStart).localeCompare(String(a.weekStart)))
      .slice(0, Math.max(1, Math.min(100, Number(limit) || 12)))
  }

  /**
   * 周报分页 + 时间筛选。weeks=0 表示全部；按周倒推（含本周）。
   * 周报只会越攒越多，页面默认只看近 12 周，避免卡片越拉越长。
   */
  function page({ weeks = 0, offset = 0, limit = 12 } = {}) {
    let items = Object.values(state.items)
      .filter(Boolean)
      .sort((a, b) => String(b.weekStart).localeCompare(String(a.weekStart)))
    const span = Math.max(0, Math.min(260, Number(weeks) || 0))
    if (span > 0) {
      const cutoff = weekStartOf(now() - (span - 1) * 7 * DAY)
      items = items.filter((item) => String(item.weekStart) >= cutoff)
    }
    const size = Math.max(1, Math.min(100, Number(limit) || 12))
    const skip = Math.max(0, Math.floor(Number(offset) || 0))
    const pageItems = items.slice(skip, skip + size)
    return {
      items: pageItems,
      total: items.length,
      offset: skip,
      limit: size,
      hasMore: skip + pageItems.length < items.length,
      weeks: span,
    }
  }

  function get(weekStart) {
    const key = normalizeWeekStart(weekStart, now())
    return key ? (state.items[key] ?? null) : null
  }

  function status() {
    const current = weekStartOf(now())
    const last = weekStartOf(now() - 7 * DAY)
    return {
      count: Object.keys(state.items).length,
      latest: list({ limit: 1 })[0] ?? null,
      currentWeek: current,
      lastWeek: last,
      currentLabel: displayWeek(current),
      lastLabel: displayWeek(last),
    }
  }

  function collect(weekStart) {
    const { start, end } = weekRange(weekStart)
    const dailies = []
    const memories = []
    for (const item of store.list()) {
      if (item.source === 'diary') {
        const parsed = parseDailyTopicKey(item.topicKey)
        if (!parsed) continue
        const at = dayRange(parsed.dayKey).start
        if (at < start || at >= end) continue
        dailies.push({ item, dayKey: parsed.dayKey, machine: parsed.machine || '旧版' })
        continue
      }
      if (item.source === 'weekly') continue
      const created = Number(item.createdAt) || 0
      if (created >= start && created < end) memories.push(item)
    }
    dailies.sort((a, b) => a.dayKey.localeCompare(b.dayKey)
      || String(a.machine).localeCompare(String(b.machine)))
    memories.sort((a, b) => (b.pinned ? 1 : 0) - (a.pinned ? 1 : 0)
      || (Number(b.updatedAt) || 0) - (Number(a.updatedAt) || 0))
    return { start, end, dailies, memories }
  }

  function compose(weekStart, material) {
    const { start, end, dailies, memories } = material
    const byDay = new Map()
    for (const entry of dailies) {
      if (!byDay.has(entry.dayKey)) byDay.set(entry.dayKey, [])
      byDay.get(entry.dayKey).push(entry)
    }
    const themes = []
    const decisions = []
    const openThreads = []
    const machineCounts = new Map()
    for (const entry of dailies) {
      machineCounts.set(entry.machine, (machineCounts.get(entry.machine) ?? 0) + 1)
      const parts = partsOfDaily(entry.item)
      uniquePush(themes, parts.themes, 8)
      uniquePush(decisions, parts.decisions, 8)
      uniquePush(openThreads, parts.openThreads, 8)
    }
    const machines = [...machineCounts.entries()]
      .map(([name, count]) => ({ name, count }))
      .sort((a, b) => b.count - a.count || a.name.localeCompare(b.name))
    const machineText = machines.length
      ? `（${machines.map((entry) => `${entry.name} ${entry.count}`).join(' / ')}）`
      : ''
    const lines = [
      `【周报】${displayWeek(weekStart)}`,
      `这周有 ${byDay.size} 天记录、${dailies.length} 条每日记忆${machineText}；新增记忆 ${memories.length} 条。`,
    ]
    if (themes.length) lines.push(`主题：${themes.join('、')}`)
    if (decisions.length) lines.push(`决定：\n${decisions.map((entry) => `- ${entry}`).join('\n')}`)
    if (openThreads.length) lines.push(`待办：\n${openThreads.map((entry) => `- ${entry}`).join('\n')}`)
    if (byDay.size) {
      const dayLines = []
      for (const [dayKey, entries] of [...byDay.entries()].sort((a, b) => a[0].localeCompare(b[0]))) {
        for (const entry of entries) {
          const summary = partsOfDaily(entry.item).summary || String(entry.item.summary ?? '')
          dayLines.push(`- ${displayDay(dayKey)}（${entry.machine}）：${summary.slice(0, 140)}`)
        }
      }
      lines.push(`逐日：\n${dayLines.join('\n')}`)
    }
    if (memories.length) {
      const picks = memories.slice(0, 6)
      const memoryLines = picks.map((item) => {
        const kind = KIND_LABELS[item.kind] ?? item.kind
        return `- (#${item.id}) [${kind}] ${String(item.summary || item.text || '').slice(0, 90)}`
      })
      if (memories.length > picks.length) memoryLines.push(`- …另有 ${memories.length - picks.length} 条`)
      lines.push(`新增记忆：\n${memoryLines.join('\n')}`)
    }
    const text = lines.filter(Boolean).join('\n').slice(0, MAX_TEXT)
    return {
      weekStart,
      weekEnd: weekEndKey(weekStart),
      title: `${displayWeek(weekStart)} 周报`,
      text,
      source: 'rule',
      stats: {
        days: byDay.size,
        dailies: dailies.length,
        memories: memories.length,
        machines,
      },
      createdAt: now(),
      updatedAt: now(),
    }
  }

  function generate({ week = 'last', force = false } = {}) {
    const weekStart = normalizeWeekStart(week, now())
    if (!weekStart) return { ok: false, skipped: 'bad-week' }
    if (weekStart > weekStartOf(now())) return { ok: false, skipped: 'future' }
    const existing = state.items[weekStart] ?? null
    if (existing && !force) return { ok: true, skipped: 'exists', item: existing }
    const material = collect(weekStart)
    if (!material.dailies.length && !material.memories.length) {
      return { ok: false, skipped: 'no-material', weekStart, weekEnd: weekEndKey(weekStart) }
    }
    const item = compose(weekStart, material)
    state = { version: SCHEMA, items: { ...state.items, [weekStart]: item } }
    writeState(file, state)
    return { ok: true, item, created: !existing, source: 'rule' }
  }

  function remove(weekStart) {
    const key = normalizeWeekStart(weekStart, now())
    if (!key || !state.items[key]) return { ok: true, removed: false }
    const items = { ...state.items }
    delete items[key]
    state = { version: SCHEMA, items }
    writeState(file, state)
    return { ok: true, removed: true }
  }

  return { file, status, list, page, get, generate, remove }
}

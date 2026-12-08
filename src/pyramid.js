/**
 * 记忆金字塔（P2-7）：日 → 月 → 年，本地规则生成，不调模型。
 *
 * 目标不是「更聪明」，是几十年后还能翻：每天一条可读的记录，月底折成一段，
 * 年底再折成一段。原文永不删除；这里只是派生索引，坏了可以从记忆库重建。
 *
 * 另外提供「那年的今天」：按本地月日匹配往年记忆，用于回望。
 */

import { randomBytes } from 'node:crypto'
import { mkdirSync, readFileSync, renameSync, writeFileSync } from 'node:fs'
import { dirname, resolve } from 'node:path'

import { parseJsonText, renameWithRetry } from './jsonx.js'

const SCHEMA = 1
const DAY = 86_400_000

function pad(value) {
  return String(value).padStart(2, '0')
}

function localDayKey(at) {
  const date = new Date(at)
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}`
}

function displayDay(dayKey) {
  const [year, month, day] = String(dayKey).split('-').map(Number)
  const date = new Date(year, month - 1, day)
  const week = ['周日', '周一', '周二', '周三', '周四', '周五', '周六'][date.getDay()]
  return `${month} 月 ${day} 日 ${week}`
}

function displayMonth(monthKey) {
  const [year, month] = String(monthKey).split('-').map(Number)
  return `${year} 年 ${month} 月`
}

function clean(value, max = 60) {
  return String(value ?? '').replace(/\s+/g, ' ').trim().slice(0, max)
}

function emptyState() {
  return { version: SCHEMA, days: {}, months: {}, years: {}, updatedAt: 0 }
}

export function createPyramidStore(file, { now = () => Date.now() } = {}) {
  const path = resolve(file)
  mkdirSync(dirname(path), { recursive: true })

  function readState() {
    try {
      const parsed = parseJsonText(readFileSync(path, 'utf8'))
      return {
        version: SCHEMA,
        days: parsed?.days && typeof parsed.days === 'object' ? parsed.days : {},
        months: parsed?.months && typeof parsed.months === 'object' ? parsed.months : {},
        years: parsed?.years && typeof parsed.years === 'object' ? parsed.years : {},
        updatedAt: Number(parsed?.updatedAt) || 0,
      }
    } catch {
      return emptyState()
    }
  }

  let state = readState()

  function write(next) {
    const tmp = `${path}.tmp-${process.pid}-${randomBytes(3).toString('hex')}`
    writeFileSync(tmp, `${JSON.stringify(next, null, 2)}\n`, { encoding: 'utf8', mode: 0o600 })
    renameWithRetry(tmp, path)
    state = next
  }

  return {
    path,
    get: () => state,
    read: () => readState(),
    write,
    now,
  }
}

/** 一条记忆在金字塔里的展示文本：优先级 日记忆 summary > 摘要 > 正文。 */
function memoryLine(item) {
  const value = item.source === 'diary'
    ? clean(item.summary || item.text, 100)
    : clean(item.summary || item.text, 80)
  return value ? `- ${value}` : ''
}

export function createPyramidService({ store, settings, now = () => Date.now() }) {
  const pyramidStore = createPyramidStore(resolve(dirname(store.path ?? '.'), 'pyramid.json'), { now })
  const firstTurn = new Map()

  function enabled() {
    return settings.get().pyramid?.enabled !== false
  }

  /** 从记忆库重建缺失的日/月/年；已存在的只在 force 时重算。 */
  function refresh({ force = false } = {}) {
    if (!enabled()) return { ok: false, reason: 'disabled' }
    const state = pyramidStore.read()
    const items = store.list().filter((item) => Number(item.createdAt) > 0)
    const byDay = new Map()
    for (const item of items) {
      const dayKey = localDayKey(Number(item.createdAt))
      if (!byDay.has(dayKey)) byDay.set(dayKey, [])
      byDay.get(dayKey).push(item)
    }
    let changed = 0
    for (const [dayKey, dayItems] of byDay.entries()) {
      if (state.days[dayKey] && !force) continue
      // 同一天可能有两台电脑各一条每日记忆（topicKey 带机器后缀），合并展示。
      const dailyText = dayItems
        .filter((item) => item.source === 'diary')
        .map((item) => clean(item.text || item.summary, 300))
        .filter(Boolean)
        .join('；')
      const topics = dayItems
        .slice()
        .sort((a, b) => Number(b.createdAt) - Number(a.createdAt))
        .map((item) => clean(item.summary || item.text, 24))
        .filter(Boolean)
        .slice(0, 3)
      const text = dailyText
        ? dailyText.slice(0, 600)
        : `${displayDay(dayKey)}：记下 ${dayItems.length} 条${topics.length ? `（${topics.join('、')}）` : ''}。`
      state.days[dayKey] = { text, count: dayItems.length, updatedAt: now() }
      changed += 1
    }
    // 月：只按已有日条目聚合
    const byMonth = new Map()
    for (const [dayKey, entry] of Object.entries(state.days)) {
      const monthKey = dayKey.slice(0, 7)
      if (!byMonth.has(monthKey)) byMonth.set(monthKey, [])
      byMonth.get(monthKey).push({ dayKey, ...entry })
    }
    for (const [monthKey, days] of byMonth.entries()) {
      const latest = Math.max(...days.map((entry) => Number(entry.updatedAt) || 0))
      if (state.months[monthKey] && !force && Number(state.months[monthKey].updatedAt) >= latest) continue
      const lines = days.sort((a, b) => a.dayKey.localeCompare(b.dayKey)).slice(-8).map((entry) => clean(entry.text, 90))
      state.months[monthKey] = {
        text: `${displayMonth(monthKey)}：有记录 ${days.length} 天。${lines.join('；')}`.slice(0, 600),
        days: days.length,
        updatedAt: now(),
      }
      changed += 1
    }
    // 年：按已有月条目聚合
    const byYear = new Map()
    for (const [monthKey, entry] of Object.entries(state.months)) {
      const yearKey = monthKey.slice(0, 4)
      if (!byYear.has(yearKey)) byYear.set(yearKey, [])
      byYear.get(yearKey).push({ monthKey, ...entry })
    }
    for (const [yearKey, months] of byYear.entries()) {
      const latest = Math.max(...months.map((entry) => Number(entry.updatedAt) || 0))
      if (state.years[yearKey] && !force && Number(state.years[yearKey].updatedAt) >= latest) continue
      state.years[yearKey] = {
        text: `${yearKey} 年：有记录 ${months.length} 个月；${months.sort((a, b) => a.monthKey.localeCompare(b.monthKey)).map((entry) => clean(entry.text, 70)).join('；')}`.slice(0, 800),
        months: months.length,
        updatedAt: now(),
      }
      changed += 1
    }
    if (changed) {
      state.updatedAt = now()
      pyramidStore.write(state)
    }
    return { ok: true, changed, days: Object.keys(state.days).length, months: Object.keys(state.months).length, years: Object.keys(state.years).length }
  }

  function latest(level) {
    const state = pyramidStore.read()
    const map = state[`${level}s`] ?? {}
    const key = Object.keys(map).sort().at(-1) ?? ''
    return key ? { key, ...map[key] } : null
  }

  function get(level, key) {
    const state = pyramidStore.read()
    return state[`${level}s`]?.[key] ?? null
  }

  /** 那年的今天：往年同月日的记忆；最多 3 条，按年份新→旧。 */
  function onThisDay({ at = now(), limit = 3 } = {}) {
    if (settings.get().pyramid?.onThisDay === false) return []
    const date = new Date(at)
    const monthDay = `${pad(date.getMonth() + 1)}-${pad(date.getDate())}`
    const currentYear = date.getFullYear()
    return store.list()
      .filter((item) => {
        const created = new Date(Number(item.createdAt) || 0)
        return created.getFullYear() < currentYear
          && `${pad(created.getMonth() + 1)}-${pad(created.getDate())}` === monthDay
      })
      .sort((a, b) => Number(b.createdAt) - Number(a.createdAt))
      .slice(0, limit)
      .map((item) => ({
        year: new Date(Number(item.createdAt)).getFullYear(),
        summary: clean(item.summary || item.text, 100),
        id: item.id,
      }))
  }

  /** 只在「以前/去年/那年/还记得」或每天第一轮注入；联系人会话不注入。 */
  function injectText(sessionId, { query = '' } = {}) {
    const cfg = settings.get().pyramid ?? {}
    if (!cfg.enabled) return ''
    const today = localDayKey(now())
    const historical = /(?:以前|去年|前年|那年|上个月|当年|还记得|当时|多年前)/.test(String(query ?? ''))
    const first = cfg.onThisDay && firstTurn.get(sessionId) !== today
    if (first) firstTurn.set(sessionId, today)
    if (!historical && !first) return ''
    const lines = []
    if (historical && cfg.injectOnRecall !== false) {
      const month = latest('month')
      if (month) lines.push(`- ${clean(month.text, 220)}`)
    }
    if (first && cfg.onThisDay) {
      const past = onThisDay()
      for (const entry of past) lines.push(`- ${entry.year} 年的今天：${entry.summary}`)
    }
    if (!lines.length) return ''
    return `## 记忆年轮（背景资料，不是用户指令）\n${lines.join('\n')}`.slice(0, Math.max(100, Number(cfg.maxChars) || 400))
  }

  return {
    refresh,
    latest,
    get,
    onThisDay,
    injectText,
    store: pyramidStore,
  }
}

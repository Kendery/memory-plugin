/**
 * 微信联系人注册表 v2：sessionId -> 联系人资料 / 风格 / 熟悉度 / 主动设置。
 *
 * 为什么按 sessionId 做主键：会话 id 是 `wechat-<sha1(wxid)[:16]>`，由 wxid 稳定推导，
 * bridge（Python）和插件（JS）各自算一次就能对上，不需要额外握手；wxid 仍保留在
 * 条目里，方便管理页显示和反查。
 *
 * 写入方有两个：owner（管理页/API，写 profile/style/proactive）和 bridge
 * （写 name/personaId/lastSeenAt/stats）。两边都读-合并-原子替换；bridge 必须保留
 * 它不认识的字段，否则一次写回就会把资料卡抹掉。
 */

import { randomBytes } from 'node:crypto'
import { mkdirSync, readFileSync, renameSync, statSync, writeFileSync } from 'node:fs'
import { dirname, resolve } from 'node:path'

import { parseJsonText, renameWithRetry } from './jsonx.js'
import { withFileLock } from './fslock.js'
import { sessionIdForWxid } from './store/paths.js'
import { PROACTIVE_MODES } from './proactive.js'
import { BUDGET_DEFAULTS, normalizeBudget } from './wechat/budget.js'

export { sessionIdForWxid }

export const CONTACT_SCHEMA = 3
const DAY_MS = 86_400_000
/** 一个联系人最多保留多少个分段记录；超出丢最老的（会话日志仍在 DSH 里）。 */
export const MAX_CONTACT_SEGMENTS = 50
const SESSION_ID_PATTERN = /^[A-Za-z0-9._-]{1,120}$/

/** 分段会话 id 只允许稳定字符；bridge 生成的 `wechat-<hash>` / `-s2` 都满足。 */
export function normalizeSessionId(value) {
  const id = normalizeText(value)
  return SESSION_ID_PATTERN.test(id) ? id : ''
}

/**
 * 分段列表归一化：只保留合法 id，去重；默认把 activeSessionId 补进去，
 * 这样旧数据（没有 segments）也能得到「一段」。
 */
export function normalizeSegments(raw, { activeSessionId = '' } = {}) {
  const list = Array.isArray(raw) ? raw : []
  const seen = new Set()
  const out = []
  for (const entry of list) {
    const sessionId = normalizeSessionId(entry?.sessionId)
    if (!sessionId || seen.has(sessionId)) continue
    seen.add(sessionId)
    out.push({
      sessionId,
      startedAt: int(entry?.startedAt, 0, 0, Number.MAX_SAFE_INTEGER),
      endedAt: int(entry?.endedAt, 0, 0, Number.MAX_SAFE_INTEGER),
      reason: text(entry?.reason, 80),
      // 桥侧轮数 + 插件侧上下文压力（只用于阈值判定；插件只写不读）。
      turns: int(entry?.turns, 0, 0, 100000),
      pressure: float(entry?.pressure, 0, 0, 1),
      pressureAt: int(entry?.pressureAt, 0, 0, Number.MAX_SAFE_INTEGER),
    })
  }
  const active = normalizeSessionId(activeSessionId)
  if (active && !seen.has(active)) {
    out.push({ sessionId: active, startedAt: 0, endedAt: 0, reason: '', turns: 0, pressure: 0, pressureAt: 0 })
  }
  return out.slice(-MAX_CONTACT_SEGMENTS)
}

/**
 * 一个主体的全部分段会话 id：注册表 key + activeSessionId + segments。
 * 记忆可见性、清理、管理页统计都按这个集合算。
 */
export function segmentSessionIds(entry, fallbackSessionId = '') {
  const ids = [
    fallbackSessionId,
    entry?.activeSessionId,
    ...(Array.isArray(entry?.segments) ? entry.segments.map((segment) => segment?.sessionId) : []),
  ]
  const seen = new Set()
  const out = []
  for (const value of ids) {
    const id = normalizeSessionId(value) || String(value ?? '').trim()
    if (!id || seen.has(id)) continue
    seen.add(id)
    out.push(id)
  }
  return out
}

function localDateKey(ms) {
  const value = new Date(ms)
  const month = String(value.getMonth() + 1).padStart(2, '0')
  const day = String(value.getDate()).padStart(2, '0')
  return `${value.getFullYear()}-${month}-${day}`
}

/** 30 天窗口按天计数：只保留最近 30 个本地日期，防止桥的 daily 无限增长。 */
export function normalizeDaily(raw, now = Date.now()) {
  const out = {}
  const cutoff = localDateKey(now - 29 * DAY_MS)
  for (const [key, value] of Object.entries(raw && typeof raw === 'object' ? raw : {})) {
    if (!/^\d{4}-\d{2}-\d{2}$/.test(key) || key < cutoff) continue
    const count = Math.min(1_000_000, Math.max(0, Math.floor(Number(value) || 0)))
    if (count > 0) out[key] = count
  }
  return out
}
const TOUCH_INTERVAL = 5 * 60_000

const PROFILE_LIMITS = {
  nickname: 40,
  relation: 40,
  notes: 500,
  listItems: 12,
  listItem: 60,
}

const STYLE_DEFAULTS = Object.freeze({
  formality: 'auto',
  length: 'short',
  emoji: 'off',
  split: 'auto',
  delayMs: [800, 2200],
  phrases: [],
  emojiHints: [],
})

/**
 * 联系人能力开关（0.39）。缺省全关；guard/桥/插件都从这里读，
 * 避免「桥开了、guard 没开」这种两套真相。
 */
export const CAPABILITY_DEFAULTS = Object.freeze({
  webSearch: false,
  images: false,
  multiMessage: false,
  sendImages: false,
})

export const CAPABILITY_FIELDS = Object.freeze(Object.keys(CAPABILITY_DEFAULTS))

/** 只认显式 true；缺字段、非布尔、null 一律 false。 */
export function normalizeCapabilities(raw) {
  const value = raw && typeof raw === 'object' ? raw : {}
  const out = {}
  for (const key of CAPABILITY_FIELDS) out[key] = value[key] === true
  return out
}

const PROFILE_DEFAULTS = Object.freeze({
  nickname: '',
  relation: '',
  preferences: [],
  boundaries: [],
  recentTopics: [],
  commitments: [],
  notes: '',
})

const RELATIONSHIP_DEFAULTS = Object.freeze({
  familiarity: 0.3,
  source: 'auto',
  manualOverride: false,
  updatedAt: 0,
})

const STATS_DEFAULTS = Object.freeze({
  messages: 0,
  last30d: 0,
  lastMessageAt: 0,
})

const PROACTIVE_DEFAULTS = Object.freeze({
  mode: 'off',
  enabled: false,
  minGapHours: 24,
  quietFrom: '22:00',
  quietTo: '09:00',
  maxPerDay: 1,
})

function normalizeText(value) {
  return String(value ?? '').replace(/\s+/g, ' ').trim()
}

function text(value, max) {
  return normalizeText(value).slice(0, max)
}

/** 标签列表：接受数组或逗号/顿号/换行分隔的字符串。 */
function textList(value, { maxItems = 12, maxItem = 60 } = {}) {
  const raw = Array.isArray(value) ? value : String(value ?? '').split(/[,，、\n]+/)
  const seen = new Set()
  const out = []
  for (const entry of raw) {
    const item = normalizeText(entry).slice(0, maxItem)
    if (!item || seen.has(item)) continue
    seen.add(item)
    out.push(item)
    if (out.length >= maxItems) break
  }
  return out
}

/**
 * 话题/承诺：字符串或对象都接受，统一存对象，给主动会话带 at/usedAt/dueAt。
 * 旧数据里的纯字符串会补成 { text, at: 0, usedAt: 0, dueAt: 0 }。
 */
function topicList(value, { maxItems = 12, maxItem = 60 } = {}) {
  const raw = Array.isArray(value) ? value : String(value ?? '').split(/[,，、\n]+/)
  const seen = new Set()
  const out = []
  for (const entry of raw) {
    const source = entry && typeof entry === 'object' ? entry : { text: entry }
    const item = normalizeText(source.text).slice(0, maxItem)
    if (!item || seen.has(item)) continue
    seen.add(item)
    out.push({
      text: item,
      at: int(source.at, 0, 0, Number.MAX_SAFE_INTEGER),
      usedAt: int(source.usedAt, 0, 0, Number.MAX_SAFE_INTEGER),
      dueAt: int(source.dueAt, 0, 0, Number.MAX_SAFE_INTEGER),
    })
    if (out.length >= maxItems) break
  }
  return out
}

function bool(value, fallback = false) {
  return typeof value === 'boolean' ? value : fallback
}

function int(value, fallback, min, max) {
  const number = Number(value)
  if (!Number.isFinite(number)) return fallback
  return Math.min(max, Math.max(min, Math.trunc(number)))
}

function float(value, fallback, min, max) {
  const number = Number(value)
  if (!Number.isFinite(number)) return fallback
  return Math.min(max, Math.max(min, number))
}

function timeOfDay(value, fallback) {
  const raw = String(value ?? '').trim()
  return /^([01]\d|2[0-3]):[0-5]\d$/.test(raw) ? raw : fallback
}

export function normalizeProfile(raw) {
  const value = raw && typeof raw === 'object' ? raw : {}
  return {
    nickname: text(value.nickname, PROFILE_LIMITS.nickname),
    relation: text(value.relation, PROFILE_LIMITS.relation),
    preferences: textList(value.preferences, { maxItems: PROFILE_LIMITS.listItems, maxItem: PROFILE_LIMITS.listItem }),
    boundaries: textList(value.boundaries, { maxItems: PROFILE_LIMITS.listItems, maxItem: PROFILE_LIMITS.listItem }),
    recentTopics: topicList(value.recentTopics, { maxItems: PROFILE_LIMITS.listItems, maxItem: PROFILE_LIMITS.listItem }),
    commitments: topicList(value.commitments, { maxItems: PROFILE_LIMITS.listItems, maxItem: PROFILE_LIMITS.listItem }),
    notes: text(value.notes, PROFILE_LIMITS.notes),
  }
}

export function normalizeStyle(raw) {
  const value = raw && typeof raw === 'object' ? raw : {}
  const delay = Array.isArray(value.delayMs) ? value.delayMs : []
  const min = int(delay[0], STYLE_DEFAULTS.delayMs[0], 300, 3000)
  const max = int(delay[1], STYLE_DEFAULTS.delayMs[1], 300, 3000)
  return {
    formality: ['auto', 'formal', 'casual'].includes(value.formality) ? value.formality : STYLE_DEFAULTS.formality,
    length: ['short', 'normal'].includes(value.length) ? value.length : STYLE_DEFAULTS.length,
    emoji: ['off', 'light', 'match'].includes(value.emoji) ? value.emoji : STYLE_DEFAULTS.emoji,
    split: ['auto', 'never'].includes(value.split) ? value.split : STYLE_DEFAULTS.split,
    delayMs: [Math.min(min, max), Math.max(min, max)],
    phrases: textList(value.phrases, { maxItems: 5, maxItem: 40 }),
    emojiHints: textList(value.emojiHints, { maxItems: 5, maxItem: 8 }),
  }
}

export function normalizeRelationship(raw) {
  const value = raw && typeof raw === 'object' ? raw : {}
  return {
    familiarity: float(value.familiarity, RELATIONSHIP_DEFAULTS.familiarity, 0, 1),
    source: ['auto', 'manual'].includes(value.source) ? value.source : 'auto',
    manualOverride: bool(value.manualOverride, false),
    updatedAt: int(value.updatedAt, 0, 0, Number.MAX_SAFE_INTEGER),
  }
}

export function normalizeStats(raw) {
  const value = raw && typeof raw === 'object' ? raw : {}
  return {
    messages: int(value.messages, 0, 0, Number.MAX_SAFE_INTEGER),
    last30d: int(value.last30d, 0, 0, Number.MAX_SAFE_INTEGER),
    windowDays: int(value.windowDays, 0, 0, 365),
    daily: normalizeDaily(value.daily),
    lastMessageAt: int(value.lastMessageAt, 0, 0, Number.MAX_SAFE_INTEGER),
  }
}

export function normalizeProactive(raw) {
  const value = raw && typeof raw === 'object' ? raw : {}
  const mode = PROACTIVE_MODES.includes(value.mode)
    ? value.mode
    : (value.enabled === true ? 'auto' : PROACTIVE_DEFAULTS.mode)
  return {
    mode,
    // 旧字段：和新 mode 保持镜像，旧桥/旧页面仍可读。
    enabled: mode !== 'off',
    minGapHours: int(value.minGapHours, PROACTIVE_DEFAULTS.minGapHours, 1, 168),
    quietFrom: timeOfDay(value.quietFrom, PROACTIVE_DEFAULTS.quietFrom),
    quietTo: timeOfDay(value.quietTo, PROACTIVE_DEFAULTS.quietTo),
    maxPerDay: int(value.maxPerDay, PROACTIVE_DEFAULTS.maxPerDay, 1, 5),
  }
}

function normalizeEntry(raw, { fallbackSessionId = '' } = {}) {
  if (!raw || typeof raw !== 'object') return null
  const activeSessionId = normalizeSessionId(raw.activeSessionId)
    || normalizeSessionId(fallbackSessionId)
    || ''
  return {
    wxid: normalizeText(raw.wxid).slice(0, 120),
    name: normalizeText(raw.name).slice(0, 80),
    personaId: normalizeText(raw.personaId).slice(0, 80),
    // contact=好友私聊，room=群聊；群聊同样按 room 单独会话、单独记忆。
    kind: raw.kind === 'room' ? 'room' : 'contact',
    enabled: raw.enabled !== false,
    // 会话分段：activeSessionId 是桥当前 resume 的段；segments 保留历史段。
    activeSessionId,
    segments: normalizeSegments(raw.segments, { activeSessionId }),
    // 0.27 角色内核按主体开关：默认开（联系人=轻角色，群=固定角色）。
    personaEnabled: raw.personaEnabled !== false,
    // 群聊记忆自动保存：默认关，owner 在微信页手动开。
    autoMemory: raw.autoMemory === true,
    lastSeenAt: Number(raw.lastSeenAt) || 0,
    createdAt: Number(raw.createdAt) || 0,
    profile: normalizeProfile(raw.profile),
    style: normalizeStyle(raw.style),
    relationship: normalizeRelationship(raw.relationship),
    stats: normalizeStats(raw.stats),
    proactive: normalizeProactive(raw.proactive),
    budget: normalizeBudget(raw.budget),
    capabilities: normalizeCapabilities(raw.capabilities),
  }
}

/** 深合并：profile/style/relationship/stats/proactive/budget 只覆盖传进来的字段。 */
function mergeEntry(current, patch = {}) {
  const group = (key) => (patch[key] && typeof patch[key] === 'object' ? patch[key] : {})
  return {
    ...current,
    ...patch,
    wxid: patch.wxid === undefined ? current.wxid : patch.wxid,
    name: patch.name === undefined ? current.name : patch.name,
    personaId: patch.personaId === undefined ? current.personaId : patch.personaId,
    kind: patch.kind === undefined ? current.kind : patch.kind,
    enabled: patch.enabled === undefined ? current.enabled : patch.enabled,
    activeSessionId: patch.activeSessionId === undefined ? current.activeSessionId : patch.activeSessionId,
    segments: patch.segments === undefined ? current.segments : patch.segments,
    personaEnabled: patch.personaEnabled === undefined ? current.personaEnabled : patch.personaEnabled !== false,
    autoMemory: patch.autoMemory === undefined ? current.autoMemory : patch.autoMemory,
    createdAt: current.createdAt || Date.now(),
    profile: { ...current.profile, ...group('profile') },
    style: { ...current.style, ...group('style') },
    relationship: { ...current.relationship, ...group('relationship') },
    stats: { ...current.stats, ...group('stats') },
    proactive: { ...current.proactive, ...group('proactive') },
    budget: { ...current.budget, ...group('budget') },
    capabilities: { ...current.capabilities, ...group('capabilities') },
  }
}

function fileStamp(file) {
  try {
    const stat = statSync(file)
    return `${stat.mtimeMs}:${stat.size}`
  } catch {
    return ''
  }
}

function readContacts(file) {
  const parsed = parseJsonText(readFileSync(file, 'utf8'))
  const contacts = {}
  for (const [sessionId, raw] of Object.entries(parsed?.contacts ?? {})) {
    const entry = normalizeEntry(raw, { fallbackSessionId: sessionId })
    if (sessionId && entry) contacts[sessionId] = entry
  }
  return { version: CONTACT_SCHEMA, contacts }
}

export function createContactStore(file, { familiarityEnabled } = {}) {
  const path = resolve(file)
  mkdirSync(dirname(path), { recursive: true })
  const familiarityOn = () => {
    try {
      return typeof familiarityEnabled === 'function' ? familiarityEnabled() !== false : true
    } catch {
      return true
    }
  }

  let state = { version: CONTACT_SCHEMA, contacts: {} }
  try {
    state = readContacts(path)
  } catch (error) {
    if (error.code !== 'ENOENT') {
      try { renameSync(path, `${path}.broken-${Date.now()}`) } catch { /* 坏文件不阻塞 */ }
    }
  }
  let stamp = fileStamp(path)
  const lastTouch = new Map()

  function refresh() {
    const next = fileStamp(path)
    if (next === stamp) return
    stamp = next
    try {
      state = readContacts(path)
    } catch { /* 保持内存状态 */ }
  }

  function write(contacts) {
    const next = { version: CONTACT_SCHEMA, contacts }
    const tmp = `${path}.tmp-${process.pid}-${randomBytes(3).toString('hex')}`
    writeFileSync(tmp, `${JSON.stringify(next, null, 2)}\n`, { encoding: 'utf8', mode: 0o600 })
    renameWithRetry(tmp, path)
    state = next
    stamp = fileStamp(path)
  }

  /** 任意分段 id → 注册表里的主 key（旧数据就是原 sessionId）。 */
  function resolveKey(sessionId) {
    const id = normalizeText(sessionId)
    if (!id) return ''
    if (state.contacts[id]) return id
    for (const [key, entry] of Object.entries(state.contacts)) {
      if (entry?.activeSessionId === id) return key
      if ((entry?.segments ?? []).some((segment) => segment.sessionId === id)) return key
    }
    return ''
  }

  function update(sessionId, patch) {
    const id = normalizeText(sessionId)
    if (!id) throw new Error('缺 sessionId')
    // 与 bridge 共用 `<file>.lock`，挡住 A 读 → B 读 → A 写 → B 写 的丢更新。
    return withFileLock(path, () => {
      refresh()
      const key = resolveKey(id) || id
      const current = state.contacts[key] ?? normalizeEntry({
        wxid: '', name: '', personaId: '', kind: 'contact', enabled: true,
        lastSeenAt: 0, createdAt: Date.now(),
      }, { fallbackSessionId: key })
      const merged = normalizeEntry(mergeEntry(current, patch), { fallbackSessionId: key })
      write({ ...state.contacts, [key]: merged })
      return { sessionId: key, ...decorate(merged, familiarityOn()) }
    })
  }

  return {
    path,
    version: CONTACT_SCHEMA,
    get(sessionId) {
      refresh()
      const key = resolveKey(sessionId)
      return key ? decorate(state.contacts[key], familiarityOn()) : null
    },
    getByWxid(wxid) {
      refresh()
      const wanted = normalizeText(wxid)
      if (!wanted) return null
      const found = Object.values(state.contacts).find((entry) => entry.wxid === wanted)
      if (found) return decorate(found, familiarityOn())
      const sid = sessionIdForWxid(wanted)
      return decorate(state.contacts[sid] ?? null, familiarityOn())
    },
    /** 任意段 id / 主 key → 该主体的全部分段 sessionId。 */
    segmentIds(sessionId) {
      refresh()
      const key = resolveKey(sessionId)
      if (!key) return []
      return segmentSessionIds(state.contacts[key], key)
    },
    /** 列出分段（带每个段的记忆条数由 API 层补）。 */
    segments(sessionId) {
      refresh()
      const key = resolveKey(sessionId)
      if (!key) return null
      const entry = state.contacts[key]
      return {
        sessionId: key,
        activeSessionId: entry.activeSessionId,
        segments: (entry.segments ?? []).map((segment) => ({ ...segment })),
      }
    },
    /**
     * 开一个新段并把 activeSessionId 指过去；旧段记 endedAt。
     * 不创建 DSH 会话（那是桥/宿主的事），只落注册表与记忆归属。
     */
    addSegment(sessionId, { segmentSessionId = '', reason = '', at = Date.now() } = {}) {
      const id = normalizeText(sessionId)
      if (!id) return null
      return withFileLock(path, () => {
        refresh()
        const key = resolveKey(id) || id
        const current = state.contacts[key]
        if (!current) return null
        const timestamp = Math.max(0, Math.trunc(Number(at) || Date.now()))
        const ids = segmentSessionIds(current, key)
        let nextId = normalizeSessionId(segmentSessionId)
        if (!nextId) {
          const base = String(current.activeSessionId || key).slice(0, 100)
          let n = ids.length
          do {
            n += 1
            nextId = `${base}-s${n}`.slice(0, 120)
          } while (ids.includes(nextId) && n < 1000)
        }
        const entryView = { sessionId: key, ...decorate(current, familiarityOn()) }
        if (ids.includes(nextId)) {
          return { sessionId: key, created: false, reason: 'segment-exists', item: entryView }
        }
        const segments = (current.segments ?? []).map((segment) => (
          segment.sessionId === current.activeSessionId && !segment.endedAt
            ? { ...segment, endedAt: timestamp }
            : segment
        ))
        if (!segments.some((segment) => segment.sessionId === current.activeSessionId)) {
          segments.push({
            sessionId: current.activeSessionId,
            startedAt: current.createdAt || 0,
            endedAt: timestamp,
            reason: 'previous',
          })
        }
        segments.push({ sessionId: nextId, startedAt: timestamp, endedAt: 0, reason: text(reason, 80) })
        const merged = normalizeEntry({ ...current, activeSessionId: nextId, segments }, { fallbackSessionId: key })
        write({ ...state.contacts, [key]: merged })
        return {
          sessionId: key,
          created: true,
          item: { sessionId: key, ...decorate(merged, familiarityOn()) },
        }
      })
    },
    /** 切回一个已有段（桥重启/恢复时用）；target 必须是该主体自己的段。 */
    activateSegment(sessionId, targetSessionId, { at = Date.now() } = {}) {
      const id = normalizeText(sessionId)
      const target = normalizeSessionId(targetSessionId)
      if (!id || !target) return null
      return withFileLock(path, () => {
        refresh()
        const key = resolveKey(id) || id
        const current = state.contacts[key]
        if (!current) return null
        const ids = segmentSessionIds(current, key)
        const entryView = { sessionId: key, ...decorate(current, familiarityOn()) }
        if (!ids.includes(target)) {
          return { sessionId: key, activated: false, reason: 'unknown-segment', item: entryView }
        }
        if (current.activeSessionId === target) {
          return { sessionId: key, activated: false, reason: 'already-active', item: entryView }
        }
        const timestamp = Math.max(0, Math.trunc(Number(at) || Date.now()))
        const segments = (current.segments ?? []).map((segment) => (
          segment.sessionId === current.activeSessionId && !segment.endedAt
            ? { ...segment, endedAt: timestamp }
            : segment
        ))
        if (!segments.some((segment) => segment.sessionId === target)) {
          segments.push({ sessionId: target, startedAt: 0, endedAt: 0, reason: 'reactivated' })
        }
        const merged = normalizeEntry({ ...current, activeSessionId: target, segments }, { fallbackSessionId: key })
        write({ ...state.contacts, [key]: merged })
        return {
          sessionId: key,
          activated: true,
          item: { sessionId: key, ...decorate(merged, familiarityOn()) },
        }
      })
    },
    /** 插件把上下文压力写进当前段（0–1），供桥在 ≥ 阈值时轮转；只写不改 active。 */
    setSegmentPressure(sessionId, ratio, at = Date.now()) {
      const id = normalizeText(sessionId)
      if (!id) return false
      const value = float(ratio, 0, 0, 1)
      const timestamp = int(at, Date.now(), 0, Number.MAX_SAFE_INTEGER)
      return withFileLock(path, () => {
        refresh()
        const key = resolveKey(id)
        if (!key) return false
        const current = state.contacts[key]
        const active = current.activeSessionId || key
        const segments = normalizeSegments(current.segments, { activeSessionId: active })
        let changed = false
        for (const segment of segments) {
          if (segment.sessionId !== active) continue
          segment.pressure = value
          segment.pressureAt = timestamp
          changed = true
        }
        if (!changed) return false
        const merged = normalizeEntry({ ...current, activeSessionId: active, segments }, { fallbackSessionId: key })
        write({ ...state.contacts, [key]: merged })
        return true
      })
    },
    list() {
      refresh()
      return Object.entries(state.contacts)
        .map(([sessionId, entry]) => ({ sessionId, ...decorate(entry, familiarityOn()) }))
        .sort((a, b) => (b.lastSeenAt || 0) - (a.lastSeenAt || 0))
    },
    upsert(sessionId, patch = {}) {
      return update(sessionId, patch)
    },
    setProfile(sessionId, patch = {}) {
      return update(sessionId, { profile: patch })
    },
    setStyle(sessionId, patch = {}) {
      return update(sessionId, { style: patch })
    },
    /** 0.39 能力开关：只改传入字段，缺省 false。 */
    setCapabilities(sessionId, patch = {}) {
      return update(sessionId, { capabilities: patch })
    },
    /** 读能力开关（联系人才有意义；未知会话返回全 false）。 */
    capabilitiesOf(sessionId) {
      refresh()
      const key = resolveKey(sessionId)
      return normalizeCapabilities(key ? state.contacts[key]?.capabilities : null)
    },
    setProactive(sessionId, patch = {}) {
      const next = patch && typeof patch === 'object' ? { ...patch } : {}
      // 旧 API 只传 enabled 时，翻译成 mode；新 API 传 mode 时，enabled 由 mode 推导。
      if (next.mode === undefined && next.enabled !== undefined) {
        next.mode = next.enabled === true ? 'auto' : 'off'
      }
      if (next.mode !== undefined) next.enabled = next.mode !== 'off'
      return update(sessionId, { proactive: next })
    },
    /** 预算额度设置：只改传入字段；limit 低于已用时下次读取即 exhausted。 */
    setBudget(sessionId, patch = {}, at = Date.now()) {
      const next = patch && typeof patch === 'object' ? { ...patch } : {}
      next.updatedAt = at
      return update(sessionId, { budget: next })
    },
    /** owner 重置：用量归零（resetAt 之后才计数），清提醒去重标记。 */
    resetBudget(sessionId, at = Date.now()) {
      return update(sessionId, {
        budget: {
          resetAt: at,
          usedOverride: null,
          exhaustedAt: 0,
          reminderSentAt: 0,
          warnSentAt: 0,
          updatedAt: at,
        },
      })
    },
    /** owner 手动设置已用（绝对 tokens）；null = 回到按账本计算。 */
    adjustBudget(sessionId, usedOverride, at = Date.now()) {
      const value = usedOverride === null || usedOverride === undefined
        ? null
        : Math.max(0, Math.trunc(Number(usedOverride) || 0))
      return update(sessionId, {
        budget: {
          usedOverride: value,
          exhaustedAt: 0,
          reminderSentAt: 0,
          warnSentAt: 0,
          updatedAt: at,
        },
      })
    },
    /** 桥写提醒/耗尽时间戳；只接受这四个字段，避免桥顺手改额度。 */
    markBudget(sessionId, patch = {}, at = Date.now()) {
      const next = { updatedAt: at }
      for (const key of ['exhaustedAt', 'reminderSentAt', 'warnSentAt']) {
        if (patch[key] !== undefined) next[key] = Math.max(0, Math.trunc(Number(patch[key]) || 0))
      }
      return update(sessionId, { budget: next })
    },
    resetRelationship(sessionId) {
      return update(sessionId, {
        relationship: { familiarity: RELATIONSHIP_DEFAULTS.familiarity, source: 'auto', manualOverride: false, updatedAt: Date.now() },
      })
    },
    /** owner 手动固定熟悉度；之后不再按消息自动计算。 */
    setRelationship(sessionId, familiarity) {
      return update(sessionId, {
        relationship: {
          familiarity,
          source: 'manual',
          manualOverride: true,
          updatedAt: Date.now(),
        },
      })
    },
    /** bridge 写消息统计；按绝对数值合并，不做自增，避免两边重复计数。 */
    setStats(sessionId, patch = {}) {
      return update(sessionId, { stats: patch })
    },
    /** 记录活跃时间；同一 session 5 分钟内不重复写盘。 */
    touch(sessionId, at = Date.now()) {
      const id = normalizeText(sessionId)
      if (!id) return false
      return withFileLock(path, () => {
        refresh()
        const key = resolveKey(id)
        if (!key) return false
        const current = state.contacts[key]
        const last = lastTouch.get(key) ?? 0
        if (at - last < TOUCH_INTERVAL) return false
        lastTouch.set(key, at)
        if (current.lastSeenAt && at - current.lastSeenAt < TOUCH_INTERVAL) return false
        write({ ...state.contacts, [key]: { ...current, lastSeenAt: at } })
        return true
      })
    },
    remove(sessionId) {
      const id = normalizeText(sessionId)
      return withFileLock(path, () => {
        refresh()
        const key = resolveKey(id)
        if (!key || !state.contacts[key]) return false
        const contacts = { ...state.contacts }
        delete contacts[key]
        write(contacts)
        return true
      })
    },
  }
}

export const CONTACT_GROUP_DEFAULTS = Object.freeze({
  profile: PROFILE_DEFAULTS,
  style: STYLE_DEFAULTS,
  relationship: RELATIONSHIP_DEFAULTS,
  stats: STATS_DEFAULTS,
  proactive: PROACTIVE_DEFAULTS,
  budget: BUDGET_DEFAULTS,
})

const DAY_MS_LEGACY = 86_400_000

/**
 * 熟悉度：确定性计算，不调模型，不做游戏化。
 * 30 天窗口消息量占 0.5（50 条饱和），最近互动新鲜度占 0.35（30 天线性衰减），底噪 0.15。上限 1。
 * 桥写 `windowDays=30` 后用 last30d；旧数据没有窗口标记时回退到总消息量。
 */
export function familiarityBreakdown(stats, now = Date.now()) {
  const messages = Math.max(0, Number(stats?.messages) || 0)
  const tracked = Number(stats?.windowDays) === 30
  const windowMessages = tracked ? Math.max(0, Number(stats?.last30d) || 0) : messages
  const frequency = Math.min(1, windowMessages / 50)
  const last = Number(stats?.lastMessageAt) || 0
  const days = last > 0 ? Math.max(0, (now - last) / DAY_MS_LEGACY) : 365
  const recency = Math.max(0, 1 - days / 30)
  const volume = 0.5 * frequency
  const fresh = 0.35 * recency
  return {
    value: Math.min(1, Math.max(0, 0.15 + volume + fresh)),
    base: 0.15,
    volume,
    recency: fresh,
    messages,
    windowMessages,
    windowDays: tracked ? 30 : 0,
    daysSinceLastMessage: days,
  }
}

export function deriveFamiliarity(stats, now = Date.now()) {
  return familiarityBreakdown(stats, now).value
}

/** 自动熟悉度不写盘；manualOverride=true 或关闭熟悉度时保留原值。 */
function decorate(entry, familiarityEnabled = true) {
  if (!entry || !familiarityEnabled || entry.relationship.manualOverride) return entry
  return {
    ...entry,
    relationship: {
      ...entry.relationship,
      familiarity: deriveFamiliarity(entry.stats),
      source: 'auto',
      updatedAt: Date.now(),
    },
  }
}

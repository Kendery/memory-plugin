/**
 * 主动会话的纯逻辑：评分、去重、门槛、内容护栏。
 *
 * 这里不读文件、不调模型、不发消息；输入是候选 + 当前上下文，输出是
 * 「能不能发 / 被什么挡住 / 下次何时」。桥和插件都只依赖这些纯函数，
 * 方便单测，也方便 UI 解释。
 */

import { tokenize } from './score.js'

export const PROACTIVE_MODES = Object.freeze(['off', 'observe', 'auto'])

export const PROACTIVE_DEFAULTS = Object.freeze({
  enabled: false,
  globalMaxPerDay: 5,
  minFamiliarity: 0.35,
  minScore: 0.35,
  userActiveMinutes: 10,
  maxChars: 60,
  replyWindowHours: 24,
  maxIgnored: 3,
})

const SOURCE_WEIGHT = Object.freeze({
  jiri: 1.0,
  commitment: 1.0,
  topic: 0.8,
  memory: 0.6,
  conversation: 0.7,
})

const SOURCE_TAU_DAYS = Object.freeze({
  jiri: 7,
  commitment: 30,
  topic: 14,
  memory: 30,
  conversation: 7,
})

const BANNED_DEFAULT = Object.freeze([
  '我想你',
  '你怎么不理我',
  '在吗',
  '自动发送',
  '机器人',
])

export function normalizeMode(value, fallback = 'off') {
  return PROACTIVE_MODES.includes(value) ? value : fallback
}

export function sourceKindOf(candidate) {
  const kind = String(candidate?.source?.kind ?? candidate?.kind ?? '').trim()
  return Object.hasOwn(SOURCE_WEIGHT, kind) ? kind : 'memory'
}

export function sourceAtOf(candidate) {
  const value = Number(candidate?.source?.at ?? candidate?.at ?? candidate?.createdAt)
  return Number.isFinite(value) && value > 0 ? value : 0
}

function round3(value) {
  return Math.round(value * 1000) / 1000
}

function clamp01(value) {
  const number = Number(value)
  if (!Number.isFinite(number)) return 0
  return Math.max(0, Math.min(1, number))
}

/** 本地时钟 HH:mm 是否在安静时段内；支持跨午夜，from == to 视为不静音。 */
export function inQuietHours(clock, from, to) {
  const value = String(clock ?? '').slice(0, 5)
  const start = String(from ?? '').slice(0, 5)
  const end = String(to ?? '').slice(0, 5)
  if (!/^\d{2}:\d{2}$/.test(value) || !/^\d{2}:\d{2}$/.test(start) || !/^\d{2}:\d{2}$/.test(end)) return false
  if (start === end) return false
  if (start < end) return value >= start && value < end
  return value >= start || value < end
}

export function textOverlap(left, right) {
  const a = new Set(tokenize(left ?? ''))
  const b = new Set(tokenize(right ?? ''))
  if (!a.size || !b.size) return 0
  let common = 0
  for (const token of a) if (b.has(token)) common += 1
  return common / Math.min(a.size, b.size)
}

/** 日期键：给 dedupeKey 用；按本地日期，避免跨时区重复。 */
export function dateKey(now = Date.now()) {
  const date = new Date(now)
  const year = date.getFullYear()
  const month = String(date.getMonth() + 1).padStart(2, '0')
  const day = String(date.getDate()).padStart(2, '0')
  return `${year}-${month}-${day}`
}

export function dedupeKeyOf(candidate, now = Date.now()) {
  const principal = String(candidate?.principal ?? '').trim()
  const source = candidate?.source ?? {}
  const id = String(source.id ?? candidate?.id ?? '').trim()
  return `${principal}:${sourceKindOf(candidate)}:${id}:${dateKey(now)}`
}

/**
 * 内容护栏：发送前的确定性检查，不依赖模型。
 * 返回 { ok, reason }；reason 会写进 blockedBy / 审计，不抄正文。
 */
export function contentGuard(text, config = {}) {
  const value = String(text ?? '').replace(/\s+/g, ' ').trim()
  const maxChars = Math.max(2, Number(config.maxChars) || PROACTIVE_DEFAULTS.maxChars)
  if (!value) return { ok: false, reason: 'empty' }
  if (value.length > maxChars) return { ok: false, reason: 'too-long' }
  const banned = Array.isArray(config.banned) && config.banned.length ? config.banned : BANNED_DEFAULT
  const lower = value.toLowerCase()
  for (const word of banned) {
    const needle = String(word ?? '').trim().toLowerCase()
    if (needle && lower.includes(needle)) return { ok: false, reason: 'banned' }
  }
  if (/(https?:\/\/|www\.|t\.cn\/|b23\.tv\/)/i.test(value)) return { ok: false, reason: 'link' }
  if (/(^|[^A-Za-z])AI([^A-Za-z]|$)/i.test(value)) return { ok: false, reason: 'banned' }
  if (/\b1[3-9]\d{9}\b/.test(value)) return { ok: false, reason: 'phone' }
  if (/\b[\w.+-]+@[\w-]+\.[\w.]+\b/.test(value)) return { ok: false, reason: 'email' }
  if ((value.match(/[?？]/g) ?? []).length > 1) return { ok: false, reason: 'too-many-questions' }
  if (/(你必须|为什么不回|我等了你|你欠我|你居然不回)/.test(value)) return { ok: false, reason: 'pressure' }
  return { ok: true, reason: '' }
}

/** 新鲜度：按来源类型取 τ，衰减到 0~1。 */
export function freshnessOf(candidate, now = Date.now()) {
  const at = sourceAtOf(candidate)
  if (!at) return 0.4
  const ageDays = Math.max(0, (now - at) / 86_400_000)
  const tau = SOURCE_TAU_DAYS[sourceKindOf(candidate)] ?? 30
  return clamp01(Math.pow(0.5, ageDays / tau))
}

/** 紧迫度：到期越近越高；过期也算高。 */
export function urgencyOf(candidate, now = Date.now()) {
  const raw = candidate?.dueAt ?? candidate?.source?.dueAt
  const dueAt = Number(raw)
  if (!Number.isFinite(dueAt) || dueAt <= 0) return 0
  const delta = dueAt - now
  if (delta <= 86_400_000) return 1
  if (delta <= 7 * 86_400_000) return 0.6
  return 0
}

/** 最近用过就降权：7 天内用过最重，30 天内轻一些。 */
export function repeatPenaltyOf(candidate, now = Date.now()) {
  const usedAt = Number(candidate?.usedAt)
  if (!Number.isFinite(usedAt) || usedAt <= 0) return 0
  const age = Math.max(0, now - usedAt)
  if (age < 7 * 86_400_000) return 1
  if (age < 30 * 86_400_000) return 0.4
  return 0
}

/**
 * score = 1.0 × 来源权重 + 0.6 × 新鲜度 + 0.5 × 紧迫度 − 0.8 × 重复惩罚
 * 结果 0~2.1 之间；低于 minScore 不发。
 */
export function scoreCandidate(candidate, now = Date.now()) {
  const source = SOURCE_WEIGHT[sourceKindOf(candidate)] ?? 0.6
  const score = source
    + 0.6 * freshnessOf(candidate, now)
    + 0.5 * urgencyOf(candidate, now)
    - 0.8 * repeatPenaltyOf(candidate, now)
  return round3(Math.max(0, score))
}

/** 同分排序：到期近 → 证据新 → 分数高。 */
export function sortCandidates(items, now = Date.now()) {
  return (Array.isArray(items) ? items : [])
    .map((item) => ({ item, score: Number.isFinite(Number(item?.score)) ? Number(item.score) : scoreCandidate(item, now) }))
    .sort((left, right) => {
      if (right.score !== left.score) return right.score - left.score
      const dueA = Number(left.item?.dueAt ?? left.item?.source?.dueAt) || Number.MAX_SAFE_INTEGER
      const dueB = Number(right.item?.dueAt ?? right.item?.source?.dueAt) || Number.MAX_SAFE_INTEGER
      if (dueA !== dueB) return dueA - dueB
      const atA = sourceAtOf(left.item)
      const atB = sourceAtOf(right.item)
      return atB - atA
    })
    .map((entry) => entry.item)
}

/** 近重复：同一 principal、正文重叠 ≥0.8；保留分数更高的。 */
export function dedupeCandidates(items, now = Date.now()) {
  const sorted = sortCandidates(items, now)
  const kept = []
  for (const candidate of sorted) {
    const duplicate = kept.find((existing) => (
      String(existing?.principal ?? '') === String(candidate?.principal ?? '')
      && (existing?.dedupeKey && candidate?.dedupeKey && existing.dedupeKey === candidate.dedupeKey
        || textOverlap(existing?.text, candidate?.text) >= 0.8)
    ))
    if (!duplicate) kept.push(candidate)
  }
  return kept
}

function nextGapAt(ctx) {
  const now = Number(ctx?.now) || Date.now()
  const gapMs = Math.max(0, Number(ctx?.minGapHours) || 0) * 3_600_000
  const points = []
  if (Number(ctx?.lastUserMessageAt) > 0) points.push(Number(ctx.lastUserMessageAt) + gapMs)
  if (Number(ctx?.lastProactiveAt) > 0) points.push(Number(ctx.lastProactiveAt) + gapMs)
  return points.length ? Math.max(now, ...points) : 0
}

/**
 * 主动会话的硬门槛。顺序即 blockedBy 优先级，和方案文档一致。
 *
 * @param {object|null} candidate
 * @param {object} ctx
 * @returns {{ ok: boolean, blockedBy: string, nextEligibleAt: number }}
 */
export function evaluateCandidate(candidate, ctx = {}, now = Date.now()) {
  const c = ctx ?? {}
  const blocked = (blockedBy, nextEligibleAt = 0) => ({ ok: false, blockedBy, nextEligibleAt })

  if (c.masterEnabled !== true) return blocked('master-off')
  if (c.channelRequired !== false && c.channelEnabled !== true) return blocked('channel-off')

  const mode = normalizeMode(c.mode, 'off')
  if (c.principalEnabled === false) return blocked('principal-off')
  if (mode === 'off') return blocked('mode-off')
  if (mode !== 'auto') return blocked('mode-off')
  if (c.principalKind === 'room') return blocked('room')
  if (c.enabled === false) return blocked('disabled')
  // 联系人 token 预算用完：先别再生成/发送，等 owner 重置或换周期。
  if (c.budgetExhausted === true) return blocked('budget')

  if (!candidate) return blocked('no-candidate')
  if (Number(candidate.expiresAt) > 0 && Number(candidate.expiresAt) <= now) return blocked('expired')
  const score = Number.isFinite(Number(candidate.score)) ? Number(candidate.score) : scoreCandidate(candidate, now)
  if (score < (Number(c.minScore) || PROACTIVE_DEFAULTS.minScore)) return blocked('low-score')

  const content = contentGuard(candidate.text, c.content)
  if (!content.ok) return blocked('content')

  if (inQuietHours(c.clock, c.quietFrom, c.quietTo)) return blocked('quiet')
  if (Number(c.lastUserMessageAt) > 0
    && now - Number(c.lastUserMessageAt) < (Number(c.userActiveMinutes) || PROACTIVE_DEFAULTS.userActiveMinutes) * 60_000) {
    return blocked('user-active')
  }

  const gapAt = nextGapAt({ ...c, now })
  if (gapAt > now) return blocked('gap', gapAt)

  const maxPerDay = Math.max(1, Number(c.maxPerDay) || 1)
  if (Number(c.sentToday) >= maxPerDay) return blocked('daily')
  const globalMax = Math.max(1, Number(c.globalMaxPerDay) || PROACTIVE_DEFAULTS.globalMaxPerDay)
  if (Number(c.globalSent) >= globalMax) return blocked('global')

  if (c.answerLocked === true) return blocked('busy')
  if (c.bridgeHealthy === false) return blocked('bridge-unhealthy')

  if (c.principalKind === 'contact') {
    const familiarity = Number(c.familiarity)
    const min = Number.isFinite(Number(c.minFamiliarity)) ? Number(c.minFamiliarity) : PROACTIVE_DEFAULTS.minFamiliarity
    if (Number.isFinite(familiarity) && familiarity < min) return blocked('familiarity')
  }
  if (c.moodSuppressed === true) return blocked('mood-cooldown', now + 24 * 3_600_000)

  return { ok: true, blockedBy: '', nextEligibleAt: 0 }
}

/** 给 UI 的一句话：当前阻塞 / 下次可发。 */
export function describeBlock(blockedBy, nextEligibleAt = 0) {
  const labels = {
    'master-off': '主动会话总开关关着',
    'channel-off': '渠道未开',
    'principal-off': '这个主体没开主动',
    'mode-off': '只建议模式，不自动发',
    room: '群聊不能主动',
    disabled: '联系人已停用',
    budget: '这个联系人的 token 额度用完了',
    'no-candidate': '暂时没有可发的候选',
    expired: '候选已过期',
    'low-score': '候选分数不够',
    content: '内容检查未通过',
    quiet: '安静时段',
    'user-active': '对方最近在聊',
    gap: '还没到最小间隔',
    daily: '今日该主体已达上限',
    global: '今日全局已达上限',
    busy: '正在回复，稍后',
    'bridge-unhealthy': '微信桥不健康',
    familiarity: '熟悉度还不够',
    'mood-cooldown': '刚有不愉快，暂缓',
  }
  const label = labels[String(blockedBy ?? '')] ?? String(blockedBy ?? '')
  if (!nextEligibleAt) return label
  const date = new Date(Number(nextEligibleAt))
  return `${label}（最早 ${String(date.getHours()).padStart(2, '0')}:${String(date.getMinutes()).padStart(2, '0')}）`
}

/**
 * 检索分级 v2：把检索证据拆开，算一个可解释的置信度。
 *
 * v1 只看「聚合分 + 日期 + 来源」，问题是把 2–4 分的聚合分当 0–1 用、
 * 旧口径和新口径同权、auto 一刀切。v2 不再猜聚合分，而是逐项读特征：
 *
 *   queryFit   摘要/正文/字符覆盖 + 精确子串
 *   evidence   来源权重 × 时效（按 kind / tag 的 half-life 衰减）
 *   scopeFit   当前会话 / 当前工作区 / 全局
 *   penalties  已被取代、正文重复、可能冲突
 *
 * 公开等级仍然只有三个：可引用 / 需谨慎 / 仅联想。置信度、flags 和理由
 * 是给模型与用户看的证据，不是事实保证；正文仍要 memory_read。
 *
 * 另外做三组纯规则的「取代」判断（不需要语义模型）：
 *   - handoff：同一项目的最新交接优先，旧交接标 superseded；
 *   - duplicate：正文归一化后相同的，只留最新一条正常评级；
 *   - possible-superseded / possible-conflict：同主题且新旧/口径不同，
 *     只降级并提示核对，不选边、不改写记忆。
 */

import { isExpired, normalizeWorkspacePath } from './store/entry.js'
import { tokenize } from './score.js'
import { evidenceTimeOf } from './freshness.js'

const DAY = 86_400_000

export const GRADE_LABELS = Object.freeze({
  cite: '可引用',
  cautious: '需谨慎',
  associate: '仅联想',
})

/** 从差到好，方便「降一级 / 封顶」。 */
export const GRADE_ORDER = Object.freeze(['associate', 'cautious', 'cite'])

export const SOURCE_WEIGHTS = Object.freeze({
  chat: 1,
  manual: 1,
  import: 0.8,
  auto: 0.6,
  // 每日记录是从对话派生的日志：可信度介于自动提炼和导入之间，
  // 但它不是“待确认的事实”，不参与 auto 的观察期/配额。
  diary: 0.9,
})

const SOURCE_LABELS = Object.freeze({
  chat: '用户明确写入',
  manual: '页面手写',
  import: '导入来源',
  auto: '自动提炼，未人工确认',
  diary: '每日记录（对话派生）',
})

/** 不同内容的保质期不同；tag 取更短的那个。 */
export const KIND_HALF_LIFE = Object.freeze({
  procedural: 365,
  semantic: 180,
  episodic: 60,
})

export const TAG_HALF_LIFE = Object.freeze({
  handoff: 14,
  '交接': 14,
  state: 7,
  status: 7,
  '状态': 7,
  '现状': 7,
  snapshot: 0,
  '快照': 0,
})

/** 压缩快照是归档用途，来源权重直接压到最低。 */
export const SNAPSHOT_WEIGHT = 0.2

/**
 * 查询意图影响「时效项」在 evidence 里的权重：
 *   - 问现在：更看重新鲜度（权重 0.45×1.25，旧条目降得更快）；
 *   - 问以前：时效权重降低（0.45×0.75，旧条目更容易留在「需谨慎」）。
 * 注意这里调的是权重，不是把 freshness 本身放大/缩小。
 */
export const FRESHNESS_WEIGHT = Object.freeze({
  current: 0.45 * 1.25,
  neutral: 0.45,
  historical: 0.45 * 0.75,
})

export const SCOPE_WEIGHTS = Object.freeze({
  session: 1,
  workspace: 0.92,
  global: 0.78,
  other: 0.65,
})

export const QUERY_FIT_WEIGHTS = Object.freeze({
  summary: 0.6,
  body: 0.3,
  char: 0.1,
})

export const EXACT_BONUS = 0.15

export const CONFIDENCE_WEIGHTS = Object.freeze({
  queryFit: 0.45,
  evidence: 0.35,
  scope: 0.2,
})

export const PENALTIES = Object.freeze({
  superseded: 0.35,
  duplicate: 0.25,
  conflict: 0.2,
})

/** 严格度只调阈值，不改公式；v0.8.0-dev.2 再接设置页。 */
export const STRICTNESS = Object.freeze({
  loose: {
    cite: 0.68,
    cautious: 0.38,
    minQueryFit: 0.5,
    minFreshness: 0.18,
    weakQueryFit: 0.2,
  },
  standard: {
    cite: 0.75,
    cautious: 0.45,
    minQueryFit: 0.55,
    minFreshness: 0.25,
    weakQueryFit: 0.25,
  },
  strict: {
    cite: 0.82,
    cautious: 0.52,
    minQueryFit: 0.62,
    minFreshness: 0.35,
    weakQueryFit: 0.3,
  },
})

const CURRENT_WORDS = Object.freeze([
  '现在', '目前', '当前', '最新', '最近', '今天', '这周', '本周',
  '这个月', '本月', '如今', '当下', '现行',
])

const HISTORICAL_WORDS = Object.freeze([
  '以前', '当时', '历史', '过去', '旧', '原来', '曾经', '之前',
  '先前', '早先', '当年', '原先',
])

const NEGATION_WORDS = Object.freeze(['不', '没', '没有', '未', '无', '禁止', '不要', '不能', '并非'])

function clamp(value, min = 0, max = 1) {
  const number = Number(value)
  if (!Number.isFinite(number)) return min
  return Math.min(max, Math.max(min, number))
}

function fixed(value) {
  const number = Number(value)
  return Number.isFinite(number) ? number : 0
}

function round(value, digits = 3) {
  return Number(fixed(value).toFixed(digits))
}

function tagsOf(item) {
  const raw = item?.tags
  if (Array.isArray(raw)) return raw.map((tag) => String(tag).toLowerCase()).filter(Boolean)
  return String(raw ?? '').split(/[,，、\s]+/).map((tag) => tag.trim().toLowerCase()).filter(Boolean)
}

function hasTag(item, tag) {
  return tagsOf(item).includes(tag)
}

/** 中英文两种交接标签都认，兼容手写和 memory_handoff 自动补的标签。 */
function isHandoff(item) {
  return hasTag(item, 'handoff') || hasTag(item, '交接')
}

function isSnapshot(item) {
  return hasTag(item, 'snapshot') || hasTag(item, '快照')
}

function tagsIntersect(a, b) {
  const left = new Set(tagsOf(a))
  const right = new Set(tagsOf(b))
  for (const tag of left) {
    if (right.has(tag)) return true
  }
  return false
}

function timeOf(item) {
  const updated = Number(item?.updatedAt) || 0
  const created = Number(item?.createdAt) || 0
  return updated || created || null
}

/** 距 updatedAt（缺失时退回 createdAt）的年龄；缺少时间返回 null。 */
function ageOf(item, now) {
  const ts = timeOf(item)
  if (!ts) return null
  const days = Math.max(0, (now - ts) / DAY)
  return { days, whole: Math.floor(days) }
}

function hasSummaryHit(matchedBy) {
  if (!Array.isArray(matchedBy)) return false
  return matchedBy.some((entry) => {
    const value = String(entry)
    return value.startsWith('摘要:') || value.startsWith('摘要：')
  })
}

function hasBodyHit(matchedBy) {
  if (!Array.isArray(matchedBy)) return false
  return matchedBy.some((entry) => {
    const value = String(entry)
    return value.startsWith('正文:') || value.startsWith('正文：')
  })
}

/** v0.7.2 的旧调用只传 score/matchedBy 时，补一份保守特征，别让分级崩。 */
function fallbackFeatures(item, matchedBy, age) {
  const summaryHit = hasSummaryHit(matchedBy)
  const bodyHit = hasBodyHit(matchedBy)
  return {
    queryTokens: 0,
    summaryCoverage: summaryHit ? 1 : 0,
    bodyCoverage: bodyHit ? 1 : 0,
    charCoverage: 0,
    exact: false,
    pinned: item?.pinned === true,
    tagExact: false,
    aliasHit: false,
    ageDays: age ? age.whole : 0,
  }
}

function featuresOf(row, age) {
  const given = row?.features
  if (given && typeof given === 'object') {
    return {
      queryTokens: Math.max(0, Math.floor(fixed(given.queryTokens))),
      summaryCoverage: clamp(given.summaryCoverage),
      bodyCoverage: clamp(given.bodyCoverage),
      charCoverage: clamp(given.charCoverage),
      exact: given.exact === true,
      pinned: given.pinned === true || row?.item?.pinned === true,
      tagExact: given.tagExact === true,
      aliasHit: given.aliasHit === true,
      ageDays: Number.isFinite(Number(given.ageDays)) ? Math.max(0, Math.floor(Number(given.ageDays))) : (age ? age.whole : 0),
    }
  }
  return fallbackFeatures(row?.item, row?.matchedBy, age)
}

/** 查询意图：current / historical / neutral；同时出现两类词时按中性处理。 */
export function detectIntent(query) {
  const text = String(query ?? '').toLowerCase()
  if (!text.trim()) return 'neutral'
  const current = CURRENT_WORDS.some((word) => text.includes(word))
  const historical = HISTORICAL_WORDS.some((word) => text.includes(word))
  if (current && !historical) return 'current'
  if (historical && !current) return 'historical'
  return 'neutral'
}

export function sourceWeightOf(item) {
  // 人工确认过的自动提炼按已确认处理；未确认的 auto 才保持低权重。
  const reviewed = Boolean(item?.reviewedAt)
  const base = isSnapshot(item)
    ? SNAPSHOT_WEIGHT
    : (reviewed && item?.source === 'auto' ? SOURCE_WEIGHTS.manual : (SOURCE_WEIGHTS[item?.source] ?? 1))
  // 有原文摘录的条目略高于只有摘要的条目；封顶 1.1，避免证据链压过内容本身。
  const bonus = item?.evidence?.quote ? 1.06 : 1
  return Math.min(1.1, base * bonus)
}

/** half-life（天）：kind 决定基础值，tag 取更短的值；snapshot 为 0（按失效处理）。 */
export function halfLifeOf(item, { handoffHalfLifeDays = TAG_HALF_LIFE.handoff } = {}) {
  // 每日记忆是“那一天”的长期记录：按 episodic 的 60 天会很快被埋掉，
  // 这里单独给 10 年半衰期，检索/注入只做轻微的新旧排序。
  if (item?.source === 'diary') return 3650
  let halfLife = KIND_HALF_LIFE[item?.kind] ?? KIND_HALF_LIFE.semantic
  const customHandoff = Number(handoffHalfLifeDays)
  const handoffHalfLife = Number.isFinite(customHandoff) && customHandoff > 0
    ? customHandoff
    : TAG_HALF_LIFE.handoff
  for (const tag of tagsOf(item)) {
    const tagHalfLife = tag === 'handoff' || tag === '交接'
      ? handoffHalfLife
      : TAG_HALF_LIFE[tag]
    if (tagHalfLife !== undefined && tagHalfLife < halfLife) halfLife = tagHalfLife
  }
  return halfLife
}

export function freshnessOf(item, ageDays, options = {}) {
  const halfLife = halfLifeOf(item, options)
  if (!(halfLife > 0)) return 0
  return clamp(Math.exp(-Math.max(0, Number(ageDays) || 0) / halfLife))
}

export function scopeWeightOf(item, context = {}) {
  const sessionId = String(context?.sessionId ?? '')
  const sessionIds = new Set([
    ...(Array.isArray(context?.sessionIds) ? context.sessionIds : []),
    ...(sessionId ? [sessionId] : []),
  ])
  const workspace = String(context?.workspace ?? '')
  const scope = item?.scope ?? 'global'
  if (scope === 'session') {
    const sameSubject = Boolean(context?.principal) && item?.namespace === context.principal
    return (item?.sessionId && sessionIds.has(item.sessionId)) || sameSubject
      ? SCOPE_WEIGHTS.session
      : SCOPE_WEIGHTS.other
  }
  if (scope === 'workspace') {
    return workspace && normalizeWorkspacePath(item?.workspace) === normalizeWorkspacePath(workspace) ? SCOPE_WEIGHTS.workspace : SCOPE_WEIGHTS.other
  }
  return SCOPE_WEIGHTS.global
}

export function queryFitOf(features) {
  const summary = clamp(features?.summaryCoverage)
  const body = clamp(features?.bodyCoverage)
  const chars = clamp(features?.charCoverage)
  // 标签是人工给的强信号：查询词与某个标签完全相同，补一小段分。
  const tagBonus = features?.tagExact === true ? 0.3 : 0
  // 同义词/别名命中（记忆插件 ↔ dsh-memory）也补一点，解决词面检索的同义缺口。
  const aliasBonus = features?.aliasHit === true ? 0.25 : 0
  const fit = QUERY_FIT_WEIGHTS.summary * summary
    + QUERY_FIT_WEIGHTS.body * body
    + QUERY_FIT_WEIGHTS.char * chars
    + (features?.exact === true ? EXACT_BONUS : 0)
    + tagBonus
    + aliasBonus
  return clamp(fit)
}

/** evidence = 来源权重 ×（基础 + 时效权重 × freshness）。 */
export function evidenceOf(item, freshness, intent = 'neutral') {
  const weight = FRESHNESS_WEIGHT[intent] ?? FRESHNESS_WEIGHT.neutral
  return clamp(sourceWeightOf(item) * ((1 - weight) + weight * clamp(freshness)))
}

/** 摘要词元重合：用重合系数（common / min），短摘要也能比。 */
export function summarySimilarity(a, b) {
  const left = cachedTokenSet(a, 'summary')
  const right = cachedTokenSet(b, 'summary')
  if (!left.size || !right.size) return { common: 0, score: 0 }
  let common = 0
  for (const token of left) {
    if (right.has(token)) common += 1
  }
  return { common, score: common / Math.min(left.size, right.size) }
}

/** 从正文里抓项目路径，用来判断两条交接是不是同一个项目。 */
function projectKeyOf(item) {
  const text = `${item?.text ?? ''} ${item?.summary ?? ''}`
  const match = text.match(/[A-Za-z]:[\\/][^\s，。；、：）)\]>"'<>（(【\[]+/)
  if (match) return match[0].toLowerCase().replace(/[\\/]+$/, '')
  // 脱敏/相对路径的交接没有盘符，退一步取项目名当分组键：
  // “最新交接：dsh-memory v0.8.0” 与 “项目：dsh-memory，源码 …” 应算同一项目。
  const named = text.match(/(?:最新)?交接[：:]\s*([A-Za-z][A-Za-z0-9._-]{1,39})\s+v?\d/i)
  if (named) return `name:${named[1].toLowerCase()}`
  const project = text.match(/项目[：:]\s*([A-Za-z][A-Za-z0-9._-]{2,39})/i)
  if (project) return `name:${project[1].toLowerCase()}`
  const versioned = text.match(/\b([A-Za-z][A-Za-z0-9._-]{2,39})\s+v?\d+\.\d+/i)
  if (versioned && !['desktop', 'profile', 'node', 'npm', 'pnpm', 'dsh'].includes(versioned[1].toLowerCase())) {
    return `name:${versioned[1].toLowerCase()}`
  }
  return ''
}

/** 从「交接：<项目名> v1.2」或「交接：v1.2 <项目名>」里取中文项目名。 */
function chineseProjectNameOf(item) {
  const text = `${item?.summary ?? ''} ${item?.text ?? ''}`
  const before = text.match(/交接[：:]\s*([\u4e00-\u9fa5]{2,16})\s+v?\d/)
  if (before) return before[1]
  const after = text.match(/交接[：:]\s*v?\d[\d.]*(?:-[A-Za-z0-9.]+)?\s*([\u4e00-\u9fa5]{2,20})/)
  return after ? after[1] : ''
}

function sameHandoffTopic(a, b) {
  const left = projectKeyOf(a)
  const right = projectKeyOf(b)
  if (left && right) return left === right
  // 路径都缺失时，先看中文项目名是否互相包含，再看摘要相似度。
  const leftName = chineseProjectNameOf(a)
  const rightName = chineseProjectNameOf(b)
  if (leftName && rightName) {
    const shorter = leftName.length <= rightName.length ? leftName : rightName
    const longer = leftName.length <= rightName.length ? rightName : leftName
    if (shorter.length >= 3 && longer.includes(shorter)) return true
  }
  const similarity = summarySimilarity(a, b)
  return similarity.common >= 2 && similarity.score >= 0.5
}

function newerFirst(a, b) {
  return (Number(b?.createdAt) || 0) - (Number(a?.createdAt) || 0)
    || (Number(b?.updatedAt) || 0) - (Number(a?.updatedAt) || 0)
    || String(b?.id ?? '').localeCompare(String(a?.id ?? ''))
}

/** 严格按 createdAt（缺失时 updatedAt）判断 a 是否比 b 新。 */
function isNewer(a, b) {
  return newerFirst(a, b) < 0
}

/** 重复正文的「最新」按 updatedAt 算：编辑过的那条才是当前口径。 */
function updatedFirst(a, b) {
  return (Number(b?.updatedAt) || 0) - (Number(a?.updatedAt) || 0)
    || newerFirst(a, b)
}

/**
 * 同项目、同 tag=handoff 的交接只保留最新一条正常评级。
 * 按项目路径分组，避免「另一个项目的交接」被这个项目的交接误伤。
 */
function handoffReplacements(items) {
  const handoffs = items.filter(isHandoff).slice().sort(newerFirst)
  const byOlder = new Map()
  for (const older of handoffs) {
    const newer = handoffs.find((candidate) => candidate !== older
      && isNewer(candidate, older)
      && sameHandoffTopic(candidate, older))
    if (newer) byOlder.set(older.id, newer.id)
  }
  return byOlder
}

function normalizeBody(text) {
  return String(text ?? '').replace(/\s+/g, ' ').trim().toLowerCase()
}

/** 词元集合按条目对象缓存：一次检索里近重复要两两比较，重复分词是主要开销。 */
const tokenSetCache = new WeakMap()

function cachedTokenSet(item, field) {
  if (!item || typeof item !== 'object') return new Set(tokenize(item?.[field] ?? ''))
  let byField = tokenSetCache.get(item)
  if (!byField) {
    byField = new Map()
    tokenSetCache.set(item, byField)
  }
  if (!byField.has(field)) byField.set(field, new Set(tokenize(item[field] ?? '')))
  return byField.get(field)
}

function textSimilarity(a, b) {
  const left = cachedTokenSet(a, 'text')
  const right = cachedTokenSet(b, 'text')
  if (left.size < 5 || right.size < 5) return 0
  let common = 0
  for (const token of left) {
    if (right.has(token)) common += 1
  }
  return common / Math.min(left.size, right.size)
}

/** 正文完全相同的，最新一条正常；更早的标 duplicate。 */
function duplicateReplacements(items) {
  const groups = new Map()
  for (const item of items) {
    const key = normalizeBody(item?.text)
    if (!key) continue
    const group = groups.get(key) ?? []
    group.push(item)
    groups.set(key, group)
  }
  const byOlder = new Map()
  for (const group of groups.values()) {
    if (group.length < 2) continue
    group.sort(updatedFirst)
    const latest = group[0]
    for (const older of group.slice(1)) {
      if (older.id && latest.id) byOlder.set(older.id, latest.id)
    }
  }

  // 近重复：正文不完全相同但摘要和正文都高度相似；只对小库做 O(n²)，避免大库卡检索。
  // 同一批条目（id + updatedAt + 长度未变）的结果按签名缓存，连续搜索不再重复两两比较。
  const list = items.filter((item) => item?.id && normalizeBody(item.text))
  if (list.length > 500) return byOlder
  const signature = list.map((item) => `${item.id}:${Number(item.updatedAt) || 0}:${String(item.text).length}`).join('|')
  if (duplicateCache.signature === signature) return duplicateCache.byOlder
  for (let i = 0; i < list.length; i += 1) {
    for (let j = i + 1; j < list.length; j += 1) {
      const left = list[i]
      const right = list[j]
      if (left.kind !== right.kind) continue
      if (byOlder.has(left.id) || byOlder.has(right.id)) continue
      if (normalizeBody(left.text) === normalizeBody(right.text)) continue
      const summary = summarySimilarity(left, right)
      if (summary.common < 2 || summary.score < 0.7) continue
      if (textSimilarity(left, right) < 0.9) continue
      const newer = updatedFirst(left, right) <= 0 ? left : right
      const older = newer === left ? right : left
      byOlder.set(older.id, newer.id)
    }
  }
  duplicateCache = { signature, byOlder }
  return byOlder
}

let duplicateCache = { signature: '', byOlder: new Map() }

function setEqual(a, b) {
  if (a.size !== b.size) return false
  for (const value of a) {
    if (!b.has(value)) return false
  }
  return true
}

const VERSION_RE = /\bv?\d+(?:\.\d+){1,}(?:-[a-z0-9.]+)*/gi
const DATE_RE = /\d{4}[-/]\d{1,2}[-/]\d{1,2}/g

function versionsIn(text) {
  const source = String(text ?? '')
  return new Set([...source.matchAll(VERSION_RE)].map((match) => match[0].toLowerCase()))
}

function versionMatches(queryVersion, itemVersion) {
  if (queryVersion === itemVersion) return true
  // v0.5 应匹配 v0.5.0-dev.1；v0.7.2 应匹配 v0.7.2-dev.2；不同小版本仍算不符。
  return itemVersion.startsWith(`${queryVersion}.`)
    || itemVersion.startsWith(`${queryVersion}-`)
    || queryVersion.startsWith(`${itemVersion}.`)
    || queryVersion.startsWith(`${itemVersion}-`)
}

function hasVersionConflict(queryVersions, item) {
  if (!queryVersions.size) return false
  const itemVersions = versionsIn(`${item?.summary ?? ''} ${String(item?.text ?? '').slice(0, 300)}`)
  if (!itemVersions.size) return false
  for (const queryVersion of queryVersions) {
    for (const itemVersion of itemVersions) {
      if (versionMatches(queryVersion, itemVersion)) return false
    }
  }
  return true
}

/** 摘要/正文前 300 字里的关键事实：版本、日期、计数、否定口径。只用于「可能冲突」提示。 */
function keyFacts(item) {
  const summary = String(item?.summary ?? '')
  const body = String(item?.text ?? '').slice(0, 300)
  const source = `${summary} ${body}`
  const versions = versionsIn(source)
  const dates = new Set([...source.matchAll(DATE_RE)].map((match) => match[0]))
  const rest = summary
    .replace(VERSION_RE, ' ')
    .replace(DATE_RE, ' ')
  const numbers = new Set([...rest.matchAll(/\d{2,}/g)].map((match) => match[0]))
  const negative = NEGATION_WORDS.some((word) => summary.includes(word) || body.includes(word))
  return { versions, dates, numbers, negative }
}

function factsDiffer(a, b) {
  const left = keyFacts(a)
  const right = keyFacts(b)
  const differences = []
  if (left.versions.size && right.versions.size && !setEqual(left.versions, right.versions)) differences.push('版本')
  if (left.dates.size && right.dates.size && !setEqual(left.dates, right.dates)) differences.push('日期')
  if (left.numbers.size && right.numbers.size && !setEqual(left.numbers, right.numbers)) differences.push('数字')
  if (left.negative !== right.negative) differences.push('否定口径')
  return differences
}

function capGrade(grade, cap) {
  const current = GRADE_ORDER.indexOf(grade)
  const ceiling = GRADE_ORDER.indexOf(cap)
  if (current < 0) return cap
  return GRADE_ORDER[Math.min(current, ceiling)]
}

function downgrade(grade) {
  const index = GRADE_ORDER.indexOf(grade)
  return index <= 0 ? GRADE_ORDER[0] : GRADE_ORDER[index - 1]
}

function sourceReason(item) {
  if (isSnapshot(item)) return '压缩快照，仅归档'
  if (item?.reviewedAt) return item?.source === 'auto' ? '人工确认的自动提炼' : '已人工确认'
  return SOURCE_LABELS[item?.source] ?? ''
}

function scopeReason(item, context) {
  const scope = item?.scope ?? 'global'
  if (scope === 'session') {
    const ids = new Set([
      ...(Array.isArray(context?.sessionIds) ? context.sessionIds : []),
      ...(context?.sessionId ? [context.sessionId] : []),
    ])
    if (context?.sessionId && item?.sessionId === context.sessionId) return '同会话'
    if ((item?.sessionId && ids.has(item.sessionId))
      || (context?.principal && item?.namespace === context.principal)) return '同主体'
    return '跨会话范围'
  }
  if (scope === 'workspace') {
    return context?.workspace && normalizeWorkspacePath(item?.workspace) === normalizeWorkspacePath(context.workspace) ? '同工作区' : '跨工作区范围'
  }
  return ''
}

function findPossibleSuperseded(item, pool, age, now) {
  if (!age) return null
  const itemTime = timeOf(item)
  if (!itemTime) return null
  for (const other of pool) {
    if (!other || other.id === item.id) continue
    if (other.kind !== item.kind) continue
    if (!tagsIntersect(item, other)) continue
    if (isExpired(other, now) || isSnapshot(other)) continue
    const otherTime = timeOf(other)
    if (!(otherTime > itemTime)) continue
    const similarity = summarySimilarity(item, other)
    if (similarity.common < 2 || similarity.score < 0.6) continue
    // 旧条目超过 30 天：按「主题相近」降级。
    if (age.days > 30) return other
    // 30 天内：只有关键事实（版本/日期/计数/否定）变了才当状态更新，避免把同主题补充记忆误伤。
    if (factsDiffer(item, other).length) return other
  }
  return null
}

/**
 * M-01：读取写入时留下的同键软指针。目标必须还在、仍然有效、确实更新、
 * 且事实键仍一致；任何一项不成立就当没有，不能靠陈旧指针误导分级。
 */
function storedPossibleSuperseded(item, byId, now) {
  const targetId = String(item?.possibleSupersededBy ?? '')
  if (!targetId) return null
  const target = byId.get(targetId)
  if (!target || target.id === item.id) return null
  if (target.kind !== item.kind) return null
  if (isExpired(target, now) || isSnapshot(target)) return null
  if (target.feedback?.kind === 'wrong' || target.feedback?.kind === 'stale') return null
  // 同键软指针沿用 M-01 口径；跨事实键的指针（人工复核/审计写入）要求两条同为
  // 非交接非快照知识、目标按「说出时间」确实更新、且摘要主题仍相关，防陈旧指针误伤。
  const sameKey = Boolean(item.factKey) && target.factKey === item.factKey
  if (!sameKey) {
    if (isHandoff(item) || isHandoff(target) || isSnapshot(item) || isSnapshot(target)) return null
    if (item.kind !== 'semantic' && item.kind !== 'procedural') return null
    if (!(evidenceTimeOf(target) >= evidenceTimeOf(item))) return null
    const similarity = summarySimilarity(item, target)
    if (!(similarity.common >= 2 && similarity.score >= 0.35)) return null
  }
  const itemTime = timeOf(item)
  const targetTime = timeOf(target)
  // 同一毫秒内的连续写入是正常的：指针本身就是「后写」的证据，不要求严格晚于。
  if (!itemTime || !targetTime || targetTime < itemTime) return null
  return target
}

/**
 * 批量分级：取代/冲突需要看到同一批结果和整个可见池，所以不能只给单条。
 *
 * @param {object} input
 * @param {Array<{item: object, score?: number, matchedBy?: string[], features?: object}>} input.rows
 * @param {string} [input.query]
 * @param {object[]} [input.pool] 可见记忆全集（用于交接/重复/取代判断）
 * @param {{sessionId?: string, workspace?: string}} [input.context]
 * @param {number} [input.now]
 * @param {'loose'|'standard'|'strict'} [input.strictness]
 * @param {number} [input.handoffHalfLifeDays]
 */
export function gradeHits({
  rows = [],
  query = '',
  pool = [],
  context = {},
  now = Date.now(),
  strictness = 'standard',
  handoffHalfLifeDays = TAG_HALF_LIFE.handoff,
} = {}) {
  const thresholds = STRICTNESS[strictness] ?? STRICTNESS.standard
  const intent = detectIntent(query)
  const queryVersions = versionsIn(query)
  const items = Array.isArray(pool) && pool.length ? pool : rows.map((row) => row?.item).filter(Boolean)
  const handoffBy = handoffReplacements(items)
  const duplicateBy = duplicateReplacements(items)
  const byId = new Map(items.map((item) => [item?.id, item]).filter(([id]) => id))

  const prepared = rows.map((row) => {
    const item = row?.item
    const age = ageOf(item, now)
    const features = featuresOf(row, age)
    const expired = isExpired(item, now) || isSnapshot(item)
    const queryFit = round(queryFitOf(features), 4)
    const versionMismatch = hasVersionConflict(queryVersions, item)
    const halfLife = halfLifeOf(item, { handoffHalfLifeDays })
    const freshness = expired || !age ? 0 : freshnessOf(item, age.days, { handoffHalfLifeDays })
    const evidence = evidenceOf(item, freshness, intent)
    const scopeWeight = scopeWeightOf(item, context)
    const baseConfidence = clamp(
      CONFIDENCE_WEIGHTS.queryFit * queryFit
      + CONFIDENCE_WEIGHTS.evidence * evidence
      + CONFIDENCE_WEIGHTS.scope * scopeWeight,
    )
    return {
      item,
      features,
      age,
      expired,
      queryFit,
      versionMismatch,
      halfLife,
      freshness,
      evidence,
      scopeWeight,
      baseConfidence,
    }
  })

  // 冲突只在「两条都强匹配、同 kind、同主题、更新时间差 ≥1 天、关键事实不同」时报。
  const conflicts = new Map()
  const conflictCandidates = prepared
    .map((entry, index) => ({ entry, index }))
    .filter(({ entry }) => entry.queryFit >= thresholds.minQueryFit
      && !entry.expired
      && !entry.versionMismatch
      && !handoffBy.has(entry.item?.id))
  for (let i = 0; i < conflictCandidates.length; i += 1) {
    for (let j = i + 1; j < conflictCandidates.length; j += 1) {
      const left = conflictCandidates[i].entry
      const right = conflictCandidates[j].entry
      if (!left.item || !right.item || left.item.id === right.item.id) continue
      if (left.item.kind !== right.item.kind) continue
      if (!tagsIntersect(left.item, right.item)) continue
      const leftTime = timeOf(left.item)
      const rightTime = timeOf(right.item)
      if (!leftTime || !rightTime || Math.abs(leftTime - rightTime) < DAY) continue
      const differences = factsDiffer(left.item, right.item)
      if (!differences.length) continue
      const leftOther = conflicts.get(left.item.id)
      if (!leftOther) conflicts.set(left.item.id, { id: right.item.id, differences })
      const rightOther = conflicts.get(right.item.id)
      if (!rightOther) conflicts.set(right.item.id, { id: left.item.id, differences })
    }
  }

  return prepared.map((entry) => {
    const {
      item, features, age, expired, queryFit, versionMismatch, halfLife, freshness, evidence, scopeWeight, baseConfidence,
    } = entry
    const flags = []
    const reasons = []

    const supersededBy = item?.id ? handoffBy.get(item.id) : null
    const duplicateOf = item?.id ? duplicateBy.get(item.id) : null
    const conflict = item?.id ? conflicts.get(item.id) : null
    const userRejected = item?.feedback?.kind === 'wrong'
    const userStale = item?.feedback?.kind === 'stale'
    const userConfirmed = item?.feedback?.kind === 'confirm'
    const possibleStored = supersededBy || duplicateOf || expired
      ? null
      : storedPossibleSuperseded(item, byId, now)
    const possibleSuperseded = supersededBy || duplicateOf || expired
      ? null
      : (possibleStored ?? findPossibleSuperseded(item, items, age, now))

    const summaryHit = features.summaryCoverage > 0
    const bodyHit = !summaryHit && features.bodyCoverage > 0
    if (summaryHit) flags.push('summary-hit')
    else if (bodyHit) flags.push('body-hit')
    if (features.exact) flags.push('exact')
    if (features.aliasHit) flags.push('alias-hit')
    if (features.pinned) flags.push('pinned')
    if (age && age.whole <= 7) flags.push('recent')
    if (isSnapshot(item)) flags.push('snapshot')
    if (item?.source === 'auto') flags.push('auto')
    else if (item?.source === 'import') flags.push('imported')
    if (item?.reviewedAt) flags.push('reviewed')
    if (item?.evidence?.quote) flags.push('has-evidence')
    if ((item?.scope ?? 'global') === 'session') flags.push('session-scope')
    else if ((item?.scope ?? 'global') === 'workspace') flags.push('workspace-scope')
    else flags.push('global-scope')
    if (expired) flags.push('expired')
    if (supersededBy) flags.push('superseded')
    if (duplicateOf) flags.push('duplicate')
    if (possibleSuperseded) flags.push('possible-superseded')
    if (conflict) flags.push('possible-conflict')
    if (versionMismatch) flags.push('version-mismatch')
    if (userRejected) flags.push('user-rejected')
    if (userStale) flags.push('user-marked-stale')
    if (userConfirmed) flags.push('user-confirmed')

    const weak = queryFit < thresholds.weakQueryFit
    if (weak) flags.push('weak')
    const stale = !expired && freshness < thresholds.minFreshness
    if (stale) flags.push('stale')

    // 证据理由（顺序固定，用户能一眼看出为什么）。
    if (summaryHit) reasons.push('摘要命中')
    else if (bodyHit) reasons.push('仅正文命中')
    if (features.exact) reasons.push('精确子串')
    if (features.aliasHit) reasons.push('别名命中')
    if (!age) reasons.push('缺少更新时间')
    else if (age.whole <= 7) reasons.push('7 天内更新')
    else if (age.whole <= 30) reasons.push('30 天内更新')
    else reasons.push(`${age.whole} 天未更新`)
    const source = sourceReason(item)
    if (source) reasons.push(source)
    if (item?.evidence?.quote) reasons.push('有来源摘录')
    const scope = scopeReason(item, context)
    if (scope) reasons.push(scope)
    if (stale) reasons.push('时效已过')
    if (weak) reasons.push('匹配度低')
    if (supersededBy) reasons.push(`已被 #${supersededBy} 新交接取代`)
    if (duplicateOf) reasons.push(`与 #${duplicateOf} 正文重复`)
    if (possibleSuperseded) {
      const sameKeyStored = possibleStored && item.factKey && possibleStored.factKey === item.factKey
      reasons.push(possibleStored
        ? (sameKeyStored
          ? `与更新的 #${possibleSuperseded.id} 同键（${item.factKey}），可能已被取代`
          : `与更新的 #${possibleSuperseded.id} 主题相近且已被标为可能取代，引用前核对`)
        : `与更新的 #${possibleSuperseded.id} 主题相近`)
    }
    if (conflict) reasons.push(`与 #${conflict.id} 可能冲突（${conflict.differences.join('/')}不同），引用前核对原文`)
    if (versionMismatch) reasons.push(`版本不符（查询 ${[...queryVersions].join('/')}）`)
    if (userRejected) reasons.push('你标记过这条不对')
    if (userStale) reasons.push('你标记过这条已过时')
    if (userConfirmed) reasons.push('你确认过这条有用')
    if (expired && !isSnapshot(item)) reasons.push('已失效')

    let confidence = baseConfidence
    if (supersededBy) confidence -= PENALTIES.superseded
    if (duplicateOf) confidence -= PENALTIES.duplicate
    if (conflict) confidence -= PENALTIES.conflict
    if (userConfirmed) confidence += 0.03
    if (expired) confidence = 0
    if (userRejected || userStale) confidence = 0
    confidence = round(clamp(confidence), 3)

    let grade
    if (!age || expired || weak || versionMismatch || userRejected || userStale) {
      grade = 'associate'
    } else if (supersededBy) {
      // 问「最新」时旧交接只能联想；问「以前」时保留为需谨慎，历史口径仍是证据。
      grade = intent === 'historical' ? 'cautious' : 'associate'
    } else if (
      confidence >= thresholds.cite
      && queryFit >= thresholds.minQueryFit
      && freshness >= thresholds.minFreshness
      && (features.summaryCoverage > 0 || features.aliasHit)
      && !duplicateOf
      && !conflict
    ) {
      grade = 'cite'
    } else if (confidence >= thresholds.cautious || conflict || possibleSuperseded || stale) {
      grade = 'cautious'
    } else {
      grade = 'associate'
    }

    // 未人工确认的自动提炼封顶在「需谨慎」；确认后按已确认来源评级。
    if (item?.source === 'auto' && !item?.reviewedAt) grade = capGrade(grade, 'cautious')
    if (duplicateOf) grade = capGrade(grade, 'cautious')
    if (conflict) grade = capGrade(grade, 'cautious')
    if (possibleSuperseded) grade = downgrade(grade)

    return {
      grade,
      label: GRADE_LABELS[grade],
      confidence,
      reason: reasons.join('；'),
      flags: [...new Set(flags)],
      conflictWith: conflict?.id ?? null,
      possibleSupersededBy: possibleSuperseded?.id ?? null,
      factKey: item?.factKey ?? '',
      ageDays: age ? age.whole : null,
      intent,
      queryFit: round(queryFit),
      freshness: round(freshness),
      halfLife,
      sourceWeight: round(sourceWeightOf(item), 2),
      scopeWeight: round(scopeWeight, 2),
      features,
    }
  })
}

/**
 * 单条分级的兼容入口：内部走 gradeHits。
 * 需要识别交接取代/重复时，把整个可见池作为 pool 传进来。
 */
export function gradeHit({
  item,
  score = 0,
  matchedBy = [],
  features,
  query = '',
  pool = [],
  context = {},
  now = Date.now(),
  strictness = 'standard',
  handoffHalfLifeDays = TAG_HALF_LIFE.handoff,
} = {}) {
  if (!item) {
    return {
      grade: 'associate',
      label: GRADE_LABELS.associate,
      confidence: 0,
      reason: '没有条目信息',
      flags: [],
      ageDays: null,
      intent: detectIntent(query),
      queryFit: 0,
      freshness: 0,
      halfLife: 0,
      sourceWeight: 0,
      scopeWeight: 0,
      features: {},
    }
  }
  const age = ageOf(item, now)
  const row = {
    item,
    score,
    matchedBy,
    features: features ?? fallbackFeatures(item, matchedBy, age),
  }
  return gradeHits({
    rows: [row],
    query,
    pool: Array.isArray(pool) && pool.length ? pool : [item],
    context,
    now,
    strictness,
    handoffHalfLifeDays,
  })[0]
}

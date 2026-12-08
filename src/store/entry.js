/**
 * 条目模型与归一化：所有写入都必须过这里，保证字段形状一致。
 * 与存储适配器无关，JSON / SQLite 都复用它。
 */

import { randomBytes } from 'node:crypto'

import { isContactPrincipal, principalSubject } from '../principal.js'

export const SCHEMA_VERSION = 1

export const KINDS = Object.freeze(['episodic', 'semantic', 'procedural'])
export const SCOPES = Object.freeze(['global', 'workspace', 'session'])
export const SOURCES = Object.freeze(['chat', 'auto', 'manual', 'import', 'diary'])

/** 写入字段的硬上限：防止模型用超长摘要/标签撑大注入行和文件。 */
export const MAX_SUMMARY_CHARS = 200
export const MAX_TAG_CHARS = 40
export const MAX_ALIAS_CHARS = 60
export const MAX_LINK_CHARS = 120
/** S4：事实键「对象.方面」，如 `用户.咖啡偏好`；同键新条目会把旧条目标成可能已被取代。 */
export const MAX_FACT_KEY_CHARS = 120
/** 派生记忆的幂等键，如 `daily_2026-11-21`；同键重复生成覆盖同一条。 */
export const MAX_TOPIC_KEY_CHARS = 120
/** 一次写入最多标记多少条旧条目，避免导入/批量写入时把整库标花。 */
export const MAX_POSSIBLE_SUPERSEDED = 20

/** 0.27 逻辑命名空间：owner / shared / contact:<wxid> / room:<sessionId>。 */
const NAMESPACE_PATTERN = /^(owner|shared|contact:[^\s]{1,80}|room:[^\s]{1,160})$/

export function normalizeNamespace(value) {
  const namespace = String(value ?? '').trim()
  return NAMESPACE_PATTERN.test(namespace) ? namespace : ''
}

export const SCOPE_LABELS = Object.freeze({
  global: '全局',
  workspace: '工作区',
  session: '会话',
})

export const KIND_LABELS = Object.freeze({
  episodic: '情景',
  semantic: '语义',
  procedural: '程序',
})

/**
 * 生命周期层：不落盘，完全由 pinned / invalidAt / feedback / useCount / 时间推导。
 * 注入只取 core + active，archive 只在搜索与管理页出现。
 */
export const LAYERS = Object.freeze(['core', 'active', 'archive'])

export const LAYER_LABELS = Object.freeze({
  core: '核心',
  active: '活跃',
  archive: '归档',
})

/** 长期未用多久算归档；置顶与有使用记录的条目不受影响。 */
export const DEFAULT_ARCHIVE_AFTER_DAYS = 180

/**
 * 推导一条记忆的生命周期层。
 *
 * - archive：已失效（invalidAt，含被取代/压缩快照）、被标为「不对」、长期未用；
 * - core：置顶，或被多次确认有用；
 * - active：其余。
 */
export function layerOf(item, { now = Date.now(), archiveAfterDays = DEFAULT_ARCHIVE_AFTER_DAYS } = {}) {
  if (!item) return 'active'
  if (item.invalidAt !== null && item.invalidAt !== undefined) return 'archive'
  if (item.feedback?.kind === 'wrong') return 'archive'
  // 每日记忆是长期日志，不按「180 天没用过」归档；它只在对应日期的注入段出现。
  if (item.source === 'diary') return item.pinned ? 'core' : 'active'
  // 交接保留策略：超过保留条数的旧交接打 handoff-archived，仍可搜索但不占活跃层。
  if ((item.tags ?? []).some((tag) => String(tag).toLowerCase() === 'handoff-archived')) return 'archive'
  if (item.pinned) return 'core'
  if (item.feedback?.kind === 'confirm' && (Number(item.useCount) || 0) >= 2) return 'core'
  const useCount = Number(item.useCount) || 0
  if (useCount === 0) {
    const last = Math.max(Number(item.lastUsedAt) || 0, Number(item.updatedAt) || 0, Number(item.createdAt) || 0)
    const days = Math.max(1, Number(archiveAfterDays) || DEFAULT_ARCHIVE_AFTER_DAYS)
    if (last > 0 && now - last > days * 86_400_000) return 'archive'
  }
  return 'active'
}


/**
 * 生命周期推演：把归档阈值往后推/往前收，看哪些条目会掉出活跃层。
 * 只算「现在不在归档层、但换了阈值会进归档」的条目；不改数据。
 * @returns {Array<{id,summary,layer,nextLayer,daysIdle,lastActiveAt}>}
 */
export function simulateArchive(items, { now = Date.now(), archiveAfterDays = DEFAULT_ARCHIVE_AFTER_DAYS } = {}) {
  const wanted = Math.max(1, Number(archiveAfterDays) || DEFAULT_ARCHIVE_AFTER_DAYS)
  const out = []
  for (const item of items ?? []) {
    const current = layerOf(item, { now })
    const next = layerOf(item, { now, archiveAfterDays: wanted })
    if (current === 'archive' || next !== 'archive') continue
    const lastActiveAt = Math.max(
      Number(item.lastUsedAt) || 0,
      Number(item.updatedAt) || 0,
      Number(item.createdAt) || 0,
    )
    out.push({
      id: item.id,
      summary: item.summary,
      layer: current,
      nextLayer: next,
      daysIdle: lastActiveAt ? Math.floor((now - lastActiveAt) / 86_400_000) : 0,
      lastActiveAt,
    })
  }
  return out.sort((a, b) => b.daysIdle - a.daysIdle)
}

export function newId(prefix = 'mem') {
  return `${prefix}_${randomBytes(5).toString('hex')}`
}

export function normalizeText(value) {
  return String(value ?? '').replace(/\s+/g, ' ').trim()
}

/** 工作区路径比较：统一斜杠、去尾斜杠、忽略大小写，避免同一目录因写法不同而失联。 */
export function normalizeWorkspacePath(value) {
  return String(value ?? '').replace(/\//g, '\\').replace(/\\+$/, '').toLowerCase()
}

export function normalizeTags(tags, { maxItem = MAX_TAG_CHARS } = {}) {
  const list = Array.isArray(tags) ? tags : String(tags ?? '').split(/[,，、\s]+/)
  const seen = new Set()
  for (const tag of list) {
    const value = normalizeText(tag).toLowerCase().slice(0, maxItem)
    if (value) seen.add(value)
  }
  return [...seen].slice(0, 20)
}

/** 每条记忆自己的别名：同一个东西的其它叫法，和标签一样归一化。 */
export function normalizeAliases(aliases) {
  return normalizeTags(aliases, { maxItem: MAX_ALIAS_CHARS })
}

/** 派生记忆幂等键：日期/主题拼出来的稳定 key；压掉空白，不做内容推断。 */
export function normalizeTopicKey(value) {
  return normalizeText(value).replace(/\s+/g, '_').slice(0, MAX_TOPIC_KEY_CHARS)
}

/**
 * 事实键：对象.方面。只做形状归一化（全角点、空白、大小写），
 * 不猜内容——写不写、写什么由调用方（模型/页面）决定。
 */
export function normalizeFactKey(value) {
  return normalizeText(value)
    .replace(/[．]/g, '.')
    .replace(/\.{2,}/g, '.')
    .replace(/^\.+|\.+$/g, '')
    .toLowerCase()
    .slice(0, MAX_FACT_KEY_CHARS)
}

/**
 * 两条记忆是否处在同一个可见范围（同主体、同 scope、同工作区/会话）。
 * 同键判定只在同一范围内做，避免把 owner 的事实和联系人的私密记忆连起来。
 */
export function sameEntryScope(left, right) {
  const leftNamespace = String(left?.namespace ?? '')
  const rightNamespace = String(right?.namespace ?? '')
  if (leftNamespace && rightNamespace && leftNamespace !== rightNamespace) return false
  if ((left?.scope ?? 'global') !== (right?.scope ?? 'global')) return false
  if (left?.scope === 'session') {
    if ((left?.sessionId ?? '') === (right?.sessionId ?? '')) return true
    // 同一联系人/群的不同分段：同键取代仍按主体算。
    return Boolean(leftNamespace)
      && leftNamespace === rightNamespace
      && (leftNamespace.startsWith('contact:') || leftNamespace.startsWith('room:'))
  }
  if (left?.scope === 'workspace') return normalizeWorkspacePath(left?.workspace) === normalizeWorkspacePath(right?.workspace)
  return true
}

/**
 * M-01：同键落库。新写入一条带 factKey 的 semantic 记忆后，把同范围、同键、
 * 仍然有效的旧条目标成「可能已被取代」。
 *
 * 只标指针，不改 invalidAt / feedback：是否真的取代由回顾时确认，
 * 旧条目仍可搜索、仍可被引用，只是检索分级会降一档并给出理由。
 */
export function markSameFactKey(items, item, { at = Date.now(), limit = MAX_POSSIBLE_SUPERSEDED } = {}) {
  const list = Array.isArray(items) ? items : []
  if (!item?.factKey || item.kind !== 'semantic') return { items: list, superseded: [] }
  if (item.invalidAt !== null && item.invalidAt !== undefined) return { items: list, superseded: [] }
  if (item.feedback?.kind === 'wrong' || item.feedback?.kind === 'stale') return { items: list, superseded: [] }
  const newTime = Math.max(Number(item.updatedAt) || 0, Number(item.createdAt) || 0)
  const superseded = []
  const next = list.map((old) => {
    if (superseded.length >= limit) return old
    if (!old || old.id === item.id) return old
    if (old.kind !== 'semantic' || old.factKey !== item.factKey) return old
    if (!sameEntryScope(old, item)) return old
    if (old.text && item.text && old.text.toLowerCase() === item.text.toLowerCase()) return old
    if (old.invalidAt !== null && old.invalidAt !== undefined) return old
    if (old.feedback?.kind === 'wrong' || old.feedback?.kind === 'stale') return old
    if (Array.isArray(old.tags) && old.tags.includes('snapshot')) return old
    const oldTime = Math.max(Number(old.updatedAt) || 0, Number(old.createdAt) || 0)
    if (!oldTime || !newTime || oldTime > newTime) return old
    if (old.possibleSupersededBy === item.id) return old
    superseded.push(old.id)
    return { ...old, possibleSupersededBy: item.id, possibleSupersededAt: at }
  })
  return { items: next, superseded }
}

export function normalizeLinks(links) {
  if (!Array.isArray(links)) return []
  const seen = new Set()
  for (const link of links) {
    const value = normalizeText(link).slice(0, MAX_LINK_CHARS)
    if (value) seen.add(value)
  }
  return [...seen].slice(0, 20)
}

/** 逐联系人共享范围：空数组 = 所有联系人（沿用 sharedWithContacts 的旧语义）。 */
export function normalizeSharedWith(value) {
  const list = Array.isArray(value) ? value : String(value ?? '').split(/[,，、\s]+/)
  const seen = new Set()
  for (const entry of list) {
    const text = normalizeText(entry).slice(0, 120)
    if (text) seen.add(text)
  }
  return [...seen].slice(0, 50)
}

function rawList(value) {
  if (Array.isArray(value)) return value
  return String(value ?? '').split(/[,，、\s]+/)
}

function tooLong(field, length, max) {
  const error = new Error(`${field} ${length} 字，超过上限 ${max}`)
  error.code = 'field-too-long'
  error.field = field
  throw error
}

/**
 * 写入前的字段长度检查。normalize* 会截断旧数据，但新写入应当明确拒绝，
 * 避免模型悄悄改掉用户给的长摘要/标签。
 */
export function assertFieldLimits(input = {}) {
  const summary = normalizeText(input.summary)
  if (summary.length > MAX_SUMMARY_CHARS) tooLong('summary', summary.length, MAX_SUMMARY_CHARS)
  for (const tag of rawList(input.tags)) {
    const value = normalizeText(tag)
    if (value.length > MAX_TAG_CHARS) tooLong('tags', value.length, MAX_TAG_CHARS)
  }
  for (const alias of rawList(input.aliases)) {
    const value = normalizeText(alias)
    if (value.length > MAX_ALIAS_CHARS) tooLong('aliases', value.length, MAX_ALIAS_CHARS)
  }
  for (const link of rawList(input.links)) {
    const value = normalizeText(link)
    if (value.length > MAX_LINK_CHARS) tooLong('links', value.length, MAX_LINK_CHARS)
  }
  const factKey = normalizeText(input.factKey)
  if (factKey.length > MAX_FACT_KEY_CHARS) tooLong('factKey', factKey.length, MAX_FACT_KEY_CHARS)
  const topicKey = normalizeText(input.topicKey)
  if (topicKey.length > MAX_TOPIC_KEY_CHARS) tooLong('topicKey', topicKey.length, MAX_TOPIC_KEY_CHARS)
}

export const MAX_EVIDENCE_QUOTE = 500

/**
 * 轻量证据链：来源会话 + 记录时间 + 原文摘录。
 * 三个字段都可缺省；全空时返回 null，旧数据不用迁移。
 */
export function normalizeEvidence(raw) {
  if (!raw) return null
  const value = typeof raw === 'string' ? { quote: raw } : raw
  if (!value || typeof value !== 'object') return null
  const quote = normalizeText(value.quote).slice(0, MAX_EVIDENCE_QUOTE)
  const sessionId = normalizeText(value.sessionId)
  const at = timestamp(value.at) ?? 0
  // P2-10：能定位到具体消息时留 messageId/seq，检索结果可以「回看原话」，
  // 也能在会话被清理时判断证据是否还成立。
  const messageId = normalizeText(value.messageId).slice(0, 120)
  const seq = Number.isFinite(Number(value.seq)) ? Number(value.seq) : 0
  if (!quote && !sessionId && !at) return null
  return { quote, sessionId, at, ...(messageId ? { messageId } : {}), ...(seq ? { seq } : {}) }
}

/**
 * 用户反馈：wrong=这条不对，stale=已过时；只影响使用建议，不自动删除。
 *
 * previousInvalidAt / previousStrength 记反馈前的值，清除反馈时原样恢复，
 * 避免把压缩快照或别的失效原因「复活」。
 */
export function normalizeFeedback(raw) {
  if (!raw || typeof raw !== 'object') return null
  const kind = ['wrong', 'stale', 'confirm'].includes(raw.kind) ? raw.kind : ''
  if (!kind) return null
  const feedback = {
    kind,
    at: timestamp(raw.at) ?? 0,
    note: normalizeText(raw.note).slice(0, 300),
  }
  const previousInvalidAt = timestamp(raw.previousInvalidAt)
  if (previousInvalidAt !== null) feedback.previousInvalidAt = previousInvalidAt
  const previousStrength = Number(raw.previousStrength)
  if (Number.isFinite(previousStrength)) feedback.previousStrength = clampStrength(previousStrength)
  return feedback
}

const FEEDBACK_HISTORY_KINDS = new Set(['wrong', 'stale', 'confirm', 'clear', 'superseded', 'merged'])

/** 反馈历史：只留最近 20 条，给「撤销/审计」用；不等同于当前 feedback。 */
export function normalizeFeedbackHistory(raw) {
  if (!Array.isArray(raw)) return []
  return raw
    .filter((entry) => entry && typeof entry === 'object')
    .map((entry) => ({
      kind: FEEDBACK_HISTORY_KINDS.has(entry.kind) ? entry.kind : '',
      at: timestamp(entry.at) ?? 0,
      note: normalizeText(entry.note).slice(0, 300),
      sessionId: normalizeText(entry.sessionId).slice(0, 120),
    }))
    .filter((entry) => entry.kind)
    .slice(-20)
}

/** 没有摘要时从正文截一句，保证索引与检索永远有一行可用。 */
export function deriveSummary(text, max = 60) {
  const clean = normalizeText(text)
  return clean.length <= max ? clean : `${clean.slice(0, max)}…`
}

export function normalizeKind(value) {
  return KINDS.includes(value) ? value : 'semantic'
}

export function normalizeScope(value) {
  // 旧数据里的 project 当年其实是全局生效的，迁移成 global，避免突然「看不见」。
  if (value === 'project') return 'global'
  return SCOPES.includes(value) ? value : 'global'
}

export function normalizeSource(value) {
  return SOURCES.includes(value) ? value : 'manual'
}

export function clampStrength(value) {
  const number = Number(value)
  if (!Number.isFinite(number)) return 1
  return Math.min(1, Math.max(0, number))
}

function timestamp(value, now = Date.now()) {
  const number = Number(value)
  if (!Number.isFinite(number) || number <= 0) return null
  // O11：未来时间戳会让排序/衰减/生命周期失真；统一夹到当前时间（容忍不了就夹，不拒绝整条）。
  return Math.min(number, Math.max(0, Number(now) || Date.now()))
}

/**
 * 把任意来源的原始对象归一化成一条记忆；没有正文返回 null。
 * @param {object} raw
 * @param {{ now: () => number }} deps
 */
export function normalizeEntry(raw, { now = () => Date.now() } = {}) {
  if (!raw || typeof raw !== 'object') return null
  const text = normalizeText(raw.text)
  if (!text) return null
  const at = Math.max(0, Number(now()) || Date.now())
  const createdAt = timestamp(raw.createdAt, at) ?? at
  const scope = normalizeScope(raw.scope)
  const tags = normalizeTags(raw.tags)
  // 交接天然是 owner 的工作上下文：即使旧数据/导入把它标成共享，也不让它进联系人会话。
  const isHandoff = tags.some((tag) => tag === 'handoff' || tag === '交接')
  return {
    id: typeof raw.id === 'string' && raw.id ? raw.id : newId(),
    kind: normalizeKind(raw.kind),
    scope,
    // 0.27 逻辑命名空间；旧数据为空，可见性回落到 scope/session 规则。
    namespace: normalizeNamespace(raw.namespace),
    // 只有非全局范围才有意义：工作区按路径精确匹配，会话按 session id 精确匹配。
    workspace: scope === 'workspace' ? normalizeText(raw.workspace) : '',
    sessionId: scope === 'session' ? normalizeText(raw.sessionId) : '',
    // 来源会话：不管什么范围都保留，用于「按对话筛选」。
    originSessionId: normalizeText(raw.originSessionId) || (scope === 'session' ? normalizeText(raw.sessionId) : ''),
    summary: normalizeText(raw.summary).slice(0, MAX_SUMMARY_CHARS) || deriveSummary(text),
    text,
    tags,
    aliases: normalizeAliases(raw.aliases),
    links: normalizeLinks(raw.links),
    // S4 事实键：用于同键取代提示与体检，不参与检索打分。
    factKey: normalizeFactKey(raw.factKey),
    // P1-4：派生记忆的幂等键（daily_2026-11-21）；同键再次生成覆盖同一条，不新增。
    topicKey: normalizeTopicKey(raw.topicKey),
    // M-01 同键落库留下的软指针：谁可能取代了这条；确认与否由人决定。
    possibleSupersededBy: normalizeText(raw.possibleSupersededBy).slice(0, 120),
    possibleSupersededAt: timestamp(raw.possibleSupersededAt, at) ?? 0,
    evidence: normalizeEvidence(raw.evidence),
    feedback: normalizeFeedback(raw.feedback),
    feedbackHistory: normalizeFeedbackHistory(raw.feedbackHistory),
    pinned: raw.pinned === true,
    strength: clampStrength(raw.strength),
    lastUsedAt: timestamp(raw.lastUsedAt, at) ?? 0,
    validFrom: timestamp(raw.validFrom, at),
    invalidAt: timestamp(raw.invalidAt, at),
    source: normalizeSource(raw.source),
    // 自动提炼的置信度：只用于解释/体检，不直接决定检索分级。
    confidence: Number.isFinite(Number(raw.confidence))
      ? Math.min(1, Math.max(0, Number(raw.confidence)))
      : null,
    // 人工确认：候选被 owner keep 后写这两个字段；自动提炼未确认时保持空。
    reviewedAt: timestamp(raw.reviewedAt),
    confirmedBy: normalizeText(raw.confirmedBy).slice(0, 60),
    // 联系人隔离：只有 owner 显式勾选的 global 记忆才对联系人可见。
    sharedWithContacts: isHandoff ? false : raw.sharedWithContacts === true,
    // 逐联系人共享：空数组 = 所有联系人；非空时只对这些 wxid / roomId 可见。
    sharedWith: isHandoff ? [] : normalizeSharedWith(raw.sharedWith),
    // 来源渠道（wechat 等），供管理页筛选与审计；普通会话为空串。
    originChannel: normalizeText(raw.originChannel),
    createdAt,
    updatedAt: timestamp(raw.updatedAt, at) ?? createdAt,
    useCount: Number(raw.useCount) || 0,
    usedAt: timestamp(raw.usedAt, at) ?? 0,
    // S3：把「检索曝光」和「真正读过」分开计数，体检才能区分搜到但没读。
    exposeCount: Number(raw.exposeCount) || 0,
    lastExposedAt: timestamp(raw.lastExposedAt) ?? 0,
    readCount: Number(raw.readCount) || 0,
    lastReadAt: timestamp(raw.lastReadAt) ?? 0,
  }
}

/** 失效时间到了就不进注入（工具仍可查，历史口径是证据）。 */
export function isExpired(item, now = Date.now()) {
  return item.invalidAt !== null && item.invalidAt <= now
}

/**
 * 当前上下文能看见哪些条目。
 *
 * owner 视角（principal=owner，或旧的 contact=false）：
 * - global：任何会话都可见；
 * - workspace：仅当路径与当前工作区完全一致；
 * - session：仅当 session id 完全一致。
 *
 * 联系人视角（principal=contact/room，或旧的 contact=true）：
 * - session：自己的**全部分段**（namespace 相同，或 sessionId 在 sessionIds 里）；
 * - global：只有 owner 显式 sharedWithContacts 的才可见；
 * - workspace：一律不可见（联系人没有工作区概念）。
 *
 * 上下文缺值（比如拿不到 cwd）时，非全局条目一律不可见——宁可少给，不串台。
 *
 * `sessionIds` 是同一主体的分段会话 id 列表（注册表 activeSessionId + segments）；
 * 不传时退回单会话行为。owner 视角的 session 判定仍要求完全一致。
 *
 * `includeContactSessions` 只给 owner 的显式跨会话查询用（管理/查证），
 * 默认注入永远不带它；联系人传了也会被忽略。
 */
export function visibleEntries(items, {
  sessionId = '',
  sessionIds = [],
  workspace = '',
  contact = false,
  principal = '',
  includeContactSessions = false,
  isContactSession,
} = {}) {
  const contactView = principal ? isContactPrincipal(principal) : contact === true
  const ids = new Set([
    ...(Array.isArray(sessionIds) ? sessionIds : []),
    ...(sessionId ? [sessionId] : []),
  ].filter(Boolean))
  return items.filter((item) => {
    if (item.deletedAt) return false
    const namespace = String(item.namespace ?? '')
    if (namespace) {
      if (contactView) {
        // 子助手/群只能看自己的 namespace 或 shared 核心。
        if (namespace !== 'shared' && namespace !== principal) return false
      } else if (namespace !== 'owner' && namespace !== 'shared' && !includeContactSessions) {
        // owner 普通注入不读子助手/群私密记忆；显式跨会话查询才放行。
        return false
      }
    }
    if (contactView) {
      if (item.scope === 'session') {
        // 同主体的旧分段：有 namespace 直接认主体，无 namespace 的旧数据按会话 id 集合认。
        if (namespace && namespace === principal) return true
        return Boolean(item.sessionId) && ids.has(item.sessionId)
      }
      if (item.scope === 'global') {
        if (item.sharedWithContacts !== true) return false
        const only = Array.isArray(item.sharedWith) ? item.sharedWith : []
        if (!only.length) return true
        const subject = principalSubject(principal)
        return Boolean(subject) && only.includes(subject)
      }
      return false
    }
    if (item.scope === 'global') return true
    if (item.scope === 'workspace') {
      return Boolean(workspace) && normalizeWorkspacePath(item.workspace) === normalizeWorkspacePath(workspace)
    }
    if (item.scope === 'session') {
      if (sessionId && item.sessionId === sessionId) return true
      if (includeContactSessions && typeof isContactSession === 'function') {
        return isContactSession(item.sessionId)
      }
      return false
    }
    return false
  })
}

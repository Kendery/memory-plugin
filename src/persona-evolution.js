/**
 * 人格演化（P0b：只观察，不改注入）。
 *
 * 流程：最近会话 → 只取主人原话 → 提炼「主人希望助手怎么说话」的规则
 *      → 每条必须带原话证据 → 进待审队列 → 主人在「人格」页决定。
 *
 * 三条硬约束：
 *   1. 只产出提案，绝不直接改人格；
 *   2. 没有原话证据的提案直接丢；
 *   3. 失败 = 这次没有提案，不重试、不阻塞会话。
 */

import { randomBytes } from 'node:crypto'
import { mkdirSync, readFileSync, renameSync, statSync, writeFileSync } from 'node:fs'
import { dirname, resolve } from 'node:path'

import { parseJsonText, renameWithRetry } from './jsonx.js'
import { withFileLock } from './fslock.js'
import { looksLikeSecret } from './secret.js'
import { tokenize } from './score.js'
import { visibleEntries } from './store/entry.js'
import { renderTranscript, streamText } from './consolidate.js'
import { ensureContactPersona } from './contact-persona.js'
import { AUTONOMOUS_TRAIT_TAGS, defaultTraitTag, normalizeTraitTag } from './personas.js'

const SCHEMA = 1
const DAY = 86_400_000
const MAX_PROPOSALS = 200
const MAX_TEXT = 80
const MAX_REASON = 300
const MAX_QUOTE = 300

const SECTIONS = new Set(['style', 'traits', 'state'])

function text(value, max = 300) {
  return String(value ?? '').replace(/\s+/g, ' ').trim().slice(0, max)
}

function newProposalId() {
  return `pe_${randomBytes(5).toString('hex')}`
}

function normalizeProposal(raw, { now = () => Date.now(), newId = newProposalId } = {}) {
  if (!raw || typeof raw !== 'object') return null
  const body = text(raw.text, MAX_TEXT)
  if (!body) return null
  const section = SECTIONS.has(raw.section) ? raw.section : 'style'
  const tag = normalizeTraitTag(raw.tag, section)
  const evidence = (Array.isArray(raw.evidence) ? raw.evidence : [])
    .map((item) => {
      const value = item && typeof item === 'object' ? item : { quote: item }
      const quote = text(value.quote, MAX_QUOTE)
      if (!quote) return null
      return {
        quote,
        at: Number(value.at) > 0 ? Number(value.at) : 0,
        messageId: text(value.messageId, 120),
      }
    })
    .filter(Boolean)
    .slice(0, 3)
  const createdAt = Number(raw.createdAt) > 0 ? Number(raw.createdAt) : now()
  return {
    id: typeof raw.id === 'string' && raw.id ? raw.id : newId(),
    principal: text(raw.principal, 120) || 'owner',
    personaId: text(raw.personaId, 80),
    section,
    tag,
    op: ['add', 'replace', 'retire'].includes(raw.op) ? raw.op : 'add',
    text: body,
    evidence,
    confidence: Number.isFinite(Number(raw.confidence)) ? Math.min(1, Math.max(0, Number(raw.confidence))) : 0,
    reason: text(raw.reason, MAX_REASON),
    status: ['pending', 'kept', 'dropped', 'applied'].includes(raw.status) ? raw.status : 'pending',
    conflictWith: text(raw.conflictWith, 80),
    createdAt,
    reviewedAt: Number(raw.reviewedAt) > 0 ? Number(raw.reviewedAt) : 0,
  }
}

function emptyState() {
  return { version: SCHEMA, watermarks: {}, lastRunAt: 0, lastResult: null, proposals: [] }
}

function readState(file, options) {
  let raw
  try {
    raw = readFileSync(file, 'utf8')
  } catch (error) {
    if (error.code === 'ENOENT') return emptyState()
    throw error
  }
  let parsed
  try {
    parsed = parseJsonText(raw)
  } catch {
    try { renameSync(file, `${file}.broken-${Date.now()}`) } catch { /* 坏文件不阻塞 */ }
    return emptyState()
  }
  const watermarks = {}
  for (const [key, value] of Object.entries(parsed?.watermarks ?? {})) {
    if (Number.isFinite(Number(value))) watermarks[key] = Number(value)
  }
  return {
    version: SCHEMA,
    watermarks,
    lastRunAt: Number(parsed?.lastRunAt) > 0 ? Number(parsed.lastRunAt) : 0,
    lastResult: parsed?.lastResult && typeof parsed.lastResult === 'object' ? parsed.lastResult : null,
    proposals: Array.isArray(parsed?.proposals)
      ? parsed.proposals.map((item) => normalizeProposal(item, options)).filter(Boolean).slice(-MAX_PROPOSALS)
      : [],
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

export function createPersonaEvolutionStore(file, { now = () => Date.now() } = {}) {
  const path = resolve(file)
  mkdirSync(dirname(path), { recursive: true })
  const options = { now }
  let state = readState(path, options)
  let stamp = fileStamp(path)

  function refresh() {
    const next = fileStamp(path)
    if (next === stamp) return
    state = readState(path, options)
    stamp = next
  }

  function write(next) {
    return withFileLock(path, () => {
    const tmp = `${path}.tmp-${process.pid}-${randomBytes(3).toString('hex')}`
    writeFileSync(tmp, `${JSON.stringify(next, null, 2)}\n`, { encoding: 'utf8', mode: 0o600 })
    renameWithRetry(tmp, path)
    state = next
    stamp = fileStamp(path)
    })
  }

  return {
    path,
    list(filter = {}) {
      refresh()
      const status = filter?.status
      return state.proposals
        .filter((item) => (status ? item.status === status : true))
        .slice()
        .sort((a, b) => b.createdAt - a.createdAt)
    },
    get(id) {
      return this.list().find((item) => item.id === id) ?? null
    },
    count(status = 'pending') {
      return this.list({ status }).length
    },
    add(raw) {
      refresh()
      const item = normalizeProposal({ ...raw, createdAt: now() }, options)
      if (!item) throw new Error('提案正文不能为空')
      const duplicate = state.proposals.some((existing) =>
        existing.status !== 'dropped' && existing.text.toLowerCase() === item.text.toLowerCase())
      if (duplicate) return { item: null, deduped: true }
      write({
        ...state,
        proposals: [...state.proposals, item].slice(-MAX_PROPOSALS),
      })
      return { item, deduped: false }
    },
    decide(id, status) {
      refresh()
      if (!['kept', 'dropped', 'pending', 'applied'].includes(status)) throw new Error('非法状态')
      const index = state.proposals.findIndex((item) => item.id === id)
      if (index === -1) return null
      const next = state.proposals.slice()
      next[index] = { ...next[index], status, reviewedAt: now() }
      write({ ...state, proposals: next })
      return next[index]
    },
    edit(id, body) {
      refresh()
      const index = state.proposals.findIndex((item) => item.id === id)
      if (index === -1) return null
      const nextText = text(body, MAX_TEXT)
      if (!nextText) throw new Error('提案正文不能为空')
      const next = state.proposals.slice()
      next[index] = { ...next[index], text: nextText, reviewedAt: now() }
      write({ ...state, proposals: next })
      return next[index]
    },
    remove(id) {
      refresh()
      const next = state.proposals.filter((item) => item.id !== id)
      if (next.length === state.proposals.length) return false
      write({ ...state, proposals: next })
      return true
    },
    watermark(sessionId) {
      refresh()
      return Number(state.watermarks[sessionId]) || 0
    },
    setWatermark(sessionId, seq) {
      refresh()
      const watermarks = { ...state.watermarks, [sessionId]: Number(seq) || 0 }
      write({ ...state, watermarks })
    },
    recordRun(result) {
      refresh()
      write({
        ...state,
        lastRunAt: now(),
        lastResult: result && typeof result === 'object' ? result : null,
      })
    },
    status() {
      refresh()
      return {
        lastRunAt: state.lastRunAt,
        lastResult: state.lastResult,
        pending: state.proposals.filter((item) => item.status === 'pending').length,
      }
    },
  }
}

/**
 * 提炼提示词。规则必须能被自然语言直接注入，所以限 80 字、只写「怎么说」。
 */
export function buildPersonaEvolutionPrompt(maxProposals = 3, existing = '', { subject = '主人' } = {}) {
  const limit = Math.max(1, Number(maxProposals) || 3)
  const who = String(subject ?? '主人') || '主人'
  return [
    '你是一个「人格观察器」。下面是一段主人和助手的对话。',
    `你的任务：只从${who}明确表达的要求里，提炼「${who}希望助手怎么说话、怎么相处」的规则。`,
    '值得提炼：语气 / 长度 / 称呼 / 分段 / 用词的要求，反复出现的纠正，明确认可的相处方式。',
    `不要提炼：${who}本人的事实（职业、住址、经历）、一次性任务、助手自己的话、猜测、负面评价、隐私。`,
    `每条规则必须引用${who}的原话作为证据；没有原话证据就不要输出。`,
    '每条规则标一个 tag：语气 / 关系 / 习惯 / 边界 / 偏好 / 互动。',
    '边界/身份类内容只能由主人手写：可以提，但只会进待审，不会自动生效。',
    `最多 ${limit} 条，按重要度排序；只输出 JSON 数组，不要解释，不要代码块。每条形如：`,
    '{"section":"style|traits|state","tag":"语气|关系|习惯|边界|偏好|互动","op":"add","text":"不超过80字的规则","evidence":[{"quote":"' + who + '原话"}],"confidence":0.0,"reason":"为什么"}',
    existing ? `已有规则（不要重复）：\n${existing}` : '',
    '没有可提炼的就输出 []。',
  ].filter(Boolean).join('\n')
}

/** 从模型输出里抠 JSON 数组；结构不完整、无证据的条目直接丢。 */
export function parsePersonaProposals(output) {
  const raw = String(output ?? '').trim()
  const start = raw.indexOf('[')
  const end = raw.lastIndexOf(']')
  if (start === -1 || end <= start) return []
  let parsed
  try {
    parsed = JSON.parse(raw.slice(start, end + 1))
  } catch {
    return []
  }
  if (!Array.isArray(parsed)) return []
  return parsed
    .map((item) => {
      if (!item || typeof item !== 'object') return null
      const body = text(item.text, MAX_TEXT)
      if (!body) return null
      if (!SECTIONS.has(item.section)) return null
      const evidence = (Array.isArray(item.evidence) ? item.evidence : [])
        .map((entry) => {
          const value = entry && typeof entry === 'object' ? entry : { quote: entry }
          const quote = text(value.quote, MAX_QUOTE)
          return quote ? { quote } : null
        })
        .filter(Boolean)
        .slice(0, 3)
      if (!evidence.length) return null
      return {
        section: item.section,
        tag: normalizeTraitTag(item.tag, item.section),
        op: ['add', 'replace', 'retire'].includes(item.op) ? item.op : 'add',
        text: body,
        evidence,
        confidence: Number.isFinite(Number(item.confidence)) ? Math.min(1, Math.max(0, Number(item.confidence))) : 0,
        reason: text(item.reason, MAX_REASON),
      }
    })
    .filter(Boolean)
}

function overlapScore(a, b) {
  const left = new Set(tokenize(a))
  const right = new Set(tokenize(b))
  if (!left.size || !right.size) return 0
  let common = 0
  for (const token of left) if (right.has(token)) common += 1
  return common / Math.min(left.size, right.size)
}

function appearsIn(transcript, quote) {
  const haystack = String(transcript ?? '').replace(/\s+/g, ' ')
  const needle = String(quote ?? '').replace(/\s+/g, ' ').trim()
  return Boolean(needle) && haystack.includes(needle)
}

export const DEFAULT_EVOLVE_INTERVAL_MS = 30 * 60_000

export function createPersonaEvolver({
  settings, personas, store, memoryStore, contacts, principalOf, getSessionQuery, audit, logger, isContact = () => false, now = () => Date.now(),
}) {
  let llm = null
  let sessions = null
  let running = false
  let lastError = ''
  let lastAutoAt = 0
  let lastAutoResult = null
  let timer = null

  function setDeps(deps = {}) {
    llm = deps.llm ?? null
    sessions = deps.sessions ?? null
  }

  function ready() {
    return Boolean(llm && sessions)
  }

  function config() {
    return settings.get().persona?.evolution ?? {}
  }

  function pickSession(scope = 'owner') {
    let list = []
    try { list = sessions.list() ?? [] } catch { return null }
    const wantsContact = scope === 'contact'
    for (let index = list.length - 1; index >= 0; index -= 1) {
      const session = list[index]
      if (!session?.id) continue
      const contact = isContact(session.id)
      if (wantsContact ? !contact : contact) continue
      const seq = Number(session?.seq) || 0
      if (seq > store.watermark(session.id)) return session
    }
    return null
  }

  /**
   * 从 sessionQuery.readSurface 的事件里还原用户/助手消息。
   * 微信桥跑在另一个进程里，桌面端 sessions.list() 看不到那些会话，只能读持久化日志。
   */
  function messagesFromSurface(surface) {
    const out = []
    for (const event of surface?.events ?? []) {
      if (event?.type === 'user/message' && event.data?.role === 'user') out.push(event.data)
      else if (event?.type === 'assistant/message' && event.data?.message?.role === 'assistant') out.push(event.data.message)
    }
    return out
  }

  function activeSessionOf(entry) {
    return String(entry?.activeSessionId || entry?.sessionId || '')
  }

  function entryHasSession(entry, sessionId) {
    const id = String(sessionId ?? '').trim()
    if (!id) return false
    if (activeSessionOf(entry) === id || entry?.sessionId === id) return true
    return (entry?.segments ?? []).some((segment) => segment?.sessionId === id)
  }

  async function pickContactSession(preferredSessionId = '') {
    const query = typeof getSessionQuery === 'function' ? getSessionQuery() : null
    const registry = contacts?.list?.() ?? []
    if (query?.readSurface && registry.length) {
      const wanted = String(preferredSessionId ?? '').trim()
      const candidates = (wanted
        ? registry.filter((entry) => entryHasSession(entry, wanted) && entry.kind !== 'room')
        : registry
          .filter((entry) => activeSessionOf(entry) && entry.kind !== 'room')
          .sort((a, b) => (Number(b.lastSeenAt) || 0) - (Number(a.lastSeenAt) || 0))
          .slice(0, 12))
      for (const entry of candidates) {
        const sessionId = activeSessionOf(entry)
        try {
          const surface = await query.readSurface(sessionId)
          const seq = Number(surface?.capturedThroughSeq) || (surface?.events?.length ?? 0)
          // 显式指定某个联系人时允许重扫：用户点“演化一次”就是要看最近这段，不被水位挡住。
          if (!wanted && seq <= store.watermark(sessionId)) continue
          const messages = messagesFromSurface(surface)
          if (!messages.length) continue
          return { id: sessionId, seq, deriveMessages: () => messages }
        } catch {
          // 该会话还没持久化 / 读失败：跳过，继续看下一个联系人。
        }
      }
      return null
    }
    const session = pickSession('contact')
    if (preferredSessionId && session && session.id !== preferredSessionId) return null
    return session
  }

  function dayStart(at) {
    const date = new Date(at)
    date.setHours(0, 0, 0, 0)
    return date.getTime()
  }

  function activeTraitCount(persona) {
    return (persona?.traits ?? []).filter((trait) => trait.status === 'active').length
  }

  function autoAppliedToday(persona, at) {
    const from = dayStart(at)
    return (persona?.traits ?? []).filter((trait) =>
      trait.source === 'auto' && Number(trait.createdAt) >= from).length
  }

  function globalAutoAppliedToday(at) {
    const from = dayStart(at)
    return personas.list()
      .filter((persona) => String(persona.principal || '').startsWith('contact:'))
      .reduce((sum, persona) => sum + (persona.traits ?? []).filter((trait) =>
        trait.source === 'auto' && Number(trait.createdAt) >= from).length, 0)
  }

  /**
   * 找「有新消息、且值得自动演化」的联系人。
   * 条件：新联系人消息 ≥ contactMinNewMessages，或已静默 contactIdleMinutes 且 ≥1 条。
   */
  async function findAutoContact() {
    const cfg = config()
    const query = typeof getSessionQuery === 'function' ? getSessionQuery() : null
    const registry = (contacts?.list?.() ?? [])
      .filter((entry) => activeSessionOf(entry) && entry.kind !== 'room')
      .sort((a, b) => (Number(b.lastSeenAt) || 0) - (Number(a.lastSeenAt) || 0))
      .slice(0, 20)
    if (!query?.readSurface || !registry.length) return null
    const minNew = Math.max(1, Number(cfg.contactMinNewMessages) || 3)
    const idleMs = Math.max(1, Number(cfg.contactIdleMinutes) || 15) * 60_000
    for (const entry of registry) {
      const sessionId = activeSessionOf(entry)
      try {
        const surface = await query.readSurface(sessionId)
        const seq = Number(surface?.capturedThroughSeq) || 0
        const watermark = store.watermark(sessionId)
        if (seq <= watermark) continue
        const events = (surface.events ?? []).filter((event) => Number(event.seq) > watermark)
        const userEvents = events.filter((event) =>
          event?.type === 'user/message' && event.data?.source?.kind === 'user')
        if (!userEvents.length) continue
        const lastTime = events.reduce((max, event) => Math.max(max, Number(event.time) || 0), 0)
        const idle = lastTime > 0 && now() - lastTime >= idleMs
        if (userEvents.length < minNew && !(idle && userEvents.length >= 1)) continue
        const messages = messagesFromSurface(surface)
        if (!messages.length) continue
        return { id: sessionId, seq, deriveMessages: () => messages, newUserMessages: userEvents.length }
      } catch {
        // 读不到就跳过这个联系人。
      }
    }
    return null
  }

  function activePersona(scope = 'owner', sessionId = '') {
    if (scope === 'contact') {
      try {
        const bound = contacts?.get?.(sessionId)?.personaId
        if (bound) return personas.get(bound)
      } catch { /* 注册表读失败就当没绑定 */ }
      return null
    }
    const configNow = settings.get().persona ?? {}
    return (configNow.activeId && personas.get(configNow.activeId)) || personas.active()
  }

  function principalFor(sessionId, scope) {
    try {
      if (typeof principalOf === 'function') return principalOf(sessionId)
    } catch { /* 判定失败走兜底 */ }
    return scope === 'contact' ? `contact:${sessionId}` : 'owner'
  }

  async function runOnce({
    force = false, scope = 'owner', sessionId = '', auto = false, presetSession = null,
  } = {}) {
    const cfg = config()
    const isContactScope = scope === 'contact'
    if (!force && !cfg.enabled) return { ok: false, reason: 'disabled' }
    if (!ready()) return { ok: false, reason: 'not-ready' }
    const provider = String(cfg.provider || settings.get().consolidate?.provider || '').trim()
    const model = String(cfg.model || settings.get().consolidate?.model || '').trim()
    if (!provider || !model) return { ok: false, reason: 'no-model' }
    if (running) return { ok: false, reason: 'busy' }
    // 联系人演化只走人工/自动触发：限流只约束主人的定时任务。
    if (!force && !isContactScope && store.status().lastRunAt && now() - store.status().lastRunAt < DAY) {
      return { ok: true, added: 0, reason: 'daily-limit' }
    }

    running = true
    try {
      const at = now()
      const session = presetSession || (isContactScope ? await pickContactSession(sessionId) : pickSession('owner'))
      if (!session) return { ok: true, added: 0, reason: 'no-new-activity' }
      const messages = session.deriveMessages()
      const transcript = renderTranscript(messages)
      // 证据必须是「用户/对方」说过的话：助手自己的输出、桥注入的通道说明都不能
      // 当原话证据（renderTranscript 已去掉通道说明，这里再只保留 user 行）。
      const userTranscript = renderTranscript((messages ?? []).filter((message) => message?.role === 'user'))
      if (transcript.length < 60) {
        store.setWatermark(session.id, session.seq)
        return { ok: true, added: 0, reason: 'too-short' }
      }

      const principal = principalFor(session.id, scope)
      const contactEntry = isContactScope ? contacts?.get?.(session.id) : null
      // 群助手不自动演化：群角色由 owner 固定。
      if (isContactScope && contactEntry?.kind === 'room') {
        return { ok: false, reason: 'room-no-persona' }
      }
      let persona = activePersona(scope, session.id)
      // 联系人借用 owner 人格时，不把 owner 的规则当作子助手已有规则。
      if (isContactScope && persona && persona.principal !== principal) persona = null
      // 0.27：联系人有默认轻角色；演化前确保档案存在，避免第一轮提案无处可写。
      if (isContactScope && !persona && contactEntry) {
        try {
          persona = ensureContactPersona({ personas, contacts, settings, entry: contactEntry, now })
        } catch { /* 建档案失败只影响自动应用 */ }
      }
      // dormant 标签不写进「已有规则」，这样重新出现时模型会再提一次，再被唤醒。
      const existing = (persona?.traits ?? [])
        .filter((trait) => trait.status === 'active')
        .map((trait) => `- ${trait.text}`)
        .join('\n')
      const maxProposals = Math.max(1, Math.min(Number(cfg.maxProposalsPerRun) || 3, 10))
      const output = await streamText(
        llm,
        provider,
        model,
        `${buildPersonaEvolutionPrompt(maxProposals, existing, { subject: isContactScope ? '对方' : '主人' })}\n\n${transcript}`,
      )
      const parsed = parsePersonaProposals(output)
      const minConfidence = Number.isFinite(Number(cfg.minConfidence)) ? Number(cfg.minConfidence) : 0.6
      const autoConfidence = Number.isFinite(Number(cfg.contactAutoConfidence)) ? Number(cfg.contactAutoConfidence) : 0.85
      const maxAutoPerDay = Number.isFinite(Number(cfg.contactMaxAutoPerDay)) ? Number(cfg.contactMaxAutoPerDay) : 2
      const maxTraits = Number.isFinite(Number(cfg.contactMaxTraits)) ? Number(cfg.contactMaxTraits) : 8
      const globalLimit = Number.isFinite(Number(cfg.contactGlobalDailyLimit)) ? Number(cfg.contactGlobalDailyLimit) : 20
      const evidenceThreshold = Number.isFinite(Number(cfg.contactEvidenceThreshold))
        ? Math.max(2, Math.trunc(Number(cfg.contactEvidenceThreshold)))
        : 3
      const dormantDays = Number.isFinite(Number(cfg.contactDormantDays))
        ? Math.max(1, Math.trunc(Number(cfg.contactDormantDays)))
        : 30
      const autonomousTags = new Set(AUTONOMOUS_TRAIT_TAGS)
      const knownProposals = store.list({ status: 'pending' })
        .filter((item) => item.principal === principal)
        .map((item) => item.text)
      // 只拿当前主体可见的记忆做「像用户事实」检查：联系人的演化不该被其它
      // 联系人或 owner 的私密正文影响（既是隔离，也是 CPU 开销）。
      const knownFacts = (isContactScope
        ? visibleEntries(memoryStore?.list?.() ?? [], {
          principal, sessionId: session.id, workspace: '',
        })
        : (memoryStore?.list?.() ?? []))
        .map((item) => item.text)
      let added = 0
      let rejected = 0
      let autoApplied = 0
      let autoAddedInRun = 0
      let revived = 0

      for (const fact of parsed) {
        if (added >= maxProposals) break
        if (fact.confidence < minConfidence) { rejected += 1; continue }
        if (looksLikeSecret(fact.text)) { rejected += 1; continue }
        // 证据必须是对话里真实出现过的原话，挡住模型自己润色出来的「证据」；
        // 只查用户行，避免把助手说过的话当成对方原话。
        if (!fact.evidence.every((entry) => appearsIn(userTranscript, entry.quote))) { rejected += 1; continue }
        // 和记忆库高度重合的，多半是「用户事实」，不该进人格。
        if (knownFacts.some((known) => overlapScore(known, fact.text) >= 0.85)) { rejected += 1; continue }

        const tag = normalizeTraitTag(fact.tag, fact.section)
        // 已有相似标签：默认拒绝重复追加；只有 dormant 的 auto 标签会被新证据唤醒。
        const similarTrait = (persona?.traits ?? []).find((trait) =>
          trait.status !== 'retired' && overlapScore(trait.text, fact.text) >= 0.8)
        if (similarTrait) {
          const canWake = isContactScope && auto && similarTrait.status === 'dormant'
            && similarTrait.source === 'auto' && !similarTrait.pinned
          if (!canWake) { rejected += 1; continue }
          const woken = personas.bumpTrait(persona.id, similarTrait.id, {
            evidence: fact.evidence,
            confidence: fact.confidence,
            at,
          })
          if (woken?.woke) {
            revived += 1
            persona = woken.item
            audit?.append?.({
              action: 'persona.auto.revive',
              target: similarTrait.id,
              detail: { principal, tag: similarTrait.tag },
            })
          } else {
            rejected += 1
          }
          continue
        }
        // owner / 手动演化仍然不允许相似提案刷屏；联系人自动演化要允许
        // 同类证据第 1–2 次进队列，第 3 次才升 active（R6 三次成规）。
        if (!(isContactScope && auto) && knownProposals.some((proposal) => overlapScore(proposal, fact.text) >= 0.8)) {
          rejected += 1
          continue
        }

        const priorSimilar = (isContactScope && auto)
          ? store.list({ status: 'pending' }).filter((proposal) =>
            proposal.principal === principal
            && normalizeTraitTag(proposal.tag, proposal.section) === tag
            && overlapScore(proposal.text, fact.text) >= 0.8)
          : []
        const result = store.add({
          principal,
          personaId: persona?.id ?? '',
          source: isContactScope ? (auto ? 'auto' : 'manual') : undefined,
          ...fact,
          tag,
        })
        if (result.deduped) { rejected += 1; continue }
        added += 1
        knownProposals.push(fact.text)

        // 子助手自动写入：只碰可自由演化的类别，且受「三次成规 / 每人每天 /
        // 全局每天 / active 上限 / 手改锁」约束。边界/身份只能 owner 手写（R7）。
        if (!isContactScope || !auto) continue
        if (!autonomousTags.has(tag)) continue
        if (fact.confidence < autoConfidence) continue
        const entry = contacts?.get?.(session.id)
        if (!entry || entry.kind === 'room') continue
        if (!persona) {
          try {
            persona = ensureContactPersona({ personas, contacts, settings, entry, now })
          } catch { /* 建档案失败就留在队列 */ }
          if (!persona) continue
        }
        if (Number(persona.lockedUntil) > at) continue
        // R6 三次成规：前两次只进 candidate；第 3 次且置信度达标才升 active。
        const occurrenceCount = priorSimilar.length + 1
        if (occurrenceCount < evidenceThreshold) continue
        if (activeTraitCount(persona) + autoAddedInRun >= maxTraits) continue
        if (autoAppliedToday(persona, at) >= maxAutoPerDay) continue
        if (globalAutoAppliedToday(at) >= globalLimit) continue
        // 证据合并：前两次候选的原话 + 这一次，最多 3 条。
        const mergedEvidence = [
          ...priorSimilar.flatMap((proposal) => proposal.evidence ?? []),
          ...fact.evidence,
        ].filter((item) => item && item.quote).slice(-3)
        const applied = personas.addTraits(persona.id, [{
          ...fact,
          tag,
          evidence: mergedEvidence,
          evidenceCount: occurrenceCount,
          source: 'auto',
        }], {
          at,
          reason: `自动演化（第 ${occurrenceCount} 次成规）`,
          proposalIds: [result.item.id, ...priorSimilar.map((proposal) => proposal.id)],
        })
        if (applied.added) {
          store.decide(result.item.id, 'applied')
          for (const proposal of priorSimilar) store.decide(proposal.id, 'applied')
          autoApplied += 1
          autoAddedInRun += 1
          persona = applied.item
          audit?.append?.({
            action: 'persona.auto.apply',
            target: applied.item.traits[applied.item.traits.length - 1]?.id || applied.item.id,
            // 审计只留动作与归属，不抄联系人的标签正文。
            detail: { principal, confidence: fact.confidence, section: fact.section, tag, evidenceCount: occurrenceCount },
          })
        } else {
          store.decide(result.item.id, 'dropped')
        }
      }

      // R6：这次演化结束后顺手跑一次休眠；只动 auto、未钉住、30 天没出现的标签。
      if (isContactScope) {
        try { personas.refreshDormant({ days: dormantDays, at }) } catch { /* 休眠失败不影响主流程 */ }
      }

      store.setWatermark(session.id, session.seq)
      // owner auto 模式：只自动应用 style 高置信一条；手改锁期内一律不碰。
      if (added > 0 && cfg.mode === 'auto' && scope === 'owner') {
        const current = activePersona('owner')
        const locked = Number(current?.lockedUntil) > now()
        if (current && !locked) {
          const targets = store.list({ status: 'pending' })
            .filter((item) => item.principal === 'owner' && item.section === 'style' && item.confidence >= 0.85)
            .slice(0, 1)
          if (targets.length) {
            const applied = personas.addTraits(current.id, targets, {
              at: now(),
              reason: '自动应用（style，置信度 ≥0.85）',
              proposalIds: targets.map((item) => item.id),
            })
            for (const item of targets) store.decide(item.id, 'applied')
            autoApplied = applied.added
          }
        }
      }
      lastError = ''
      const result = {
        ok: true,
        scope,
        principal,
        added,
        rejected,
        autoApplied,
        revived,
        found: parsed.length,
        rawChars: output.length,
        sessionId: session.id,
      }
      store.recordRun(result)
      return result
    } catch (error) {
      lastError = String(error?.message ?? error)
      const result = { ok: false, reason: error?.code === 'timeout' ? 'timeout' : 'error', error: lastError }
      store.recordRun(result)
      try { logger?.warn?.(`[dsh-memory] 人格演化失败：${lastError}`) } catch { /* 日志失败不影响 */ }
      return result
    } finally {
      running = false
    }
  }

  /** 子助手自动演化：定时器调用；只处理有新消息、且达到门槛的联系人。 */
  async function runContactAuto() {
    const cfg = config()
    if (!cfg.contactAuto) return { ok: true, reason: 'disabled' }
    if (!ready()) return { ok: false, reason: 'not-ready' }
    if (running) return { ok: false, reason: 'busy' }
    if (lastAutoAt && now() - lastAutoAt < Math.max(60_000, Number(cfg.contactIntervalMs) || 600_000)) {
      return { ok: true, reason: 'interval' }
    }
    const picked = await findAutoContact()
    lastAutoAt = now()
    if (!picked) {
      lastAutoResult = { ok: true, reason: 'no-activity' }
      return lastAutoResult
    }
    const result = await runOnce({ force: true, scope: 'contact', auto: true, presetSession: picked })
    lastAutoResult = result
    return result
  }

  function start(intervalMs = DEFAULT_EVOLVE_INTERVAL_MS) {
    if (timer) return () => {}
    timer = setInterval(() => { runOnce().catch(() => {}) }, Math.max(60_000, Number(intervalMs) || DEFAULT_EVOLVE_INTERVAL_MS))
    timer.unref?.()
    return () => {
      if (timer) clearInterval(timer)
      timer = null
    }
  }

  function status() {
    const saved = store.status()
    const pending = store.list({ status: 'pending' })
    return {
      ready: ready(),
      enabled: config().enabled === true,
      mode: config().mode || 'observe',
      running,
      lastError,
      lastRunAt: saved.lastRunAt,
      lastResult: saved.lastResult,
      pending: saved.pending,
      pendingOwner: pending.filter((item) => item.principal === 'owner').length,
      pendingContact: pending.filter((item) => item.principal && item.principal !== 'owner').length,
      contactAuto: config().contactAuto === true,
      lastAutoAt,
      lastAutoResult,
    }
  }

  return { setDeps, runOnce, runContactAuto, start, status }
}

/**
 * 候选队列：模型提议 / 空闲提炼的落点。
 *
 * 候选不是记忆——不注入、不检索、不算条数；确认后才搬进 memories.json。
 * 过期条目在读取时顺手清理，不用后台任务。
 */

import { parseJsonText, renameWithRetry } from './jsonx.js'
import { randomBytes } from 'node:crypto'
import { mkdirSync, readFileSync, renameSync, statSync, writeFileSync } from 'node:fs'
import { dirname, resolve } from 'node:path'

import {
  deriveSummary,
  newId,
  normalizeAliases,
  normalizeKind,
  normalizeScope,
  normalizeTags,
  normalizeText,
  normalizeFactKey,
  normalizeNamespace,
  normalizeEvidence,
  assertFieldLimits,
  MAX_SUMMARY_CHARS,
} from './store/entry.js'
import { assertNoSecret } from './secret.js'
import { withFileLock } from './fslock.js'

const CANDIDATE_SCHEMA = 1
const DAY = 86_400_000

/** 候选去重也只在同一范围/主体内做，避免联系人 A 的提议命中 B 或 owner 的候选。 */
function sameDedupeScope(item, draft) {
  if (item.scope !== draft.scope) return false
  const left = String(item.namespace ?? '')
  const right = String(draft.namespace ?? '')
  if (left && right && left !== right) return false
  if (draft.scope === 'session') {
    if (item.sessionId === draft.sessionId) return true
    // 同一主体不同分段：候选去重同样按主体算。
    return Boolean(right)
      && right === left
      && (right.startsWith('contact:') || right.startsWith('room:'))
  }
  if (draft.scope === 'workspace') return item.workspace === draft.workspace
  return true
}

function emptyState() {
  return { version: CANDIDATE_SCHEMA, items: [] }
}

function normalizeCandidate(raw, { now, ttlDays }) {
  if (!raw || typeof raw !== 'object') return null
  const text = normalizeText(raw.text)
  if (!text) return null
  const createdAt = Number(raw.createdAt) > 0 ? Number(raw.createdAt) : now()
  const scope = normalizeScope(raw.scope)
  return {
    id: typeof raw.id === 'string' && raw.id ? raw.id : newId('cand'),
    kind: normalizeKind(raw.kind),
    scope,
    namespace: normalizeNamespace(raw.namespace),
    workspace: normalizeText(raw.workspace),
    summary: normalizeText(raw.summary).slice(0, MAX_SUMMARY_CHARS) || deriveSummary(text),
    text,
    tags: normalizeTags(raw.tags),
    aliases: normalizeAliases(raw.aliases),
    factKey: normalizeFactKey(raw.factKey),
    // 冲突检测把「候选取代旧记忆」先记在这里，候选确认后再落到旧条目上；
    // 避免指向 cand_* 的指针悬空、把旧记忆永久挤出注入。
    supersedes: normalizeText(raw.supersedes).slice(0, 40),
    evidence: normalizeEvidence(raw.evidence),
    reason: normalizeText(raw.reason),
    confidence: Number.isFinite(Number(raw.confidence)) ? Math.min(1, Math.max(0, Number(raw.confidence))) : null,
    source: raw.source === 'auto' ? 'auto' : 'model',
    // 候选的 sessionId 兼作「来源会话」与「会话范围的目标会话」。
    sessionId: typeof raw.sessionId === 'string' ? raw.sessionId : '',
    originSessionId: normalizeText(raw.originSessionId),
    originChannel: normalizeText(raw.originChannel),
    createdAt,
    expiresAt: Number(raw.expiresAt) > 0 ? Number(raw.expiresAt) : createdAt + ttlDays * DAY,
  }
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
    try { renameSync(file, `${file}.broken-${Date.now()}`) } catch { /* 坏文件不影响记忆库 */ }
    return emptyState()
  }
  const items = Array.isArray(parsed?.items)
    ? parsed.items.map((item) => normalizeCandidate(item, options)).filter(Boolean)
    : []
  return { version: Number(parsed?.version) || CANDIDATE_SCHEMA, items }
}

function fileStamp(file) {
  try {
    const stat = statSync(file)
    return `${stat.mtimeMs}:${stat.size}`
  } catch {
    return ''
  }
}

export function createCandidateStore(file, { now = () => Date.now(), ttlDays = 14, getTtlDays } = {}) {
  const path = resolve(file)
  mkdirSync(dirname(path), { recursive: true })

  const resolveTtl = () => {
    const value = Number(getTtlDays?.())
    return Number.isInteger(value) && value > 0 ? value : ttlDays
  }
  const options = { now, ttlDays }
  let state = readState(path, options)
  let stamp = fileStamp(path)

  function refresh() {
    const next = fileStamp(path)
    if (next === stamp) return
    state = readState(path, options)
    stamp = next
  }

  function write(items) {
    const next = { version: CANDIDATE_SCHEMA, items }
    const tmp = `${path}.tmp-${process.pid}-${randomBytes(3).toString('hex')}`
    writeFileSync(tmp, `${JSON.stringify(next, null, 2)}\n`, { encoding: 'utf8', mode: 0o600 })
    renameWithRetry(tmp, path)
    state = next
    stamp = fileStamp(path)
  }

  /** 过期清理：读的时候顺手做，不需要定时器。调用方必须已持锁。 */
  function purgeLocked() {
    const at = now()
    const live = state.items.filter((item) => item.expiresAt > at)
    if (live.length !== state.items.length) write(live)
  }

  return {
    path,

    list() {
      // 清理过期候选是写操作，必须和 add/remove 用同一把跨进程锁；否则 A 进程
      // 的 list() 可能把 B 进程刚 add 的候选覆盖掉。
      return withFileLock(path, () => {
        refresh()
        purgeLocked()
        return state.items.slice()
      })
    },

    count() {
      return this.list().length
    },

    get(id) {
      return this.list().find((item) => item.id === id) ?? null
    },

    /** 同文只留一条；过期清理后返回新队列。 */
    add(input = {}) {
      return withFileLock(path, () => {
        refresh()
        purgeLocked()
        const text = normalizeText(input.text)
        if (!text) throw new Error('候选内容不能为空')
        const maxTextChars = input.maxTextChars ?? 2000
        if (text.length > maxTextChars) {
          throw new Error(`候选正文 ${text.length} 字，超过上限 ${maxTextChars}`)
        }
        assertNoSecret({ text, summary: input.summary, evidence: input.evidence, tags: input.tags, aliases: input.aliases, links: input.links, factKey: input.factKey })
        assertFieldLimits(input)
        const item = normalizeCandidate({ ...input, text, createdAt: now() }, { now, ttlDays: resolveTtl() })
        const key = text.toLowerCase()
        const existing = state.items.find((entry) => (
          sameDedupeScope(entry, item) && entry.text.toLowerCase() === key
        ))
        if (existing) return { item: existing, deduped: true }

        write([...state.items, item])
        return { item, deduped: false }
      })
    },

    remove(id) {
      return withFileLock(path, () => {
        refresh()
        const items = state.items.filter((item) => item.id !== id)
        if (items.length === state.items.length) return false
        write(items)
        return true
      })
    },

    /** 只改一条候选的元数据（如冲突检测写入 supersedes），不改队列顺序。 */
    update(id, patch = {}) {
      return withFileLock(path, () => {
        refresh()
        purgeLocked()
        const index = state.items.findIndex((item) => item.id === id)
        if (index === -1) return null
        const item = normalizeCandidate(
          { ...state.items[index], ...patch, id },
          { now, ttlDays: resolveTtl() },
        )
        const items = state.items.slice()
        items[index] = item
        write(items)
        return item
      })
    },

    clear() {
      return withFileLock(path, () => {
        refresh()
        const n = state.items.length
        write([])
        return n
      })
    },
  }
}

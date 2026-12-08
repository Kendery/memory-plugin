/**
 * JSON 存储适配器：一个文件 + 原子写。
 *
 * 为什么不用数据库：第一版要能脱离宿主单测、能让人直接打开文件改。
 * 写入用临时文件 + rename；读之前比对 mtime，所以手工编辑也能被下一次请求看见。
 */

import { mkdirSync, readFileSync, renameSync, statSync, writeFileSync } from 'node:fs'
import { randomBytes } from 'node:crypto'
import { dirname, resolve } from 'node:path'

import {
  SCHEMA_VERSION,
  assertFieldLimits,
  deriveSummary,
  isExpired,
  markSameFactKey,
  normalizeFactKey,
  normalizeEntry,
  normalizeText,
} from './entry.js'
import { searchItems } from '../score.js'
import { parseJsonText, renameWithRetry } from '../jsonx.js'
import { assertNoSecret } from '../secret.js'
import { withFileLock } from '../fslock.js'

const TOUCH_INTERVAL = 5 * 60_000

function emptyState() {
  return { version: SCHEMA_VERSION, items: [] }
}

/**
 * 去重只在同一范围内做：global 与 global、workspace 与同一路径、
 * session 与同一会话。0.27 起再按 namespace 隔离：子助手 A 的私密记忆
 * 不会命中子助手 B / owner / 群。
 *
 * 旧数据 namespace 为空：此时退回旧的 scope 规则，避免升级后同一条事实
 * 因为「新写入带 namespace、旧条目没带」而被重复写一遍。
 */
function sameNamespace(item, draft) {
  const left = String(item.namespace ?? '')
  const right = String(draft.namespace ?? '')
  return !left || !right || left === right
}

function sameDedupeScope(item, draft) {
  if (!sameNamespace(item, draft)) return false
  if (item.scope !== draft.scope) return false
  if (draft.scope === 'session') {
    if (item.sessionId === draft.sessionId) return true
    // 同一联系人/群的不同分段：仍算同一范围，避免开新段后重复记同一件事。
    const namespace = String(draft.namespace ?? '')
    return Boolean(namespace)
      && namespace === String(item.namespace ?? '')
      && (namespace.startsWith('contact:') || namespace.startsWith('room:'))
  }
  if (draft.scope === 'workspace') return item.workspace === draft.workspace
  return true
}

function readState(file, now) {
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
    // 文件坏了：留证据，然后从空库开始，绝不静默覆盖。
    try { renameSync(file, `${file}.broken-${Date.now()}`) } catch { /* 备份失败也让插件活着 */ }
    return emptyState()
  }
  const items = Array.isArray(parsed?.items)
    ? parsed.items.map((item) => normalizeEntry(item, { now })).filter(Boolean)
    : []
  return { version: Number(parsed?.version) || SCHEMA_VERSION, items }
}

function fileStamp(file) {
  try {
    const stat = statSync(file)
    return `${stat.mtimeMs}:${stat.size}`
  } catch {
    return ''
  }
}

export function createJsonStore(file, { now = () => Date.now() } = {}) {
  const path = resolve(file)
  mkdirSync(dirname(path), { recursive: true })

  const loadStartedAt = Date.now()
  let state = readState(path, now)
  const initialLoadMs = Date.now() - loadStartedAt
  let stamp = fileStamp(path)
  let lastLoadMs = initialLoadMs
  let lastWriteMs = 0
  let maxWriteMs = 0
  let writeCount = 0
  let writeTotalMs = 0

  function refresh() {
    const next = fileStamp(path)
    if (next === stamp) return
    const startedAt = Date.now()
    state = readState(path, now)
    lastLoadMs = Date.now() - startedAt
    stamp = next
  }

  function write(next) {
    const startedAt = Date.now()
    const tmp = `${path}.tmp-${process.pid}-${randomBytes(3).toString('hex')}`
    writeFileSync(tmp, `${JSON.stringify(next, null, 2)}\n`, { encoding: 'utf8', mode: 0o600 })
    renameWithRetry(tmp, path)
    state = next
    stamp = fileStamp(path)
    lastWriteMs = Date.now() - startedAt
    maxWriteMs = Math.max(maxWriteMs, lastWriteMs)
    writeCount += 1
    writeTotalMs += lastWriteMs
  }

  function all() {
    refresh()
    return state.items.slice()
  }

  const store = {
    adapter: 'json',
    path,
    stats() {
      return {
        adapter: 'json',
        path,
        count: state.items.length,
        initialLoadMs,
        lastLoadMs,
        lastWriteMs,
        maxWriteMs,
        writeCount,
        avgWriteMs: writeCount ? Math.round((writeTotalMs / writeCount) * 10) / 10 : 0,
      }
    },

    list() {
      return all()
    },

    count() {
      return all().length
    },

    /**
     * 每轮注入用的有界候选池：置顶 + 最近 + 最新交接。
     * 不再把全库 list 给 renderPrompt；超出池的历史靠 memory_search。
     */
    contextPool({ namespaces = [], limit = 400 } = {}) {
      const items = all()
      const wanted = new Set((namespaces ?? []).filter((value) => value !== undefined))
      const pool = wanted.size
        ? items.filter((item) => wanted.has(String(item.namespace ?? '')))
        : items
      const sorted = pool.slice().sort((a, b) => {
        if (Boolean(b.pinned) !== Boolean(a.pinned)) return b.pinned ? 1 : -1
        return (Number(b.updatedAt) || 0) - (Number(a.updatedAt) || 0)
      })
      const out = sorted.slice(0, Math.max(1, Number(limit) || 400))
      const handoff = items
        .filter((item) => (item.tags ?? []).some((tag) => tag === 'handoff' || tag === '交接'))
        .sort((a, b) => (Number(b.updatedAt) || 0) - (Number(a.updatedAt) || 0))[0]
      if (handoff && !out.some((item) => item.id === handoff.id)) out.push(handoff)
      return out
    },

    /**
     * 记录「被用过」：memory_read / 检索命中时调用，供给记忆体检判断长期未用。
     * 同一 5 分钟内重复命中不重复写盘；不改 updatedAt，避免把旧条目顶到最近注入。
     *
     * kind（0.26 S3）：
     *   - read   = 真正读了正文；
     *   - expose = 只在检索结果里出现（曝光）；
     *   - any    = 兼容旧调用，两类都计。
     */
    touch(ids, at = now(), kind = 'any') {
      const mode = kind === 'read' || kind === 'expose' ? kind : 'any'
      return withFileLock(path, () => {
        const wanted = new Set((Array.isArray(ids) ? ids : [ids]).map((id) => String(id ?? '')).filter(Boolean))
        if (!wanted.size) return 0
        refresh()
        let changed = 0
        const items = state.items.map((item) => {
          if (!wanted.has(item.id)) return item
          const stamp = mode === 'read' ? item.lastReadAt : mode === 'expose' ? item.lastExposedAt : item.lastUsedAt
          if (stamp && at - stamp < TOUCH_INTERVAL) return item
          changed += 1
          const next = {
            ...item,
            lastUsedAt: at,
            usedAt: at,
            useCount: (Number(item.useCount) || 0) + 1,
          }
          if (mode !== 'expose') {
            next.readCount = (Number(item.readCount) || 0) + 1
            next.lastReadAt = at
          }
          if (mode !== 'read') {
            next.exposeCount = (Number(item.exposeCount) || 0) + 1
            next.lastExposedAt = at
          }
          return next
        })
        if (!changed) return 0
        write({ version: SCHEMA_VERSION, items })
        return changed
      })
    },

    get(id) {
      return all().find((item) => item.id === id) ?? null
    },

    /** 去重按正文（忽略大小写与空白）；命中就返回原来那条，不写盘。 */
    add(input = {}) {
      return withFileLock(path, () => {
        const clean = normalizeText(input.text)
        if (!clean) throw new Error('记忆内容不能为空')
        const maxTextChars = input.maxTextChars ?? 2000
        if (clean.length > maxTextChars) {
          throw new Error(`记忆正文 ${clean.length} 字，超过上限 ${maxTextChars}`)
        }
        // 密钥拦截放在仓储边界：显式写、交接、候选确认、页面写入都会经过这里。
        assertNoSecret({ text: clean, summary: input.summary, evidence: input.evidence, tags: input.tags, aliases: input.aliases, links: input.links, factKey: input.factKey })
        assertFieldLimits(input)
        refresh()
        // 派生记忆（每日记录）需要把 createdAt 落在「那一天」，而不是生成时刻；
        // 只有显式 preserveCreatedAt 才保留，普通写入仍以落库时间为准。
        const createdAt = input.preserveCreatedAt && Number(input.createdAt) > 0
          ? Number(input.createdAt)
          : now()
        const item = normalizeEntry({
          ...input,
          text: clean,
          createdAt,
          updatedAt: now(),
        }, { now })
        const key = clean.toLowerCase()
        const existing = state.items.find((entry) => (
          sameDedupeScope(entry, item)
            && entry.text.toLowerCase() === key
            && entry.feedback?.kind !== 'wrong'
            && !isExpired(entry, now())
        ))
        if (existing) return { item: existing, deduped: true }
        // M-01：同键新条目落库时，把仍有效的旧版本标成「可能已被取代」（软指针，不失效）。
        const { items: nextItems, superseded } = markSameFactKey([...state.items, item], item, { at: item.createdAt })
        write({ version: SCHEMA_VERSION, items: nextItems })
        return { item, deduped: false, superseded }
      })
    },

    /** 从导出文件恢复：保留 id/时间戳/来源，按 id 去重；整批只写一次盘。 */
    importItems(rawItems, { maxTextChars = 2000, dedupeText = false } = {}) {
      return withFileLock(path, () => {
      if (!Array.isArray(rawItems)) throw new Error('导入内容必须是数组')
      refresh()
      const ids = new Set(state.items.map((item) => item.id))
      const texts = new Set(state.items.map((item) => item.text.toLowerCase()))
      const accepted = []
      const errors = []
      for (const [index, raw] of rawItems.entries()) {
        try {
          assertFieldLimits(raw ?? {})
        } catch (error) {
          errors.push({ index, id: raw?.id, reason: 'field-too-long' })
          continue
        }
        const item = normalizeEntry(raw, { now })
        if (!item) {
          errors.push({ index, reason: 'empty' })
          continue
        }
        if (item.text.length > maxTextChars) {
          errors.push({ index, id: item.id, reason: 'too-long' })
          continue
        }
        // 导入的 id 会进内存/UI/关联；超长 id 不应被接受。
        if (item.id.length > 120) {
          errors.push({ index, id: item.id.slice(0, 40), reason: 'id-too-long' })
          continue
        }
        try {
          assertNoSecret(item)
        } catch {
          errors.push({ index, id: item.id, reason: 'secret' })
          continue
        }
        if (ids.has(item.id)) {
          errors.push({ index, id: item.id, reason: 'duplicate-id' })
          continue
        }
        if (dedupeText && texts.has(item.text.toLowerCase())) {
          errors.push({ index, id: item.id, reason: 'duplicate-text' })
          continue
        }
        ids.add(item.id)
        texts.add(item.text.toLowerCase())
        accepted.push(item)
      }
      if (accepted.length) {
        write({ version: SCHEMA_VERSION, items: [...state.items, ...accepted] })
      }
      return {
        total: rawItems.length,
        imported: accepted.length,
        skipped: rawItems.length - accepted.length,
        errors: errors.slice(0, 20),
        items: accepted,
      }
      })
    },

    update(id, patch = {}) {
      return withFileLock(path, () => {
      refresh()
      const index = state.items.findIndex((item) => item.id === id)
      if (index === -1) return null
      const current = state.items[index]
      const maxTextChars = patch.maxTextChars ?? 2000
      const text = patch.text === undefined ? current.text : normalizeText(patch.text)
      if (!text) throw new Error('记忆内容不能为空')
      if (text.length > maxTextChars) {
        throw new Error(`记忆正文 ${text.length} 字，超过上限 ${maxTextChars}`)
      }
      const textChanged = text !== current.text
      // 正文或事实键被改过：旧的「可能被取代」指针不再成立，清掉，避免误导检索。
      const clearSupersedeHint = textChanged
        || (patch.factKey !== undefined && normalizeFactKey(patch.factKey) !== current.factKey)
      const summary = patch.summary === undefined
        ? (textChanged ? deriveSummary(text) : current.summary)
        : (normalizeText(patch.summary) || deriveSummary(text))
      // 编辑正文 = 用户在用行动否认「这条不对」的旧判断：
      // 清掉 wrong 并恢复强度，但保留历史（记一条 clear + 原因），不做静默删除。
      const clearWrong = textChanged
        && patch.feedback === undefined
        && current.feedback?.kind === 'wrong'
      const feedback = clearWrong ? null : (patch.feedback === undefined ? current.feedback : patch.feedback)
      const feedbackHistory = clearWrong
        ? [...(current.feedbackHistory ?? []), {
          kind: 'clear',
          at: now(),
          note: '正文已修改，清除「不对」标记',
          sessionId: '',
        }].slice(-20)
        : (patch.feedbackHistory === undefined ? current.feedbackHistory : patch.feedbackHistory)
      const strength = clearWrong
        ? (current.feedback?.previousStrength ?? 1)
        : (patch.strength === undefined ? current.strength : patch.strength)
      assertNoSecret({
        text: textChanged ? text : '',
        summary: patch.summary === undefined && !textChanged ? '' : summary,
        evidence: patch.evidence,
        tags: patch.tags,
        aliases: patch.aliases,
        links: patch.links,
        factKey: patch.factKey,
      })
      assertFieldLimits({
        summary: patch.summary === undefined && !textChanged ? '' : summary,
        tags: patch.tags,
        aliases: patch.aliases,
        links: patch.links,
        factKey: patch.factKey,
      })

      const next = normalizeEntry({
        ...current,
        ...patch,
        text,
        summary,
        feedback,
        feedbackHistory,
        strength,
        ...(clearSupersedeHint ? { possibleSupersededBy: '', possibleSupersededAt: 0 } : {}),
        updatedAt: now(),
      }, { now })
      const items = state.items.slice()
      items[index] = next
      write({ version: SCHEMA_VERSION, items })
      return next
      })
    },

    /**
     * 只打「可能已被取代」软指针/归档标签，不改正文与 updatedAt。
     * 交接保留策略需要它：批量标记旧交接时不能把它们刷成「最新」。
     */
    markSuperseded(id, by, at = now(), tags = []) {
      return withFileLock(path, () => {
        refresh()
        const index = state.items.findIndex((item) => item.id === String(id ?? ''))
        if (index === -1) return null
        const current = state.items[index]
        const nextTags = [...new Set([...(current.tags ?? []), ...(Array.isArray(tags) ? tags : [])])]
        const next = normalizeEntry({
          ...current,
          possibleSupersededBy: String(by ?? ''),
          possibleSupersededAt: Number(at) || now(),
          tags: nextTags,
        }, { now })
        if (!next) return null
        const items = state.items.slice()
        items[index] = next
        write({ version: SCHEMA_VERSION, items })
        return next
      })
    },

    remove(id) {
      return withFileLock(path, () => {
      refresh()
      const items = state.items.filter((item) => item.id !== id)
      if (items.length === state.items.length) return false
      write({ version: SCHEMA_VERSION, items })
      return true
      })
    },

    /** 检索是适配器职责：JSON 用内存打分，未来 SQLite 换成 FTS5 rank。 */
    search(query, { limit = 8, aliasGroups } = {}) {
      return searchItems(all(), query, { limit, now: now(), aliasGroups })
    },
  }

  return store
}

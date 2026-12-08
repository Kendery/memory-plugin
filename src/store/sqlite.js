/**
 * SQLite 存储适配器（0.44.0）。
 *
 * 目标：保持与 JSON 适配器相同的 store 接口和检索行为，只把「全量文件重写 +
 * 内存倒排」换成「行级写入 + SQLite 词元倒排」。中文仍走现有 tokenize/打分，
 * 不在这里另写一套排序，避免结果漂移。
 *
 * 用 Node 24 内置 node:sqlite（DatabaseSync），不引原生依赖；FTS5 可用但
 * 第一版不用它替换打分，只作为后续可选加速。
 */

import { DatabaseSync } from 'node:sqlite'
import { chmodSync, existsSync, mkdirSync, statSync, unlinkSync } from 'node:fs'
import { createHash } from 'node:crypto'
import { dirname, resolve } from 'node:path'

import {
  assertFieldLimits,
  deriveSummary,
  MAX_EVIDENCE_QUOTE,
  markSameFactKey,
  normalizeEntry,
  normalizeFactKey,
  normalizeText,
} from './entry.js'
import { queryChars, searchItems, tokenize } from '../score.js'
import { assertNoSecret } from '../secret.js'

const SCHEMA = 1
const TOUCH_INTERVAL = 5 * 60_000
const CJK = /[\p{Script=Han}\p{Script=Hiragana}\p{Script=Katakana}\p{Script=Hangul}]/u
const FUZZY = /^[a-z][a-z0-9]{4,}$/

export const SQLITE_COLUMNS = Object.freeze([
  'id', 'namespace', 'scope', 'workspace', 'session_id', 'origin_session_id',
  'kind', 'source', 'topic_key', 'summary', 'text', 'text_key', 'tags_json', 'aliases_json', 'links_json',
  'fact_key', 'possible_superseded_by', 'possible_superseded_at',
  'evidence_json', 'feedback_json', 'feedback_history_json', 'pinned', 'strength',
  'last_used_at', 'valid_from', 'invalid_at', 'reviewed_at', 'confirmed_by',
  'shared_with_contacts', 'shared_with_json', 'origin_channel', 'confidence',
  'created_at', 'updated_at', 'use_count', 'used_at', 'expose_count', 'last_exposed_at',
  'read_count', 'last_read_at',
])

const CREATE_TABLE = `CREATE TABLE IF NOT EXISTS memories (
  id TEXT PRIMARY KEY,
  namespace TEXT NOT NULL DEFAULT '',
  scope TEXT NOT NULL DEFAULT 'global',
  workspace TEXT NOT NULL DEFAULT '',
  session_id TEXT NOT NULL DEFAULT '',
  origin_session_id TEXT NOT NULL DEFAULT '',
  kind TEXT NOT NULL DEFAULT 'semantic',
  source TEXT NOT NULL DEFAULT 'manual',
  topic_key TEXT NOT NULL DEFAULT '',
  summary TEXT NOT NULL,
  text TEXT NOT NULL,
  text_key TEXT NOT NULL DEFAULT '',
  tags_json TEXT NOT NULL DEFAULT '[]',
  aliases_json TEXT NOT NULL DEFAULT '[]',
  links_json TEXT NOT NULL DEFAULT '[]',
  fact_key TEXT NOT NULL DEFAULT '',
  possible_superseded_by TEXT NOT NULL DEFAULT '',
  possible_superseded_at INTEGER NOT NULL DEFAULT 0,
  evidence_json TEXT NOT NULL DEFAULT 'null',
  feedback_json TEXT NOT NULL DEFAULT 'null',
  feedback_history_json TEXT NOT NULL DEFAULT '[]',
  pinned INTEGER NOT NULL DEFAULT 0,
  strength REAL NOT NULL DEFAULT 1,
  last_used_at INTEGER NOT NULL DEFAULT 0,
  valid_from INTEGER,
  invalid_at INTEGER,
  reviewed_at INTEGER,
  confirmed_by TEXT NOT NULL DEFAULT '',
  shared_with_contacts INTEGER NOT NULL DEFAULT 0,
  shared_with_json TEXT NOT NULL DEFAULT '[]',
  origin_channel TEXT NOT NULL DEFAULT '',
  confidence REAL,
  created_at INTEGER NOT NULL,
  updated_at INTEGER NOT NULL,
  use_count INTEGER NOT NULL DEFAULT 0,
  used_at INTEGER NOT NULL DEFAULT 0,
  expose_count INTEGER NOT NULL DEFAULT 0,
  last_exposed_at INTEGER NOT NULL DEFAULT 0,
  read_count INTEGER NOT NULL DEFAULT 0,
  last_read_at INTEGER NOT NULL DEFAULT 0
)`

const CREATE_TOKENS = `CREATE TABLE IF NOT EXISTS memory_tokens (
  token TEXT NOT NULL,
  memory_id TEXT NOT NULL,
  weight REAL NOT NULL DEFAULT 1,
  PRIMARY KEY (token, memory_id)
) WITHOUT ROWID`

function parseJson(value, fallback) {
  try {
    const parsed = JSON.parse(value)
    return parsed ?? fallback
  } catch {
    return fallback
  }
}

function jsonText(value, fallback = '[]') {
  try { return JSON.stringify(value ?? JSON.parse(fallback)) } catch { return fallback }
}

function rowToEntry(row, now) {
  if (!row) return null
  const raw = {
    id: row.id,
    namespace: row.namespace,
    scope: row.scope,
    workspace: row.workspace,
    sessionId: row.session_id,
    originSessionId: row.origin_session_id,
    kind: row.kind,
    source: row.source,
    topicKey: row.topic_key,
    summary: row.summary,
    text: row.text,
    tags: parseJson(row.tags_json, []),
    aliases: parseJson(row.aliases_json, []),
    links: parseJson(row.links_json, []),
    factKey: row.fact_key,
    possibleSupersededBy: row.possible_superseded_by,
    possibleSupersededAt: row.possible_superseded_at,
    evidence: parseJson(row.evidence_json, null),
    feedback: parseJson(row.feedback_json, null),
    feedbackHistory: parseJson(row.feedback_history_json, []),
    pinned: Number(row.pinned) === 1,
    strength: row.strength,
    lastUsedAt: row.last_used_at,
    validFrom: row.valid_from,
    invalidAt: row.invalid_at,
    reviewedAt: row.reviewed_at,
    confirmedBy: row.confirmed_by,
    sharedWithContacts: Number(row.shared_with_contacts) === 1,
    sharedWith: parseJson(row.shared_with_json, []),
    originChannel: row.origin_channel,
    confidence: row.confidence,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
    useCount: row.use_count,
    usedAt: row.used_at,
    exposeCount: row.expose_count,
    lastExposedAt: row.last_exposed_at,
    readCount: row.read_count,
    lastReadAt: row.last_read_at,
  }
  return normalizeEntry(raw, { now })
}

function entryParams(item) {
  return [
    item.id, item.namespace ?? '', item.scope ?? 'global', item.workspace ?? '',
    item.sessionId ?? '', item.originSessionId ?? '', item.kind, item.source,
    item.topicKey ?? '', item.summary, item.text,
    normalizeText(item.text).toLowerCase(), jsonText(item.tags, '[]'), jsonText(item.aliases, '[]'), jsonText(item.links, '[]'),
    item.factKey ?? '', item.possibleSupersededBy ?? '', Number(item.possibleSupersededAt) || 0,
    jsonText(item.evidence, 'null'), jsonText(item.feedback, 'null'), jsonText(item.feedbackHistory, '[]'),
    item.pinned ? 1 : 0, Number(item.strength) || 0, Number(item.lastUsedAt) || 0,
    item.validFrom ?? null, item.invalidAt ?? null, item.reviewedAt ?? null,
    item.confirmedBy ?? '', item.sharedWithContacts ? 1 : 0, jsonText(item.sharedWith, '[]'),
    item.originChannel ?? '', item.confidence ?? null,
    Number(item.createdAt) || 0, Number(item.updatedAt) || 0,
    Number(item.useCount) || 0, Number(item.usedAt) || 0,
    Number(item.exposeCount) || 0, Number(item.lastExposedAt) || 0,
    Number(item.readCount) || 0, Number(item.lastReadAt) || 0,
  ]
}

const INSERT_SQL = `INSERT INTO memories (${SQLITE_COLUMNS.join(', ')})
  VALUES (${SQLITE_COLUMNS.map(() => '?').join(', ')})`

const UPDATE_SQL = `UPDATE memories SET ${SQLITE_COLUMNS.slice(1).map((column) => `${column} = ?`).join(', ')}
  WHERE id = ?`

function tokensFor(item) {
  const hay = `${item.summary ?? ''} ${item.text ?? ''} ${(item.tags ?? []).join(' ')} ${(item.aliases ?? []).join(' ')}`.toLowerCase()
  const set = new Set(tokenize(hay))
  for (const ch of hay) if (CJK.test(ch)) set.add(ch)
  return [...set]
}

function editDistance(a, b) {
  if (a === b) return 0
  if (Math.abs(a.length - b.length) > 1) return 2
  const previous = Array.from({ length: b.length + 1 }, (_, index) => index)
  for (let i = 1; i <= a.length; i += 1) {
    let diagonal = previous[0]
    previous[0] = i
    for (let j = 1; j <= b.length; j += 1) {
      const above = previous[j]
      previous[j] = Math.min(previous[j] + 1, previous[j - 1] + 1, diagonal + (a[i - 1] === b[j - 1] ? 0 : 1))
      diagonal = above
    }
  }
  return previous[b.length]
}

function escapeLike(value) {
  return String(value).replace(/[\\%_]/g, (ch) => `\\${ch}`)
}

function quoteSqlString(value) {
  return `'${String(value).replace(/'/g, "''")}'`
}

/** 同 JSON 适配器的去重范围；SQL 先按 namespace/scope 粗筛，再在 JS 里精判。 */
function sameDedupeScope(item, draft) {
  const left = String(item.namespace ?? '')
  const right = String(draft.namespace ?? '')
  if (left && right && left !== right) return false
  if (item.scope !== draft.scope) return false
  if (draft.scope === 'session') {
    if (item.sessionId === draft.sessionId) return true
    return Boolean(right)
      && right === left
      && (right.startsWith('contact:') || right.startsWith('room:'))
  }
  if (draft.scope === 'workspace') return item.workspace === draft.workspace
  return true
}

/** 把一个在线 SQLite 库导成一致性快照；备份/演练用，不要求调用方持有 store。 */
export function snapshotSqliteFile(source, target) {
  const from = resolve(source)
  const to = resolve(target)
  mkdirSync(dirname(to), { recursive: true })
  const db = new DatabaseSync(from)
  try {
    db.exec('PRAGMA busy_timeout = 5000')
    try { db.exec('PRAGMA wal_checkpoint(TRUNCATE)') } catch { /* 只读/忙时交给 VACUUM */ }
    try { unlinkSync(to) } catch { /* 不存在 */ }
    db.exec(`VACUUM INTO ${quoteSqlString(to)}`)
    if (process.platform !== 'win32') {
      try { chmodSync(to, 0o600) } catch { /* ignore */ }
    }
  } finally {
    try { db.close() } catch { /* ignore */ }
  }
  return to
}

export function createSqliteStore(file, { now = () => Date.now() } = {}) {
  const path = resolve(file)
  mkdirSync(dirname(path), { recursive: true })
  const loadStartedAt = Date.now()
  const db = new DatabaseSync(path)
  try {
    db.exec('PRAGMA journal_mode = WAL')
    db.exec('PRAGMA synchronous = NORMAL')
    db.exec('PRAGMA busy_timeout = 5000')
    db.exec('PRAGMA foreign_keys = ON')
    db.exec(CREATE_TABLE)
    db.exec(CREATE_TOKENS)
    db.exec('CREATE UNIQUE INDEX IF NOT EXISTS idx_memories_topic ON memories(namespace, scope, topic_key) WHERE topic_key <> \'\'')
    db.exec('CREATE INDEX IF NOT EXISTS idx_memories_recent ON memories(namespace, updated_at DESC)')
    db.exec('CREATE INDEX IF NOT EXISTS idx_memories_pinned ON memories(namespace, pinned, updated_at DESC)')
    db.exec('CREATE INDEX IF NOT EXISTS idx_memories_fact ON memories(namespace, scope, fact_key) WHERE fact_key <> \'\'')
    db.exec('CREATE INDEX IF NOT EXISTS idx_memories_text ON memories(namespace, scope, text_key)')
    db.exec('CREATE TABLE IF NOT EXISTS meta (key TEXT PRIMARY KEY, value TEXT)')
    // 0.44.1：旧版的 memory_tokens 是 rowid 表 + 额外 token 索引，主键前缀已经够查；
    // 重建为 WITHOUT ROWID，删冗余索引。只在 schema<2 时做一次。
    const tokenSql = db.prepare("SELECT sql FROM sqlite_master WHERE type='table' AND name='memory_tokens'").get()?.sql ?? ''
    const schemaRow = db.prepare("SELECT value FROM meta WHERE key='schema_version'").get()
    const schemaVersion = Number(schemaRow?.value) || 0
    let rebuiltTokens = false
    if (tokenSql && !/WITHOUT\s+ROWID/i.test(tokenSql)) {
      db.exec('BEGIN IMMEDIATE')
      try {
        db.exec('ALTER TABLE memory_tokens RENAME TO memory_tokens_old')
        db.exec(CREATE_TOKENS)
        db.exec('INSERT OR REPLACE INTO memory_tokens (token, memory_id, weight) SELECT token, memory_id, weight FROM memory_tokens_old')
        db.exec('DROP TABLE memory_tokens_old')
        db.exec('COMMIT')
        rebuiltTokens = true
      } catch (error) {
        try { db.exec('ROLLBACK') } catch { /* ignore */ }
        throw error
      }
    }
    db.exec('DROP INDEX IF EXISTS idx_tokens_token')
    db.prepare("INSERT INTO meta (key, value) VALUES ('schema_version', '2') ON CONFLICT(key) DO UPDATE SET value='2'").run()
    if (rebuiltTokens || schemaVersion < 2) {
      try { db.exec('VACUUM') } catch { /* 大库忙时下次再压 */ }
    }
  } catch (error) {
    try { db.close() } catch { /* ignore */ }
    throw error
  }
  function secureFiles() {
    if (process.platform === 'win32') return
    for (const file of [path, `${path}-wal`, `${path}-shm`]) {
      try { chmodSync(file, 0o600) } catch { /* 不存在/权限不足不阻塞 */ }
    }
  }
  secureFiles()

  const initialLoadMs = Date.now() - loadStartedAt
  let lastWriteMs = 0
  let maxWriteMs = 0
  let writeCount = 0
  let writeTotalMs = 0
  let lastLoadMs = initialLoadMs

  const sql = {
    all: db.prepare('SELECT * FROM memories ORDER BY rowid ASC'),
    count: db.prepare('SELECT COUNT(*) AS n FROM memories'),
    get: db.prepare('SELECT * FROM memories WHERE id = ?'),
    insert: db.prepare(INSERT_SQL),
    update: db.prepare(UPDATE_SQL),
    remove: db.prepare('DELETE FROM memories WHERE id = ?'),
    deleteTokens: db.prepare('DELETE FROM memory_tokens WHERE memory_id = ?'),
    insertToken: db.prepare('INSERT OR REPLACE INTO memory_tokens (token, memory_id, weight) VALUES (?, ?, 1)'),
    idsByToken: db.prepare('SELECT DISTINCT memory_id FROM memory_tokens WHERE token IN (SELECT value FROM json_each(?))'),
    tokensByPrefix: db.prepare("SELECT DISTINCT token FROM memory_tokens WHERE token LIKE ? ESCAPE '\\'"),
    byIds: db.prepare(`SELECT * FROM memories WHERE id IN (SELECT value FROM json_each(?)) ORDER BY rowid ASC`),
    byNamespace: db.prepare('SELECT * FROM memories WHERE namespace = ? ORDER BY updated_at DESC LIMIT ?'),
    byText: db.prepare("SELECT * FROM memories WHERE (namespace = ? OR namespace = '') AND scope = ? AND text_key = ?"),
    byFact: db.prepare("SELECT * FROM memories WHERE (namespace = ? OR namespace = '') AND scope = ? AND fact_key = ? AND kind = 'semantic' AND fact_key <> ''"),
    byTopic: db.prepare("SELECT * FROM memories WHERE (namespace = ? OR namespace = '') AND scope = ? AND topic_key = ? AND topic_key <> ''"),
    recent: db.prepare('SELECT * FROM memories ORDER BY updated_at DESC LIMIT ?'),
    pinned: db.prepare('SELECT * FROM memories WHERE pinned = 1 ORDER BY updated_at DESC LIMIT ?'),
    pool: db.prepare(`SELECT * FROM memories
      WHERE namespace IN (SELECT value FROM json_each(?))
      ORDER BY pinned DESC, updated_at DESC LIMIT ?`),
    latestHandoff: db.prepare(`SELECT * FROM memories
      WHERE (tags_json LIKE '%"handoff"%' OR tags_json LIKE '%"交接"%')
      ORDER BY updated_at DESC LIMIT 1`),
  }

  function transaction(fn) {
    db.exec('BEGIN IMMEDIATE')
    try {
      const result = fn()
      db.exec('COMMIT')
      secureFiles()
      return result
    } catch (error) {
      try { db.exec('ROLLBACK') } catch { /* ignore */ }
      throw error
    }
  }

  function noteWrite(startedAt) {
    lastWriteMs = Date.now() - startedAt
    maxWriteMs = Math.max(maxWriteMs, lastWriteMs)
    writeCount += 1
    writeTotalMs += lastWriteMs
  }

  function writeTokens(item) {
    sql.deleteTokens.run(item.id)
    for (const token of tokensFor(item)) sql.insertToken.run(token, item.id)
  }

  function insertEntry(item, { tokens = true } = {}) {
    sql.insert.run(...entryParams(item))
    if (tokens) writeTokens(item)
  }

  /** 批量写词元：迁移/导入 5k 条时把 25 万次单行 INSERT 压到几百次多行 INSERT。 */
  function bulkWriteTokens(items) {
    const rows = []
    for (const item of items) for (const token of tokensFor(item)) rows.push([token, item.id])
    for (let index = 0; index < rows.length; index += 200) {
      const chunk = rows.slice(index, index + 200)
      const sqlText = `INSERT OR REPLACE INTO memory_tokens (token, memory_id, weight) VALUES ${chunk.map(() => '(?, ?, 1)').join(', ')}`
      db.prepare(sqlText).run(...chunk.flat())
    }
  }

  function replaceEntry(item, { tokens = true } = {}) {
    const params = entryParams(item)
    sql.update.run(...params.slice(1), item.id)
    // touch/计数器只改元数据，不能重写几百个词元；只有内容/标签变化才重建索引。
    if (tokens) writeTokens(item)
  }

  function list() {
    const startedAt = Date.now()
    const rows = sql.all.all().map((row) => rowToEntry(row, now)).filter(Boolean)
    lastLoadMs = Date.now() - startedAt
    return rows
  }

  function count() {
    return Number(sql.count.get()?.n) || 0
  }

  function contextPool({ namespaces = [], limit = 400 } = {}) {
    const list = (namespaces ?? []).length ? namespaces : ['']
    const rows = sql.pool.all(JSON.stringify(list), Math.max(1, Number(limit) || 400))
    const out = rows.map((row) => rowToEntry(row, now)).filter(Boolean)
    const handoffRow = sql.latestHandoff.get()
    const handoff = rowToEntry(handoffRow, now)
    if (handoff && !out.some((item) => item.id === handoff.id)) out.push(handoff)
    return out
  }

  function get(id) {
    return rowToEntry(sql.get.get(String(id ?? '')), now)
  }

  function textKey(text) {
    return normalizeText(text).toLowerCase()
  }

  function add(input = {}) {
    const startedAt = Date.now()
    const clean = normalizeText(input.text)
    if (!clean) throw new Error('记忆内容不能为空')
    const maxTextChars = input.maxTextChars ?? 2000
    if (clean.length > maxTextChars) throw new Error(`记忆正文 ${clean.length} 字，超过上限 ${maxTextChars}`)
    assertNoSecret({
      text: clean, summary: input.summary, evidence: input.evidence, tags: input.tags,
      aliases: input.aliases, links: input.links, factKey: input.factKey,
    })
    assertFieldLimits(input)
    const createdAt = input.preserveCreatedAt && Number(input.createdAt) > 0 ? Number(input.createdAt) : now()
    const item = normalizeEntry({
      ...input, text: clean, createdAt, updatedAt: now(),
    }, { now })
    return transaction(() => {
      // 派生记忆（每日记忆）直接 add 时也按 topicKey 覆盖，不能撞唯一索引。
      if (item.topicKey) {
        const existing = sql.byTopic.all(item.namespace ?? '', item.scope, item.topicKey)
          .map((row) => rowToEntry(row, now))
          .find((entry) => entry && sameDedupeScope(entry, item))
        if (existing) {
          const next = normalizeEntry({
            ...existing,
            ...item,
            id: existing.id,
            createdAt: existing.createdAt,
            pinned: existing.pinned,
            strength: existing.strength,
            feedback: existing.feedback,
            feedbackHistory: existing.feedbackHistory,
            useCount: existing.useCount,
            usedAt: existing.usedAt,
            lastUsedAt: existing.lastUsedAt,
            exposeCount: existing.exposeCount,
            readCount: existing.readCount,
            updatedAt: now(),
          }, { now })
          replaceEntry(next)
          noteWrite(startedAt)
          return { item: next, deduped: false, updated: true }
        }
      }
      const candidates = sql.byText.all(item.namespace ?? '', item.scope, textKey(clean))
        .map((row) => rowToEntry(row, now))
        .filter((entry) => entry && sameDedupeScope(entry, item)
          && textKey(entry.text) === textKey(clean)
          && entry.feedback?.kind !== 'wrong'
          && !(entry.invalidAt !== null && entry.invalidAt !== undefined && entry.invalidAt <= now()))
      if (candidates.length) {
        noteWrite(startedAt)
        return { item: candidates[0], deduped: true }
      }
      insertEntry(item)
      // 同 factKey 软指针：只取同键候选，避免全表。
      let superseded = []
      if (item.factKey && item.kind === 'semantic') {
        const related = sql.byFact.all(item.namespace ?? '', item.scope, item.factKey)
          .map((row) => rowToEntry(row, now))
          .filter((entry) => entry && entry.kind === 'semantic'
            && entry.factKey === item.factKey
            && sameDedupeScope(entry, item))
        const next = markSameFactKey([...related, item], item, { at: item.createdAt })
        superseded = next.superseded
        for (const id of superseded) {
          const old = related.find((entry) => entry.id === id)
          if (old) replaceEntry({ ...old, possibleSupersededBy: item.id, possibleSupersededAt: item.createdAt })
        }
      }
      noteWrite(startedAt)
      return { item, deduped: false, superseded }
    })
  }

  function update(id, patch = {}) {
    const startedAt = Date.now()
    const current = get(id)
    if (!current) return null
    const maxTextChars = patch.maxTextChars ?? 2000
    const text = patch.text === undefined ? current.text : normalizeText(patch.text)
    if (!text) throw new Error('记忆内容不能为空')
    if (text.length > maxTextChars) throw new Error(`记忆正文 ${text.length} 字，超过上限 ${maxTextChars}`)
    const textChanged = text !== current.text
    const clearSupersedeHint = textChanged
      || (patch.factKey !== undefined && normalizeFactKey(patch.factKey) !== current.factKey)
    const summary = patch.summary === undefined
      ? (textChanged ? deriveSummary(text) : current.summary)
      : (normalizeText(patch.summary) || deriveSummary(text))
    const clearWrong = textChanged && patch.feedback === undefined && current.feedback?.kind === 'wrong'
    const feedback = clearWrong ? null : (patch.feedback === undefined ? current.feedback : patch.feedback)
    const feedbackHistory = clearWrong
      ? [...(current.feedbackHistory ?? []), {
        kind: 'clear', at: now(), note: '正文已修改，清除「不对」标记', sessionId: '',
      }].slice(-20)
      : (patch.feedbackHistory === undefined ? current.feedbackHistory : patch.feedbackHistory)
    const strength = clearWrong
      ? (current.feedback?.previousStrength ?? 1)
      : (patch.strength === undefined ? current.strength : patch.strength)
    assertNoSecret({
      text: textChanged ? text : '', summary: summary ?? '',
      evidence: patch.evidence, tags: patch.tags, aliases: patch.aliases,
      links: patch.links, factKey: patch.factKey,
    })
    assertFieldLimits({
      summary: summary ?? '', tags: patch.tags, aliases: patch.aliases,
      links: patch.links, factKey: patch.factKey,
    })
    const next = normalizeEntry({
      ...current, ...patch, text,
      summary,
      feedback, feedbackHistory, strength,
      ...(clearSupersedeHint ? { possibleSupersededBy: '', possibleSupersededAt: 0 } : {}),
      updatedAt: now(),
    }, { now })
    transaction(() => {
      replaceEntry(next)
      noteWrite(startedAt)
    })
    return next
  }

  function remove(id) {
    const startedAt = Date.now()
    return transaction(() => {
      const result = sql.remove.run(String(id ?? ''))
      sql.deleteTokens.run(String(id ?? ''))
      noteWrite(startedAt)
      return Number(result.changes) > 0
    })
  }

  function markSuperseded(id, by, at = now(), tags = []) {
    const current = get(id)
    if (!current) return null
    const next = normalizeEntry({
      ...current,
      possibleSupersededBy: String(by ?? ''),
      possibleSupersededAt: Number(at) || now(),
      tags: [...new Set([...(current.tags ?? []), ...(Array.isArray(tags) ? tags : [])])],
    }, { now })
    transaction(() => replaceEntry(next))
    return next
  }

  function touch(ids, at = now(), kind = 'any') {
    const mode = kind === 'read' || kind === 'expose' ? kind : 'any'
    const wanted = new Set((Array.isArray(ids) ? ids : [ids]).map((id) => String(id ?? '')).filter(Boolean))
    if (!wanted.size) return 0
    let changed = 0
    transaction(() => {
      for (const id of wanted) {
        const item = get(id)
        if (!item) continue
        const stamp = mode === 'read' ? item.lastReadAt : mode === 'expose' ? item.lastExposedAt : item.lastUsedAt
        if (stamp && at - stamp < TOUCH_INTERVAL) continue
        const next = {
          ...item,
          lastUsedAt: at, usedAt: at, useCount: (Number(item.useCount) || 0) + 1,
        }
        if (mode !== 'expose') {
          next.readCount = (Number(item.readCount) || 0) + 1
          next.lastReadAt = at
        }
        if (mode !== 'read') {
          next.exposeCount = (Number(item.exposeCount) || 0) + 1
          next.lastExposedAt = at
        }
        replaceEntry(next, { tokens: false })
        changed += 1
      }
    })
    return changed
  }

  function importItems(rawItems, { maxTextChars = 2000, dedupeText = false, skipSecretCheck = false } = {}) {
    if (!Array.isArray(rawItems)) throw new Error('导入内容必须是数组')
    const errors = []
    const accepted = []
    const existingIds = new Set(sql.all.all().map((row) => row.id))
    const existingTexts = new Set(sql.all.all().map((row) => String(row.text ?? '').toLowerCase()))
    for (const [index, raw] of rawItems.entries()) {
      try { assertFieldLimits(raw ?? {}) } catch { errors.push({ index, id: raw?.id, reason: 'field-too-long' }); continue }
      const item = normalizeEntry(raw, { now })
      if (!item) { errors.push({ index, reason: 'empty' }); continue }
      if (item.text.length > maxTextChars) { errors.push({ index, id: item.id, reason: 'too-long' }); continue }
      if (item.id.length > 120) { errors.push({ index, id: item.id.slice(0, 40), reason: 'id-too-long' }); continue }
      if (!skipSecretCheck) {
        try { assertNoSecret(item) } catch { errors.push({ index, id: item.id, reason: 'secret' }); continue }
      }
      if (existingIds.has(item.id)) { errors.push({ index, id: item.id, reason: 'duplicate-id' }); continue }
      if (dedupeText && existingTexts.has(item.text.toLowerCase())) {
        errors.push({ index, id: item.id, reason: 'duplicate-text' }); continue
      }
      existingIds.add(item.id)
      existingTexts.add(item.text.toLowerCase())
      accepted.push(item)
    }
    if (accepted.length) {
      transaction(() => {
        for (const item of accepted) insertEntry(item, { tokens: false })
        bulkWriteTokens(accepted)
      })
    }
    return {
      total: rawItems.length,
      imported: accepted.length,
      skipped: rawItems.length - accepted.length,
      errors: errors.slice(0, 20),
      items: accepted,
    }
  }

  function forceFullScan(query, aliasGroups) {
    if (!Array.isArray(aliasGroups) || !aliasGroups.length) return false
    const text = String(query ?? '').toLowerCase()
    if (text.length < 2) return false
    return aliasGroups.some((group) => (Array.isArray(group) ? group : []).some((member) => {
      const value = String(member ?? '').toLowerCase()
      return value.length >= 2 && (text.includes(value) || value.includes(text))
    }))
  }

  function candidateIds(query, aliasGroups) {
    const tokens = new Set(tokenize(query))
    for (const ch of queryChars(query)) tokens.add(ch)
    // ASCII 5+ 编辑距离兜底：和内存索引的 FUZZY 行为保持一致。
    for (const token of tokenize(query)) {
      if (!FUZZY.test(token)) continue
      let vocab = []
      try {
        vocab = sql.tokensByPrefix.all(`${escapeLike(token[0])}%`).map((row) => row.token)
      } catch { vocab = [] }
      for (const candidate of vocab) {
        if (candidate === token || !FUZZY.test(candidate)) continue
        if (Math.abs(candidate.length - token.length) > 1) continue
        if (editDistance(token, candidate) <= 1) tokens.add(candidate)
      }
    }
    if (!tokens.size) return null
    const ids = new Set()
    try {
      const rows = db.prepare('SELECT DISTINCT memory_id FROM memory_tokens WHERE token IN (SELECT value FROM json_each(?))').all(JSON.stringify([...tokens]))
      for (const row of rows) ids.add(row.memory_id)
    } catch { return null }
    if (!ids.size) return null
    const total = count()
    if (ids.size > Math.max(200, total * 0.85)) return null
    return [...ids]
  }

  /**
   * 管理页分页：层级/共享/来源/会话筛选下推到 SQL，counts 仍按全库算。
   * 层级推导与 entry.layerOf 保持一致（archive 优先，其次 core，其余 active）。
   */
  function page({
    now: at = now(),
    layer = '',
    sharedOnly = false,
    originChannel = '',
    sessionId = '',
    offset = 0,
    limit = 0,
    archiveAfterDays = 180,
    excludeDiary = false,
    updatedAfter = 0,
  } = {}) {
    const cutoff = Number(at) - Math.max(1, Number(archiveAfterDays) || 180) * 86_400_000
    const archive = `(invalid_at IS NOT NULL
      OR feedback_json LIKE '%"kind":"wrong"%'
      OR tags_json LIKE '%"handoff-archived"%'
      OR (use_count = 0 AND max(coalesce(last_used_at,0), coalesce(updated_at,0), coalesce(created_at,0)) < ?))`
    const core = `(pinned = 1 OR (feedback_json LIKE '%"kind":"confirm"%' AND use_count >= 2))`
    const countsWhere = excludeDiary ? "WHERE source <> 'diary'" : ''
    const counts = db.prepare(`SELECT
      COUNT(*) AS all_count,
      SUM(CASE WHEN ${archive} THEN 1 ELSE 0 END) AS archive_count,
      SUM(CASE WHEN NOT (${archive}) AND ${core} THEN 1 ELSE 0 END) AS core_count,
      SUM(CASE WHEN NOT (${archive}) AND NOT (${core}) THEN 1 ELSE 0 END) AS active_count,
      SUM(CASE WHEN shared_with_contacts = 1 THEN 1 ELSE 0 END) AS shared_count
      FROM memories ${countsWhere}`).get(cutoff, cutoff, cutoff)
    const where = []
    const params = []
    if (excludeDiary) where.push("source <> 'diary'")
    if (layer === 'archive') { where.push(archive); params.push(cutoff) }
    else if (layer === 'core') { where.push(`NOT (${archive}) AND ${core}`); params.push(cutoff) }
    else if (layer === 'active') { where.push(`NOT (${archive}) AND NOT (${core})`); params.push(cutoff) }
    if (sharedOnly) where.push('shared_with_contacts = 1')
    if (Number(updatedAfter) > 0) { where.push('updated_at >= ?'); params.push(Number(updatedAfter)) }
    if (originChannel) { where.push('origin_channel = ?'); params.push(String(originChannel)) }
    if (sessionId === '__none__') where.push("origin_session_id = ''")
    else if (sessionId) { where.push('origin_session_id = ?'); params.push(String(sessionId)) }
    const clause = where.length ? `WHERE ${where.join(' AND ')}` : ''
    const total = Number(db.prepare(`SELECT COUNT(*) AS n FROM memories ${clause}`).get(...params)?.n) || 0
    const size = Math.max(0, Math.min(5000, Math.floor(Number(limit) || 0)))
    const skip = Math.max(0, Math.floor(Number(offset) || 0))
    const rows = db.prepare(`SELECT * FROM memories ${clause} ORDER BY updated_at DESC LIMIT ? OFFSET ?`)
      .all(...params, size || -1, skip)
    return {
      items: rows.map((row) => rowToEntry(row, now)).filter(Boolean),
      total,
      counts: {
        all: Number(counts?.all_count) || 0,
        core: Number(counts?.core_count) || 0,
        active: Number(counts?.active_count) || 0,
        archive: Number(counts?.archive_count) || 0,
        shared: Number(counts?.shared_count) || 0,
      },
    }
  }

  function search(query, { limit = 8, aliasGroups } = {}) {
    const text = String(query ?? '').trim()
    if (!text) return []
    const ids = forceFullScan(text, aliasGroups) ? null : candidateIds(text, aliasGroups)
    const pool = ids && ids.length ? sql.byIds.all(JSON.stringify(ids)).map((row) => rowToEntry(row, now)).filter(Boolean) : list()
    return searchItems(pool, text, { limit, now: now(), aliasGroups, useIndex: false })
  }

  function stats() {
    return {
      adapter: 'sqlite', path, count: count(),
      initialLoadMs, lastLoadMs, lastWriteMs, maxWriteMs, writeCount,
      avgWriteMs: writeCount ? Math.round((writeTotalMs / writeCount) * 10) / 10 : 0,
    }
  }

  function status() {
    return {
      adapter: 'sqlite', layout: 'sqlite', path, count: count(),
      bytes: (() => { try { return statSync(path).size } catch { return 0 } })(),
    }
  }

  function close() {
    try { db.exec('PRAGMA wal_checkpoint(TRUNCATE)') } catch { /* ignore */ }
    try { db.close() } catch { /* ignore */ }
  }

  /** 导出一致性快照；用于备份/迁移校验。 */
  function snapshotTo(target) {
    const file = resolve(target)
    mkdirSync(dirname(file), { recursive: true })
    try { db.exec('PRAGMA wal_checkpoint(TRUNCATE)') } catch { /* ignore */ }
    try { unlinkSync(file) } catch { /* 不存在 */ }
    db.exec(`VACUUM INTO ${quoteSqlString(file)}`)
    return file
  }

  return {
    adapter: 'sqlite',
    layout: 'sqlite',
    path,
    db,
    list, count, get, add, update, remove, markSuperseded, touch, importItems, search, page, stats, status, close, snapshotTo, contextPool,
    /** 兼容 JSON 适配器的 remove 命名；SQLite 是物理删。 */
    removePermanently: remove,
  }
}

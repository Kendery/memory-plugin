/**
 * 主动会话的两个文件：
 *   proactive-candidates.json  插件写、桥只读（候选/审核态）
 *   proactive-state.json       桥写、插件只读（发送/回执/退避/计数）
 *
 * 所有读-改-写都走跨进程文件锁 + 临时文件 rename，避免 desktop 和 bridge
 * 同时写时丢更新。
 */

import { randomBytes } from 'node:crypto'
import { mkdirSync, readFileSync, renameSync, writeFileSync } from 'node:fs'
import { join, resolve } from 'node:path'

import { parseJsonText, renameWithRetry } from './jsonx.js'
import { withFileLock } from './fslock.js'

export const PROACTIVE_STORE_VERSION = 1
export const PROACTIVE_STATE_VERSION = 2
const MAX_CANDIDATES = 100
const MAX_RECENT = 100
const MAX_SENT_IDS = 20

const STATUSES = new Set(['candidate', 'approved', 'paused', 'expired', 'skipped'])
const CHANNELS = new Set(['inbox', 'filehelper', 'wechat', 'dsh'])
const MODES = new Set(['observe', 'auto'])

function textOf(value, max = 500) {
  return String(value ?? '').replace(/\s+/g, ' ').trim().slice(0, max)
}

function numberOr(value, fallback = 0) {
  const number = Number(value)
  return Number.isFinite(number) ? number : fallback
}

export function newCandidateId() {
  return `pc_${randomBytes(5).toString('hex')}`
}

export function normalizeCandidate(raw) {
  if (!raw || typeof raw !== 'object') return null
  const principal = textOf(raw.principal, 160)
  if (!principal) return null
  const createdAt = Math.max(0, numberOr(raw.createdAt, 0))
  const source = raw.source && typeof raw.source === 'object' ? raw.source : {}
  return {
    id: textOf(raw.id, 40) || newCandidateId(),
    principal,
    channel: CHANNELS.has(raw.channel) ? raw.channel : 'wechat',
    mode: MODES.has(raw.mode) ? raw.mode : 'observe',
    text: textOf(raw.text, 500),
    reason: textOf(raw.reason, 300),
    source: {
      kind: textOf(source.kind, 24) || 'memory',
      id: textOf(source.id, 80),
      quote: textOf(source.quote, 300),
      at: Math.max(0, numberOr(source.at, 0)),
      dueAt: Math.max(0, numberOr(source.dueAt, 0)),
    },
    score: Math.max(0, numberOr(raw.score, 0)),
    status: STATUSES.has(raw.status) ? raw.status : 'candidate',
    createdAt,
    expiresAt: Math.max(0, numberOr(raw.expiresAt, 0)),
    usedAt: Math.max(0, numberOr(raw.usedAt, 0)),
    dueAt: Math.max(0, numberOr(raw.dueAt, 0)),
    dedupeKey: textOf(raw.dedupeKey, 200),
  }
}

function normalizeCandidateFile(raw) {
  const items = Array.isArray(raw)
    ? raw
    : (Array.isArray(raw?.items) ? raw.items : [])
  return {
    version: PROACTIVE_STORE_VERSION,
    items: items
      .map(normalizeCandidate)
      .filter(Boolean)
      .sort((a, b) => b.createdAt - a.createdAt)
      .slice(0, MAX_CANDIDATES),
  }
}

function emptyState() {
  return {
    version: PROACTIVE_STATE_VERSION,
    date: '',
    total: 0,
    by: {},
    principals: {},
    recent: [],
  }
}

function normalizePrincipalState(raw) {
  const value = raw && typeof raw === 'object' ? raw : {}
  return {
    lastCandidateId: textOf(value.lastCandidateId, 40),
    lastSentAt: Math.max(0, numberOr(value.lastSentAt, 0)),
    lastUserMessageAt: Math.max(0, numberOr(value.lastUserMessageAt, 0)),
    lastTopicId: textOf(value.lastTopicId, 40),
    awaitingReply: value.awaitingReply === true,
    ignoredCount: Math.max(0, Math.trunc(numberOr(value.ignoredCount, 0))),
    nextEligibleAt: Math.max(0, numberOr(value.nextEligibleAt, 0)),
    lastOutcome: textOf(value.lastOutcome, 40),
    sentIds: Array.isArray(value.sentIds)
      ? value.sentIds.map((item) => textOf(item, 40)).filter(Boolean).slice(-MAX_SENT_IDS)
      : [],
  }
}

function normalizeState(raw) {
  const value = raw && typeof raw === 'object' ? raw : {}
  const by = {}
  for (const [key, count] of Object.entries(value.by && typeof value.by === 'object' ? value.by : {})) {
    const id = textOf(key, 80)
    if (id) by[id] = Math.max(0, Math.trunc(numberOr(count, 0)))
  }
  const principals = {}
  for (const [key, entry] of Object.entries(value.principals && typeof value.principals === 'object' ? value.principals : {})) {
    const id = textOf(key, 160)
    if (id) principals[id] = normalizePrincipalState(entry)
  }
  const recent = Array.isArray(value.recent)
    ? value.recent
      .filter((item) => item && typeof item === 'object')
      .map((item) => ({
        at: Math.max(0, numberOr(item.at, 0)),
        principal: textOf(item.principal, 160),
        candidateId: textOf(item.candidateId, 40),
        status: textOf(item.status, 24),
        blockedBy: textOf(item.blockedBy, 40),
      }))
      .slice(-MAX_RECENT)
    : []
  return {
    version: PROACTIVE_STATE_VERSION,
    date: textOf(value.date, 16),
    total: Math.max(0, Math.trunc(numberOr(value.total, 0))),
    by,
    principals,
    recent,
  }
}

function readJson(file, fallback) {
  try {
    return parseJsonText(readFileSync(file, 'utf8'))
  } catch (error) {
    if (error?.code === 'ENOENT') return fallback
    try { renameSync(file, `${file}.broken-${Date.now()}`) } catch { /* ignore */ }
    return fallback
  }
}

function writeJson(file, value) {
  const tmp = `${file}.tmp-${process.pid}-${Date.now()}`
  writeFileSync(tmp, `${JSON.stringify(value, null, 2)}\n`, { encoding: 'utf8', mode: 0o600 })
  renameWithRetry(tmp, file)
}

export function createProactiveStore(dirOrOptions = {}) {
  const dir = typeof dirOrOptions === 'string'
    ? resolve(dirOrOptions)
    : resolve(dirOrOptions.dir ?? process.cwd())
  mkdirSync(dir, { recursive: true })
  const candidatesPath = join(dir, 'proactive-candidates.json')
  const statePath = join(dir, 'proactive-state.json')
  const wakePath = join(dir, 'proactive-wake.json')

  const api = {
    dir,
    candidatesPath,
    statePath,
    wakePath,

    readCandidates() {
      return normalizeCandidateFile(readJson(candidatesPath, { version: PROACTIVE_STORE_VERSION, items: [] }))
    },
    writeCandidates(items) {
      return withFileLock(candidatesPath, () => {
        const next = normalizeCandidateFile({ items })
        writeJson(candidatesPath, next)
        return next
      })
    },
    addCandidates(items) {
      const incoming = Array.isArray(items) ? items : [items]
      return withFileLock(candidatesPath, () => {
        const current = normalizeCandidateFile(readJson(candidatesPath, { version: PROACTIVE_STORE_VERSION, items: [] }))
        const byId = new Map(current.items.map((item) => [item.id, item]))
        for (const item of incoming) {
          const normalized = normalizeCandidate(item)
          if (normalized) byId.set(normalized.id, { ...(byId.get(normalized.id) ?? {}), ...normalized })
        }
        const next = normalizeCandidateFile({ items: [...byId.values()] })
        writeJson(candidatesPath, next)
        return next
      })
    },
    updateCandidate(id, patch = {}) {
      const wanted = textOf(id, 40)
      if (!wanted) return null
      return withFileLock(candidatesPath, () => {
        const current = normalizeCandidateFile(readJson(candidatesPath, { version: PROACTIVE_STORE_VERSION, items: [] }))
        const index = current.items.findIndex((item) => item.id === wanted)
        if (index === -1) return null
        const merged = normalizeCandidate({ ...current.items[index], ...patch, id: wanted })
        if (!merged) return null
        current.items[index] = merged
        writeJson(candidatesPath, current)
        return merged
      })
    },
    removeCandidate(id) {
      const wanted = textOf(id, 40)
      if (!wanted) return false
      return withFileLock(candidatesPath, () => {
        const current = normalizeCandidateFile(readJson(candidatesPath, { version: PROACTIVE_STORE_VERSION, items: [] }))
        const next = current.items.filter((item) => item.id !== wanted)
        if (next.length === current.items.length) return false
        writeJson(candidatesPath, { version: PROACTIVE_STORE_VERSION, items: next })
        return true
      })
    },
    /** 清掉过期/已跳过超过 7 天的候选，保留上限。 */
    pruneCandidates(now = Date.now(), { keepSkippedDays = 7 } = {}) {
      return withFileLock(candidatesPath, () => {
        const current = normalizeCandidateFile(readJson(candidatesPath, { version: PROACTIVE_STORE_VERSION, items: [] }))
        const cutoff = now - Math.max(0, keepSkippedDays) * 86_400_000
        const next = current.items.filter((item) => {
          if (item.expiresAt > 0 && item.expiresAt <= now) return false
          if (item.status === 'skipped' && item.createdAt > 0 && item.createdAt < cutoff) return false
          return true
        })
        writeJson(candidatesPath, { version: PROACTIVE_STORE_VERSION, items: next.slice(0, MAX_CANDIDATES) })
        return next.length
      })
    },

    readState() {
      return normalizeState(readJson(statePath, emptyState()))
    },
    writeState(state) {
      return withFileLock(statePath, () => {
        const next = normalizeState(state)
        writeJson(statePath, next)
        return next
      })
    },
    updateState(mutator) {
      if (typeof mutator !== 'function') throw new Error('缺 mutator')
      return withFileLock(statePath, () => {
        const current = normalizeState(readJson(statePath, emptyState()))
        const next = normalizeState(mutator(current) ?? current)
        writeJson(statePath, next)
        return next
      })
    },
    resetState() {
      return withFileLock(statePath, () => {
        const next = emptyState()
        writeJson(statePath, next)
        return next
      })
    },
    /**
     * 桥侧即时唤醒：只写一个带时间戳的信号文件，桥看到 stamp 变化就立刻 tick 一次。
     * 不写候选内容，失败也不影响候选本身。
     */
    wake(info = {}) {
      return withFileLock(wakePath, () => {
        const payload = {
          at: Date.now(),
          candidateId: textOf(info.candidateId, 40),
          principal: textOf(info.principal, 160),
          source: textOf(info.source, 24) || 'plugin',
        }
        writeJson(wakePath, payload)
        return payload
      })
    },
    /** 测试/迁移用。 */
    resetCandidates() {
      return api.writeCandidates([])
    },
    stateDefaults: emptyState,
  }
  return api
}

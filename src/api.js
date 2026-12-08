/**
 * 本地接口：给管理页用的 POST /api/dsh-memory/api。
 *
 * 页面只做展示与触发，所有校验与写入都在这里；响应统一 JSON，永远不抛 500。
 */

import { KIND_LABELS, LAYERS, LAYER_LABELS, SCOPE_LABELS, isExpired, layerOf, normalizeSharedWith, simulateArchive, visibleEntries } from './store/entry.js'
import { createHash } from 'node:crypto'
import { existsSync, mkdirSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs'
import { dirname, join, resolve, sep } from 'node:path'

import { analyzeHealth } from './health.js'
import { exportMemories } from './export.js'
import { applyFeedback, mergeMemories, planMergeMemories, resolveConflict } from './feedback.js'
import { destructiveGate, destructivePreview, destructiveResult } from './destructive.js'
import { familiarityBreakdown, segmentSessionIds } from './contacts.js'
import { safeEvidence } from './secret.js'
import { detectIntent, gradeHits, halfLifeOf, summarySimilarity } from './grade.js'
import { keepCandidate } from './review.js'
import { parseJsonText } from './jsonx.js'
import { crossOriginResponse } from './request-guard.js'
import { personaPartsFor } from './inject.js'
import { ensureContactPersona } from './contact-persona.js'
import { ensureRoomPersona } from './room-persona.js'
import { cardPersonaText, presetCards } from './persona-presets.js'
import { extractEvidenceContext, renderEvidenceContext } from './evidence-context.js'
import { composePersonaText } from './personas.js'
import { namespaceFilePath } from './store/paths.js'
import { listBrokenFiles } from './store/layout.js'
import { collectStorageMetrics } from './storage-metrics.js'
import { readStorageMeta } from './store/sqlite-migrate.js'
import { backupSubject, deleteSubjectBackup, exportSubjectBackup, listSubjectBackups, restoreSubject, subjectDirFor } from './subject-backup.js'
import { planLegacyCleanup, runLegacyCleanup } from './legacy-cleanup.js'
import { renderPrompt } from './render.js'
import { applyEvent, applyManual, decayOf, renderLine, toneHint } from './mood.js'
import { BUDGET_PERIODS, MAX_LIMIT_TOKENS, budgetSettingsFrom, budgetView } from './wechat/budget.js'
import { DEFAULT_EXCLUDES, archiveProject, archiveStatus, listArchivedProjects, pruneArchive, readArchiveHistory, resolveArchivePath, restoreArchive } from './archive.js'
import { deriveRecentTopics } from './contact-topics.js'
import { readContinuity, renderContinuity } from './continuity.js'
import { passphraseInfo, resolvePassphrase } from './crypto-box.js'
import { assetSummary, verifyBuiltinAssets } from './builtin-assets.js'
import { inspectPresetPersonas, refreshPresetPersonas } from './persona-preset-refresh.js'

function json(value, status = 200) {
  return Response.json(value, { status, headers: { 'cache-control': 'no-store' } })
}

function ok(data = {}) {
  return json({ ok: true, ...data })
}

function bad(code, message) {
  return json({ ok: false, error: { code, message } }, 400)
}

function summaryHash(text) {
  return createHash('sha256').update(String(text ?? '')).digest('hex').slice(0, 16)
}

/**
 * 管理页自动刷新的轻量版本号（0.42.0-dev.4）。
 *
 * 只拼 id / 时间戳 / 标记这类小字段，不碰正文；逐条哈希后异或，所以结果与遍历顺序无关——
 * `list` 是先按 updatedAt 排好序再算的，`revision` 用原始顺序，两边必须算出一个值。
 */
function revisionFingerprint(rows, fields) {
  let max = 0
  let hash = 0
  for (const row of rows) {
    const stamp = Number(row.updatedAt ?? row.createdAt ?? 0) || 0
    if (stamp > max) max = stamp
    let key = ''
    for (const field of fields) {
      const value = row[field]
      key += (Array.isArray(value) ? value.join(',') : value == null ? '' : String(value)) + '\u0001'
    }
    let itemHash = 2166136261
    for (let index = 0; index < key.length; index += 1) {
      itemHash ^= key.charCodeAt(index)
      itemHash = Math.imul(itemHash, 16777619)
    }
    hash = (hash ^ itemHash) >>> 0
  }
  return `${rows.length}-${max}-${hash.toString(36)}`
}

const MEMORY_REVISION_FIELDS = ['id', 'updatedAt', 'pinned', 'possibleSupersededBy', 'tags', 'summary']
const CANDIDATE_REVISION_FIELDS = ['id', 'createdAt', 'expiresAt']

/** 人格审计：只留摘要/长度/hash 与计数，不抄正文。 */
function personaAuditSnapshot(item) {
  if (!item) return null
  return {
    id: item.id,
    name: item.name,
    principal: item.principal,
    summary: String(item.text ?? '').slice(0, 80),
    textHash: summaryHash(item.text),
    textChars: String(item.text ?? '').length,
    traits: Array.isArray(item.traits) ? item.traits.length : 0,
    versions: Array.isArray(item.versions) ? item.versions.length : 0,
  }
}

function countCopies(root) {
  const count = (dir, predicate) => {
    try {
      return readdirSync(dir, { withFileTypes: true }).filter(predicate).length
    } catch {
      return 0
    }
  }
  return {
    backups: count(join(root, 'backups'), (entry) => entry.isDirectory()),
    exports: count(join(root, 'exports'), (entry) => entry.isFile()),
  }
}

/** 独占写 manifest：写失败就抛错，调用方必须中止删除。 */
function writePurgeManifest(root, payload) {
  const dir = join(root, 'purge-manifests')
  mkdirSync(dir, { recursive: true })
  const stamp = new Date(payload.createdAt).toISOString().replace(/[:.]/g, '-')
  for (let attempt = 0; attempt < 5; attempt += 1) {
    const suffix = attempt === 0 ? '' : `-${Math.random().toString(36).slice(2, 8)}`
    const file = join(dir, `${stamp}${suffix}.json`)
    try {
      writeFileSync(file, `${JSON.stringify(payload, null, 2)}\n`, { encoding: 'utf8', mode: 0o600, flag: 'wx' })
      return file
    } catch (error) {
      if (error?.code !== 'EEXIST') throw error
    }
  }
  throw new Error('purge manifest 已存在，无法独占写入')
}

function viewItem(item, now = Date.now(), { light = false } = {}) {
  const layer = layerOf(item, { now })
  return {
    id: item.id,
    kind: item.kind,
    kindLabel: KIND_LABELS[item.kind] ?? item.kind,
    scope: item.scope,
    namespace: item.namespace ?? '',
    scopeLabel: SCOPE_LABELS[item.scope] ?? item.scope,
    layer,
    layerLabel: LAYER_LABELS[layer] ?? layer,
    sharedWithContacts: item.sharedWithContacts === true,
    sharedWith: item.sharedWith ?? [],
    originChannel: item.originChannel ?? '',
    workspace: item.workspace ?? '',
    sessionId: item.sessionId ?? '',
    originSessionId: item.originSessionId ?? '',
    summary: item.summary,
    // 轻量列表不传正文与反馈历史；展开/编辑时再走 read，避免一次拉几百条全文。
    text: light ? null : item.text,
    textLength: light ? String(item.text ?? '').length : undefined,
    tags: item.tags,
    aliases: item.aliases ?? [],
    factKey: item.factKey ?? '',
    links: item.links ?? [],
    evidence: safeEvidence(item.evidence),
    feedback: item.feedback ?? null,
    feedbackHistory: light ? [] : (item.feedbackHistory ?? []),
    feedbackHistoryCount: light ? (item.feedbackHistory ?? []).length : undefined,
    pinned: item.pinned,
    strength: item.strength,
    source: item.source,
    confidence: item.confidence ?? null,
    reviewedAt: item.reviewedAt ?? null,
    confirmedBy: item.confirmedBy ?? '',
    useCount: item.useCount ?? 0,
    lastUsedAt: item.lastUsedAt ?? 0,
    usedAt: item.usedAt ?? 0,
    exposeCount: item.exposeCount ?? 0,
    lastExposedAt: item.lastExposedAt ?? 0,
    readCount: item.readCount ?? 0,
    lastReadAt: item.lastReadAt ?? 0,
    createdAt: item.createdAt,
    updatedAt: item.updatedAt,
    invalidAt: item.invalidAt ?? null,
    possibleSupersededBy: item.possibleSupersededBy ?? '',
    possibleSupersededAt: item.possibleSupersededAt ?? 0,
  }
}

export function createApi({ store, candidates, settings, options, consolidator, personas, sessions, contacts, personaEvolution, personaEvolver, audit, moodStore, proactive, proactiveStore, usage, backfillUsage, backups, getSessionQuery, sessionMeta, pressure, lastSession, context, ownerContext, roomMemory, wechat, jiri, diary, summaries, groupStates, profileSuggest, trash = null, missLog = null, daily = null, pyramid = null, weekly = null }) {
  /**
   * 列表/版本动作共用的版本号；两边口径必须一致，否则页面会每 10 秒误判一次「有变化」。
   * `list` 里传已经读出来的 rows，`revision` 自己读；候选每次都重新读（很小，且有跨进程锁）。
   */
  function revisionValue(rows = null) {
    let memoryKey = 'x'
    try {
      memoryKey = revisionFingerprint(Array.isArray(rows) ? rows : store.list(), MEMORY_REVISION_FIELDS)
    } catch { /* 读失败就退化成固定值，页面宁可少刷也不报错 */ }
    let candidateKey = 'x'
    try {
      candidateKey = revisionFingerprint(candidates.list(), CANDIDATE_REVISION_FIELDS)
    } catch { /* 候选不是必需 */ }
    return `m:${memoryKey}|c:${candidateKey}`
  }

  /** 管理页写入/来源永远按 owner 视角；没有 ownerContext 时退回 session context（兼容测试/旧调用）。 */
  const adminContext = () => (ownerContext ?? context)?.() ?? { sessionId: '', workspace: '', contact: false, principal: 'owner' }
  /** 破坏性操作只允许 owner 视角（生产环境 ownerContext 恒为 owner；这里是纵深防御）。 */
  const ownerOnly = () => adminContext().contact !== true
  /** 单个联系人的预算视图；账本缺失时按 0 算，不让页面报错。 */
  function budgetItemFor(entry, sessionId = '', at = Date.now(), cfg = null) {
    try {
      return budgetView(entry, { usage, at, settings: cfg ?? settings.get(), sessionId })
    } catch {
      return null
    }
  }
  /** 管理页的「本会话」：有 ownerContext 时只用最近 owner 会话，绝不回落到联系人会话。 */
  const manageSessionId = () => {
    if (ownerContext) return String(ownerContext()?.sessionId || '')
    // 兼容旧调用/测试：没有 ownerContext 时，沿用原来的 lastSession → context 顺序。
    return lastSession?.() || String(context?.()?.sessionId || '')
  }
  /** 范围打标：没传就用设置里的默认；拿不到工作区/会话就降级为全局。 */
  function stampScope(requested) {
    const ctxNow = adminContext()
    const wanted = requested || settings.get().defaultScope || 'global'
    let scope = ['global', 'workspace', 'session'].includes(wanted) ? wanted : 'global'
    let workspace = ''
    let sessionId = ''
    if (scope === 'workspace') {
      workspace = ctxNow.workspace ?? ''
      if (!workspace) scope = 'global'
    } else if (scope === 'session') {
      sessionId = ctxNow.sessionId ?? ''
      if (!sessionId) scope = 'global'
    }
    return { scope, workspace, sessionId }
  }

  /** 0.27 逻辑命名空间：联系人/群会话归该主体，owner 全局共享归 shared。 */
  function namespaceFor(scope, sharedWithContacts = false) {
    if (scope.scope === 'session' && scope.sessionId) {
      const entry = contacts?.get?.(scope.sessionId)
      if (entry) {
        // 群主体和 principalOf 一致用群 wxid；缺 wxid 才退回会话 id。
        return entry.kind === 'room'
          ? `room:${entry.wxid || scope.sessionId}`
          : `contact:${entry.wxid || scope.sessionId}`
      }
      return 'owner'
    }
    return scope.scope === 'global' && sharedWithContacts ? 'shared' : 'owner'
  }

  /** 页面写入也可带一段来源摘录；会话与时间自动补。 */
  function evidenceFrom(value) {
    const quote = typeof value === 'string' ? value : value?.quote
    const clean = String(quote ?? '').trim()
    if (!clean) return undefined
    return {
      quote: clean,
      sessionId: (adminContext()?.sessionId) || (value && value.sessionId) || '',
      at: Number(value && value.at) || Date.now(),
    }
  }

  /** 按 sessionId / 分段 id / wxid / principal 定位联系人注册项（排除群）。 */
  function entryMatchesSession(entry, sessionId) {
    if (!sessionId) return false
    if (entry.sessionId === sessionId || entry.activeSessionId === sessionId) return true
    return (entry.segments ?? []).some((segment) => segment?.sessionId === sessionId)
  }

  /** 分段列表 + 每段记忆条数；给管理页与分段 API 共用。 */
  function segmentRows(entry) {
    const ids = segmentSessionIds(entry, entry?.sessionId ?? '')
    const counts = new Map()
    for (const item of store.list()) {
      if (item.scope !== 'session' || !ids.includes(item.sessionId)) continue
      counts.set(item.sessionId, (counts.get(item.sessionId) ?? 0) + 1)
    }
    const meta = new Map((entry?.segments ?? []).map((segment) => [segment.sessionId, segment]))
    return ids.map((sessionId) => ({
      sessionId,
      active: sessionId === entry?.activeSessionId,
      startedAt: meta.get(sessionId)?.startedAt ?? 0,
      endedAt: meta.get(sessionId)?.endedAt ?? 0,
      reason: meta.get(sessionId)?.reason ?? '',
      turns: meta.get(sessionId)?.turns ?? 0,
      pressure: meta.get(sessionId)?.pressure ?? 0,
      pressureAt: meta.get(sessionId)?.pressureAt ?? 0,
      memories: counts.get(sessionId) ?? 0,
    }))
  }

  function contactEntryFor(body = {}) {
    const sessionId = String(body.sessionId ?? '').trim()
    const wxid = String(body.wxid ?? '').trim()
    const principal = String(body.principal ?? '').trim()
    const subject = principal.startsWith('contact:') ? principal.slice('contact:'.length) : ''
    return (contacts?.list?.() ?? []).find((entry) =>
      entry.kind !== 'room'
      && String(entry.wxid || '') !== 'filehelper'
      && (entryMatchesSession(entry, sessionId)
        || (wxid && entry.wxid === wxid)
        || (subject && entry.wxid === subject))) ?? null
  }

  function roomEntryFor(body = {}) {
    const sessionId = String(body.sessionId ?? '').trim()
    const wxid = String(body.wxid ?? '').trim()
    const principal = String(body.principal ?? '').trim()
    const subject = principal.startsWith('room:') ? principal.slice('room:'.length) : ''
    return (contacts?.list?.() ?? []).find((entry) =>
      entry.kind === 'room'
      && (entryMatchesSession(entry, sessionId)
        || (wxid && entry.wxid === wxid)
        || (subject && entry.wxid === subject))) ?? null
  }

  /** 联系人/群角色的统一展示字段；活跃/休眠/已删分开统计。 */
  function personaSummary(persona, entry = null) {
    const traits = persona?.traits ?? []
    return {
      id: persona?.id ?? '',
      principal: persona?.principal ?? '',
      presetId: persona?.presetId ?? '',
      name: persona?.name ?? '',
      text: persona?.text ?? '',
      personaEnabled: entry?.personaEnabled !== false,
      traits,
      active: traits.filter((trait) => trait.status === 'active').length,
      dormant: traits.filter((trait) => trait.status === 'dormant').length,
      retired: traits.filter((trait) => trait.status === 'retired').length,
      versions: persona?.versions?.length ?? 0,
      lastEvolvedAt: persona?.lastEvolvedAt || 0,
      updatedAt: persona?.updatedAt || 0,
      rendered: persona ? composePersonaText(persona) : '',
    }
  }

  /** 联系人状态卡：心情 + 熟悉度 + 最后互动 + 主动模式；群不展示一对一状态。 */
  function contactStatus(entry, principal) {
    let mood = null
    try {
      const config = settings.get().mood ?? {}
      const raw = moodStore?.get?.(principal)
      if (raw) {
        const current = decayOf(raw, config, Date.now())
        mood = {
          v: Number(current.v) || 0,
          a: Number(current.a) || 0,
          d: Number(current.d) || 0,
          label: current.label || '',
          fresh: current.fresh === true,
          atBaseline: current.atBaseline === true,
          line: renderLine(current, config) || '',
          updatedAt: Number(current.updatedAt) || 0,
        }
      }
    } catch { /* 情绪只是展示，失败不影响角色卡 */ }
    const relationship = entry?.relationship ?? {}
    let familiarityParts = null
    if (relationship.source !== 'manual') {
      try { familiarityParts = familiarityBreakdown(entry?.stats ?? {}, Date.now()) } catch { familiarityParts = null }
    }
    return {
      familiarity: Number.isFinite(Number(relationship.familiarity)) ? Number(relationship.familiarity) : 0,
      familiaritySource: relationship.source === 'manual' ? 'manual' : 'auto',
      familiarityParts,
      lastSeenAt: Number(entry?.lastSeenAt) || 0,
      lastInteractionAt: Number(relationship.updatedAt) || Number(entry?.lastSeenAt) || 0,
      proactive: entry?.proactive?.mode || 'off',
      mood,
    }
  }

  function ensureContactForEntry(entry) {
    if (!entry) return null
    const principal = `contact:${entry.wxid || entry.sessionId}`
    const bound = entry.personaId ? personas.get(entry.personaId) : null
    if (bound && String(bound.principal || '').startsWith('contact:')) return bound
    const existing = (personas.list?.() ?? []).find((item) => item.principal === principal)
    if (existing) return existing
    const config = settings.get().persona ?? {}
    if (config.enabled === false || config.contacts?.defaultLight === false) return null
    try {
      return ensureContactPersona({ personas, contacts, settings, entry })
    } catch {
      return null
    }
  }

  function ensureRoomForEntry(entry) {
    if (!entry) return null
    const principal = `room:${entry.wxid || entry.sessionId}`
    const bound = entry.personaId ? personas.get(entry.personaId) : null
    if (bound && String(bound.principal || '').startsWith('room:')) return bound
    const existing = (personas.list?.() ?? []).find((item) => item.principal === principal)
    if (existing) return existing
    const config = settings.get().persona ?? {}
    if (config.enabled === false || config.rooms?.enabled === false) return null
    try {
      return ensureRoomPersona({ personas, contacts, entry })
    } catch {
      return null
    }
  }

  /** 标题是锦上添花：读失败/服务不在就返回空，页面会退回 id。 */
  async function titlesFor(ids) {
    if (!sessionMeta || typeof sessionMeta.titlesFor !== 'function') return new Map()
    try {
      return await sessionMeta.titlesFor(ids)
    } catch {
      return new Map()
    }
  }

  async function existingSessionIds() {
    if (!sessionMeta || typeof sessionMeta.existingSessionIds !== 'function') return null
    try {
      return await sessionMeta.existingSessionIds()
    } catch {
      return null
    }
  }

  return async function handle(request) {
    // 纵深防御：浏览器跨域 POST 会带 Origin，直接拒绝；无 Origin 的本地调用交给宿主鉴权。
    // 0.37 P2-14：与 wechat / jiri 两条路由共用同一份校验。
    const blocked = crossOriginResponse(request)
    if (blocked) return blocked
    let body = {}
    try {
      body = await request.json()
    } catch {
      return bad('bad-request', 'body 不是 JSON')
    }
    const action = typeof body?.action === 'string' ? body.action : 'list'

    try {
      // 管理页每 8 秒拿它和自己缓存的比一次：变了才整页重载。刻意做得很轻，也不含正文。
      if (action === 'revision') {
        return ok({ revision: revisionValue() })
      }

      if (action === 'list') {
        const at = Date.now()
        const light = body.light === true
        const layer = LAYERS.includes(body.layer) ? body.layer : ''
        const sharedOnly = body.shared === true
        const channel = typeof body.originChannel === 'string' ? body.originChannel.trim() : ''
        // P2-9：会话/层级/共享/来源筛选下推到服务端，100 条之外也能筛出来；
        // counts 仍按全量算，页签数字不受筛选影响。
        const sessionId = typeof body.sessionId === 'string' ? body.sessionId.trim() : ''
        const updatedAfter = Math.max(0, Number(body.updatedAfter) || 0)
        const offset = Math.max(0, Math.floor(Number(body.offset) || 0))
        const limit = Math.max(0, Math.min(5000, Math.floor(Number(body.limit) || 0)))
        // SQLite 把筛选/分页下推到 SQL；JSON 适配器没有 page()，继续走全量。
        if (typeof store.page === 'function' && !body.query) {
          const page = store.page({
            now: at, layer, sharedOnly, originChannel: channel, sessionId, offset, limit,
            // 每日记忆在「每日记忆」页单独管理，不再混进记忆库列表与计数。
            excludeDiary: true,
            updatedAfter,
          })
          const revision = revisionValue(store.list())
          const items = page.items.map((item) => viewItem(item, at, { light }))
          return ok({
            items,
            total: page.total,
            offset,
            limit,
            hasMore: offset + items.length < page.total,
            counts: page.counts,
            revision,
          })
        }
        const all = store.list().filter((item) => item.source !== 'diary').slice().sort((a, b) => b.updatedAt - a.updatedAt)
        const revision = revisionValue(all)
        const counts = { all: all.length, core: 0, active: 0, archive: 0, shared: 0 }
        const enriched = all.map((item) => {
          const view = viewItem(item, at, { light })
          counts[view.layer] += 1
          if (view.sharedWithContacts) counts.shared += 1
          return view
        })
        let items = enriched
        if (updatedAfter) items = items.filter((item) => (Number(item.updatedAt) || 0) >= updatedAfter)
        if (layer) items = items.filter((item) => item.layer === layer)
        if (sharedOnly) items = items.filter((item) => item.sharedWithContacts)
        if (channel) items = items.filter((item) => item.originChannel === channel)
        if (sessionId === '__none__') items = items.filter((item) => !item.originSessionId)
        else if (sessionId) items = items.filter((item) => item.originSessionId === sessionId)
        const total = items.length
        if (offset) items = items.slice(offset)
        if (limit) items = items.slice(0, limit)
        return ok({ items, total, offset, limit, hasMore: offset + items.length < total, counts, revision })
      }

      // 生命周期推演：换一个归档阈值，看哪些条目会掉出活跃层（不改数据）。
      if (action === 'lifecycle.simulate') {
        const days = Math.max(7, Math.min(3650, Math.floor(Number(body.days) || 90)))
        const at = Date.now()
        const all = store.list()
        const wouldArchive = simulateArchive(all, { now: at, archiveAfterDays: days })
        return ok({
          days,
          currentDays: 180,
          total: all.length,
          count: wouldArchive.length,
          items: wouldArchive.slice(0, 100),
        })
      }

      if (action === 'search') {
        const at = Date.now()
        const query = String(body.query ?? '')
        const light = body.light === true
        if (query.length > 500) return bad('query-too-long', '查询词过长（上限 500 字）')
        const pool = store.list().filter((item) => item.source !== 'diary')
        const limit = Math.min(Math.max(Number(body.limit) || 20, 1), 50)
        const grading = settings.get().grading ?? { enabled: true, strictness: 'standard', handoffHalfLifeDays: 14 }
        const gradingEnabled = grading.enabled !== false
        const aliasGroups = settings.get().aliases?.groups
        // 记忆库搜索不返回每日记忆；每日记忆有自己的页签与 daily.list。
        const rows = store.search(query, { limit, aliasGroups }).filter((row) => row.item.source !== 'diary')
        const grades = gradingEnabled
          ? gradeHits({
            rows,
            query,
            pool,
            context: adminContext(),
            now: at,
            strictness: grading.strictness,
            handoffHalfLifeDays: grading.handoffHalfLifeDays,
          })
          : null
        return ok({
          grading: gradingEnabled,
          intent: gradingEnabled ? (grades[0]?.intent ?? detectIntent(query)) : null,
          rows: rows.map((row, index) => ({
            ...viewItem(row.item, at, { light }),
            score: row.score,
            ...(grades ? { features: row.features, grade: grades[index] } : {}),
          })),
        })
      }

      if (action === 'write') {
        const scope = stampScope(body.scope)
        const shared = body.sharedWithContacts === true
        const { item, deduped } = store.add({
          text: body.text,
          summary: body.summary,
          kind: body.kind,
          scope: scope.scope,
          namespace: namespaceFor(scope, shared),
          workspace: scope.workspace,
          sessionId: scope.sessionId,
          tags: body.tags,
          aliases: body.aliases,
          factKey: body.factKey,
          pinned: body.pinned === true,
          sharedWithContacts: shared,
          sharedWith: shared ? normalizeSharedWith(body.sharedWith) : [],
          evidence: evidenceFrom(body.evidence),
          source: 'manual',
          originSessionId: adminContext()?.sessionId || '',
          maxTextChars: options.maxTextChars,
        })
        if (item.sharedWithContacts) {
          audit?.append?.({ action: 'memory.share', target: item.id, detail: { sharedWith: item.sharedWith ?? [] } })
        }
        return ok({ item: viewItem(item), deduped })
      }

      if (action === 'contacts.list') {
        const items = contacts?.list?.() ?? []
        const memories = store.list()
        const counts = new Map()
        for (const item of memories) {
          if (item.scope !== 'session' || !item.sessionId) continue
          counts.set(item.sessionId, (counts.get(item.sessionId) ?? 0) + 1)
        }
        const sharedCount = memories.filter((item) => item.scope === 'global' && item.sharedWithContacts === true).length
        const at = Date.now()
        const cfg = settings.get()
        return ok({
          items: items.map((entry) => ({
            ...entry,
            // 条数按主体全部分段算，避免开新段后页面显示「0 条」。
            memoryCount: segmentSessionIds(entry, entry.sessionId)
              .reduce((sum, id) => sum + (counts.get(id) ?? 0), 0),
            segmentCount: segmentSessionIds(entry, entry.sessionId).length,
            // 预算实时视图：额度、已用、状态。账本读失败不影响联系人列表。
            budget: (() => {
              try { return budgetView(entry, { usage, at, settings: cfg }) } catch { return null }
            })(),
          })),
          sharedCount,
        })
      }

      // 遗忘权：先写 manifest（失败即中止），再清记忆/候选/提案/档案/日记/情绪/主动/会话，最后二次验证。
      if (action === 'contacts.purge') {
        if (!ownerOnly()) return bad('owner-only', '只有主人可以清空联系人')
        const sessionId = String(body.sessionId ?? '').trim()
        const wxid = String(body.wxid ?? '').trim()
        const entry = (contacts?.list?.() ?? []).find((item) =>
          entryMatchesSession(item, sessionId) || (wxid && item.wxid === wxid))
        if (!entry) return bad('not-found', '没有这个联系人 / 群聊')
        const principal = entry.kind === 'room' ? `room:${entry.wxid}` : `contact:${entry.wxid}`
        // 分段：该主体的所有 sessionId 都算它的数据（旧段记忆、候选、日记一起清）。
        const segmentIds = new Set(segmentSessionIds(entry, entry.sessionId))
        const inSegment = (id) => Boolean(id) && segmentIds.has(id)
        const dataDir = dirname(resolve(options.path))
        // P2-15：actor 不再从请求体取——能把请求打进来不等于能自称 owner。
        // 走到这里已经过 ownerOnly()，统一记 owner；联系人的请求在入口就被拒绝。
        const actor = 'owner'
        const gate = destructiveGate(body, { operation: 'contacts.purge', defaultReason: 'owner purge' })
        const reason = gate.reason

        const allMemories = store.list()
        const sessionMemories = allMemories.filter((item) =>
          item.scope === 'session' && (inSegment(item.sessionId) || item.namespace === principal))
        const sharedMemories = allMemories.filter((item) => Array.isArray(item.sharedWith) && item.sharedWith.includes(entry.wxid))
        const candidateItems = candidates.list().filter((item) =>
          inSegment(item.sessionId) || inSegment(item.originSessionId) || item.namespace === principal)
        const proposalItems = (personaEvolution?.list?.() ?? []).filter((item) => item.principal === principal)
        const personaItems = (personas?.list?.() ?? []).filter((item) => item.principal === principal)
        let diaryItems = []
        try { diaryItems = diary?.list?.({ sessionId: entry.sessionId, limit: 1000 }) ?? [] } catch { /* 日记不是必需 */ }
        let moodState = null
        try { moodState = moodStore?.get?.(principal) ?? null } catch { /* 情绪不是必需 */ }
        let proactiveCandidates = []
        try { proactiveCandidates = proactiveStore?.readCandidates?.()?.items ?? [] } catch { /* 主动不是必需 */ }
        const proactiveMatches = proactiveCandidates.filter((item) =>
          item.principal === principal || item.channel === entry.wxid)
        let proactiveState = null
        try { proactiveState = proactiveStore?.readState?.() ?? null } catch { /* 主动不是必需 */ }
        let sessionBound = false
        try { sessionBound = Boolean(sessions.get(entry.sessionId)) } catch { /* 绑定不是必需 */ }
        // 0.28 物理目录：存在则 purging 时整目录删除；不存在就只清旧单文件。
        let physicalFile = ''
        let physicalDir = ''
        let physicalInside = false
        let physicalExisted = false
        try {
          physicalFile = namespaceFilePath(dataDir, principal)
          physicalDir = dirname(physicalFile)
          physicalInside = resolve(physicalDir).startsWith(`${resolve(dataDir)}${sep}`)
          physicalExisted = existsSync(physicalDir)
        } catch { /* 主体 id 缺失/非法：只清旧单文件 */ }
        let physicalMemories = 0
        try {
          if (physicalFile && existsSync(physicalFile)) {
            const parsed = parseJsonText(readFileSync(physicalFile, 'utf8'))
            physicalMemories = Array.isArray(parsed?.items) ? parsed.items.length : 0
          }
        } catch { /* 读不到按 0 计，目录仍会被删 */ }
        const copies = countCopies(dataDir)
        const manifest = {
          format: 'dsh-memory-purge',
          version: 1,
          id: `purge-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`,
          principal,
          sessionId: entry.sessionId,
          wxid: entry.wxid,
          actor,
          reason,
          createdAt: Date.now(),
          counts: {
            memories: sessionMemories.length,
            physicalMemories,
            sharedMemories: sharedMemories.length,
            candidates: candidateItems.length,
            proposals: proposalItems.length,
            personas: personaItems.length,
            diary: diaryItems.length,
            moodEvents: Array.isArray(moodState?.events) ? moodState.events.length : 0,
            proactiveCandidates: proactiveMatches.length,
            proactiveState: proactiveState?.principals?.[principal] ? 1 : 0,
            sessions: sessionBound ? 1 : 0,
          },
          summaryHashes: sessionMemories.map((item) => summaryHash(item.summary)).slice(0, 200),
          dataRoots: ['memory', 'physical', 'candidate', 'personaEvolution', 'persona', 'diary', 'mood', 'proactive', 'sessionMeta', 'exports', 'backups'],
          copies: { ...copies, deleted: false, note: '历史导出/备份保留；需要彻底清理时单独处理' },
        }
        // M-02：先给计划；确认后才写 manifest 并删除。
        if (gate.dryRun) {
          return ok(destructivePreview(gate, {
            principal,
            sessionId: entry.sessionId,
            wxid: entry.wxid,
            counts: manifest.counts,
            copies,
            dataRoots: manifest.dataRoots,
            summaryHashes: manifest.summaryHashes.length,
          }))
        }
        if (!gate.confirm) return bad('confirm-required', '清空联系人不可撤销，需要 confirm=true')
        let manifestPath
        try {
          manifestPath = writePurgeManifest(dataDir, manifest)
        } catch (error) {
          return json({
            ok: false,
            error: {
              code: 'manifest-failed',
              message: `purge manifest 写入失败，已中止删除：${error?.message ?? error}`,
            },
          }, 500)
        }

        // P1-3：每一步单独容错；中途失败也继续清其余数据，错误与最终校验一起写进 manifest。
        const purgeErrors = []
        const attempt = (step, fn, fallback = false) => {
          try {
            return fn()
          } catch (error) {
            purgeErrors.push({ step, error: String(error?.message ?? error) })
            return fallback
          }
        }
        let memories = 0
        let sharedUnshared = 0
        for (const item of allMemories) {
          if (item.scope === 'session' && (inSegment(item.sessionId) || item.namespace === principal)) {
            if (attempt('memory.remove', () => store.remove(item.id))) memories += 1
            continue
          }
          if (Array.isArray(item.sharedWith) && item.sharedWith.includes(entry.wxid)) {
            const remaining = item.sharedWith.filter((id) => id !== entry.wxid)
            const changed = attempt('memory.unshare', () => {
              if (remaining.length) {
                store.update(item.id, { sharedWith: remaining })
              } else {
                // sharedWith 空数组的语义是「所有联系人」；只共享给被清空对象的那条
                // 必须同时关掉共享开关，否则会从「只给 A 看」变成「给所有人看」。
                store.update(item.id, { sharedWithContacts: false, sharedWith: [] })
              }
              return true
            })
            if (changed) sharedUnshared += 1
          }
        }
        let candidatesRemoved = 0
        for (const item of candidateItems) {
          if (attempt('candidate.remove', () => candidates.remove(item.id))) candidatesRemoved += 1
        }
        let proposalsRemoved = 0
        for (const item of proposalItems) {
          if (attempt('proposal.remove', () => personaEvolution.remove(item.id))) proposalsRemoved += 1
        }
        let personaRemoved = false
        let builtinSkipped = 0
        // 不能只按注册表里的 personaId 删：绑定可能丢失/被清空，关系档案会变成
        // 无主数据继续保留联系人标签（遗忘权就名不副实）。按 principal 全量清。
        for (const persona of personaItems) {
          if (persona.builtin === true) {
            builtinSkipped += 1
            continue
          }
          if (attempt('persona.remove', () => personas.remove(persona.id))) personaRemoved = true
        }
        // 遗忘权覆盖 owner 侧派生数据：该联系人的日记、群记忆水位也一起清。
        let diaryRemoved = 0
        for (const id of segmentIds) {
          try { diaryRemoved += diary?.removeBySession?.(id) ?? 0 } catch (error) {
            purgeErrors.push({ step: 'diary.remove', error: String(error?.message ?? error) })
          }
        }
        let roomStateRemoved = 0
        try {
          if (entry.kind === 'room') roomStateRemoved = roomMemory?.forget?.(entry.sessionId) ? 1 : 0
        } catch (error) {
          purgeErrors.push({ step: 'room.forget', error: String(error?.message ?? error) })
        }
        let moodRemoved = 0
        try {
          if (moodStore?.reset) {
            moodStore.reset(principal)
            moodRemoved = Array.isArray(moodState?.events) ? moodState.events.length : 0
          }
        } catch (error) {
          purgeErrors.push({ step: 'mood.reset', error: String(error?.message ?? error) })
        }
        let proactiveCandidatesRemoved = 0
        let proactiveStateRemoved = 0
        try {
          if (proactiveStore?.writeCandidates) {
            const current = proactiveStore.readCandidates().items ?? []
            const keep = current.filter((item) => !(item.principal === principal || item.channel === entry.wxid))
            if (keep.length !== current.length) {
              proactiveStore.writeCandidates(keep)
              proactiveCandidatesRemoved = current.length - keep.length
            }
          }
          if (proactiveStore?.writeState && proactiveState) {
            const next = JSON.parse(JSON.stringify(proactiveState))
            if (next.principals && next.principals[principal]) {
              delete next.principals[principal]
              proactiveStateRemoved = 1
            }
            if (next.by && entry.wxid) delete next.by[entry.wxid]
            proactiveStore.writeState(next)
          }
        } catch (error) {
          purgeErrors.push({ step: 'proactive.remove', error: String(error?.message ?? error) })
        }
        for (const id of segmentIds) {
          try { sessions.remove(id) } catch (error) {
            purgeErrors.push({ step: 'session.remove', error: String(error?.message ?? error) })
          }
        }
        attempt('contact.remove', () => contacts.remove(entry.sessionId))

        let physicalRemoved = false
        if (physicalExisted && physicalInside) {
          try {
            rmSync(physicalDir, { recursive: true, force: true })
            physicalRemoved = !existsSync(physicalDir)
          } catch (error) {
            physicalRemoved = false
            purgeErrors.push({ step: 'physical.remove', error: String(error?.message ?? error) })
          }
        }

        const remaining = {
          memories: attempt('verify.memories', () =>
            store.list().filter((item) =>
              item.scope === 'session' && (inSegment(item.sessionId) || item.namespace === principal)).length, -1),
          physical: physicalExisted && !physicalRemoved ? 1 : 0,
          candidates: attempt('verify.candidates', () =>
            candidates.list().filter((item) =>
              inSegment(item.sessionId) || inSegment(item.originSessionId) || item.namespace === principal).length, -1),
          proposals: attempt('verify.proposals', () =>
            (personaEvolution?.list?.() ?? []).filter((item) => item.principal === principal).length, -1),
          personas: attempt('verify.personas', () =>
            (personas?.list?.() ?? []).filter((item) => item.principal === principal && item.builtin !== true).length, -1),
          moodEvents: (() => {
            try { return (moodStore?.get?.(principal)?.events ?? []).length } catch { return 0 }
          })(),
          proactive: (() => {
            try {
              return (proactiveStore?.readCandidates?.()?.items ?? [])
                .filter((item) => item.principal === principal || item.channel === entry.wxid).length
            } catch { return 0 }
          })(),
        }
        const verification = {
          ok: purgeErrors.length === 0 && Object.values(remaining).every((value) => value === 0),
          remaining,
          errors: purgeErrors,
          completedAt: Date.now(),
        }
        let verificationWritten = true
        try {
          writeFileSync(manifestPath, `${JSON.stringify({ ...manifest, verification }, null, 2)}\n`, {
            encoding: 'utf8',
            mode: 0o600,
          })
        } catch { verificationWritten = false }
        audit?.append?.({
          action: 'contacts.purge',
          target: principal,
          detail: {
            memories, candidates: candidatesRemoved, proposals: proposalsRemoved,
            personaRemoved, builtinSkipped, sharedUnshared, diaryRemoved, roomStateRemoved,
            moodRemoved, proactiveCandidatesRemoved, proactiveStateRemoved,
            physicalRemoved, physicalMemories,
            manifest: manifestPath, verificationOk: verification.ok,
            errors: purgeErrors.length, reason: gate.reason,
          },
        })
        return ok(destructiveResult(gate, {
          principal, memories, candidates: candidatesRemoved, proposals: proposalsRemoved,
          personaRemoved, builtinSkipped, sharedUnshared, diaryRemoved, roomStateRemoved,
          moodRemoved, proactiveCandidatesRemoved, proactiveStateRemoved,
          physicalRemoved, physicalMemories,
          manifestPath, verification, verificationWritten,
          partial: !verification.ok,
        }))
      }

      // ── 0.28 按主体备份/恢复/删除 ──
      if (action === 'contacts.backup' || action === 'contacts.backups'
        || action === 'contacts.restore' || action === 'contacts.backup.delete'
        || action === 'contacts.backup.export') {
        if ((action === 'contacts.restore' || action === 'contacts.backup.delete') && !ownerOnly()) {
          return bad('owner-only', '只有主人可以恢复或删除备份')
        }
        const entry = contactEntryFor(body) ?? roomEntryFor(body)
        const dataDir = dirname(resolve(options.path))
        if (action === 'contacts.backups') {
          const principal = entry ? (entry.kind === 'room' ? `room:${entry.wxid || entry.sessionId}` : `contact:${entry.wxid || entry.sessionId}`) : ''
          return ok({ items: listSubjectBackups({ root: dataDir, principal }) })
        }
        if (action === 'contacts.backup.delete') {
          return ok({ removed: deleteSubjectBackup({ root: dataDir, id: String(body.id ?? '') }) })
        }
        if (!entry) return bad('not-found', '没有这个联系人 / 群聊')
        if (action === 'contacts.backup.export') {
          const exported = exportSubjectBackup({ root: dataDir, id: String(body.id ?? ''), entry })
          if (!exported.ok) {
            const message = exported.reason === 'backup-not-found' ? '备份不存在'
              : (exported.reason === 'principal-mismatch' ? '备份不属于这个主体'
                : (exported.reason === 'too-large' ? '备份太大，超过 5 MB' : '导出失败'))
            return bad(exported.reason || 'export-failed', message)
          }
          return ok({ item: exported })
        }
        if (action === 'contacts.backup') {
          const { principal } = subjectDirFor(dataDir, entry)
          const memories = store.list().filter((item) => String(item.namespace ?? '') === principal)
          const result = backupSubject({ root: dataDir, entry, memories })
          if (!result.ok) return bad(result.reason || 'backup-failed', result.reason === 'no-subject-dir' ? '这个主体还没有可备份数据' : '备份失败')
          return ok({ item: { id: result.id, path: result.dir, counts: result.manifest.counts } })
        }
        const result = restoreSubject({
          root: dataDir, id: String(body.id ?? ''), entry, replace: body.replace === true,
        })
        if (!result.ok) return bad(result.reason || 'restore-failed', result.reason === 'target-exists' ? '目标目录已存在；确认覆盖请传 replace=true' : '恢复失败')
        // SQLite 布局：恢复目录里的 memories.json 是快照，重新导入主库（按 id 幂等）。
        try {
          const memoryFile = join(subjectDirFor(dataDir, entry).dir, 'memories.json')
          if (existsSync(memoryFile)) {
            const parsed = parseJsonText(readFileSync(memoryFile, 'utf8'))
            const items = Array.isArray(parsed?.items) ? parsed.items : []
            if (items.length) store.importItems(items, { maxTextChars: 4000 })
          }
        } catch { /* 记忆导入失败不回滚文件恢复；下次可从备份再导 */ }
        return ok({ result })
      }

      // L0 联系人星座：owner 在中心，联系人一圈；边=共享的 global 记忆。
      if (action === 'graph') {
        const memories = store.list()
        // 联系人星座同样不截断：星图页的星点全部来自注册表，多少个联系人就多少个节点。
        const contactList = contacts?.list?.() ?? []
        const counts = new Map()
        for (const item of memories) {
          if (item.scope !== 'session' || !item.sessionId) continue
          counts.set(item.sessionId, (counts.get(item.sessionId) ?? 0) + 1)
        }
        const sharedCount = memories.filter((item) => item.scope === 'global' && item.sharedWithContacts === true).length
        const sharedItems = memories.filter((item) => item.scope === 'global' && item.sharedWithContacts === true)
        const weightFor = (entry) => sharedItems.filter((item) => {
          const only = Array.isArray(item.sharedWith) ? item.sharedWith : []
          return !only.length || only.includes(entry.wxid)
        }).length
        const nodes = [
          { id: 'owner', type: 'owner', label: '主人', count: memories.length, personaId: '' },
          ...contactList.map((entry) => ({
            id: entry.sessionId,
            type: 'contact',
            kind: entry.kind || 'contact',
            label: entry.name || entry.wxid || entry.sessionId,
            wxid: entry.wxid || '',
            personaId: entry.personaId || '',
            count: counts.get(entry.sessionId) ?? 0,
            lastSeenAt: entry.lastSeenAt || 0,
            enabled: entry.enabled !== false,
          })),
        ]
        const edges = contactList
          .map((entry) => ({
            source: 'owner',
            target: entry.sessionId,
            kind: 'shared',
            weight: weightFor(entry),
          }))
          .filter((edge) => edge.weight > 0)
        return ok({ nodes, edges, sharedCount })
      }

      if (action === 'contacts.upsert') {
        if (!contacts) return bad('no-store', '联系人注册表未接入')
        const sessionId = String(body.sessionId ?? '').trim()
        if (!sessionId) return bad('missing-session', '缺少 sessionId')
        const patch = {}
        for (const key of ['wxid', 'name', 'personaId', 'enabled', 'autoMemory']) {
          if (body[key] !== undefined) patch[key] = body[key]
        }
        if (body.capabilities !== undefined) patch.capabilities = body.capabilities
        const entry = contacts.upsert(sessionId, patch)
        return ok({ item: entry })
      }

      // 0.39：逐项能力开关（webSearch / images / multiMessage / sendImages）。
      if (action === 'contacts.capabilities.set') {
        if (!contacts) return bad('no-store', '联系人注册表未接入')
        if (!ownerOnly()) return bad('owner-only', '只有主人可以修改联系人能力')
        const sessionId = String(body.sessionId ?? '').trim()
        if (!sessionId) return bad('missing-session', '缺少 sessionId')
        const patch = body.capabilities && typeof body.capabilities === 'object' ? body.capabilities : {}
        if (!Object.keys(patch).length) return bad('no-patch', '没有要改的能力开关')
        return ok({ item: contacts.setCapabilities(sessionId, patch) })
      }

      if (action === 'contacts.remove') {
        if (!contacts) return bad('no-store', '联系人注册表未接入')
        const sessionId = String(body.sessionId ?? '').trim()
        if (!sessionId) return bad('missing-session', '缺少 sessionId')
        return ok({ removed: contacts.remove(sessionId) })
      }

      // 会话分段：只落注册表与归属，不创建 DSH 会话；桥侧 Phase 2 再按 activeSessionId resume。
      if (action === 'contacts.segments') {
        if (!contacts) return bad('no-store', '联系人注册表未接入')
        if (!ownerOnly()) return bad('owner-only', '只有主人可以查看会话分段')
        const entry = contactEntryFor(body) ?? roomEntryFor(body)
        if (!entry) return bad('not-found', '联系人不存在')
        return ok({
          sessionId: entry.sessionId,
          activeSessionId: entry.activeSessionId,
          segments: segmentRows(entry),
        })
      }

      if (action === 'contacts.segment.add') {
        if (!contacts) return bad('no-store', '联系人注册表未接入')
        if (!ownerOnly()) return bad('owner-only', '只有主人可以新增会话分段')
        const entry = contactEntryFor(body) ?? roomEntryFor(body)
        if (!entry) return bad('not-found', '联系人不存在')
        const result = contacts.addSegment(entry.sessionId, {
          segmentSessionId: String(body.segmentSessionId ?? body.target ?? '').trim(),
          reason: String(body.reason ?? 'owner').trim() || 'owner',
          at: Number(body.at) || Date.now(),
        })
        if (!result) return bad('not-found', '联系人不存在')
        if (!result.created) return bad(result.reason || 'segment-exists', '这个分段已经登记过')
        audit?.append?.({
          action: 'contacts.segment.add',
          target: entry.sessionId,
          detail: { activeSessionId: result.item.activeSessionId, reason: String(body.reason ?? 'owner').slice(0, 80) },
        })
        return ok({ ...result, segments: segmentRows(result.item) })
      }

      if (action === 'contacts.segment.activate') {
        if (!contacts) return bad('no-store', '联系人注册表未接入')
        if (!ownerOnly()) return bad('owner-only', '只有主人可以切换会话分段')
        const entry = contactEntryFor(body) ?? roomEntryFor(body)
        if (!entry) return bad('not-found', '联系人不存在')
        const target = String(body.target ?? body.segmentSessionId ?? body.activeSessionId ?? '').trim()
        if (!target) return bad('missing-arg', '缺少 target（要切回的分段 sessionId）')
        const result = contacts.activateSegment(entry.sessionId, target, { at: Number(body.at) || Date.now() })
        if (!result) return bad('not-found', '联系人不存在')
        if (!result.activated) return bad(result.reason || 'not-activated', '没有切换（分段不存在或已是当前段）')
        audit?.append?.({
          action: 'contacts.segment.activate',
          target: entry.sessionId,
          detail: { activeSessionId: target },
        })
        return ok({ ...result, segments: segmentRows(result.item) })
      }

      if (action === 'contacts.continuity.get') {
        if (!contacts) return bad('no-store', '联系人注册表未接入')
        if (!ownerOnly()) return bad('owner-only', '只有主人可以查看接续包')
        const entry = contactEntryFor(body) ?? roomEntryFor(body)
        if (!entry) return bad('not-found', '联系人不存在')
        const subject = String(entry.wxid || entry.sessionId || '').trim()
        const principal = entry.kind === 'room' ? `room:${subject}` : `contact:${subject}`
        const target = String(body.target ?? entry.activeSessionId ?? entry.sessionId ?? '').trim()
        const root = dirname(resolve(options.path))
        const record = readContinuity({ root, principal, sessionId: target })
        return ok({
          principal,
          sessionId: target,
          continuity: record,
          rendered: renderContinuity(record),
        })
      }

      if (action === 'contacts.profile.get') {
        if (!contacts) return bad('no-store', '联系人注册表未接入')
        const sessionId = String(body.sessionId ?? '').trim()
        const entry = sessionId ? contacts.get(sessionId) : null
        if (!entry) return bad('not-found', '联系人不存在')
        return ok({
          sessionId,
          profile: entry.profile,
          style: entry.style,
          relationship: entry.relationship,
          proactive: entry.proactive,
        })
      }

      if (action === 'contacts.profile.set') {
        if (!contacts) return bad('no-store', '联系人注册表未接入')
        const sessionId = String(body.sessionId ?? '').trim()
        if (!sessionId) return bad('missing-session', '缺少 sessionId')
        if (!contacts.get(sessionId)) return bad('not-found', '联系人不存在')
        return ok({ item: contacts.setProfile(sessionId, body.profile ?? {}) })
      }

      if (action === 'contacts.topics.suggest') {
        if (!contacts) return bad('no-store', '联系人注册表未接入')
        const sessionId = String(body.sessionId ?? '').trim()
        const entry = sessionId ? contacts.get(sessionId) : null
        if (!entry) return bad('not-found', '联系人不存在')
        const subject = entry.wxid || sessionId
        const principal = entry.kind === 'room'
          ? `room:${subject}`
          : `contact:${subject}`
        const segmentIds = new Set(segmentSessionIds(entry, sessionId))
        const items = store.list().filter((item) =>
          item.namespace === principal
          || (item.scope === 'session' && segmentIds.has(item.sessionId)))
        const topics = deriveRecentTopics({
          items,
          now: Date.now(),
          days: Number(body.days) || 30,
          limit: Number(body.limit) || 8,
        })
        return ok({ principal, basedOn: items.length, topics })
      }

      if (action === 'contacts.summary.get') {
        if (!summaries) return bad('no-summary', '滚动摘要模块未加载')
        const sessionId = String(body.sessionId ?? '').trim()
        if (!sessionId) return bad('missing-session', '缺少 sessionId')
        return ok({ item: summaries.get(sessionId), config: summaries.config?.() ?? null })
      }

      if (action === 'contacts.summary.list') {
        if (!summaries) return bad('no-summary', '滚动摘要模块未加载')
        if (!ownerOnly()) return bad('owner-only', '只有主人可以查看对话摘要')
        return ok({ items: summaries.list(), config: summaries.config?.() ?? null })
      }

      if (action === 'contacts.summary.refresh') {
        if (!summaries) return bad('no-summary', '滚动摘要模块未加载')
        if (!ownerOnly()) return bad('owner-only', '只有主人可以生成对话摘要')
        const sessionId = String(body.sessionId ?? '').trim()
        if (!sessionId) return bad('missing-session', '缺少 sessionId')
        const result = await summaries.refresh(sessionId, { force: body.force === true })
        if (result.ok === false) {
          const reasons = {
            'not-found': '联系人不存在',
            'room-unsupported': '群聊摘要暂不支持',
            'missing-session': '缺少 sessionId',
          }
          return bad(result.reason || 'summary-failed', reasons[result.reason] || ('摘要生成失败：' + (result.reason || 'unknown')))
        }
        return ok(result)
      }

      if (action === 'contacts.summary.clear') {
        if (!summaries) return bad('no-summary', '滚动摘要模块未加载')
        if (!ownerOnly()) return bad('owner-only', '只有主人可以清除对话摘要')
        const sessionId = String(body.sessionId ?? '').trim()
        if (!sessionId) return bad('missing-session', '缺少 sessionId')
        if (body.confirm !== true) return bad('confirm-required', '清除摘要需要二次确认')
        const removed = summaries.clear(sessionId)
        audit?.append?.({ action: 'contacts.summary.clear', target: sessionId, detail: { removed } })
        return ok({ removed })
      }

      if (action === 'contacts.profile.suggest') {
        if (!profileSuggest) return bad('no-suggest', '资料建议模块未加载')
        if (!ownerOnly()) return bad('owner-only', '只有主人可以生成联系人资料建议')
        const sessionId = String(body.sessionId ?? '').trim()
        if (!sessionId) return bad('missing-session', '缺少 sessionId')
        const result = await profileSuggest.suggest(sessionId)
        if (result.ok === false) {
          const reasons = {
            'not-found': '联系人不存在',
            'room-unsupported': '群聊资料建议暂不支持',
            'missing-session': '缺少 sessionId',
          }
          return bad(result.reason || 'suggest-failed', reasons[result.reason] || ('资料建议失败：' + (result.reason || 'unknown')))
        }
        return ok(result)
      }

      if (action === 'contacts.groupState.get') {
        if (!groupStates) return bad('no-group-state', '群状态模块未加载')
        if (!ownerOnly()) return bad('owner-only', '只有主人可以查看群状态')
        const sessionId = String(body.sessionId ?? '').trim()
        if (!sessionId) return bad('missing-session', '缺少 sessionId')
        return ok({ item: groupStates.get(sessionId), config: groupStates.config?.() ?? null })
      }

      if (action === 'contacts.groupState.refresh') {
        if (!groupStates) return bad('no-group-state', '群状态模块未加载')
        if (!ownerOnly()) return bad('owner-only', '只有主人可以刷新群状态')
        const sessionId = String(body.sessionId ?? '').trim()
        if (!sessionId) return bad('missing-session', '缺少 sessionId')
        const result = await groupStates.refresh(sessionId)
        if (result.ok === false) {
          const reasons = {
            'not-found': '群聊不存在',
            'not-room': '只有群聊有群级状态',
            'missing-session': '缺少 sessionId',
          }
          return bad(result.reason || 'group-state-failed', reasons[result.reason] || ('群状态刷新失败：' + (result.reason || 'unknown')))
        }
        return ok(result)
      }

      if (action === 'contacts.groupState.list') {
        if (!groupStates) return bad('no-group-state', '群状态模块未加载')
        if (!ownerOnly()) return bad('owner-only', '只有主人可以查看群状态')
        return ok({ items: groupStates.list() })
      }

      if (action === 'contacts.style.set') {
        if (!contacts) return bad('no-store', '联系人注册表未接入')
        const sessionId = String(body.sessionId ?? '').trim()
        if (!sessionId) return bad('missing-session', '缺少 sessionId')
        if (!contacts.get(sessionId)) return bad('not-found', '联系人不存在')
        return ok({ item: contacts.setStyle(sessionId, body.style ?? {}) })
      }

      if (action === 'contacts.proactive.set') {
        if (!contacts) return bad('no-store', '联系人注册表未接入')
        const sessionId = String(body.sessionId ?? '').trim()
        if (!sessionId) return bad('missing-session', '缺少 sessionId')
        const entry = contacts.get(sessionId)
        if (!entry) return bad('not-found', '联系人不存在')
        const patch = body.proactive && typeof body.proactive === 'object' ? body.proactive : {}
        if (patch.mode === 'auto' || patch.enabled === true) {
          if (entry.kind === 'room') return bad('room-proactive', '群聊不能主动搭话')
          if (body.confirm !== true) return bad('confirm-required', '开启主动搭话需要二次确认')
        }
        return ok({ item: contacts.setProactive(sessionId, patch) })
      }

      if (action === 'contacts.budget.list') {
        if (!ownerOnly()) return bad('owner-only', '只有主人可以查看额度')
        if (!contacts) return bad('no-store', '联系人注册表未接入')
        const at = Date.now()
        const cfg = settings.get()
        const items = (contacts.list() ?? []).map((entry) => budgetItemFor(entry, entry.sessionId, at, cfg))
        return ok({ items, defaults: budgetSettingsFrom(cfg) })
      }

      if (action === 'contacts.budget.get') {
        // P2-17/P3：这条接口页面上没有入口，但读的是额度数据，先补 ownerOnly 再谈清理。
        if (!ownerOnly()) return bad('owner-only', '只有主人可以查看额度')
        if (!contacts) return bad('no-store', '联系人注册表未接入')
        const sessionId = String(body.sessionId ?? '').trim()
        if (!sessionId) return bad('missing-session', '缺少 sessionId')
        const entry = contacts.get(sessionId)
        if (!entry) return bad('not-found', '联系人不存在')
        const at = Date.now()
        return ok({ item: budgetItemFor(entry, sessionId, at, settings.get()) })
      }

      if (action === 'contacts.budget.set') {
        if (!ownerOnly()) return bad('owner-only', '只有主人可以改额度')
        if (!contacts) return bad('no-store', '联系人注册表未接入')
        const sessionId = String(body.sessionId ?? '').trim()
        if (!sessionId) return bad('missing-session', '缺少 sessionId')
        const entry = contacts.get(sessionId)
        if (!entry) return bad('not-found', '联系人不存在')
        const patch = {}
        if (body.enabled !== undefined) {
          if (typeof body.enabled !== 'boolean') return bad('bad-enabled', 'enabled 需要布尔值')
          patch.enabled = body.enabled
        }
        if (body.limitTokens !== undefined) {
          const limit = Number(body.limitTokens)
          if (!Number.isFinite(limit) || limit < 0 || limit > MAX_LIMIT_TOKENS) {
            return bad('bad-limit', '额度需要 0–' + MAX_LIMIT_TOKENS + ' 之间的数字')
          }
          patch.limitTokens = Math.trunc(limit)
        }
        if (body.period !== undefined) {
          if (!BUDGET_PERIODS.includes(body.period)) return bad('bad-period', '周期只能是 daily/weekly/monthly/total')
          patch.period = body.period
        }
        const enabled = patch.enabled === undefined ? entry.budget.enabled : patch.enabled
        const limit = patch.limitTokens === undefined ? entry.budget.limitTokens : patch.limitTokens
        if (enabled === true && limit <= 0) return bad('bad-limit', '启用预算时额度必须大于 0')
        const updated = contacts.setBudget(sessionId, patch)
        audit?.append?.({
          action: 'budget.set',
          target: entry.wxid || sessionId,
          detail: { enabled, limitTokens: limit, period: patch.period ?? entry.budget.period },
        })
        return ok({ item: budgetItemFor(updated, sessionId) })
      }

      if (action === 'contacts.budget.reset') {
        if (!ownerOnly()) return bad('owner-only', '只有主人可以重置额度')
        if (!contacts) return bad('no-store', '联系人注册表未接入')
        const sessionId = String(body.sessionId ?? '').trim()
        if (!sessionId) return bad('missing-session', '缺少 sessionId')
        const entry = contacts.get(sessionId)
        if (!entry) return bad('not-found', '联系人不存在')
        const at = Date.now()
        const updated = contacts.resetBudget(sessionId, at)
        audit?.append?.({
          action: 'budget.reset',
          target: entry.wxid || sessionId,
          detail: { at, limitTokens: entry.budget.limitTokens, period: entry.budget.period },
        })
        return ok({ item: budgetItemFor(updated, sessionId, at) })
      }

      if (action === 'contacts.budget.adjust') {
        if (!ownerOnly()) return bad('owner-only', '只有主人可以调整已用额度')
        if (!contacts) return bad('no-store', '联系人注册表未接入')
        const sessionId = String(body.sessionId ?? '').trim()
        if (!sessionId) return bad('missing-session', '缺少 sessionId')
        const entry = contacts.get(sessionId)
        if (!entry) return bad('not-found', '联系人不存在')
        const raw = body.usedOverride
        if (raw !== null && raw !== undefined) {
          const used = Number(raw)
          if (!Number.isFinite(used) || used < 0) return bad('bad-used', '已用需要大于等于 0 的数字，或 null')
        }
        const at = Date.now()
        const value = raw === null || raw === undefined ? null : Math.trunc(Number(raw))
        const updated = contacts.adjustBudget(sessionId, value, at)
        audit?.append?.({
          action: 'budget.adjust',
          target: entry.wxid || sessionId,
          detail: { usedOverride: value },
        })
        return ok({ item: budgetItemFor(updated, sessionId, at) })
      }

      if (action === 'contacts.relationship.reset') {
        if (!contacts) return bad('no-store', '联系人注册表未接入')
        const sessionId = String(body.sessionId ?? '').trim()
        if (!sessionId) return bad('missing-session', '缺少 sessionId')
        if (!contacts.get(sessionId)) return bad('not-found', '联系人不存在')
        return ok({ item: contacts.resetRelationship(sessionId) })
      }

      if (action === 'contacts.relationship.set') {
        if (!contacts) return bad('no-store', '联系人注册表未接入')
        const sessionId = String(body.sessionId ?? '').trim()
        if (!sessionId) return bad('missing-session', '缺少 sessionId')
        if (!contacts.get(sessionId)) return bad('not-found', '联系人不存在')
        const familiarity = Number(body.familiarity)
        if (!Number.isFinite(familiarity) || familiarity < 0 || familiarity > 1) {
          return bad('bad-familiarity', '熟悉度需要 0–1 的数字')
        }
        return ok({ item: contacts.setRelationship(sessionId, familiarity) })
      }

      if (action === 'diary.list') {
        return ok({
          items: diary
            ? diary.list({
              date: String(body.date ?? '').trim(),
              sessionId: String(body.sessionId ?? '').trim(),
              type: String(body.type ?? '').trim(),
              limit: body.limit,
            })
            : [],
        })
      }

      if (action === 'diary.generate') {
        if (!diary) return bad('no-wechat', '微信模块未加载')
        const result = await diary.generate({
          date: String(body.date ?? '').trim() || undefined,
          sessionId: String(body.sessionId ?? '').trim(),
          force: body.force === true,
        })
        if (result.ok === false) return bad(result.reason || 'diary-failed', '日记生成失败：' + (result.reason || 'unknown'))
        return ok(result)
      }

      if (action === 'diary.dream') {
        if (!diary) return bad('no-wechat', '微信模块未加载')
        const result = await diary.dream({ date: String(body.date ?? '').trim() || undefined })
        if (result.ok === false) return bad(result.reason || 'dream-failed', '梦境生成失败：' + (result.reason || 'unknown'))
        return ok(result)
      }

      if (action === 'diary.delete') {
        if (!diary) return bad('no-wechat', '微信模块未加载')
        const id = String(body.id ?? '').trim()
        if (!id) return bad('missing-id', '缺少日记 id')
        return ok({ removed: diary.remove(id) })
      }

      // L1 记忆星座：一个会话（或 owner 全部）里的记忆节点与关系边。
      if (action === 'graph.l1') {
        const sessionId = String(body.sessionId ?? '').trim()
        const contact = sessionId && sessionId !== 'owner' ? contacts?.get?.(sessionId) : null
        const everything = store.list()
        const segmentIds = new Set(contact ? segmentSessionIds(contact, sessionId) : [])
        const contactSubject = String(contact?.wxid || sessionId || '')
        const contactPrincipal = contact
          ? (contact.kind === 'room' ? `room:${contactSubject}` : `contact:${contactSubject}`)
          : ''
        const sharedFor = (item) => {
          if (item.scope !== 'global' || item.sharedWithContacts !== true) return false
          const only = Array.isArray(item.sharedWith) ? item.sharedWith : []
          if (!only.length) return true
          return Boolean(contactSubject) && only.includes(contactSubject)
        }
        const pool = !sessionId || sessionId === 'owner'
          ? everything
          : everything.filter((item) => (
            (item.scope === 'session'
              && (segmentIds.has(item.sessionId) || (contactPrincipal && item.namespace === contactPrincipal)))
            || sharedFor(item)
          ))
        const total = pool.length
        // 星图全量展示：不再截前 200 条。排序只是为了固定 tag 星形/冲突边
        // 取哪几条（原先决定「显示哪 200 条」），不影响节点总数。
        const items = pool
          .slice()
          .sort((a, b) => b.updatedAt - a.updatedAt)
        const byId = new Map(items.map((item) => [item.id, item]))
        const seen = new Set()
        const edges = []
        const pushEdge = (source, target, kind) => {
          if (!source || !target || source === target) return
          if (!byId.has(source) || !byId.has(target)) return
          const key = kind + '|' + [source, target].sort().join('|')
          if (seen.has(key)) return
          seen.add(key)
          edges.push({ source, target, kind })
        }
        for (const item of items) {
          for (const link of item.links || []) pushEdge(item.id, link, 'link')
        }
        for (const item of items) {
          // M-01：同键落库留下的软指针，用「取代」虚线画出来（未确认，仅提示）。
          if (item.possibleSupersededBy && byId.has(item.possibleSupersededBy)) {
            pushEdge(item.id, item.possibleSupersededBy, 'superseded')
          }
          const last = (item.feedbackHistory || []).at(-1)
          if (last?.kind !== 'superseded') continue
          const target = (item.links || []).find((id) => byId.has(id) && id !== item.id)
          if (target) pushEdge(item.id, target, 'superseded')
        }
        // 同标签连成星形（每组最多 8 个，避免大标签刷屏）
        const tagGroups = new Map()
        for (const item of items) {
          for (const tag of item.tags || []) {
            const list = tagGroups.get(tag) ?? []
            if (list.length < 8) list.push(item)
            tagGroups.set(tag, list)
          }
        }
        let conflictEdges = 0
        const day = 86_400_000
        for (const [tag, group] of tagGroups) {
          for (let index = 1; index < group.length; index += 1) {
            pushEdge(group[0].id, group[index].id, 'tag')
          }
          // 可能冲突：同标签、同类型、都未失效、正文不同、时间差 ≥1 天，
          // 且摘要要有实际重合——否则 30 条 handoff 会画成一团红边。
          for (let i = 0; i < group.length && conflictEdges < 12; i += 1) {
            for (let j = i + 1; j < group.length && conflictEdges < 12; j += 1) {
              const left = group[i]
              const right = group[j]
              if (left.kind !== right.kind) continue
              if (left.invalidAt || right.invalidAt) continue
              if (left.text === right.text) continue
              const similarity = summarySimilarity(left, right)
              if (similarity.common < 2 || similarity.score < 0.6) continue
              const leftTime = Math.max(left.updatedAt || 0, left.createdAt || 0)
              const rightTime = Math.max(right.updatedAt || 0, right.createdAt || 0)
              if (!leftTime || !rightTime || Math.abs(leftTime - rightTime) < day) continue
              pushEdge(left.id, right.id, 'conflict')
              conflictEdges += 1
            }
          }
        }
        // 星图的「时间推演」用半衰期：客户端只拿到 halfLife，随时间滑块自己算留存。
        const grading = settings.get().grading ?? {}
        const nodes = items.map((item) => {
          const layer = layerOf(item)
          return {
            id: item.id,
            summary: item.summary,
            halfLife: halfLifeOf(item, { handoffHalfLifeDays: grading.handoffHalfLifeDays }),
            kind: item.kind,
            kindLabel: KIND_LABELS[item.kind] ?? item.kind,
            source: item.source,
            layer,
            scope: item.scope,
            tags: item.tags,
            pinned: item.pinned,
            sharedWithContacts: item.sharedWithContacts === true,
            invalidAt: item.invalidAt ?? null,
            updatedAt: item.updatedAt,
            useCount: item.useCount ?? 0,
          }
        })
        return ok({
          sessionId: sessionId || 'owner',
          center: sessionId && sessionId !== 'owner'
            ? { id: sessionId, label: contact?.name || contact?.wxid || sessionId, kind: contact?.kind || 'contact' }
            : { id: 'owner', label: '主人', kind: 'owner' },
          nodes,
          edges,
          total,
          truncated: total > items.length,
        })
      }

      if (action === 'read') {
        const id = String(body.id ?? '').trim()
        if (!id) return bad('missing-id', '缺少 id')
        const item = store.get(id)
        if (!item) return bad('not-found', `没有 #${id}`)
        return ok({ item: viewItem(item) })
      }

      if (action === 'sessions') {
        const counts = new Map()
        for (const item of store.list()) {
          const key = item.originSessionId || ''
          counts.set(key, (counts.get(key) ?? 0) + 1)
        }
        const ids = [...counts.keys()].filter(Boolean)
        const titles = await titlesFor(ids)
        const items = [...counts.entries()]
          .map(([id, count]) => ({
            id,
            count,
            // 微信会话优先显示联系人名（会话自动标题常是「（微信通道说明…」这类噪音）。
            title: contacts?.get?.(id)?.name || titles.get(id) || '',
          }))
          .sort((a, b) => b.count - a.count)
        return ok({ items })
      }

      if (action === 'import') {
        let payload = body.payload
        if (payload === undefined && typeof body.text === 'string') {
          try {
            payload = parseJsonText(body.text)
          } catch {
            return bad('bad-json', '导入内容不是合法 JSON')
          }
        }
        if (!payload || typeof payload !== 'object' || Array.isArray(payload)) {
          return bad('bad-payload', '导入内容必须是 JSON 对象')
        }
        if (payload.format !== 'dsh-memory-export') {
          return bad('bad-format', '不是 dsh-memory-export 导出文件')
        }
        if (Number(payload.version) !== 1) {
          return bad('bad-version', `不支持的导出格式版本：${payload.version ?? '（缺失）'}`)
        }
        if (!Array.isArray(payload.items)) {
          return bad('bad-items', '导出文件缺少 items 数组')
        }
        const result = store.importItems(payload.items, { maxTextChars: options.maxTextChars, dedupeText: true })
        return ok({
          imported: {
            total: result.total,
            imported: result.imported,
            skipped: result.skipped,
            errors: result.errors,
          },
        })
      }

      if (action === 'batch') {
        const ids = Array.isArray(body.ids) ? body.ids : []
        if (!ids.length) return bad('no-ids', '没有选中任何记忆')
        const patch = {}
        if (body.scope !== undefined) {
          const scope = body.scope === 'session' && String(body.sessionId ?? '').trim()
            ? { scope: 'session', workspace: '', sessionId: String(body.sessionId).trim() }
            : body.scope === 'workspace' && String(body.workspace ?? '').trim()
              ? { scope: 'workspace', workspace: String(body.workspace).trim(), sessionId: '' }
              : stampScope(body.scope)
          patch.scope = scope.scope
          patch.workspace = scope.workspace
          patch.sessionId = scope.sessionId
        }
        if (body.pinned !== undefined) patch.pinned = body.pinned === true
        if (body.sharedWithContacts !== undefined) patch.sharedWithContacts = body.sharedWithContacts === true
        if (body.sharedWith !== undefined) patch.sharedWith = normalizeSharedWith(body.sharedWith)
        if (patch.sharedWithContacts === false) patch.sharedWith = []
        if (!Object.keys(patch).length) return bad('no-patch', '没有要改的字段')
        let updated = 0
        for (const id of ids) {
          const before = store.get(String(id))
          const targetScope = patch.scope
            ? { scope: patch.scope, workspace: patch.workspace ?? '', sessionId: patch.sessionId ?? '' }
            : { scope: before?.scope ?? 'global', workspace: before?.workspace ?? '', sessionId: before?.sessionId ?? '' }
          const targetShared = patch.sharedWithContacts !== undefined
            ? patch.sharedWithContacts === true
            : before?.sharedWithContacts === true
          const item = store.update(String(id), {
            ...patch,
            namespace: namespaceFor(targetScope, targetShared),
            maxTextChars: options.maxTextChars,
          })
          if (item) updated += 1
        }
        return ok({ updated, total: ids.length })
      }

      if (action === 'update') {
        const id = String(body.id ?? '').trim()
        if (!id) return bad('missing-id', '缺少 id')
        const before = store.get(id)
        const patch = { maxTextChars: options.maxTextChars }
        for (const key of ['text', 'summary', 'kind', 'tags', 'aliases', 'factKey', 'evidence', 'pinned', 'sharedWithContacts', 'sharedWith']) {
          if (body[key] !== undefined) patch[key] = body[key]
        }
        if (patch.sharedWith !== undefined) patch.sharedWith = normalizeSharedWith(patch.sharedWith)
        if (patch.sharedWithContacts === false) patch.sharedWith = []
        if (body.scope !== undefined) {
          const currentItem = store.get(id)
          const explicitSession = String(body.sessionId ?? '').trim()
          const explicitWorkspace = String(body.workspace ?? '').trim()
          if (body.scope === 'session' && explicitSession) {
            // 页面明确指定了目标会话（例如把一条共享事实挪进某个联系人会话）。
            patch.scope = 'session'
            patch.workspace = ''
            patch.sessionId = explicitSession
          } else if (body.scope === 'workspace' && explicitWorkspace) {
            patch.scope = 'workspace'
            patch.workspace = explicitWorkspace
            patch.sessionId = ''
          } else if (body.scope === 'session' && !explicitSession && currentItem?.scope === 'session' && currentItem.sessionId) {
            // 编辑器保存时即使 scope 没变也会带上 session；沿用原会话，不能绑到“最后活动会话”。
            patch.scope = 'session'
            patch.workspace = ''
            patch.sessionId = currentItem.sessionId
          } else if (body.scope === 'workspace' && !explicitWorkspace && currentItem?.scope === 'workspace' && currentItem.workspace) {
            patch.scope = 'workspace'
            patch.workspace = currentItem.workspace
            patch.sessionId = ''
          } else {
            const scope = stampScope(body.scope)
            patch.scope = scope.scope
            patch.workspace = scope.workspace
            patch.sessionId = scope.sessionId
          }
        }
        const targetScope = patch.scope
          ? { scope: patch.scope, workspace: patch.workspace ?? '', sessionId: patch.sessionId ?? '' }
          : { scope: before?.scope ?? 'global', workspace: before?.workspace ?? '', sessionId: before?.sessionId ?? '' }
        const targetShared = patch.sharedWithContacts !== undefined
          ? patch.sharedWithContacts === true
          : before?.sharedWithContacts === true
        patch.namespace = namespaceFor(targetScope, targetShared)
        const item = store.update(id, patch)
        if (!item) return bad('not-found', `没有 #${id}`)
        if (before) {
          audit?.append?.({
            action: 'memory.update',
            target: item.id,
            detail: {
              why: String(body.why ?? '').trim().slice(0, 200),
              changed: Object.keys(patch).filter((key) => key !== 'maxTextChars'),
              before: { summary: before.summary, summaryHash: summaryHash(before.summary), textHash: summaryHash(before.text) },
              after: { summary: item.summary, summaryHash: summaryHash(item.summary), textHash: summaryHash(item.text) },
            },
          })
        }
        if (body.sharedWithContacts !== undefined || body.sharedWith !== undefined) {
          audit?.append?.({
            action: 'memory.share',
            target: item.id,
            detail: { enabled: item.sharedWithContacts === true, sharedWith: item.sharedWith ?? [] },
          })
        }
        return ok({ item: viewItem(item) })
      }

      if (action === 'feedback') {
        const id = String(body.id ?? '').trim()
        if (!id) return bad('missing-id', '缺少 id')
        const kind = String(body.kind ?? '').trim()
        if (!['wrong', 'stale', 'confirm', 'clear'].includes(kind)) {
          return bad('bad-kind', 'kind 只能是 wrong / stale / confirm / clear')
        }
        const result = applyFeedback({
          store,
          id,
          kind,
          note: body.note,
          sessionId: context?.()?.sessionId || '',
          at: Date.now(),
        })
        if (!result) return bad('not-found', `没有 #${id}`)
        return ok({ item: viewItem(result.item), cleared: result.cleared })
      }

      // 自动写入复盘：观察期清单 + 置信度分桶 + 反馈统计；只读，不改任何条目。
      if (action === 'autoDigest' || action === 'autoCalibration') {
        const all = store.list().filter((item) => item.source === 'auto')
        const rawDays = Number(body.days)
        const days = Number.isFinite(rawDays) && rawDays > 0
          ? Math.min(365, Math.max(1, Math.floor(rawDays)))
          : 7
        const since = action === 'autoDigest' ? Date.now() - days * 86_400_000 : 0
        const rows = all.filter((item) => (Number(item.createdAt) || 0) >= since)
        const bucketOf = (value) => {
          const confidence = Number(value)
          if (!Number.isFinite(confidence)) return 'unknown'
          if (confidence < 0.7) return '<0.7'
          if (confidence < 0.8) return '0.7-0.8'
          if (confidence < 0.9) return '0.8-0.9'
          return '>=0.9'
        }
        const buckets = {}
        for (const item of rows) {
          const key = bucketOf(item.confidence)
          const bucket = buckets[key] ?? (buckets[key] = { total: 0, pending: 0, wrong: 0, stale: 0, confirmed: 0 })
          bucket.total += 1
          if (!item.reviewedAt) bucket.pending += 1
          if (item.feedback?.kind === 'wrong') bucket.wrong += 1
          if (item.feedback?.kind === 'stale') bucket.stale += 1
          if (item.feedback?.kind === 'confirm') bucket.confirmed += 1
        }
        const summary = {
          total: rows.length,
          pending: rows.filter((item) => !item.reviewedAt).length,
          wrong: rows.filter((item) => item.feedback?.kind === 'wrong').length,
          stale: rows.filter((item) => item.feedback?.kind === 'stale').length,
          confirmed: rows.filter((item) => item.feedback?.kind === 'confirm').length,
        }
        if (action === 'autoDigest') {
          const items = rows
            .sort((a, b) => (Number(b.createdAt) || 0) - (Number(a.createdAt) || 0))
            .slice(0, 50)
            .map((item) => ({
              id: item.id,
              summary: item.summary,
              createdAt: Number(item.createdAt) || 0,
              confidence: item.confidence ?? null,
              factKey: item.factKey ?? '',
              reviewedAt: item.reviewedAt ?? null,
              evidence: item.evidence?.quote ? String(item.evidence.quote).slice(0, 200) : '',
              feedback: item.feedback?.kind ?? '',
            }))
          return ok({ days, since, summary, buckets, items })
        }
        // 校准：分桶里样本够且错误率低的最高门槛，作为阈值建议；不改配置。
        const ordered = ['<0.7', '0.7-0.8', '0.8-0.9', '>=0.9']
        let suggestedThreshold = null
        for (const key of ordered) {
          const bucket = buckets[key]
          if (!bucket || bucket.total < 5) continue
          if (bucket.wrong + bucket.stale > bucket.total * 0.1) break
          suggestedThreshold = key === '<0.7' ? 0.7 : key === '0.7-0.8' ? 0.7 : key === '0.8-0.9' ? 0.8 : 0.9
        }
        return ok({
          summary,
          buckets,
          suggestedThreshold,
          currentThreshold: settings.get().consolidate?.autoWriteThreshold ?? 0.8,
          note: '样本 <5 或不建议调整时返回 null；校准只给建议，不改配置。',
        })
      }

      if (action === 'resolve') {
        const winnerId = String(body.winnerId ?? body.id ?? '').trim()
        const loserId = String(body.loserId ?? '').trim()
        if (!winnerId || !loserId || winnerId === loserId) {
          return bad('bad-pair', '需要 winnerId 和不同的 loserId')
        }
        const result = resolveConflict({
          store,
          winnerId,
          loserId,
          note: body.note,
          sessionId: context?.()?.sessionId || '',
          at: Date.now(),
        })
        if (!result) return bad('not-found', 'winner 或 loser 不存在')
        return ok({ winner: viewItem(result.winner), loser: viewItem(result.loser) })
      }

      if (action === 'merge') {
        const ids = [...new Set((Array.isArray(body.ids) ? body.ids : [])
          .map((id) => String(id ?? '').trim())
          .filter(Boolean))]
        if (ids.length < 2) return bad('bad-ids', '至少需要两条记忆')
        const items = ids.map((id) => store.get(id)).filter(Boolean)
        if (items.length < 2) return bad('not-found', '至少有一条不存在')
        // 合并会互链并标失效：只允许同 namespace/scope，避免把联系人/项目条目串掉。
        if (items.some((item) => item.namespace !== items[0].namespace || item.scope !== items[0].scope)) {
          return bad('scope-mismatch', '只能合并同一命名空间与范围的记忆')
        }
        const machines = new Set(items
          .filter((item) => item.source === 'diary')
          .map((item) => (item.tags ?? []).find((tag) => /^机器[:：]/.test(String(tag))) ?? ''))
        if (machines.size > 1) return bad('cross-machine', '不同机器的每日记忆不能合并')
        const gate = destructiveGate(body, { operation: 'memory.merge', defaultReason: '管理页合并重复记忆' })
        const plan = planMergeMemories({ store, ids })
        if (!plan) return bad('not-found', '至少有一条不存在')
        if (gate.dryRun) return ok(destructivePreview(gate, plan))
        if (!gate.confirm) return bad('confirm-required', '合并会把其余条目标为失效，需要 confirm=true')
        const result = mergeMemories({
          store, ids, sessionId: context?.()?.sessionId || '', at: Date.now(), reason: gate.reason,
        })
        if (!result) return bad('not-found', '至少有一条不存在')
        audit?.append?.({
          action: 'memory.merge',
          target: result.winner.id,
          detail: { ids: plan.ids, merged: result.merged, reason: gate.reason },
        })
        return ok(destructiveResult(gate, {
          winnerId: result.winner.id,
          merged: result.merged,
          winner: viewItem(store.get(result.winner.id)),
        }))
      }

      if (action === 'delete') {
        const id = String(body.id ?? '').trim()
        if (!id) return bad('missing-id', '缺少 id')
        // P2-8：管理页删除也先进回收站，和 memory_forget 保持一致。
        const item = store.get(id)
        let trashed = false
        if (item && trash) {
          try { trashed = Boolean(trash.add(item, { by: 'owner', reason: 'page-delete' })) } catch { trashed = false }
        }
        const removed = store.remove(id)
        if (removed && item?.source === 'diary' && pyramid) {
          try { pyramid.refresh({ force: true }) } catch { /* ignore */ }
        }
        return ok({ removed, trashed })
      }

      if (action === 'candidates') {
        const items = candidates.list().map((item) => ({
          ...item,
          kindLabel: KIND_LABELS[item.kind] ?? item.kind,
        }))
        return ok({ items, total: items.length })
      }

      if (action === 'review') {
        if (!ownerOnly()) return bad('owner-only', '只有主人可以审候选')
        const ids = Array.isArray(body.ids) ? body.ids : []
        const keep = body.decision === 'keep'
        let done = 0
        let skipped = 0
        for (const id of ids) {
          const candidate = candidates.get(id)
          if (!candidate) continue
          if (keep) {
            const { deduped } = keepCandidate({
              store,
              candidate,
              at: Date.now(),
              maxTextChars: options.maxTextChars,
            })
            if (deduped) skipped += 1
            else done += 1
          } else {
            done += 1
          }
          candidates.remove(id)
        }
        audit?.append?.({
          action: keep ? 'candidate.keep' : 'candidate.drop',
          target: `${ids.length} 条`,
          detail: { done, skipped },
        })
        return ok({ done, skipped })
      }

      // P1-4：每日记忆
      if (action === 'daily.status') {
        if (!daily) return ok({ available: false, status: { enabled: false } })
        return ok({ available: true, status: daily.status() })
      }
      if (action === 'daily.list') {
        if (!daily) return ok({ items: [] })
        if (typeof daily.page === 'function') {
          return ok(daily.page({
            days: Number(body.days) || 0,
            offset: Number(body.offset) || 0,
            limit: Number(body.limit) || 60,
          }))
        }
        const items = daily.list()
        return ok({ items: body.limit ? items.slice(0, Math.max(1, Math.min(500, Number(body.limit) || 60))) : items })
      }
      if (action === 'daily.get') {
        if (!daily) return bad('no-daily', '每日记忆未接入')
        const day = String(body.day ?? '').trim()
        const items = typeof daily.entriesForDay === 'function' ? daily.entriesForDay(day) : []
        const item = daily.get(day)
        return (item || items.length) ? ok({ item, items }) : bad('not-found', '没有这一天的每日记忆')
      }
      if (action === 'daily.generate') {
        if (!daily) return bad('no-daily', '每日记忆未接入')
        const result = await daily.generateDay(String(body.day ?? '').trim(), { force: body.force === true })
        return result.ok ? ok(result) : bad(result.skipped || 'daily-failed', '每日记忆生成失败：' + (result.error || result.skipped || 'unknown'))
      }
      if (action === 'daily.catchup') {
        if (!daily) return bad('no-daily', '每日记忆未接入')
        const result = await daily.catchUp({ force: body.force === true })
        return result.ok ? ok(result) : bad(result.reason || 'daily-failed', '补生成失败：' + (result.error || result.reason || 'unknown'))
      }

      // 0.45：周报（本地 JSON，不写记忆库）。
      if (action === 'weekly.status') {
        if (!weekly) return ok({ available: false, status: null })
        return ok({ available: true, status: weekly.status() })
      }
      if (action === 'weekly.list') {
        if (!weekly) return ok({ items: [] })
        if (typeof weekly.page === 'function') {
          return ok(weekly.page({
            weeks: Number(body.weeks) || 0,
            offset: Number(body.offset) || 0,
            limit: Number(body.limit) || 12,
          }))
        }
        return ok({ items: weekly.list({ limit: body.limit }) })
      }
      if (action === 'weekly.get') {
        if (!weekly) return bad('no-weekly', '周报未接入')
        const item = weekly.get(String(body.week ?? body.weekStart ?? '').trim())
        return item ? ok({ item }) : bad('not-found', '没有这一周的周报')
      }
      if (action === 'weekly.generate') {
        if (!weekly) return bad('no-weekly', '周报未接入')
        const result = weekly.generate({
          week: String(body.week ?? body.weekStart ?? '').trim() || 'last',
          force: body.force === true,
        })
        return result.ok
          ? ok(result)
          : bad(result.skipped || 'weekly-failed', '周报生成失败：' + (result.skipped || 'unknown'))
      }
      if (action === 'weekly.delete') {
        if (!weekly) return bad('no-weekly', '周报未接入')
        return ok(weekly.remove(String(body.week ?? body.weekStart ?? '').trim()))
      }

      // P2-7：记忆年轮
      if (action === 'pyramid.refresh') {
        if (!pyramid) return bad('no-pyramid', '记忆年轮未接入')
        return ok(pyramid.refresh({ force: body.force !== false }))
      }
      if (action === 'pyramid.get') {
        if (!pyramid) return bad('no-pyramid', '记忆年轮未接入')
        const level = body.level === 'year' ? 'year' : body.level === 'day' ? 'day' : 'month'
        const item = body.key ? pyramid.get(level, String(body.key)) : pyramid.latest(level)
        // 页面首屏会探月/年摘要；没有是正常空态，不用 400（避免浏览器控制台报错）。
        return ok({ item: item || null })
      }
      if (action === 'pyramid.onThisDay') {
        if (!pyramid) return ok({ items: [] })
        return ok({ items: pyramid.onThisDay({ limit: body.limit }) })
      }

      // P0-3：漏召回
      if (action === 'miss.list') {
        if (!missLog) return ok({ items: [] })
        return ok({ items: missLog.list({ handled: typeof body.handled === 'boolean' ? body.handled : null, limit: body.limit }) })
      }
      if (action === 'miss.handle') {
        if (!missLog) return bad('no-miss', '漏召回日志未接入')
        const item = missLog.mark(String(body.id ?? ''), body.handled !== false)
        return item ? ok({ item }) : bad('not-found', '没有这条漏召回')
      }
      if (action === 'miss.remove') {
        if (!missLog) return bad('no-miss', '漏召回日志未接入')
        return ok({ removed: missLog.remove(String(body.id ?? '')) })
      }
      if (action === 'miss.clear') {
        if (!missLog) return bad('no-miss', '漏召回日志未接入')
        return ok({ cleared: missLog.clear() })
      }
      if (action === 'miss.export') {
        if (!missLog) return bad('no-miss', '漏召回日志未接入')
        return ok({ questions: missLog.exportQuestions() })
      }

      // P2-8：回收站
      if (action === 'trash.list') {
        if (!trash) return ok({ items: [] })
        return ok({ items: trash.list({ limit: body.limit }) })
      }
      if (action === 'trash.restore') {
        if (!trash) return bad('no-trash', '回收站未接入')
        const id = String(body.id ?? '')
        const item = trash.take(id)
        if (!item) return bad('not-found', '回收站里没有这条')
        const result = store.add({ ...item, maxTextChars: 4000, preserveCreatedAt: true })
        audit?.append?.({ action: 'memory.restore', target: id, detail: { summary: item.summary ?? '', summaryHash: summaryHash(item.summary) } })
        if (item.source === 'diary' && pyramid) {
          try { pyramid.refresh({ force: true }) } catch { /* ignore */ }
        }
        return ok({ restored: true, deduped: result.deduped === true, item: result.item })
      }
      if (action === 'trash.purge') {
        if (!trash) return bad('no-trash', '回收站未接入')
        return ok({ purged: trash.purge(String(body.id ?? '')) })
      }
      if (action === 'trash.clear') {
        if (!trash) return bad('no-trash', '回收站未接入')
        return ok({ cleared: trash.clear() })
      }

      if (action === 'settings.get') {
        return ok({ settings: settings.get() })
      }

      if (action === 'settings.set') {
        // 微信总开关走控制器：写 settings + 启停桥；不要只改文件。
        if (wechat && body.wechat && typeof body.wechat.enabled === 'boolean') {
          await wechat.setEnabled(body.wechat.enabled)
        }
        const wechatPatch = body.wechat ? { ...body.wechat } : undefined
        if (wechatPatch) delete wechatPatch.enabled
        const next = settings.set({
          defaultScope: body.defaultScope,
          inject: body.inject,
          context: body.context,
          snapshot: body.snapshot,
          backup: body.backup,
          grading: body.grading,
          aliases: body.aliases,
          consolidate: body.consolidate,
          daily: body.daily,
          pyramid: body.pyramid,
          missLog: body.missLog,
          trash: body.trash,
          persona: body.persona,
          jiri: body.jiri,
          starmap: body.starmap,
          archive: body.archive,
          proactive: body.proactive,
          mood: body.mood,
          wechat: wechatPatch,
        })
        return ok({ settings: next })
      }

      if (action === 'proactive.state') {
        if (!proactive) return ok({ available: false, proactive: { master: false, principals: [], candidates: 0 } })
        return ok({ available: true, proactive: proactive.state() })
      }

      if (action === 'proactive.candidates.list') {
        if (!proactive) return ok({ items: [] })
        return ok({
          items: proactive.list({
            principal: String(body.principal ?? '').trim(),
            status: String(body.status ?? '').trim(),
            limit: body.limit,
          }),
        })
      }

      if (action === 'proactive.candidates.generate') {
        if (!proactive) return bad('no-proactive', '主动会话未接入')
        const principal = String(body.principal ?? '').trim()
        if (!principal) return bad('missing-principal', '缺少 principal')
        const result = await proactive.generate(principal, { force: body.force === true })
        return ok({ result, items: result.items ?? [] })
      }

      if (action === 'proactive.candidates.update') {
        if (!proactive) return bad('no-proactive', '主动会话未接入')
        const id = String(body.id ?? '').trim()
        if (!id) return bad('missing-id', '缺少候选 id')
        const item = proactive.updateCandidate(id, {
          text: body.text,
          reason: body.reason,
          status: body.status,
        })
        if (!item) return bad('not-found', '候选不存在')
        return ok({ item })
      }

      if (action === 'proactive.candidates.send') {
        if (!proactive) return bad('no-proactive', '主动会话未接入')
        if (!ownerOnly()) return bad('owner-only', '只有主人可以立即发送主动候选')
        const id = String(body.id ?? '').trim()
        if (!id) return bad('missing-id', '缺少候选 id')
        const item = proactive.requestSend(id)
        if (!item) return bad('not-found', '候选不存在')
        return ok({
          item,
          queued: true,
          wake: true,
          note: '已排队并写入唤醒信号；桥运行时会立即检查（通常几秒），桥未运行则等下次启动。',
        })
      }

      if (action === 'proactive.candidates.approve' || action === 'proactive.candidates.skip') {
        if (!proactive) return bad('no-proactive', '主动会话未接入')
        const id = String(body.id ?? '').trim()
        if (!id) return bad('missing-id', '缺少候选 id')
        const item = action.endsWith('.approve') ? proactive.approve(id) : proactive.skip(id)
        if (!item) return bad('not-found', '候选不存在')
        return ok({ item })
      }

      if (action === 'proactive.owner.set') {
        const owner = body.owner && typeof body.owner === 'object' ? body.owner : {}
        if (owner.mode === 'auto' && body.confirm !== true) {
          return bad('confirm-required', '开启自动发送需要二次确认')
        }
        settings.set({ proactive: { owner } })
        return ok({ settings: settings.get(), proactive: proactive?.state?.() ?? null })
      }

      if (action === 'mood.get') {
        if (!moodStore) return bad('no-mood', '情绪模块未接入')
        const principal = String(body.principal ?? 'owner').trim() || 'owner'
        const state = moodStore.get(principal)
        const current = decayOf(state, settings.get().mood, Date.now())
        return ok({
          principal,
          current,
          line: renderLine(current, settings.get().mood),
          tone: toneHint(current),
          samples: state?.samples ?? [],
        })
      }

      if (action === 'mood.history') {
        if (!moodStore) return ok({ items: [] })
        const principal = String(body.principal ?? 'owner').trim() || 'owner'
        const state = moodStore.get(principal)
        const limit = Math.max(1, Math.min(500, Number(body.limit) || 240))
        return ok({ principal, items: (state?.samples ?? []).slice(-limit) })
      }

      if (action === 'mood.set') {
        if (!moodStore) return bad('no-mood', '情绪模块未接入')
        const principal = String(body.principal ?? 'owner').trim() || 'owner'
        const config = settings.get().mood
        const state = moodStore.update(principal, (current) => {
          if (body.event) {
            return applyEvent(current, {
              kind: body.event,
              intensity: body.intensity,
              why: body.why,
            }, config, Date.now())
          }
          return applyManual(current, {
            v: body.v,
            a: body.a,
            d: body.d,
            holdHours: body.holdHours,
            why: body.why,
          }, config, Date.now())
        })
        return ok({ principal, state, current: decayOf(state, config, Date.now()) })
      }

      if (action === 'mood.reset') {
        if (!moodStore) return bad('no-mood', '情绪模块未接入')
        const principal = String(body.principal ?? 'owner').trim() || 'owner'
        moodStore.reset(principal)
        return ok({ principal, current: decayOf(null, settings.get().mood, Date.now()) })
      }

      if (action === 'usage.summary' || action === 'usage.principal') {
        if (!usage) return ok({ summary: null, pricing: { configured: false } })
        const wanted = action === 'usage.principal' ? String(body.principal ?? '').trim() : ''
        if (action === 'usage.principal' && !wanted) return bad('missing-principal', '缺少 principal')
        const summary = usage.summary({ principal: wanted, at: Date.now() })
        // 只给页面补显示名，不改变账本里的主体 id。
        const names = new Map()
        for (const row of contacts?.list?.() ?? []) {
          if (row.wxid) names.set('contact:' + row.wxid, row.name || row.profile?.nickname || row.wxid)
          if (row.sessionId) names.set('contact-session:' + row.sessionId, row.name || row.sessionId)
          if (row.kind === 'room') {
            // 群用量主体是 room:<wxid>；历史账本里可能有 room:<sessionId>，两个都补名。
            if (row.wxid) names.set('room:' + row.wxid, row.name || row.wxid)
            names.set('room:' + row.sessionId, row.name || row.sessionId)
          }
        }
        for (const row of summary.byPrincipal ?? []) {
          row.label = names.get(row.principal) || row.principal
        }
        return ok({
          summary,
          pricing: { configured: false, note: '未配置价格表，只记 tokens；费用不估算。' },
        })
      }

      if (action === 'usage.backfill') {
        if (typeof backfillUsage !== 'function') return bad('no-usage', '用量账本未接入')
        const result = await backfillUsage({
          sinceDays: body.sinceDays,
          force: body.force === true,
        })
        return ok({ result, summary: usage ? usage.summary({ at: Date.now() }) : null })
      }

      if (action === 'backup.list') {
        // 只读展示口令来源（不返回口令本身）；未开启时不生成 backup-key。
        const encryptEnabled = settings.get().backup?.encrypt === true
        const source = encryptEnabled
          ? passphraseInfo({ root: dirname(resolve(store.path)) }).source
          : 'none'
        if (!backups) return ok({ items: [], encryption: { enabled: encryptEnabled, source } })
        return ok({
          items: backups.list({ limit: body.limit }),
          encryption: { enabled: encryptEnabled, source },
        })
      }

      if (action === 'backup.create') {
        if (!backups) return bad('no-backup', '备份服务未接入')
        const created = backups.create({ reason: body.reason || 'manual' })
        return ok({ item: { id: created.id, createdAt: created.manifest.createdAt, counts: created.manifest.counts, encrypted: created.encrypted === true }, items: backups.list() })
      }

      if (action === 'backup.drill') {
        if (!backups) return bad('no-backup', '备份服务未接入')
        const result = backups.drill({ id: String(body.id ?? '').trim() })
        // 手动演练也落一份 state：页面「上次演练」与定时演练共用同一口径。
        if (typeof backups.recordDrill === 'function') backups.recordDrill(result)
        return ok({ result, state: backups.drillState?.() ?? null, items: backups.list() })
      }

      if (action === 'backup.state') {
        return ok({
          state: backups?.drillState?.() ?? null,
          offsitePath: settings.get().backup?.offsitePath ?? '',
          drillWeekly: settings.get().backup?.drillWeekly !== false,
        })
      }

      if (action === 'backup.offsite') {
        if (!backups) return bad('no-backup', '备份服务未接入')
        const targetDir = String(body.targetDir ?? settings.get().backup?.offsitePath ?? '').trim()
        if (!targetDir) return bad('missing-target', '先设置异盘备份目录（不能与数据目录同盘）')
        const result = backups.offsite({ targetDir, id: String(body.id ?? '').trim() })
        return ok({ result, state: backups.drillState?.() ?? null })
      }

      if (action === 'wechat.state') {
        return ok(wechat ? wechat.state() : { enabled: false, bridge: { running: false, pid: 0 }, available: false })
      }

      if (action === 'wechat.switch') {
        if (!wechat) return bad('no-wechat', '微信模块未加载')
        try {
          return ok(await wechat.setEnabled(body.enabled === true))
        } catch (error) {
          if (error?.code === 'platform-unsupported') return bad('platform-unsupported', error.message)
          throw error
        }
      }

      if (action === 'personas.list') {
        const configured = settings.get().persona.activeId
        const active = configured && personas.get(configured)
          ? configured
          : (personas.active()?.id ?? '')
        const evo = settings.get().persona.evolution ?? {}
        return ok({
          items: personas.list().map((item) => ({
            ...item,
            rendered: composePersonaText(item, { maxChars: settings.get().persona.injectMaxChars }),
          })),
          active,
          defaultMode: settings.get().persona.defaultMode,
          enabled: settings.get().persona.enabled,
          injectMaxChars: settings.get().persona.injectMaxChars,
          holdHours: evo.holdHours,
        })
      }

      if (action === 'persona.add') {
        const item = personas.add({ name: body.name, text: body.text, principal: 'owner' })
        if (!settings.get().persona.activeId) settings.set({ persona: { activeId: item.id } })
        return ok({ item: { ...item, rendered: composePersonaText(item) } })
      }

      if (action === 'persona.update') {
        const id = String(body.id ?? '')
        const before = personas.get(id)
        const holdHours = Number(settings.get().persona?.evolution?.holdHours) || 0
        const item = personas.update(id, { name: body.name, text: body.text }, { lockMs: holdHours * 3_600_000 })
        if (!item) return bad('not-found', '没有这个人格')
        audit?.append?.({
          action: 'persona.update',
          target: id,
          detail: {
            principal: item.principal,
            changed: { name: before?.name !== item.name, text: before?.text !== item.text },
            before: personaAuditSnapshot(before),
            after: personaAuditSnapshot(item),
          },
        })
        return ok({ item: { ...item, rendered: composePersonaText(item) }, lockedUntil: item.lockedUntil })
      }

      if (action === 'persona.delete') {
        const id = String(body.id ?? '')
        const before = personas.get(id)
        const removed = personas.remove(id)
        if (removed) {
          audit?.append?.({
            action: 'persona.delete',
            target: id,
            detail: { principal: before?.principal ?? '', before: personaAuditSnapshot(before) },
          })
        }
        if (removed && settings.get().persona.activeId === id) {
          settings.set({ persona: { activeId: personas.active()?.id ?? '' } })
        }
        return ok({ removed })
      }

      if (action === 'persona.activate') {
        const active = personas.setActive(String(body.id ?? ''))
        if (!active) return bad('not-found', '没有这个人格')
        settings.set({ persona: { activeId: active.id } })
        return ok({ active })
      }

      // ── 预设卡 ──
      if (action === 'persona.presets') {
        return ok({
          items: presetCards().map((card) => ({
            id: card.id,
            name: card.name,
            tagline: card.tagline ?? '',
            relationship: card.relationship ?? '',
            intensity: card.intensity ?? 'light',
            tags: Array.isArray(card.tags) ? card.tags : [],
            persona: card.persona ?? '',
            speech: card.speech ?? '',
            initiative: card.initiative ?? '',
            boundaries: Array.isArray(card.boundaries) ? card.boundaries : [],
            bestFor: card.bestFor ?? '',
            notFor: card.notFor ?? '',
            groupVariant: card.groupVariant ?? '',
          })),
        })
      }

      // ── 子助手关系档案：列表 + 标签管理（0.22，0.27 起默认轻角色） ──
      if (action === 'persona.contacts.list') {
        const items = (contacts?.list?.() ?? [])
          .filter((entry) => entry.kind !== 'room' && String(entry.wxid || '') !== 'filehelper')
          .map((entry) => {
            const persona = ensureContactForEntry(entry)
            return {
              ...personaSummary(persona, entry),
              status: contactStatus(entry, `contact:${entry.wxid || entry.sessionId}`),
              wxid: entry.wxid || '',
              name: entry.name || entry.profile?.nickname || entry.wxid || entry.sessionId,
              sessionId: entry.sessionId || '',
              lastSeenAt: entry.lastSeenAt || 0,
            }
          })
          .sort((a, b) => (b.lastSeenAt || 0) - (a.lastSeenAt || 0))
        return ok({ items })
      }

      if (action === 'persona.contact.get') {
        const entry = contactEntryFor(body)
        let persona = (body.id && personas.get(String(body.id)))
          || (body.principal && personas.list().find((item) => item.principal === body.principal))
          || null
        if (!persona && entry) persona = ensureContactForEntry(entry)
        if (!persona) return bad('not-found', '还没有这个联系人的关系档案')
        const wxid = String(persona.principal || '').slice('contact:'.length)
        const found = entry ?? ((contacts?.list?.() ?? []).find((item) => item.wxid === wxid) ?? null)
        return ok({
          item: {
            ...persona,
            ...personaSummary(persona, found),
            status: contactStatus(found, String(persona.principal || `contact:${wxid}`)),
            wxid,
            name: found?.name || wxid,
            sessionId: found?.sessionId || '',
          },
        })
      }

      /** 打开/关闭某个联系人的角色内核，或换一张预设卡。 */
      if (action === 'persona.contact.set') {
        const entry = contactEntryFor(body)
        if (!entry) return bad('not-found', '没有这个联系人')
        const patch = {}
        if (body.personaEnabled !== undefined) patch.personaEnabled = body.personaEnabled === true
        let persona = ensureContactForEntry(entry)
        if (body.presetId) {
          const card = presetCards().find((item) => item.id === body.presetId)
          if (!card) return bad('unknown-preset', '没有这张预设卡')
          if (!persona) return bad('no-persona', '无法建立联系人角色')
          const holdHours = Number(settings.get().persona?.evolution?.holdHours) || 0
          persona = personas.update(persona.id, {
            text: cardPersonaText(card, { entry }),
            presetId: card.id,
          }, { lockMs: holdHours * 3_600_000 })
          patch.personaId = persona.id
        }
        if (Object.keys(patch).length) contacts.upsert(entry.sessionId, patch)
        const next = contactEntryFor({ sessionId: entry.sessionId }) ?? entry
        return ok({
          item: {
            ...personaSummary(persona, next),
            wxid: next.wxid || '',
            name: next.name || next.wxid || next.sessionId,
            sessionId: next.sessionId || '',
          },
        })
      }

      /** 群助手：默认固定轻角色，owner 可按群关掉/换卡；不参与自动演化。 */
      if (action === 'persona.rooms.list') {
        const items = (contacts?.list?.() ?? [])
          .filter((entry) => entry.kind === 'room')
          .map((entry) => {
            const persona = ensureRoomForEntry(entry)
            return {
              ...personaSummary(persona, entry),
              wxid: entry.wxid || '',
              name: entry.name || entry.wxid || entry.sessionId,
              sessionId: entry.sessionId || '',
              lastSeenAt: entry.lastSeenAt || 0,
            }
          })
          .sort((a, b) => (b.lastSeenAt || 0) - (a.lastSeenAt || 0))
        return ok({ items })
      }

      if (action === 'persona.room.set') {
        const entry = roomEntryFor(body)
        if (!entry) return bad('not-found', '没有这个群')
        const patch = {}
        if (body.personaEnabled !== undefined) patch.personaEnabled = body.personaEnabled === true
        let persona = ensureRoomForEntry(entry)
        if (body.presetId) {
          const card = presetCards().find((item) => item.id === body.presetId)
          if (!card) return bad('unknown-preset', '没有这张预设卡')
          if (!persona) return bad('no-persona', '无法建立群角色')
          const holdHours = Number(settings.get().persona?.evolution?.holdHours) || 0
          persona = personas.update(persona.id, {
            text: cardPersonaText(card, { entry, group: true }),
            presetId: card.id,
          }, { lockMs: holdHours * 3_600_000 })
          patch.personaId = persona.id
        }
        if (Object.keys(patch).length) contacts.upsert(entry.sessionId, patch)
        const next = roomEntryFor({ sessionId: entry.sessionId }) ?? entry
        return ok({
          item: {
            ...personaSummary(persona, next),
            wxid: next.wxid || '',
            name: next.name || next.wxid || next.sessionId,
            sessionId: next.sessionId || '',
          },
        })
      }

      if (action === 'persona.trait.retire' || action === 'persona.trait.restore'
        || action === 'persona.trait.pin' || action === 'persona.trait.update') {
        const personaId = String(body.personaId ?? body.id ?? '').trim()
        const traitId = String(body.traitId ?? '').trim()
        if (!personaId || !traitId) return bad('missing-arg', '缺少 personaId 或 traitId')
        let result = null
        if (action === 'persona.trait.retire') result = personas.retireTrait(personaId, traitId, { by: 'owner' })
        else if (action === 'persona.trait.restore') result = personas.restoreTrait(personaId, traitId)
        else if (action === 'persona.trait.pin') result = personas.pinTrait(personaId, traitId, body.pinned === true)
        else {
          const patch = { text: body.text }
          if (body.tag !== undefined) patch.tag = body.tag
          if (['active', 'dormant'].includes(body.status)) patch.status = body.status
          result = personas.setTrait(personaId, traitId, patch)
          // owner 手改后锁 72 小时：自动演化在期内只进候选，不覆盖。
          if (result && body.text !== undefined) {
            const holdHours = Number(settings.get().persona?.evolution?.holdHours) || 0
            if (holdHours > 0) personas.lock(personaId, holdHours)
          }
        }
        if (!result) return bad('not-found', '没有这条人格或标签')
        audit?.append?.({
          action: action.replace('persona.trait.', 'persona.trait.'),
          target: result.trait.id,
          // 标签正文可能是联系人的私密信息，审计只记状态与归属。
          detail: { personaId, status: result.trait.status },
        })
        return ok({ item: result.item, trait: result.trait })
      }

      if (action === 'persona.traits.cleanup') {
        const mode = ['dormant', 'low-confidence', 'stale'].includes(body.mode) ? body.mode : 'dormant'
        const gate = destructiveGate(body, { operation: 'persona.traits.cleanup', defaultReason: '设置页批量清理人格标签' })
        const personaId = String(body.personaId ?? '').trim()
        const maxConfidence = Number.isFinite(Number(body.maxConfidence)) ? Number(body.maxConfidence) : 0.5
        const days = Number.isFinite(Number(body.days)) ? Number(body.days) : 90
        const at = Date.now()
        const candidates = []
        for (const persona of personas.list()) {
          if (personaId && persona.id !== personaId) continue
          for (const trait of persona.traits ?? []) {
            if (trait.status === 'retired') continue
            let hit = false
            if (mode === 'dormant') hit = trait.status === 'dormant'
            else if (mode === 'low-confidence') {
              hit = trait.source === 'auto' && trait.pinned !== true && Number(trait.confidence) <= maxConfidence
            } else {
              const lastSeen = Number(trait.lastSeenAt) || Number(trait.createdAt) || 0
              hit = trait.source === 'auto' && trait.pinned !== true && trait.status === 'active'
                && at - lastSeen > days * 86_400_000
            }
            if (!hit) continue
            candidates.push({
              personaId: persona.id,
              personaName: persona.name,
              principal: persona.principal,
              traitId: trait.id,
              text: String(trait.text ?? '').slice(0, 80),
              status: trait.status,
              confidence: Number(trait.confidence) || 0,
              source: trait.source,
              lastSeenAt: Number(trait.lastSeenAt) || Number(trait.createdAt) || 0,
            })
          }
        }
        if (gate.dryRun) {
          return ok(destructivePreview(gate, { mode, count: candidates.length, candidates: candidates.slice(0, 100) }))
        }
        if (!gate.confirm) return bad('confirm-required', '批量清理需要 confirm=true')
        let retired = 0
        for (const candidate of candidates) {
          if (personas.retireTrait(candidate.personaId, candidate.traitId, { by: 'owner' })) retired += 1
        }
        audit?.append?.({
          action: 'persona.traits.cleanup',
          target: personaId || 'all',
          detail: { mode, count: candidates.length, retired, reason: gate.reason },
        })
        return ok(destructiveResult(gate, {
          mode, count: candidates.length, retired, candidates: candidates.slice(0, 100),
        }))
      }

      if (action === 'persona.presets.status') {
        if (!ownerOnly()) return bad('owner-only', '只有主人可以检查内置角色卡')
        return ok({ presets: inspectPresetPersonas({ personas, contacts }) })
      }

      if (action === 'persona.presets.refresh') {
        if (!ownerOnly()) return bad('owner-only', '只有主人可以刷新内置角色卡')
        const gate = destructiveGate(body, {
          operation: 'persona.presets.refresh',
          defaultReason: '设置页刷新内置角色卡',
        })
        const before = inspectPresetPersonas({ personas, contacts })
        if (gate.dryRun) return ok(destructivePreview(gate, before))
        if (!gate.confirm) return bad('confirm-required', '刷新会改写未修改过的角色卡，需要 confirm=true')
        const result = refreshPresetPersonas({ personas, contacts })
        audit?.append?.({
          action: 'persona.presets.refresh',
          target: 'presets',
          detail: { updated: result.updated, skipped: result.skipped, reason: gate.reason },
        })
        return ok(destructiveResult(gate, {
          updated: result.updated,
          skipped: result.skipped,
          ids: result.ids,
          presets: inspectPresetPersonas({ personas, contacts }),
        }))
      }

      if (action === 'persona.evolution.status') {
        const status = personaEvolver?.status?.() ?? { ready: false, pending: 0 }
        const kept = personaEvolution?.list({ status: 'kept' }) ?? []
        return ok({
          ...status,
          pending: personaEvolution?.count('pending') ?? 0,
          kept: kept.length,
          keptOwner: kept.filter((item) => item.principal === 'owner').length,
          keptContact: kept.filter((item) => item.principal && item.principal !== 'owner').length,
          applied: personaEvolution?.count('applied') ?? 0,
          settings: settings.get().persona?.evolution ?? {},
        })
      }

      if (action === 'persona.evolution.list') {
        const status = ['pending', 'kept', 'dropped', 'applied'].includes(body.status) ? body.status : 'pending'
        let items = personaEvolution?.list({ status }) ?? []
        if (body.scope === 'owner') items = items.filter((item) => item.principal === 'owner')
        else if (body.scope === 'contact') items = items.filter((item) => item.principal && item.principal !== 'owner')
        return ok({ items, status })
      }

      if (action === 'persona.evolution.run') {
        if (!personaEvolver) return bad('no-evolution', '人格演化未加载')
        const scope = body.scope === 'contact' ? 'contact' : 'owner'
        const result = await personaEvolver.runOnce({
          force: body.force !== false,
          scope,
          sessionId: String(body.sessionId ?? '').trim(),
        })
        return ok({ result, status: personaEvolver.status() })
      }

      if (action === 'persona.evolution.decide') {
        if (!personaEvolution) return bad('no-evolution', '人格演化未加载')
        const decision = body.decision === 'keep' ? 'kept' : 'dropped'
        const ids = Array.isArray(body.ids) ? body.ids.map(String) : []
        const targets = body.all === true
          ? personaEvolution.list({ status: 'pending' }).map((item) => item.id)
          : ids
        let done = 0
        for (const id of targets) {
          if (personaEvolution.decide(id, decision)) done += 1
        }
        return ok({ done, decision, pending: personaEvolution.count('pending') })
      }

      if (action === 'persona.evolution.edit') {
        if (!personaEvolution) return bad('no-evolution', '人格演化未加载')
        const item = personaEvolution.edit(String(body.id ?? ''), body.text)
        if (!item) return bad('not-found', '没有这条提案')
        return ok({ item })
      }

      if (action === 'persona.evolution.patch') {
        const current = settings.get().persona?.evolution ?? {}
        const next = settings.set({ persona: { evolution: { ...current, ...(body.patch ?? {}) } } })
        return ok({ evolution: next.persona.evolution })
      }

      /** 把「留下」的提案写进人格 traits，生成新版本；不会自动跑，必须人来点。 */
      if (action === 'persona.evolution.apply') {
        if (!personaEvolution) return bad('no-evolution', '人格演化未加载')
        const ids = Array.isArray(body.ids) ? body.ids.map(String) : null
        const scope = body.scope === 'contact' ? 'contact' : (body.scope === 'owner' ? 'owner' : '')
        let targets = ids
          ? ids.map((id) => personaEvolution.get(id)).filter(Boolean)
          : personaEvolution.list({ status: 'kept' })
        if (!ids && scope) {
          targets = targets.filter((item) => (scope === 'owner'
            ? item.principal === 'owner'
            : item.principal && item.principal !== 'owner'))
        }
        if (!targets.length) return bad('no-proposals', '没有已留下的提案')
        const principals = [...new Set(targets.map((item) => item.principal || 'owner'))]
        if (principals.length > 1) return bad('mixed-principal', '一次只能应用同一个主体的提案')
        const principal = principals[0]
        if (principal.startsWith('room:')) return bad('room-no-persona', '群聊不设人格，提案不应用')

        let persona = null
        if (principal === 'owner') {
          persona = (body.personaId && personas.get(String(body.personaId))) || personas.active()
          if (!persona) return bad('no-persona', '还没有人格可应用')
        } else {
          // 联系人：按其 wxid 取/建一份专属关系档案；绝不写进 owner 人格。
          const subject = principal.slice(principal.indexOf(':') + 1)
          const entry = (contacts?.list?.() ?? []).find((item) =>
            String(item.wxid ?? '') === subject && item.kind !== 'room')
          if (!entry) return bad('no-contact', '没有这个联系人')
          persona = ensureContactPersona({ personas, contacts, settings, entry })
          if (!persona) return bad('no-contact', '无法建立联系人档案')
        }

        const result = personas.addTraits(persona.id, targets, {
          at: Date.now(),
          reason: String(body.reason ?? (principal === 'owner' ? '手动应用' : '联系人提案，主人确认')),
          proposalIds: targets.map((item) => item.id),
        })
        if (result.added > 0) {
          for (const item of targets) personaEvolution.decide(item.id, 'applied')
          if (principal !== 'owner') {
            audit?.append?.({
              action: 'persona.apply.contact',
              target: persona.id,
              detail: { principal, proposalIds: targets.map((item) => item.id) },
            })
          }
        }
        return ok({
          principal,
          added: result.added,
          item: result.item ? { ...result.item, rendered: composePersonaText(result.item) } : null,
          version: result.version,
          pending: personaEvolution.count('pending'),
          kept: personaEvolution.count('kept'),
        })
      }

      if (action === 'persona.versions') {
        const persona = (body.id && personas.get(String(body.id))) || personas.active()
        if (!persona) return bad('not-found', '没有这个人格')
        return ok({
          id: persona.id,
          versions: persona.versions,
          lockedUntil: persona.lockedUntil,
          text: persona.text,
          rendered: composePersonaText(persona, { maxChars: settings.get().persona.injectMaxChars }),
        })
      }

      if (action === 'persona.rollback') {
        const id = String(body.id ?? '')
        const index = Number(body.index)
        const before = personas.get(id)
        const item = personas.rollback(id, index)
        if (!item) return bad('not-found', '没有这个版本')
        audit?.append?.({
          action: 'persona.rollback',
          target: id,
          detail: {
            principal: item.principal,
            index,
            before: personaAuditSnapshot(before),
            after: personaAuditSnapshot(item),
          },
        })
        return ok({ item: { ...item, rendered: composePersonaText(item) } })
      }

      if (action === 'persona.lock') {
        const hours = body.hours === undefined
          ? (Number(settings.get().persona?.evolution?.holdHours) || 72)
          : Number(body.hours)
        const item = personas.lock(String(body.id ?? ''), hours)
        if (!item) return bad('not-found', '没有这个人格')
        return ok({ id: item.id, lockedUntil: item.lockedUntil })
      }

      if (action === 'session.current') {
        const sessionId = manageSessionId()
        const binding = sessionId ? sessions.get(sessionId) : null
        const config = settings.get().persona
        const titles = await titlesFor(sessionId ? [sessionId] : [])
        return ok({
          sessionId,
          title: titles.get(sessionId) ?? '',
          mode: binding?.mode ?? config.defaultMode,
          personaId: binding?.personaId || config.activeId || '',
        })
      }

      if (action === 'session.set') {
        const sessionId = String(body.sessionId ?? '').trim() || manageSessionId()
        if (!sessionId) return bad('no-session', '还没有活动会话，先在对话里说一句话')
        const mode = body.mode === 'persona' ? 'persona' : 'normal'
        sessions.set(sessionId, mode, settings.get().persona.activeId)
        return ok({ sessionId, mode })
      }

      if (action === 'memory.context') {
        const id = String(body.id ?? '').trim()
        const item = store.get(id)
        if (!item) return bad('not-found', `没有 #${id}`)
        const evidence = item.evidence
        if (!evidence?.sessionId) return bad('no-session', '这条记忆没有来源会话，回不到原话')
        const query = typeof getSessionQuery === 'function' ? getSessionQuery() : null
        if (!query?.readSession) return bad('not-ready', '会话读取服务未就绪')
        let snapshot
        try {
          snapshot = await query.readSession(evidence.sessionId)
        } catch (error) {
          return bad('read-failed', '读取来源会话失败：' + String(error?.message || error))
        }
        const result = extractEvidenceContext(snapshot.events, {
          quote: evidence.quote,
          at: evidence.at,
          before: 6,
          after: 6,
        })
        if (!result.found) return bad('not-found', '在来源会话里找不到这段原话（可能已被压缩或截断）')
        return ok({
          sessionId: evidence.sessionId,
          rendered: renderEvidenceContext(result, { sessionId: evidence.sessionId, quote: evidence.quote }),
          messages: result.messages,
        })
      }

      if (action.startsWith('archive.')) {
        if (!ownerOnly()) return bad('owner-only', '只有主人可以使用项目归档')
        const config = settings.get().archive ?? {}
        const root = config.root || '<ARCHIVE_ROOT>'
        const excludes = [...DEFAULT_EXCLUDES, ...(Array.isArray(config.excludes) ? config.excludes : [])]
        try {
          if (action === 'archive.status') {
            return ok({ archive: await archiveStatus({ root, diskWarnPercent: config.diskWarnPercent }) })
          }
          if (action === 'archive.list') {
            return ok({ items: await listArchivedProjects({ root }) })
          }
          if (action === 'archive.history') {
            return ok({
              items: await readArchiveHistory({
                root,
                projectId: String(body.projectId ?? body.project ?? body.source ?? ''),
                limit: Number(body.limit) || 50,
              }),
            })
          }
          if (action === 'archive.create') {
            const result = await archiveProject({
              source: body.source ?? body.path,
              root,
              excludes,
              maxBytes: config.maxBytes,
              maxFiles: config.maxFiles,
              confirm: body.confirm === true,
              reason: String(body.reason ?? 'manual'),
            })
            if (result.ok === false) return bad(result.code || 'confirm-required', result.message || '需要确认后再归档')
            audit?.append?.({
              action: 'archive.create',
              target: result.projectId || String(body.source ?? body.path ?? ''),
              detail: {
                reason: String(body.reason ?? 'manual').slice(0, 80),
                unchanged: result.unchanged === true,
                files: result.counts?.files ?? 0,
                bytes: result.counts?.bytes ?? 0,
              },
            })
            return ok(result)
          }
          if (action === 'archive.prune') {
            const gate = destructiveGate(body, { operation: 'archive.prune', defaultReason: '归档页清理旧快照' })
            if (!gate.dryRun && !gate.confirm) return bad('confirm-required', '删除旧快照需要 confirm=true')
            const result = await pruneArchive({
              root,
              projectId: String(body.projectId ?? ''),
              retention: config.retention ?? {},
              dryRun: gate.dryRun,
              reason: gate.reason,
            })
            if (gate.dryRun) return ok(destructivePreview(gate, result))
            audit?.append?.({
              action: 'archive.prune',
              target: String(body.projectId ?? 'all'),
              detail: { deleted: result.deleted, bytes: result.bytes, reason: gate.reason },
            })
            return ok(destructiveResult(gate, result))
          }
          if (action === 'archive.open') {
            const target = await resolveArchivePath({
              root,
              projectId: String(body.projectId ?? ''),
              snapshot: String(body.snapshot ?? ''),
            })
            const command = process.platform === 'win32'
              ? 'explorer.exe'
              : (process.platform === 'darwin' ? 'open' : 'xdg-open')
            try {
              const { spawn } = await import('node:child_process')
              const child = spawn(command, [target], { detached: true, stdio: 'ignore' })
              child.on('error', () => { /* 打不开时前端只显示已请求 */ })
              child.unref()
              return ok({ opened: true, path: target, command })
            } catch (error) {
              return bad('open-failed', `无法打开归档目录：${error?.message ?? error}`)
            }
          }
          if (action === 'archive.restore') {
            const overwrite = body.overwrite === true
            const gate = destructiveGate(body, { operation: 'archive.restore', defaultReason: '归档页恢复快照' })
            if (!gate.dryRun && !gate.confirm) return bad('confirm-required', '恢复会写入目标目录，需要 confirm=true')
            const result = await restoreArchive({
              root,
              projectId: String(body.projectId ?? ''),
              snapshot: String(body.snapshot ?? ''),
              target: String(body.target ?? ''),
              overwrite,
              dryRun: gate.dryRun,
            })
            if (result.ok === false) return bad(result.code || 'restore-failed', result.message || '恢复失败')
            if (gate.dryRun) return ok(destructivePreview(gate, result))
            audit?.append?.({
              action: 'archive.restore',
              target: String(body.projectId ?? ''),
              detail: {
                snapshot: result.snapshot,
                target: result.target,
                files: result.files,
                bytes: result.bytes,
                overwrite,
                reason: gate.reason,
              },
            })
            return ok(destructiveResult(gate, result))
          }
          return bad('unknown-action', `未知归档动作：${action}`)
        } catch (error) {
          return bad(error?.code || 'archive-failed', String(error?.message ?? error))
        }
      }

      if (action === 'audit.list') {
        const category = ['memory', 'persona', 'contacts'].includes(body.category) ? body.category : ''
        let items = audit?.list?.({ limit: Number(body.limit) || 50 }) ?? []
        if (category) items = items.filter((entry) => String(entry.action || '').startsWith(category))
        return ok({ items, category: category || 'all' })
      }

      if (action === 'export') {
        const format = body.format === 'markdown' ? 'markdown' : 'json'
        let passphrase = ''
        if (format === 'json' && settings.get().backup?.encrypt === true) {
          try { passphrase = resolvePassphrase({ root: dirname(resolve(store.path)), enabled: true }) } catch { passphrase = '' }
        }
        const result = exportMemories({
          dir: join(dirname(store.path), 'exports'),
          format,
          items: store.list(),
          passphrase,
        })
        return ok({ export: result })
      }

      if (action === 'preview') {
        const sessionId = manageSessionId()
        const config = settings.get().inject
        const ctxNow = adminContext()
        const brief = settings.get().jiri?.todoBrief
        const todos = jiri && brief?.enabled && !ctxNow.contact
          ? jiri.briefSync({ days: brief.days, maxChars: brief.maxChars })
          : ''
        const parts = personaPartsFor(sessionId, {
          settings, personas, sessions, contacts,
          isContact: () => Boolean(ctxNow.contact),
        })
        return ok({
          sessionId,
          persona: [parts.text, parts.state].filter(Boolean).join('\n\n'),
          memory: config.enabled
            ? renderPrompt(visibleEntries(store.list(), ctxNow), {
              recentCount: config.recentCount,
              maxChars: config.maxChars,
              indexEnabled: config.indexEnabled,
              indexMaxChars: config.indexMaxChars,
              workspace: ctxNow.workspace,
              probationDays: settings.get().consolidate?.probationDays ?? 14,
            })
            : '',
          todos,
        })
      }

      if (action === 'doctor') {
        const all = store.list()
        // 已失效的条目本来就不注入（压缩快照就是这种），不参与「会话已删」提示。
        const sessionScoped = all.filter((item) => item.scope === 'session' && !isExpired(item))
        const currentSessionId = manageSessionId()
        const currentIds = new Set([currentSessionId].filter(Boolean))
        let orphanCheck = 'unavailable'
        let orphaned = []
        if (sessionMeta) {
          if (!sessionScoped.length) {
            orphanCheck = 'ok'
          } else {
            const existing = await existingSessionIds()
            if (existing) {
              orphanCheck = 'ok'
              orphaned = sessionScoped
                .filter((item) => {
                  if (!item.sessionId) return true
                  if (currentIds.has(item.sessionId)) return false
                  return !existing.has(item.sessionId)
                })
                .map((item) => ({
                  id: item.id,
                  summary: item.summary,
                  sessionId: item.sessionId ?? '',
                  updatedAt: item.updatedAt,
                }))
            }
          }
        }
        return ok({
          doctor: {
            adapter: store.adapter,
            path: store.path,
            storage: {
              layout: store.layout ?? 'single',
              root: store.root ?? null,
              legacyPath: store.legacyPath ?? store.path,
              status: typeof store.status === 'function' ? store.status() : null,
              broken: listBrokenFiles(dirname(resolve(store.path))),
              personas: typeof personas?.status === 'function'
                ? personas.status()
                : { layout: personas?.layout ?? 'single', path: personas?.path ?? '' },
            },
            memories: all.length,
            pinned: all.filter((item) => item.pinned).length,
            candidates: candidates.count(),
            sessionScoped: sessionScoped.length,
            orphaned,
            orphanCheck,
            contextPressure: pressure?.snapshot?.(currentSessionId) ?? null,
            inject: settings.get().inject,
            consolidate: settings.get().consolidate,
            persona: {
              ...settings.get().persona,
              count: personas.list().length,
              activeName: personas.active()?.name ?? '',
            },
            consolidateStatus: consolidator?.status?.() ?? { ready: false },
            assets: assetSummary(),
          },
        })
      }

      if (action === 'assets.status') {
        if (!ownerOnly()) return bad('owner-only', '只有主人可以校验内置资产')
        return ok({ assets: verifyBuiltinAssets({ deep: body.deep !== false }) })
      }

      if (action === 'storage.status') {
        const status = typeof store.status === 'function' ? store.status() : null
        return ok({
          storage: {
            metrics: collectStorageMetrics({ store, root: store.root ?? dirname(resolve(store.path)) }),
            migration: readStorageMeta(dirname(resolve(store.path))),
            adapter: store.adapter,
            layout: store.layout ?? 'single',
            path: store.path,
            root: store.root ?? null,
            legacyPath: store.legacyPath ?? store.path,
            status,
            broken: listBrokenFiles(dirname(resolve(store.path))),
            personas: typeof personas?.status === 'function'
              ? personas.status()
              : { layout: personas?.layout ?? 'single', path: personas?.path ?? '' },
          },
        })
      }

      if (action === 'storage.metrics') {
        const root = store.root ?? dirname(resolve(store.path))
        return ok({ metrics: collectStorageMetrics({ store, root }) })
      }

      if (action === 'storage.open') {
        const root = dirname(resolve(options.path))
        const command = process.platform === 'win32'
          ? 'explorer.exe'
          : (process.platform === 'darwin' ? 'open' : 'xdg-open')
        try {
          const { spawn } = await import('node:child_process')
          const child = spawn(command, [root], { detached: true, stdio: 'ignore' })
          child.on('error', () => { /* 打不开时前端只显示已请求；不阻塞 */ })
          child.unref()
          return ok({ opened: true, path: root, command })
        } catch (error) {
          return bad('open-failed', `无法打开数据目录：${error?.message ?? error}`)
        }
      }

      if (action === 'storage.legacy.plan' || action === 'storage.legacy.clean') {
        const root = dirname(resolve(options.path))
        const days = Number(body.days) > 0 ? Math.max(1, Number(body.days)) : 30
        try {
          if (action === 'storage.legacy.plan') {
            const plan = planLegacyCleanup({ root, days })
            return ok({
              plan: {
                keepDays: plan.keepDays,
                total: plan.total,
                deleteCount: plan.deleteCount,
                deleteBytes: plan.deleteBytes,
                keepCount: plan.keepCount,
                rows: plan.rows.map((row) => ({
                  name: row.name,
                  base: row.base,
                  bytes: row.bytes,
                  ageDays: Number(row.ageDays.toFixed(2)),
                  action: row.action,
                })),
              },
            })
          }
          if (!ownerOnly()) return bad('owner-only', '只有主人可以清理旧文件')
          const result = runLegacyCleanup({ root, days, write: true })
          return ok({ result })
        } catch (error) {
          return bad('legacy-cleanup-failed', `旧文件清理失败：${error?.message ?? error}`)
        }
      }

      if (action === 'health') {
        const staleDays = Number(body.staleDays)
        return ok({
          health: analyzeHealth(store.list(), {
            staleDays: Number.isFinite(staleDays) && staleDays > 0 ? staleDays : undefined,
            maxTextChars: options.maxTextChars,
            nearDuplicateThreshold: settings.get().health?.nearDuplicateThreshold,
          }),
        })
      }

      if (action === 'distill') {
        if (!consolidator) return bad('not-ready', '巩固未接入')
        const result = await consolidator.runOnce({ force: true })
        return ok({ result })
      }

      return bad('bad-action', `未知 action：${action}`)
    } catch (error) {
      if (error?.code === 'secret-rejected') {
        return json({ ok: false, error: { code: 'secret-rejected', message: String(error.message) } }, 400)
      }
      return json({ ok: false, error: { code: 'internal', message: String(error?.message ?? error) } }, 500)
    }
  }
}

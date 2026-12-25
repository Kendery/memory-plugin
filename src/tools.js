/**
 * 工具层：模型能看见的动作。
 *
 * 「写什么」的规则写进工具描述——插件判断不了值不值得记，但可以把标准摆在模型面前。
 * 写有两条通道：memory_write 是用户明确要求；memory_propose 是模型自己的提议，
 * 进候选队列，等确认后才变成记忆。
 */

import { AsyncLocalStorage } from 'node:async_hooks'
import { createHash } from 'node:crypto'
import {
  KIND_LABELS,
  MAX_SUMMARY_CHARS,
  SCOPE_LABELS,
  isExpired,
  normalizeKind,
  normalizeScope,
  normalizeSharedWith,
  visibleEntries,
} from './store/entry.js'
import { applyFeedback, resolveConflict } from './feedback.js'
import { canMutateItem, channelOf, isContactSession } from './contact.js'
import { segmentSessionIds } from './contacts.js'
import { isOwnerPrincipal, principalLabel, principalOf } from './principal.js'
import { detectIntent, gradeHits } from './grade.js'
import { searchItems } from './score.js'
import { fuseHybrid } from './semantic.js'
import { safeEvidence } from './secret.js'
import { keepCandidate } from './review.js'
import { findNearDuplicate } from './similar.js'
import { workspaceTag } from './workspace.js'
import { DEFAULT_ARCHIVE_ROOT, DEFAULT_EXCLUDES, archiveProject, listArchivedProjects, readArchiveHistory, restoreArchive } from './archive.js'
import { formatLocalDateTime as iso } from './time.js'

const text = (value) => [{ type: 'text', text: String(value ?? '') }]

function auditHash(value) {
  return createHash('sha256').update(String(value ?? '')).digest('hex').slice(0, 16)
}

function kindOf(item) {
  return KIND_LABELS[item.kind] ?? item.kind
}

function splitIds(value) {
  if (Array.isArray(value)) return value.map((id) => String(id).trim()).filter(Boolean)
  return String(value ?? '').split(/[,，\s]+/).map((id) => id.trim()).filter(Boolean)
}

const INTENT_LABELS = Object.freeze({
  current: '当前（更看重新鲜度）',
  historical: '历史（放宽时效限制）',
  neutral: '中性',
})

const FEEDBACK_LABELS = Object.freeze({
  wrong: '不对',
  stale: '已过时',
  confirm: '有用',
  clear: '清除反馈',
  superseded: '以新条为准',
  merged: '合并',
})

function renderHits(rows, { query, total, intent = 'neutral', gradingEnabled = true, hiddenSuperseded = 0 }) {
  if (!rows.length) {
    if (hiddenSuperseded > 0) {
      return text(`没有可直接引用的结果（共 ${total} 条；已折叠 ${hiddenSuperseded} 条被新交接取代的旧交接，includeSuperseded=true 可看）。可以换关键词再搜。`)
    }
    return text(`没有命中「${query}」的记忆（共 ${total} 条）。可以换关键词、实体名、错误码或标签再搜；也可以用 memory_list 看最近记了什么。`)
  }
  const lines = rows.map((row, index) => {
    const item = row.item
    const tags = item.tags.length ? ` [${item.tags.join(', ')}]` : ''
    const pinned = item.pinned ? '（置顶）' : ''
    const why = row.matchedBy.length ? `｜命中：${row.matchedBy.join(' ')}` : ''
    const origin = row.originLabel ? `｜来源：${row.originLabel}（私密）` : ''
    const confidence = row.grade ? Math.round(row.grade.confidence * 100) : 0
    const grade = row.grade ? `｜分级：${row.grade.label}（置信度 ${confidence}%）` : ''
    const basis = row.grade?.reason ? `\n   依据：${row.grade.reason}` : ''
    return `${index + 1}. #${item.id}${pinned} [${kindOf(item)}]${tags} ${item.summary}\n   更新时间 ${iso(item.updatedAt)}｜得分 ${row.score}${grade}${why}${origin}${basis}`
  })
  const intentNote = gradingEnabled
    ? `，查询意图：${INTENT_LABELS[intent] ?? INTENT_LABELS.neutral}`
    : ''
  const gradingNote = gradingEnabled
    ? '分级说明：可引用=可直接当事实引用；需谨慎=用「我记得…」并允许纠正；仅联想=不要当事实陈述。置信度是证据强度，不是事实保证；'
    : '检索分级已关闭；'
  const folded = hiddenSuperseded > 0
    ? `；已折叠 ${hiddenSuperseded} 条被取代的旧交接（includeSuperseded=true 可看）`
    : ''
  return text(`命中 ${rows.length} 条（库里共 ${total} 条${intentNote}${folded}）。${gradingNote}正文用 memory_read 核对：\n${lines.join('\n')}`)
}

export function buildTools({ defineTool: rawDefineTool, store, candidates, options, consolidator, context, defaultScope, grading, aliasGroups, contacts, audit, archive, trash = null, missLog = null, daily = null, weekly = null, pyramid = null, semantic = null, logger = null, now = () => Date.now() }) {
  // 工具执行上下文优先用宿主传进来的 exec.agent.session.id，而不是全局
  // lastSessionId：多个会话交替执行时，写入的 origin/scope 才不会串。
  const execution = new AsyncLocalStorage()
  const defineTool = (definition) => {
    const tool = rawDefineTool(definition)
    if (tool && typeof tool.execute === 'function') {
      const execute = tool.execute
      tool.execute = function withExecutionContext(...args) {
        return execution.run(args[1], () => execute.apply(this, args))
      }
    }
    return tool
  }
  const execSessionId = () => {
    const exec = execution.getStore()
    return exec?.agent?.session?.id ?? exec?.agent?.sessionId ?? ''
  }
  /** 会话 → 主体。注册表优先，前缀兜底；拿不到就按 owner（与旧行为一致）。 */
  const principalForSession = (sessionId) => principalOf(sessionId, {
    contacts,
    isContact: (id) => isContactSession(id, options.contactPrefixes),
  })
  const current = () => {
    const execId = execSessionId()
    const base = (() => {
      try { return context?.(execId || undefined) ?? { sessionId: '', workspace: '' } } catch { return { sessionId: '', workspace: '' } }
    })()
    const sessionId = execId || (typeof base.sessionId === 'string' ? base.sessionId : '')
    const principal = principalForSession(sessionId)
    const contact = !isOwnerPrincipal(principal)
    let sessionIds = sessionId ? [sessionId] : []
    if (contact && sessionId) {
      try {
        const entry = contacts?.get?.(sessionId)
        if (entry) sessionIds = segmentSessionIds(entry, sessionId)
      } catch { /* 注册表读失败时退回单会话 */ }
    }
    return {
      sessionId,
      sessionIds,
      workspace: typeof base.workspace === 'string' ? base.workspace : '',
      contact,
      principal,
    }
  }
  /** 跨会话结果里，这条记忆属于哪个联系人；owner 自己的域返回空串。 */
  const originLabel = (item, ctxNow) => {
    if (!item || item.scope !== 'session' || !item.sessionId) return ''
    if (item.sessionId === ctxNow.sessionId) return ''
    if ((ctxNow.sessionIds ?? []).includes(item.sessionId)) return ''
    if (ctxNow.principal && item.namespace === ctxNow.principal) return ''
    const principal = principalForSession(item.sessionId)
    if (isOwnerPrincipal(principal)) return ''
    return principalLabel(principal, contacts)
  }
  const gradingConfig = () => {
    let value = null
    try { value = grading?.() ?? null } catch { value = null }
    return {
      enabled: value?.enabled !== false,
      strictness: ['loose', 'standard', 'strict'].includes(value?.strictness) ? value.strictness : 'standard',
      handoffHalfLifeDays: Number(value?.handoffHalfLifeDays) > 0 ? Number(value.handoffHalfLifeDays) : 14,
    }
  }
  const visible = () => visibleEntries(store.list(), current())
  /** 给条目补上范围归属；没传就用设置里的默认；拿不到上下文时退回全局并说明原因。 */
  /**
   * 0.27 逻辑命名空间：子助手/群写自己的；owner 普通写 owner，
   * global 且显式共享给联系人的写 shared（联系人只读）。
   */
  function namespaceFor(context, { scope, sharedWithContacts = false } = {}) {
    if (context?.contact) return context.principal || ''
    if (scope === 'global' && sharedWithContacts) return 'shared'
    return 'owner'
  }
  /** owner 显式把范围改到某个联系人/群会话时，namespace 跟会话主体走。 */
  function namespaceForScope(scope, sharedWithContacts = false) {
    if (scope?.scope === 'session' && scope.sessionId) {
      const principal = principalForSession(scope.sessionId)
      if (!isOwnerPrincipal(principal)) return principal
    }
    return namespaceFor({ contact: false }, { scope: scope?.scope, sharedWithContacts })
  }

  function scopePatch(requested) {
    const { sessionId, workspace, contact } = current()
    // 联系人模式：不看模型传什么，一律强制到「仅本会话」；没有会话 id 就拒绝写入。
    if (contact) {
      if (!sessionId) return { scope: 'session', workspace: '', sessionId: '', forced: true, fallback: '联系人会话没有会话 id' }
      return { scope: 'session', workspace: '', sessionId, forced: true }
    }
    const wanted = requested || defaultScope?.() || 'global'
    const scope = normalizeScope(wanted)
    if (scope === 'workspace') {
      if (!workspace) return { scope: 'global', workspace: '', sessionId: '', fallback: '拿不到当前工作区' }
      return { scope, workspace, sessionId: '' }
    }
    if (scope === 'session') {
      if (!sessionId) return { scope: 'global', workspace: '', sessionId: '', fallback: '拿不到当前会话' }
      return { scope, workspace: '', sessionId }
    }
    return { scope: 'global', workspace: '', sessionId: '' }
  }
  const scopeNote = (patch) => {
    if (patch.forced) return '（联系人模式：仅本会话可见）'
    return patch.fallback ? `（${patch.fallback}，已降级为全局）` : ''
  }
  /** 可选证据：用户原话/来源摘录；来源会话与时间自动补。 */
  const evidencePatch = (value) => {
    const quote = typeof value === 'string' ? value : value?.quote
    const clean = String(quote ?? '').trim()
    if (!clean) return undefined
    return {
      quote: clean,
      sessionId: current().sessionId || '',
      at: now(),
    }
  }
  const write = defineTool({
    name: 'memory_write',
    description: [
      '把一条值得跨会话记住的事实写进记忆库。',
      '一条只写一件事，必须自包含（将来被单独读出来也能看懂）；summary 写一句话摘要，检索和索引都靠它。',
      'kind：episodic=一次发生的事，semantic=事实/偏好，procedural=做法/流程。',
      '适合：用户偏好、项目约定、决定及其理由、踩过的坑。',
      '可选传 evidence：用户原话或来源摘录（≤500 字），以后 memory_read 能核对。',
      '不要存：临时任务状态（用待办）、密钥/口令、代码或文档里已经写着的、一次性的闲聊。',
      '只有用户明确要求「记住」时才用它；你自己觉得值得留、但用户没明说的，用 memory_propose。',
    ].join(''),
    parameters: {
      text: { type: 'string', required: true, description: '要记住的正文，一条一个事实' },
      summary: { type: 'string', description: '一句话摘要（不填则从正文截取），检索命中率靠它' },
      kind: { type: 'string', description: 'episodic / semantic / procedural，默认 semantic' },
      scope: { type: 'string', description: 'global（全局，默认）/ workspace（仅当前工作区）/ session（仅当前会话）' },
      tags: { type: 'string', description: '标签，逗号分隔，如「偏好,部署」' },
      aliases: { type: 'string', description: '可选：这条记忆的其它叫法，逗号分隔（如「记忆插件,记忆系统」）' },
      factKey: { type: 'string', description: '可选事实键「对象.方面」（如「用户.咖啡偏好」）：同键的新事实会把旧条目标成可能已被取代，不删除旧条目' },
      pinned: { type: 'boolean', description: '置顶：每轮都注入，留给「每次开场都该在场」的事实' },
      force: { type: 'boolean', description: '已有相似条目时仍要新建；默认 false，会提示先更新原条目' },
      sharedWithContacts: { type: 'boolean', description: '仅 owner 有效：是否把这条 global 记忆共享给微信联系人（默认 false，联系人写不了这个字段）' },
      sharedWith: { type: 'string', description: '仅 owner 有效：只共享给哪些联系人（wxid / 群 id，逗号分隔；留空=所有联系人）' },
      evidence: { type: 'string', description: '可选：用户原话或来源摘录（≤500 字）' },
    },
    output: {
      schema: { type: 'object', additionalProperties: true },
      render: (_args, value) => text(value.message),
    },
    async execute(args) {
      if (args.force !== true) {
        const similar = findNearDuplicate(
          visible().filter((item) => !isExpired(item) && item.feedback?.kind !== 'wrong'),
          {
            summary: String(args.summary ?? '').trim() || String(args.text ?? '').trim().slice(0, 60),
            text: String(args.text ?? '').trim(),
            kind: normalizeKind(args.kind),
          },
        )
        if (similar) {
          return {
            status: 'similar',
            id: similar.id,
            message: `已有相似条目 #${similar.id}：${similar.summary}。没有重复写入；要更新用 memory_update #${similar.id}，确定新建请传 force=true。`,
          }
        }
      }
      const scope = scopePatch(args.scope)
      const ctxNow = current()
      const shared = !ctxNow.contact && args.sharedWithContacts === true
      const { item, deduped } = store.add({
        text: args.text,
        summary: args.summary,
        kind: normalizeKind(args.kind),
        scope: scope.scope,
        namespace: namespaceFor(ctxNow, { scope: scope.scope, sharedWithContacts: shared }),
        workspace: scope.workspace,
        sessionId: scope.sessionId,
        tags: args.tags,
        aliases: args.aliases,
        factKey: args.factKey,
        pinned: args.pinned === true,
        // 联系人不享有共享开关：无论模型传什么，都只能是 false / 空。
        sharedWithContacts: shared,
        sharedWith: shared ? normalizeSharedWith(args.sharedWith) : [],
        originChannel: channelOf(ctxNow.sessionId, options.contactPrefixes),
        evidence: evidencePatch(args.evidence),
        source: 'chat',
        originSessionId: ctxNow.sessionId || '',
        maxTextChars: options.maxTextChars,
      })
      if (deduped) {
        return { id: item.id, deduped: true, message: `这条已经记过（#${item.id}），没有重复写入。` }
      }
      return {
        id: item.id,
        deduped: false,
        message: `已记住（#${item.id}${item.pinned ? '，置顶' : ''}｜${SCOPE_LABELS[item.scope] ?? item.scope}）：[${kindOf(item)}] ${item.summary}${scopeNote(scope)}`,
      }
    },
  })

  const propose = defineTool({
    name: 'memory_propose',
    description: [
      '把你自己判断「值得跨会话记住」的一条事实放进候选队列，等用户确认。',
      '和 memory_write 的区别：write 是用户明确要求，立即生效；propose 是你的提议，用户确认后才进记忆库。',
      'reason 写清依据（用户哪句话、哪个决定），用户会看到它再决定留不留。',
      'kind：episodic / semantic / procedural；不确定就不提。',
    ].join(''),
    parameters: {
      text: { type: 'string', required: true, description: '建议记住的正文' },
      summary: { type: 'string', description: '一句话摘要' },
      kind: { type: 'string', description: 'episodic / semantic / procedural' },
      scope: { type: 'string', description: 'global / workspace / session' },
      tags: { type: 'string', description: '标签，逗号分隔' },
      aliases: { type: 'string', description: '可选：这条记忆的其它叫法，逗号分隔' },
      factKey: { type: 'string', description: '可选事实键「对象.方面」（如「用户.咖啡偏好」），确认后用于同键取代提示' },
      reason: { type: 'string', description: '为什么提议它（引用用户原话最好）' },
      confidence: { type: 'number', description: '0–1，你对「这值得长期保留」的把握' },
      evidence: { type: 'string', description: '可选：用户原话或来源摘录（≤500 字）' },
    },
    output: {
      schema: { type: 'object', additionalProperties: true },
      render: (_args, value) => text(value.message),
    },
    async execute(args) {
      const existing = visible().find((item) => item.text === String(args.text ?? '').trim())
      if (existing) {
        return { status: 'existing', id: existing.id, message: `这条已经在记忆里（#${existing.id}），没有重复提议。` }
      }
      const scope = scopePatch(args.scope)
      const ctxNow = current()
      const { item, deduped } = candidates.add({
        text: args.text,
        summary: args.summary,
        kind: args.kind,
        scope: scope.scope,
        namespace: namespaceFor(ctxNow, { scope: scope.scope }),
        workspace: scope.workspace,
        sessionId: scope.sessionId || ctxNow.sessionId,
        tags: args.tags,
        aliases: args.aliases,
        factKey: args.factKey,
        reason: args.reason,
        confidence: args.confidence,
        evidence: evidencePatch(args.evidence),
        source: 'model',
        originSessionId: ctxNow.sessionId || '',
        originChannel: channelOf(ctxNow.sessionId, options.contactPrefixes),
        maxTextChars: options.maxTextChars,
      })
      if (deduped) {
        return { status: 'deduped', id: item.id, message: `已经有一条待审候选（#${item.id}），没有重复添加。` }
      }
      return {
        status: 'proposed',
        id: item.id,
        message: `已进候选队列（#${item.id}）：${item.summary}。等用户用 memory_review 确认。`,
      }
    },
  })

  const review = defineTool({
    name: 'memory_review',
    description: [
      '处理待审候选：list 查看；keep/drop 对指定 id；keep_all/drop_all 批量。',
      '确认（keep）会把它变成正式记忆并进入之后的注入；丢弃（drop）直接删除。',
      '用户说「把第 N 条留下」时，先 list 拿到 id，再 keep。',
      '联系人会话最多只能 list 自己的候选；keep/drop/批量确认都是 owner 权限。',
    ].join(''),
    parameters: {
      action: { type: 'string', required: true, description: 'list / keep / drop / keep_all / drop_all' },
      ids: { type: 'string', description: '候选 id，逗号分隔（keep/drop 用）' },
    },
    output: {
      schema: { type: 'object', additionalProperties: true },
      render: (_args, value) => text(value.message),
    },
    async execute(args) {
      const action = String(args.action ?? '').trim()
      const ctxNow = current()
      // 候选确认是 owner 的权限。联系人最多只能 list 自己的候选；即便绕过 guard
      // 直接调用工具，也不允许 keep/drop。
      if (ctxNow.contact && action !== 'list') {
        return {
          ok: false,
          kept: 0,
          dropped: 0,
          missing: [],
          message: '联系人会话不能确认或丢弃候选；候选由 owner 在管理页确认。',
        }
      }
      // 联系人只能看到自己主体/分段里的候选，owner 能看到全部。
      const all = candidates.list().filter((item) => (
        !ctxNow.contact || (
          (item.sessionId && (item.sessionId === ctxNow.sessionId || (ctxNow.sessionIds ?? []).includes(item.sessionId)))
          || (item.namespace && item.namespace === ctxNow.principal)
        )
      ))

      if (action === 'list') {
        if (!all.length) return { count: 0, message: '没有待审候选。' }
        const lines = all.map((item, index) => {
          const reason = item.reason ? `\n   依据：${item.reason}` : ''
          const confidence = item.confidence === null ? '' : `｜把握 ${Math.round(item.confidence * 100)}%`
          return `${index + 1}. #${item.id} [${KIND_LABELS[item.kind] ?? item.kind}] ${item.summary}（${item.source === 'auto' ? '自动提炼' : '模型提议'}${confidence}）${reason}`
        })
        return { count: all.length, items: all, message: `待审 ${all.length} 条：\n${lines.join('\n')}` }
      }

      if (action === 'keep_all' || action === 'drop_all') {
        if (!all.length) return { kept: 0, dropped: 0, message: '没有待审候选。' }
        let kept = 0
        let skipped = 0
        for (const item of all) {
          if (action === 'keep_all') {
            const { deduped } = keepCandidate({
              store, candidate: item, at: now(), maxTextChars: options.maxTextChars,
            })
            if (deduped) skipped += 1
            else kept += 1
          }
          candidates.remove(item.id)
        }
        const dropped = action === 'drop_all' ? all.length : 0
        const extra = skipped ? `（${skipped} 条已在记忆里，跳过）` : ''
        return {
          kept,
          dropped,
          message: action === 'keep_all'
            ? `已确认 ${kept} 条${extra}，其余丢弃。`
            : `已丢弃 ${dropped} 条候选。`,
        }
      }

      if (action !== 'keep' && action !== 'drop') {
        throw new Error('memory_review: action 只能是 list / keep / drop / keep_all / drop_all')
      }

      const ids = splitIds(args.ids)
      if (!ids.length) throw new Error('memory_review: keep/drop 需要 ids')

      let done = 0
      let skipped = 0
      const missing = []
      for (const id of ids) {
        const item = candidates.get(id)
        if (!item) {
          missing.push(id)
          continue
        }
        if (action === 'keep') {
          const { deduped } = keepCandidate({
            store, candidate: item, at: now(), maxTextChars: options.maxTextChars,
          })
          if (deduped) skipped += 1
          else done += 1
        }
        candidates.remove(id)
        if (action === 'drop') done += 1
      }

      const parts = []
      if (action === 'keep') parts.push(`已确认 ${done} 条${skipped ? `（${skipped} 条已在记忆里）` : ''}。`)
      else parts.push(`已丢弃 ${done} 条。`)
      if (missing.length) parts.push(`没找到：${missing.join(', ')}`)
      return { kept: action === 'keep' ? done : 0, dropped: action === 'drop' ? done : 0, missing, message: parts.join(' ') }
    },
  })

  const handoff = defineTool({
    name: 'memory_handoff',
    description: [
      '结束一个阶段或会话前调用：把「结论、待办、下次从哪继续」写成一条交接记录。',
      '新会话第一轮会把最新这条放在记忆块最前面，所以不用担心换个会话就断片。',
      'summary 会自动补「最新交接：」前缀，并同时打 handoff / 交接 标签，方便之后搜「最新交接」。',
      '只写真正需要接手的部分，不要把整段过程抄一遍。',
    ].join(''),
    parameters: {
      summary: { type: 'string', required: true, description: '一句话说明这段工作到哪了' },
      text: { type: 'string', required: true, description: '交接正文：结论、待办、下次从哪继续' },
      evidence: { type: 'string', description: '可选：用户原话或来源摘录（≤500 字）' },
    },
    output: {
      schema: { type: 'object', additionalProperties: true },
      render: (_args, value) => text(value.message),
    },
    async execute(args) {
      if (current().contact) {
        return { ok: false, id: '', message: '联系人会话不支持交接：memory_handoff 只在 owner 会话里可用。' }
      }
      const rawSummary = String(args.summary ?? '').trim()
      const summary = rawSummary
        ? (/^最新交接[:：]/.test(rawSummary)
          ? rawSummary
          : `最新交接：${rawSummary.replace(/^交接[:：]\s*/, '')}`)
        : ''
      // 自动前缀可能把接近上限的摘要顶出去；交接正文仍完整保留，只裁展示摘要。
      const safeSummary = summary.length > MAX_SUMMARY_CHARS
        ? `${summary.slice(0, MAX_SUMMARY_CHARS - 1)}…`
        : summary
      const { item, deduped } = store.add({
        text: args.text,
        summary: safeSummary,
        kind: 'procedural',
        scope: 'global',
        namespace: 'owner',
        tags: ['handoff', '交接', workspaceTag(current().workspace)].filter(Boolean).join(','),
        source: 'chat',
        evidence: evidencePatch(args.evidence),
        originSessionId: current().sessionId || '',
        maxTextChars: options.maxTextChars,
      })
      if (deduped) {
        // 同文重复交接也要刷新 updatedAt，否则 latestHandoff 会继续选旧的一条。
        store.update(item.id, { summary: safeSummary })
      } else {
        // 新交接取代上一条：只写软指针，不删除、不失效，历史仍可搜索。
        // 优先同工作区的上一条，避免把别的项目的交接也标掉。
        const normalize = (value) => String(value ?? '').replace(/\//g, '\\').toLowerCase()
        const workspace = normalize(current().workspace)
        const wsTag = workspaceTag(workspace)
        const handoffs = store.list()
          .filter((entry) => entry.id !== item.id
            && !entry.invalidAt
            && (entry.tags ?? []).some((tag) => String(tag).toLowerCase() === 'handoff'))
          .sort((a, b) => (Number(b.updatedAt) || 0) - (Number(a.updatedAt) || 0))
        // 只取代同工作区的上一条交接：优先认标签，老条目回落到正文路径。
        // 找不到同项目就不标——绝不拿别的项目的交接顶替，否则它的交接会永久消失。
        const previous = (wsTag
          ? handoffs.find((entry) => (entry.tags ?? []).includes(wsTag))
          : null)
          ?? (workspace
            ? handoffs.find((entry) => normalize(`${entry.summary} ${entry.text}`).includes(workspace))
            : null)
          ?? (workspace ? null : handoffs[0])
        if (previous) {
          try {
            if (typeof store.markSuperseded === 'function') {
              store.markSuperseded(previous.id, item.id, item.createdAt, ['handoff-archived'])
            } else {
              store.update(previous.id, {
                possibleSupersededBy: item.id,
                possibleSupersededAt: item.createdAt,
              })
            }
          } catch { /* 标记失败不影响本次交接 */ }
        }
      }
      return {
        id: item.id,
        message: deduped
          ? `交接内容相同，已刷新为最新交接（#${item.id}）。`
          : `已交接（#${item.id}）。下次开新会话，第一轮就会看到它。`,
      }
    },
  })

  const feedback = defineTool({
    name: 'memory_feedback',
    description: '给一条记忆打反馈：有用（confirm）/ 不对（wrong）/ 已过时（stale）/ 清除反馈（clear）。反馈会写历史，clear 可撤销；不会删除记忆。',
    parameters: {
      id: { type: 'string', required: true, description: '记忆 id' },
      kind: { type: 'string', required: true, description: 'confirm / wrong / stale / clear' },
      note: { type: 'string', description: '可选：为什么这样标记' },
    },
    output: {
      schema: { type: 'object', additionalProperties: true },
      render: (_args, value) => text(value.message),
    },
    async execute(args) {
      const id = String(args.id ?? '').trim()
      const kind = String(args.kind ?? '').trim()
      if (!id) throw new Error('memory_feedback: 缺少 id')
      const ctxNow = current()
      if (ctxNow.contact) {
        const target = visible().find((item) => item.id === id)
        if (!target || !canMutateItem(target, ctxNow)) {
          return { updated: false, message: `没有找到 #${id}（联系人只能改自己会话的记忆）。` }
        }
      }
      if (!['confirm', 'wrong', 'stale', 'clear'].includes(kind)) {
        throw new Error('memory_feedback: kind 只能是 confirm / wrong / stale / clear')
      }
      const result = applyFeedback({
        store, id, kind, note: args.note, sessionId: ctxNow.sessionId, at: now(),
      })
      if (!result) return { updated: false, message: `没有找到 #${id}，没有改动。` }
      if (kind === 'clear') {
        return {
          updated: result.cleared,
          cleared: result.cleared,
          item: result.item,
          message: result.cleared ? `已清除 #${id} 的反馈。` : `#${id} 没有反馈，未改动。`,
        }
      }
      return {
        updated: true,
        item: result.item,
        message: `已标记 #${id}：${FEEDBACK_LABELS[kind] ?? kind}${args.note ? `（${args.note}）` : ''}。`,
      }
    },
  })

  const resolve = defineTool({
    name: 'memory_resolve',
    description: '两条记忆冲突时选边：以 winnerId 为准，把 loserId 标记为失效并互链；只影响使用建议，不删除原文。',
    parameters: {
      winnerId: { type: 'string', required: true, description: '保留的记忆 id' },
      loserId: { type: 'string', required: true, description: '标记为失效的记忆 id' },
      note: { type: 'string', description: '可选：裁决依据' },
    },
    output: {
      schema: { type: 'object', additionalProperties: true },
      render: (_args, value) => text(value.message),
    },
    async execute(args) {
      const winnerId = String(args.winnerId ?? '').trim()
      const loserId = String(args.loserId ?? '').trim()
      if (!winnerId || !loserId || winnerId === loserId) {
        throw new Error('memory_resolve: 需要不同的 winnerId 和 loserId')
      }
      if (current().contact) {
        const ctxNow = current()
        const own = new Set(
          visible()
            .filter((item) => canMutateItem(item, ctxNow))
            .map((item) => item.id),
        )
        if (!own.has(winnerId) || !own.has(loserId)) {
          return { updated: false, message: '联系人只能裁决自己会话里的记忆。' }
        }
      }
      const result = resolveConflict({
        store, winnerId, loserId, note: args.note, sessionId: current().sessionId, at: now(),
      })
      if (!result) return { updated: false, message: 'winner 或 loser 不存在，没有改动。' }
      return {
        updated: true,
        winner: result.winner,
        loser: result.loser,
        message: `已裁决：以 #${result.winner.id} 为准，#${result.loser.id} 已标为失效并互链。`,
      }
    },
  })

  const search = defineTool({
    name: 'memory_search',
    description: '在记忆库里检索。先比摘要与标签，再比正文；返回 id、摘要、命中原因和「可引用 / 需谨慎 / 仅联想」分级，并给出置信度、依据与取代/冲突标记；旧交接默认折叠，正文用 memory_read 读。',
    parameters: {
      query: { type: 'string', required: true, description: '关键词或问题原文' },
      limit: { type: 'number', description: `最多返回几条，默认 ${options.searchLimitDefault}` },
      includeSuperseded: { type: 'boolean', description: '是否包含已被新交接取代的旧条目；默认 false（折叠）' },
      includeContacts: { type: 'boolean', description: '仅主人有效：同时检索微信联系人的私密记忆（默认 false；结果会标来源，不会自动注入）' },
    },
    output: {
      schema: { type: 'object', additionalProperties: true },
      render: (args, value) => text(value.rendered),
    },
    async execute(args) {
      const includeSuperseded = args.includeSuperseded === true
      const query = String(args.query ?? '').trim()
      if (query.length > 500) throw new Error('memory_search: query 过长（上限 500 字）')
      const limit = Math.min(
        Math.max(Number(args.limit) || options.searchLimitDefault, 1),
        options.searchLimitMax,
      )
      // 默认会折叠被取代的旧交接，多取一些再过滤，避免折叠后不够 limit。
      const fetchLimit = includeSuperseded
        ? limit
        : Math.min(Math.max(limit * 4, limit), options.searchLimitMax)
      const at = now()
      const context = current()
      // 跨会话读取是 owner 的显式权利；联系人即使传了参数也无效。
      const includeContacts = args.includeContacts === true && isOwnerPrincipal(context.principal)
      const pool = includeContacts
        ? visibleEntries(store.list(), {
          ...context,
          includeContactSessions: true,
          isContactSession: (id) => isContactSession(id, options.contactPrefixes),
        })
        : visible()
      const total = pool.length
      const config = gradingConfig()
      let groups
      try { groups = aliasGroups?.() ?? undefined } catch { groups = undefined }
      let rows = searchItems(pool, query, {
        limit: fetchLimit, now: at, aliasGroups: groups,
      })
      // 可选语义召回臂（默认关闭；失败只回退词法，不影响主流程）。
      if (semantic?.enabled) {
        try {
          const semHits = await semantic.search(query, pool, {
            limit: Math.max(fetchLimit, Number(options.semantic?.topK) || 30),
          })
          if (Array.isArray(semHits) && semHits.length) {
            rows = fuseHybrid({
              lexRows: rows,
              semHits,
              pool,
              lexGate: options.semantic?.lexGate,
              lexWeight: options.semantic?.lexWeight,
              lexAnchor: options.semantic?.lexAnchor,
              rrfK: options.semantic?.rrfK,
              limit: fetchLimit,
              now: at,
              query,
            })
          }
        } catch (error) {
          try { logger?.warn?.(`[dsh-memory] 语义检索失败，已回退词法：${String(error?.message ?? error)}`) } catch { /* 忽略 */ }
        }
      }
      const grades = config.enabled
        ? gradeHits({
          rows,
          query,
          pool,
          context,
          now: at,
          strictness: config.strictness,
          handoffHalfLifeDays: config.handoffHalfLifeDays,
        })
        : null
      const intent = config.enabled ? (grades[0]?.intent ?? detectIntent(query)) : null
      let gradedRows = rows.map((row, index) => ({
        ...row,
        grade: grades ? grades[index] : null,
        originLabel: originLabel(row.item, context),
      }))
      // 语义命中标记：语义独有命中只作「需谨慎」线索，不允许直接升为可引用。
      gradedRows = gradedRows.map((row) => {
        const sim = row.hybrid?.semantic
        if (sim === null || sim === undefined || !row.grade) return row
        let grade = row.grade.grade
        let label = row.grade.label
        if (Number(row.hybrid?.lexical) <= 0 && grade === 'cite') {
          grade = 'cautious'
          label = '需谨慎'
        }
        return {
          ...row,
          grade: {
            ...row.grade,
            grade,
            label,
            flags: [...new Set([...(row.grade.flags ?? []), 'semantic'])],
            reason: `${row.grade.reason ? `${row.grade.reason}；` : ''}语义相似度 ${Number(sim).toFixed(3)}（语义命中需核对原文）`,
          },
        }
      })
      let hiddenSuperseded = 0
      // 历史查询（「以前 / 当时」）保留旧交接；其余查询默认折叠，避免刷屏。
      if (!includeSuperseded && config.enabled && intent !== 'historical') {
        const kept = []
        for (const row of gradedRows) {
          if (row.grade?.flags?.includes('superseded')) hiddenSuperseded += 1
          else kept.push(row)
        }
        gradedRows = kept
      }
      gradedRows = gradedRows.slice(0, limit)
      // P0-3：空命中/只有联想级命中留一条漏召回，待审页可以逐条复盘。
      if (missLog && isOwnerPrincipal(context.principal)) {
        try {
          const weak = config.enabled && gradedRows.length > 0
            && gradedRows.every((row) => row.grade?.grade === 'associate')
          if (!gradedRows.length) {
            missLog.record({
              query,
              sessionId: context.sessionId || '',
              principal: context.principal,
              kind: 'empty',
              topScore: 0,
            })
          } else if (weak) {
            missLog.record({
              query,
              sessionId: context.sessionId || '',
              principal: context.principal,
              kind: 'weak',
              topScore: gradedRows[0].score,
            })
          }
        } catch { /* 漏召回记录失败不影响检索 */ }
      }
      try { store.touch(gradedRows.map((row) => row.item.id), undefined, 'expose') } catch { /* 计数失败不影响检索 */ }
      if (includeContacts && gradedRows.length) {
        // 只记动作与 id，不把联系人正文写进审计。
        audit?.append?.({
          action: 'memory.search.contacts',
          target: 'memory_search',
          detail: { query, count: gradedRows.length, ids: gradedRows.map((row) => row.item.id) },
        })
      }
      return {
        count: gradedRows.length,
        total,
        grading: config.enabled,
        intent,
        hiddenSuperseded,
        includeContacts,
        rows: gradedRows.map((row) => {
          const value = {
            id: row.item.id,
            kind: row.item.kind,
            summary: row.item.summary,
            tags: row.item.tags,
            pinned: row.item.pinned,
            score: row.score,
            matchedBy: row.matchedBy,
          }
          if (row.originLabel) value.origin = row.originLabel
          if (row.grade) {
            value.grade = row.grade.grade
            value.gradeLabel = row.grade.label
            value.confidence = row.grade.confidence
            value.gradeReason = row.grade.reason
            value.flags = row.grade.flags
            value.conflictWith = row.grade.conflictWith
            value.ageDays = row.grade.ageDays
            value.features = row.features
          }
          return value
        }),
        rendered: renderHits(gradedRows, {
          query,
          total,
          intent,
          gradingEnabled: config.enabled,
          hiddenSuperseded,
        })[0].text,
      }
    },
  })

  const read = defineTool({
    name: 'memory_read',
    description: '按 id 读一条记忆的全文与元数据。检索结果里带 id，引用前先用它核对原文。主人可按 id 读全库（跨会话结果会标归属）；联系人只能读自己可见范围。',
    parameters: {
      id: { type: 'string', required: true, description: '记忆 id，如 mem_ab12cd34ef' },
    },
    output: {
      schema: { type: 'object', additionalProperties: true },
      render: (args, value) => text(value.rendered),
    },
    async execute(args) {
      const context = current()
      // owner 的管理权：按 id 可读当前会话 + 联系人会话的记忆（跨会话会标归属）；
      // 别的 owner 会话仍然是私有的，admin 页才看全量。联系人仍走可见范围。
      const pool = isOwnerPrincipal(context.principal)
        ? visibleEntries(store.list(), {
          ...context,
          includeContactSessions: true,
          isContactSession: (id) => isContactSession(id, options.contactPrefixes),
        })
        : visible()
      const item = pool.find((entry) => entry.id === String(args.id).trim())
      if (!item) return { found: false, rendered: `没有找到 #${args.id}（也可能不在当前会话/工作区范围内）。` }
      const origin = originLabel(item, context)
      if (origin) {
        audit?.append?.({
          action: 'memory.read.contact',
          target: item.id,
          detail: { sessionId: item.sessionId || '' },
        })
      }
      try { store.touch([item.id], undefined, 'read') } catch { /* 使用计数失败不影响读取 */ }
      const fresh = store.get(item.id) ?? item
      const tags = fresh.tags.length ? fresh.tags.join(', ') : '—'
      const aliases = fresh.aliases.length ? fresh.aliases.join(', ') : ''
      const expired = fresh.invalidAt !== null && fresh.invalidAt <= now()
      const safe = safeEvidence(fresh.evidence)
      const evidence = safe
        ? [
          safe.sessionId ? `会话 ${safe.sessionId.slice(0, 8)}…` : '',
          safe.messageId ? `消息 ${safe.messageId}` : '',
          safe.seq ? `#${safe.seq}` : '',
          safe.at ? iso(safe.at) : '',
          safe.quote ? `摘录「${safe.quote}」` : '',
        ].filter(Boolean).join('｜')
        : ''
      const history = (fresh.feedbackHistory ?? []).slice(-5)
        .map((entry) => {
          const who = entry.sessionId ? ` @${entry.sessionId.slice(0, 8)}` : ''
          const why = entry.note ? `：${entry.note}` : ''
          return `${FEEDBACK_LABELS[entry.kind] ?? entry.kind}（${iso(entry.at)}${who}）${why}`
        })
        .join(' → ')
      const feedbackNote = fresh.feedback?.note ? `备注：${fresh.feedback.note}` : ''
      return {
        found: true,
        item: { ...fresh, evidence: safe },
        origin,
        rendered: [
          `#${fresh.id}${fresh.pinned ? '（置顶）' : ''} [${kindOf(fresh)}]`,
          origin ? `归属：${origin}（私密，仅主人可见）` : '',
          `摘要：${fresh.summary}`,
          aliases ? `别名：${aliases}` : '',
          `标签：${tags}`,
          `记录于 ${iso(fresh.createdAt)}｜更新于 ${iso(fresh.updatedAt)}｜来源 ${fresh.source}`,
          fresh.useCount ? `使用 ${fresh.useCount} 次｜最近使用 ${iso(fresh.lastUsedAt)}` : '',
          evidence ? `证据：${evidence}` : '',
          fresh.feedback?.kind === 'wrong' ? '⚠️ 你标记过这条不对' : '',
          fresh.feedback?.kind === 'stale' ? '⚠️ 你标记过这条已过时' : '',
          fresh.feedback?.kind === 'confirm' ? '✅ 你确认过这条有用' : '',
          fresh.reviewedAt ? `✅ 已人工确认（${iso(fresh.reviewedAt)}）` : '',
          feedbackNote,
          history ? `反馈历史：${history}` : '',
          expired ? `⚠️ 已失效（invalidAt=${iso(fresh.invalidAt)}），以下是历史口径` : '',
          '',
          fresh.text,
        ].filter(Boolean).join('\n'),
      }
    },
  })

  const list = defineTool({
    name: 'memory_list',
    description: '按更新时间倒序列出记忆，用于盘点「我到底记了什么」。',
    parameters: {
      limit: { type: 'number', description: '返回条数，默认 10' },
      offset: { type: 'number', description: '跳过前面几条，默认 0' },
      pinned: { type: 'boolean', description: '只看置顶' },
    },
    output: {
      schema: { type: 'object', additionalProperties: true },
      render: (args, value) => text(value.rendered),
    },
    async execute(args) {
      const limit = Math.min(Math.max(Number(args.limit) || 10, 1), 50)
      const offset = Math.max(Number(args.offset) || 0, 0)
      const all = visible()
      const filtered = args.pinned === true ? all.filter((item) => item.pinned) : all
      const sorted = filtered.slice().sort((a, b) => b.updatedAt - a.updatedAt)
      const page = sorted.slice(offset, offset + limit)
      const lines = page.map((item, index) => {
        const tags = item.tags.length ? ` [${item.tags.join(', ')}]` : ''
        return `${offset + index + 1}. #${item.id}${item.pinned ? '（置顶）' : ''} [${kindOf(item)}]${tags} ${item.summary}（${iso(item.updatedAt)}）`
      })
      const head = `共 ${filtered.length} 条，显示第 ${offset + 1}–${offset + page.length} 条：`
      const tail = offset + page.length < sorted.length ? `\n还有 ${sorted.length - offset - page.length} 条，用 offset 翻页。` : ''
      return {
        total: filtered.length,
        page,
        rendered: page.length ? `${head}\n${lines.join('\n')}${tail}` : '记忆库还是空的。',
      }
    },
  })

  const update = defineTool({
    name: 'memory_update',
    description: '修改一条记忆：改正文/摘要/标签/类型，或置顶/取消置顶。只改传进来的字段。',
    parameters: {
      id: { type: 'string', required: true, description: '记忆 id' },
      text: { type: 'string', description: '新的正文' },
      summary: { type: 'string', description: '新的摘要' },
      kind: { type: 'string', description: 'episodic / semantic / procedural' },
      scope: { type: 'string', description: 'global / workspace / session' },
      tags: { type: 'string', description: '新的标签，逗号分隔（传空串表示清空）' },
      aliases: { type: 'string', description: '新的别名，逗号分隔（传空串表示清空）' },
      factKey: { type: 'string', description: '新的事实键「对象.方面」（传空串表示清空）' },
      evidence: { type: 'string', description: '新的来源摘录（传空串表示清空）' },
      pinned: { type: 'boolean', description: '是否置顶' },
      sharedWith: { type: 'string', description: '仅 owner：只共享给哪些联系人（wxid / 群 id，逗号分隔；空串=所有联系人）' },
      why: { type: 'string', description: '可选：为什么改（写进审计，只有 owner 能看到）' },
    },
    output: {
      schema: { type: 'object', additionalProperties: true },
      render: (args, value) => text(value.message),
    },
    async execute(args) {
      const allowed = ['text', 'summary', 'kind', 'scope', 'tags', 'aliases', 'factKey', 'evidence', 'pinned', 'sharedWithContacts', 'sharedWith']
      const patch = {}
      for (const key of allowed) {
        if (args[key] !== undefined) patch[key] = args[key]
      }
      if (!Object.keys(patch).length) throw new Error('memory_update: 至少传一个要改的字段')
      const id = String(args.id).trim()
      const ctxNow = current()
      if (ctxNow.contact) {
        const target = visible().find((item) => item.id === id)
        if (!target || !canMutateItem(target, ctxNow)) {
          return { updated: false, message: `没有找到 #${id}（联系人只能改自己会话的记忆）。` }
        }
      }
      // 共享开关是 owner 的权力，联系人的改动一律忽略。
      if (ctxNow.contact) {
        delete patch.sharedWithContacts
        delete patch.sharedWith
      }
      if (patch.sharedWith !== undefined) patch.sharedWith = normalizeSharedWith(patch.sharedWith)
      if (patch.scope !== undefined) {
        const scope = scopePatch(patch.scope)
        patch.scope = scope.scope
        patch.workspace = scope.workspace
        patch.sessionId = scope.sessionId
      }
      const before = store.get(id)
      // namespace 只在「显式改范围/共享」时重算；普通改文字保留原主体，
      // 否则 owner 在跨会话查询里改一条联系人记忆会把它悄悄搬进 owner。
      const targetScope = {
        scope: patch.scope ?? before?.scope ?? 'global',
        sessionId: patch.sessionId ?? before?.sessionId ?? '',
      }
      const targetShared = patch.sharedWithContacts !== undefined
        ? patch.sharedWithContacts === true
        : before?.sharedWithContacts === true
      if (ctxNow.contact) {
        patch.namespace = ctxNow.principal || ''
      } else if (patch.scope !== undefined || patch.sharedWithContacts !== undefined) {
        patch.namespace = namespaceForScope(targetScope, targetShared)
      } else {
        patch.namespace = before?.namespace || namespaceForScope(targetScope, targetShared)
      }
      patch.maxTextChars = options.maxTextChars
      const item = store.update(id, patch)
      if (!item) return { updated: false, message: `没有找到 #${args.id}，没有改动。` }
      // S2 变更留痕：owner 侧记摘要与正文哈希，不抄全文；联系人私密记忆不进全局审计。
      if (!ctxNow.contact && before) {
        const changed = Object.keys(patch).filter((key) => key !== 'maxTextChars')
        audit?.append?.({
          action: 'memory.update',
          target: item.id,
          detail: {
            why: String(args.why ?? '').trim().slice(0, 200),
            changed,
            before: { summary: before.summary, summaryHash: auditHash(before.summary), textHash: auditHash(before.text) },
            after: { summary: item.summary, summaryHash: auditHash(item.summary), textHash: auditHash(item.text) },
          },
        })
      }
      return { updated: true, item, message: `已更新 #${item.id}：[${kindOf(item)}] ${item.summary}` }
    },
  })

  const okTarget = (item) => Boolean(item && !item.deletedAt)

  const forget = defineTool({
    name: 'memory_forget',
    description: '删除一条记错或过期的记忆。删除前先 memory_read 确认 id，别删错。',
    parameters: {
      id: { type: 'string', required: true, description: '记忆 id' },
    },
    output: {
      schema: { type: 'object', additionalProperties: true },
      render: (args, value) => text(value.message),
    },
    async execute(args) {
      const id = String(args.id).trim()
      const ctxNow = current()
      const target = visible().find((item) => item.id === id) ?? null
      if (ctxNow.contact && (!target || !canMutateItem(target, ctxNow))) {
        return { forgotten: false, message: `没有 #${id}（联系人只能删自己会话的记忆），没有改动。` }
      }
      // 0.37.1：删除时清掉指向它的反向链接，别给别的条目留悬空 id。
      let unlinked = 0
      for (const item of store.list()) {
        if (item.id === id) continue
        const patch = {}
        if (Array.isArray(item.links) && item.links.includes(id)) {
          patch.links = item.links.filter((link) => link !== id)
        }
        if (item.possibleSupersededBy === id) {
          patch.possibleSupersededBy = ''
          patch.possibleSupersededAt = 0
        }
        if (!Object.keys(patch).length) continue
        try {
          store.update(item.id, patch)
          unlinked += 1
        } catch { /* 旧布局条目只读时跳过，不挡删除 */ }
      }
      // 同文候选一并丢弃：忘了的内容不该下一轮又被候选「捡回来」。
      let droppedCandidates = 0
      if (target && typeof candidates?.list === 'function' && typeof candidates?.remove === 'function') {
        const key = String(target.text ?? '').trim().toLowerCase()
        for (const candidate of candidates.list()) {
          if (String(candidate.text ?? '').trim().toLowerCase() !== key) continue
          candidates.remove(candidate.id)
          droppedCandidates += 1
        }
      }
      // P2-8：先进回收站，再物理移出记忆库；30 天内可 memory_restore 取回。
      let trashed = false
      if (okTarget(target) && trash) {
        try { trashed = Boolean(trash.add(target, { by: ctxNow.principal || 'owner', reason: 'memory_forget' })) } catch { trashed = false }
      }
      const ok = store.remove(id)
      // 每日记忆被删/恢复后，年轮的派生摘要要跟着重建，避免还显示已删内容。
      if (ok && target?.source === 'diary' && pyramid) {
        try { pyramid.refresh({ force: true }) } catch { /* 年轮失败不影响删除 */ }
      }
      if (ok && !ctxNow.contact) {
        audit?.append?.({
          action: 'memory.forget',
          target: id,
          detail: {
            summary: target?.summary ?? '',
            summaryHash: target ? auditHash(target.summary) : '',
            textHash: target ? auditHash(target.text) : '',
            unlinked,
            droppedCandidates,
            trashed,
          },
        })
      }
      return {
        forgotten: ok,
        trashed,
        unlinked,
        droppedCandidates,
        message: ok
          ? `已移入回收站 #${args.id}${unlinked ? `，清理 ${unlinked} 条反向链接` : ''}${droppedCandidates ? `，丢弃 ${droppedCandidates} 条同文候选` : ''}；30 天内可用 memory_restore 取回。`
          : `没有 #${args.id}，没有改动。`,
      }
    },
  })

  const distill = defineTool({
    name: 'memory_distill',
    description: '立刻从最近的会话里提炼一次候选记忆（与定时巩固同一条链路）。没有候选就返回原因。',
    parameters: {},
    output: {
      schema: { type: 'object', additionalProperties: true },
      render: (_args, value) => text(value.message),
    },
    async execute() {
      if (current().contact) {
        return { ok: false, message: '联系人会话不支持巩固：memory_distill 只在 owner 会话里可用。' }
      }
      if (!consolidator) return { ok: false, message: '巩固未接入。' }
      const result = await consolidator.runOnce({ force: true })
      const message = result.ok
        ? `巩固完成：直写 ${result.autoWritten ?? 0} 条、待审 ${result.proposed ?? 0} 条、规则拒绝 ${result.rejected ?? 0} 条${result.reason === 'no-new-activity' ? '（最近没有新对话）' : ''}；模型输出 ${result.rawChars ?? 0} 字符，解析出 ${result.found ?? 0} 条。`
        : `这次没有巩固：${result.reason}${result.error ? `（${result.error}）` : ''}。`
      return { ...result, message }
    },
  })

  const restore = defineTool({
    name: 'memory_restore',
    description: '从回收站取回一条被 memory_forget 删除的记忆（默认保留 30 天）。恢复后 id、时间戳、证据都原样回来。',
    parameters: {
      id: { type: 'string', required: true, description: '记忆 id（回收站里的同一条）' },
    },
    output: {
      schema: { type: 'object', additionalProperties: true },
      render: (_args, value) => text(value.message),
    },
    async execute(args) {
      const ctxNow = current()
      if (ctxNow.contact) return { restored: false, message: '联系人会话不能用回收站。' }
      if (!trash) return { restored: false, message: '回收站未接入。' }
      const id = String(args.id ?? '').trim()
      const item = trash.take(id)
      if (!item) return { restored: false, message: `回收站里没有 #${id}（可能已过期或已恢复）。` }
      const result = store.add({ ...item, maxTextChars: 4000, preserveCreatedAt: true })
      audit?.append?.({
        action: 'memory.restore',
        target: id,
        detail: { summary: item.summary ?? '', summaryHash: auditHash(item.summary), deduped: result.deduped === true },
      })
      if (item.source === 'diary' && pyramid) {
        try { pyramid.refresh({ force: true }) } catch { /* ignore */ }
      }
      return {
        restored: true,
        deduped: result.deduped === true,
        item: result.item,
        message: result.deduped
          ? `已从回收站恢复；库里已有一条同文记忆 #${result.item.id}，回收站副本已清除。`
          : `已恢复 #${id}：${item.summary ?? ''}`,
      }
    },
  })

  const trashTool = defineTool({
    name: 'memory_trash',
    description: '查看/清理回收站。memory_forget 删除的记忆先放这里，默认 30 天；回看用 list，确认不要了用 purge，清空用 clear。',
    parameters: {
      action: { type: 'string', required: true, description: 'list / purge / clear' },
      id: { type: 'string', description: 'purge 时的记忆 id' },
      limit: { type: 'number', description: 'list 最多返回几条，默认 20' },
    },
    output: {
      schema: { type: 'object', additionalProperties: true },
      render: (_args, value) => text(value.message),
    },
    async execute(args) {
      const ctxNow = current()
      if (ctxNow.contact) return { ok: false, message: '联系人会话不能用回收站。' }
      if (!trash) return { ok: false, message: '回收站未接入。' }
      const action = String(args.action ?? 'list')
      if (action === 'list') {
        const items = trash.list({ limit: Math.min(Math.max(Number(args.limit) || 20, 1), 100) })
        const lines = items.map((item) => `#${item.id} [${kindOf(item)}] ${item.summary}（删除于 ${iso(item.deletedAt)}）`)
        return {
          ok: true,
          count: items.length,
          items,
          message: items.length
            ? `回收站 ${items.length} 条：\n${lines.join('\n')}\n可用 memory_restore <id> 取回。`
            : '回收站是空的。',
        }
      }
      if (action === 'purge') {
        const id = String(args.id ?? '').trim()
        const ok = trash.purge(id)
        return { ok, message: ok ? `已彻底删除 #${id}。` : `回收站里没有 #${id}。` }
      }
      if (action === 'clear') {
        const count = trash.clear()
        return { ok: true, cleared: count, message: `已清空回收站（${count} 条）。` }
      }
      return { ok: false, message: `未知 action：${action}（list / purge / clear）` }
    },
  })

  const miss = defineTool({
    name: 'memory_miss',
    description: '查看漏召回日志：memory_search 空命中/只有联想级命中、或用户说「你不记得」时自动记下。可标记已处理或导出成回归题。',
    parameters: {
      action: { type: 'string', required: true, description: 'list / handle / export / clear' },
      id: { type: 'string', description: 'handle 时的记录 id' },
      limit: { type: 'number', description: 'list 最多几条，默认 20' },
    },
    output: {
      schema: { type: 'object', additionalProperties: true },
      render: (_args, value) => text(value.message),
    },
    async execute(args) {
      if (current().contact) return { ok: false, message: '联系人会话不能用漏召回日志。' }
      if (!missLog) return { ok: false, message: '漏召回日志未接入。' }
      const action = String(args.action ?? 'list')
      if (action === 'list') {
        const items = missLog.list({ limit: Math.min(Math.max(Number(args.limit) || 20, 1), 100) })
        const lines = items.map((item) => `${item.handled ? '✓' : '·'} ${item.id} [${item.kind}]「${item.query}」（${iso(item.at)}）`)
        return {
          ok: true,
          count: items.length,
          items,
          message: items.length
            ? `漏召回 ${items.length} 条：\n${lines.join('\n')}\n用 memory_miss action=handle id=<id> 标记已处理。`
            : '漏召回日志是空的。',
        }
      }
      if (action === 'handle') {
        const item = missLog.mark(String(args.id ?? ''), true)
        return { ok: Boolean(item), message: item ? `已标记 ${item.id} 已处理。` : '没有这条记录。' }
      }
      if (action === 'export') {
        const questions = missLog.exportQuestions()
        return { ok: true, count: questions.length, questions, message: `导出 ${questions.length} 条待补期望引用的回归题：\n${JSON.stringify(questions, null, 2)}` }
      }
      if (action === 'clear') {
        const count = missLog.clear()
        return { ok: true, cleared: count, message: `已清空漏召回日志（${count} 条）。` }
      }
      return { ok: false, message: `未知 action：${action}（list / handle / export / clear）` }
    },
  })

  const dailyTool = defineTool({
    name: 'memory_daily',
    description: '查看/补生成 owner 的每日记忆：一天一条，聊过才记；可生成昨天、补最近几天。联系人会话不可用。',
    parameters: {
      action: { type: 'string', required: true, description: 'status / list / get / generate / catchup' },
      day: { type: 'string', description: 'YYYY-MM-DD；generate/get 用' },
      force: { type: 'boolean', description: 'generate 时覆盖已存在的那一天' },
      limit: { type: 'number', description: 'list 最多几条，默认 7' },
    },
    output: {
      schema: { type: 'object', additionalProperties: true },
      render: (_args, value) => text(value.message),
    },
    async execute(args) {
      if (current().contact) return { ok: false, message: '每日记忆只属于主人，联系人会话不可用。' }
      if (!daily) return { ok: false, message: '每日记忆未接入。' }
      const action = String(args.action ?? 'status')
      if (action === 'status') {
        const status = daily.status()
        const machines = (status.machines || []).map((entry) => `${entry.name} ${entry.count}`).join(' / ')
        return {
          ok: true,
          ...status,
          message: `每日记忆：${status.enabled ? '开' : '关'}｜${status.dailyCount} 条${machines ? `（${machines}）` : ''}｜最近 ${status.latest || '—'}｜本机 ${status.currentMachine || '—'}｜上次运行 ${status.lastRunAt ? iso(status.lastRunAt) : '—'}${status.lastError ? `｜最近错误：${status.lastError}` : ''}`,
        }
      }
      if (action === 'list') {
        const items = daily.list().slice(0, Math.min(Math.max(Number(args.limit) || 7, 1), 60))
        return {
          ok: true,
          count: items.length,
          items,
          message: items.length
            ? `每日记忆 ${items.length} 条：\n${items.map((item) => `#${item.id} ${item.dayKey || ''}（${item.machine || '旧版'}）${item.summary}\n  ${String(item.text ?? '').slice(0, 120)}`).join('\n')}`
            : '还没有每日记忆。',
        }
      }
      if (action === 'get') {
        const day = String(args.day ?? '').trim()
        const items = typeof daily.entriesForDay === 'function' ? daily.entriesForDay(day) : []
        return {
          ok: items.length > 0,
          items,
          message: items.length
            ? items.map((item) => `#${item.id}（${item.machine || '旧版'}）\n${item.text}`).join('\n---\n')
            : `没有 ${day} 的每日记忆。`,
        }
      }
      if (action === 'generate') {
        const day = String(args.day ?? '').trim() || (() => {
          const date = new Date(now() - 86_400_000)
          return `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, '0')}-${String(date.getDate()).padStart(2, '0')}`
        })()
        const result = await daily.generateDay(day, { force: args.force === true })
        return {
          ...result,
          message: result.ok
            ? (result.skipped ? `${day}：${result.skipped}，没有生成。` : `已生成 ${day}（${result.source}）${result.factsAdded ? `，附带 ${result.factsAdded} 条候选` : ''}：${result.item?.summary ?? ''}`)
            : `生成失败：${result.skipped || result.error || 'unknown'}`,
        }
      }
      if (action === 'catchup') {
        const result = await daily.catchUp({ force: args.force === true })
        return { ...result, message: result.ok ? `补生成完成：${result.generated} 条。` : `补生成未执行：${result.reason || result.error || 'unknown'}` }
      }
      return { ok: false, message: `未知 action：${action}（status / list / get / generate / catchup）` }
    },
  })

  const weeklyTool = defineTool({
    name: 'memory_weekly',
    description: '查看/生成 owner 的周报：按周汇总每日记忆与新增记忆（主题/决定/待办/逐日/重要记忆）。本地规则生成，不调模型；联系人会话不可用。',
    parameters: {
      action: { type: 'string', required: true, description: 'status / list / get / generate' },
      week: { type: 'string', description: 'last（默认）/ this / YYYY-MM-DD（那一周的周一）；generate/get 用' },
      force: { type: 'boolean', description: 'generate 时覆盖已存在的周报' },
      limit: { type: 'number', description: 'list 最多几条，默认 6' },
    },
    output: {
      schema: { type: 'object', additionalProperties: true },
      render: (_args, value) => text(value.message),
    },
    async execute(args) {
      if (current().contact) return { ok: false, message: '周报只属于主人，联系人会话不可用。' }
      if (!weekly) return { ok: false, message: '周报未接入。' }
      const action = String(args.action ?? 'status')
      if (action === 'status') {
        const status = weekly.status()
        return {
          ok: true,
          ...status,
          message: `周报：${status.count} 条｜最近 ${status.latest?.title || '—'}｜本周 ${status.currentLabel}｜上周 ${status.lastLabel}`,
        }
      }
      if (action === 'list') {
        const items = weekly.list({ limit: Number(args.limit) || 6 })
        return {
          ok: true,
          count: items.length,
          items,
          message: items.length
            ? items.map((item) => `${item.title}\n${item.text}`).join('\n\n---\n\n')
            : '还没有周报。用 generate 生成上一周，或到「每日记忆」页点「生成上周」。',
        }
      }
      if (action === 'get') {
        const item = weekly.get(String(args.week ?? '').trim() || 'last')
        return item
          ? { ok: true, item, message: `${item.title}\n${item.text}` }
          : { ok: false, message: `没有 ${args.week || '上一周'} 的周报。` }
      }
      if (action === 'generate') {
        const result = weekly.generate({
          week: String(args.week ?? '').trim() || 'last',
          force: args.force === true,
        })
        if (result.ok === false) return { ...result, message: `周报未生成：${result.skipped || 'unknown'}` }
        if (result.skipped === 'exists') {
          return { ...result, message: `周报已存在：${result.item?.title || ''}；要覆盖请加 force=true。` }
        }
        const stats = result.item?.stats || {}
        return {
          ...result,
          message: `已生成${result.item?.title || '周报'}：${stats.days || 0} 天 / ${stats.dailies || 0} 条每日记忆 / ${stats.memories || 0} 条新增记忆。\n${result.item?.text || ''}`,
        }
      }
      return { ok: false, message: `未知 action：${action}（status / list / get / generate）` }
    },
  })

  const timeline = defineTool({
    name: 'memory_timeline',
    description: '记忆年轮：日/月/年规则摘要（不调模型），以及往年今天的记忆。用于「以前/去年/那年」这类回望。',
    parameters: {
      action: { type: 'string', required: true, description: 'on-this-day / month / year / refresh' },
      key: { type: 'string', description: 'month 用 YYYY-MM，year 用 YYYY；省略取最近' },
      limit: { type: 'number', description: 'on-this-day 最多几条，默认 3' },
    },
    output: {
      schema: { type: 'object', additionalProperties: true },
      render: (_args, value) => text(value.message),
    },
    async execute(args) {
      if (current().contact) return { ok: false, message: '记忆年轮只属于主人，联系人会话不可用。' }
      if (!pyramid) return { ok: false, message: '记忆年轮未接入。' }
      const action = String(args.action ?? 'on-this-day')
      if (action === 'refresh') {
        const result = pyramid.refresh({ force: true })
        return { ok: true, ...result, message: `已重建年轮：日 ${result.days} / 月 ${result.months} / 年 ${result.years}。` }
      }
      if (action === 'on-this-day') {
        const items = pyramid.onThisDay({ limit: Math.min(Math.max(Number(args.limit) || 3, 1), 10) })
        return {
          ok: true,
          items,
          message: items.length
            ? `那年的今天：\n${items.map((item) => `- ${item.year} 年：${item.summary}`).join('\n')}`
            : '往年今天没有记录。',
        }
      }
      if (action === 'month' || action === 'year') {
        const level = action
        const item = args.key ? pyramid.get(level, String(args.key)) : pyramid.latest(level)
        return { ok: Boolean(item), item, message: item ? `${level === 'month' ? '月' : '年'}摘要：${item.text}` : `没有找到 ${level} 摘要。` }
      }
      return { ok: false, message: `未知 action：${action}（on-this-day / month / year / refresh）` }
    },
  })

  const archiveConfig = () => (typeof archive === 'function' ? archive() : (archive || {}))
  const archiveRoot = () => archiveConfig().root || DEFAULT_ARCHIVE_ROOT
  const archiveExcludes = () => [...DEFAULT_EXCLUDES, ...(Array.isArray(archiveConfig().excludes) ? archiveConfig().excludes : [])]

  const archiveProjectTool = defineTool({
    name: 'archive_project',
    description: '把一个源盘项目做一次只读快照归档到 S 盘归档根；不改源文件。owner 专用；超过大小/文件数限制时需 confirm=true。',
    parameters: {
      source: { type: 'string', description: '源项目绝对路径（C/D 盘工作副本）' },
      reason: { type: 'string', description: '归档原因，默认 manual' },
      confirm: { type: 'boolean', description: '超过大小/文件数限制时确认继续' },
    },
    output: {
      schema: { type: 'object', additionalProperties: true },
      render: (_args, value) => text(value.message),
    },
    async execute(args) {
      if (current().contact) return { ok: false, message: '联系人会话不能归档项目。' }
      const config = archiveConfig()
      try {
        const result = await archiveProject({
          source: args.source,
          root: archiveRoot(),
          excludes: archiveExcludes(),
          maxBytes: config.maxBytes,
          maxFiles: config.maxFiles,
          confirm: args.confirm === true,
          reason: String(args.reason || 'manual'),
        })
        if (result.ok === false) {
          return {
            ...result,
            message: `没有归档：${result.message}。确认后带 confirm=true 重试。`,
          }
        }
        const counts = result.counts ?? {}
        const changes = result.changes ?? {}
        return {
          ...result,
          message: result.unchanged
            ? `项目没有变化，未新建快照：${result.projectId}（最近快照 ${result.snapshot}）。`
            : `已归档 ${result.projectId}：快照 ${result.snapshot}，${counts.files} 个文件 / ${counts.bytes} 字节；新增 ${changes.added ?? 0}、修改 ${changes.modified ?? 0}、删除 ${changes.deleted ?? 0}。归档目录 ${result.dir}`,
        }
      } catch (error) {
        return { ok: false, code: error?.code ?? 'archive-failed', message: `归档失败：${error?.message ?? error}` }
      }
    },
  })

  const archiveListTool = defineTool({
    name: 'archive_list',
    description: '列出 S 盘归档根里的项目（源路径、最后归档、快照数、大小）。owner 专用。',
    parameters: {},
    output: {
      schema: { type: 'object', additionalProperties: true },
      render: (_args, value) => text(value.message),
    },
    async execute() {
      if (current().contact) return { ok: false, message: '联系人会话不能查看项目归档。' }
      try {
        const items = await listArchivedProjects({ root: archiveRoot() })
        const lines = items.slice(0, 30).map((item, index) => {
          const when = item.lastArchivedAt ? iso(item.lastArchivedAt) : '未归档'
          return `${index + 1}. ${item.slug || item.id}（${item.id}）\n   源：${item.source}\n   最后：${when} · 快照 ${item.snapshots ?? 0} · ${item.files ?? 0} 文件 / ${item.bytes ?? 0} 字节`
        })
        return {
          ok: true,
          items,
          message: items.length ? `归档项目 ${items.length} 个：\n${lines.join('\n')}` : '归档根里还没有项目。',
        }
      } catch (error) {
        return { ok: false, message: `读取归档列表失败：${error?.message ?? error}` }
      }
    },
  })

  const archiveHistoryTool = defineTool({
    name: 'archive_history',
    description: '查看某个归档项目的快照历史（时间、原因、文件数/字节、变更摘要）。owner 专用。',
    parameters: {
      projectId: { type: 'string', description: '项目 id（projects/ 下的目录名）或源项目绝对路径' },
      limit: { type: 'number', description: '最多返回几条，默认 20' },
    },
    output: {
      schema: { type: 'object', additionalProperties: true },
      render: (_args, value) => text(value.message),
    },
    async execute(args) {
      if (current().contact) return { ok: false, message: '联系人会话不能查看项目归档。' }
      try {
        const items = await readArchiveHistory({
          root: archiveRoot(),
          projectId: String(args.projectId ?? ''),
          limit: Number(args.limit) || 20,
        })
        const lines = items.map((row, index) => {
          const counts = row.counts ?? {}
          const changes = row.changes ?? {}
          const reason = row.reason || 'manual'
          const mark = row.unchanged ? '未变化' : `新增 ${changes.added ?? 0}/修改 ${changes.modified ?? 0}/删除 ${changes.deleted ?? 0}`
          return `${index + 1}. ${iso(row.at)} · ${reason} · 快照 ${row.snapshot || '-'} · ${counts.files ?? 0} 文件 / ${counts.bytes ?? 0} 字节 · ${mark}`
        })
        return {
          ok: true,
          items,
          message: items.length ? `最近 ${items.length} 条归档历史：\n${lines.join('\n')}` : '这个项目还没有归档历史。',
        }
      } catch (error) {
        return { ok: false, message: `读取归档历史失败：${error?.message ?? error}` }
      }
    },
  })

  const archiveRestoreTool = defineTool({
    name: 'archive_restore',
    description: '从归档快照恢复到一个新目录（默认 <源>.restore-<时间>），逐文件校验 sha256；默认不覆盖源，overwrite 需 confirm=true。owner 专用。',
    parameters: {
      projectId: { type: 'string', description: '项目 id（projects/ 下的目录名）' },
      snapshot: { type: 'string', description: '快照 id；省略则用最新快照' },
      target: { type: 'string', description: '恢复目标目录；省略则用 <源>.restore-<时间>' },
      overwrite: { type: 'boolean', description: '目标已存在时是否覆盖（会先改名为 .before-restore-<时间>）' },
      confirm: { type: 'boolean', description: 'overwrite=true 时必须同时为 true' },
    },
    output: {
      schema: { type: 'object', additionalProperties: true },
      render: (_args, value) => text(value.message),
    },
    async execute(args) {
      if (current().contact) return { ok: false, message: '联系人会话不能恢复项目归档。' }
      const overwrite = args.overwrite === true
      if (overwrite && args.confirm !== true) {
        return { ok: false, code: 'confirm-required', message: '覆盖恢复需要 confirm=true。' }
      }
      try {
        const result = await restoreArchive({
          root: archiveRoot(),
          projectId: String(args.projectId ?? ''),
          snapshot: String(args.snapshot ?? ''),
          target: String(args.target ?? ''),
          overwrite,
        })
        if (result.ok === false) return { ...result, message: result.message || '恢复失败' }
        return {
          ...result,
          message: `已恢复 ${result.files} 个文件 / ${result.bytes} 字节到 ${result.target}`
            + (result.backup ? `；原目标已备份到 ${result.backup}` : '')
            + (result.skipped ? `；跳过 ${result.skipped} 个未复制文件` : ''),
        }
      } catch (error) {
        return { ok: false, code: error?.code ?? 'restore-failed', message: `恢复失败：${error?.message ?? error}` }
      }
    },
  })

  return {
    write, propose, review, distill, handoff, feedback, resolve, search, read, list, update, forget, restore,
    trash: trashTool, miss, daily: dailyTool, weekly: weeklyTool, timeline,
    archiveProject: archiveProjectTool, archiveList: archiveListTool, archiveHistory: archiveHistoryTool,
    archiveRestore: archiveRestoreTool,
  }
}

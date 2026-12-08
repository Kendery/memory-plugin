/**
 * 巩固：把最近的会话提炼成「候选记忆」。
 *
 * 三条硬约束：
 *   1. 只产出候选，绝不直接写记忆库（写不写由用户确认）；
 *   2. 失败 = 这次没有候选，不重试、不阻塞会话；
 *   3. 关掉开关就完全不跑，连模型调用都不发。
 *
 * 依赖（llm / sessions）由宿主注入；拿不到就是「未就绪」，不是错误。
 */

import { looksLikeSecret } from './secret.js'
import { stripChannelPreamble } from './wechat/channel-text.js'

/**
 * 提炼提示词：条数上限跟着配置走（之前写死 5 条，配大了也没用）。
 */
export function buildConsolidationPrompt(maxCandidates = 8) {
  const limit = Math.max(1, Number(maxCandidates) || 8)
  return [
    '你是一个记忆巩固器。下面是一段对话记录，请从中提炼值得跨会话长期记住的事实。',
    '值得记：用户偏好、项目约定、决定及其理由、踩过的坑、稳定的项目事实。',
    '不要记：临时任务状态、一次性调试过程、代码或文档里已经写着的内容、密钥与口令。',
    '说话人归属：只有用户自己说过的话才能当作用户事实；助手说过的话、角色扮演、推测都不算，不能记成用户的事实。',
    'reason 必须逐字引用对话里真实出现过的一句话（不要改写、不要总结），系统会拿它和原文比对；对不上就丢弃。',
    'semantic 且是稳定事实时，在该条 JSON 里额外给 "factKey"（格式「对象.方面」，小写、简短、针对该条事实，不要带具体数值或版本号）；拿不准就省略。',
    `只输出 JSON 数组，最多 ${limit} 条，按重要性从高到低排；不要解释、不要代码块围栏。每条形如：`,
    '{"summary":"一句话摘要","text":"自包含的正文","kind":"episodic|semantic|procedural","scope":"global","about":"user|project","reason":"逐字引用原话","confidence":0.0}',
    '没有值得记的就输出 []。',
  ].join('\n')
}

// ---------- 相似度工具：近重复查重（A）与冲突检测（C）共用 ----------

/** 归一化：去空白/标点、转小写，只保留可比较的字面。 */
export function normalizeForSimilarity(text) {
  return String(text ?? '').toLowerCase().replace(/[\s\p{P}\p{S}]/gu, '').slice(0, 2000)
}

/** 2-gram 集合：中文按二字滑窗，足够识别同义改写。 */
export function similarityBigrams(text) {
  const normalized = normalizeForSimilarity(text)
  const grams = new Set()
  for (let i = 0; i < normalized.length - 1; i += 1) grams.add(normalized.slice(i, i + 2))
  return grams
}

export function jaccardSimilarity(left, right) {
  if (!left?.size || !right?.size) return 0
  let common = 0
  for (const gram of left) if (right.has(gram)) common += 1
  return common / (left.size + right.size - common)
}

export function similarityIndexEntry(item = {}) {
  return {
    id: item.id,
    summary: item.summary ?? '',
    text: item.text ?? '',
    grams: similarityBigrams(`${item.summary ?? ''} ${item.text ?? ''}`),
  }
}

export function buildSimilarityIndex(items = []) {
  return (Array.isArray(items) ? items : []).map(similarityIndexEntry).filter((entry) => entry.grams.size > 0)
}

/** 在索引里找最相似的一条；≥ threshold 视为近重复。 */
export function findNearDuplicate(text, index = [], threshold = 0.62) {
  const grams = similarityBigrams(text)
  if (!grams.size) return null
  let best = null
  for (const entry of index) {
    const score = jaccardSimilarity(grams, entry.grams)
    if (!best || score > best.score) best = { id: entry.id, score, summary: entry.summary }
  }
  return best && best.score >= threshold ? best : null
}

/** 找相似度落在 [floor, ceiling) 的条目，作为潜在冲突候选（最多 limit 条）。 */
export function findConflictCandidates(text, index = [], { floor = 0.3, ceiling = 0.62, limit = 3 } = {}) {
  const grams = similarityBigrams(text)
  if (!grams.size) return []
  return index
    .map((entry) => ({ id: entry.id, summary: entry.summary, text: entry.text, score: jaccardSimilarity(grams, entry.grams) }))
    .filter((entry) => entry.score >= floor && entry.score < ceiling)
    .sort((a, b) => b.score - a.score)
    .slice(0, Math.max(1, limit))
}

/** 冲突判定提示词：只判断「旧记忆是否被新事实取代」，不做别的。 */
export function buildConflictPrompt(facts = [], olds = []) {
  const factLines = facts.map((fact, index) => `[新${index}] ${String(fact.text ?? '').slice(0, 400)}`).join('\n')
  const oldLines = olds.map((old) => `[旧 ${old.id}] ${String(old.text ?? old.summary ?? '').slice(0, 300)}`).join('\n')
  return [
    '你是一个记忆一致性检查器。下面是「新提炼的事实」和「可能相关的旧记忆」，判断旧记忆是否已被新事实推翻或取代。',
    '只有新事实明确给出不同结论（改了数值、改了做法、否定了旧结论）时才判取代；补充细节、换个角度的观察、不同时间的局部状态都不算。',
    '拿不准就不要判。只输出 JSON 数组，最多 5 条；没有就输出 []。每条形如：',
    '{"oldId":"旧记忆 id","newIndex":0,"confidence":0.0,"reason":"一句中文依据"}',
    '',
    '【新提炼的事实】',
    factLines,
    '',
    '【可能相关的旧记忆】',
    oldLines,
  ].join('\n')
}

/** 解析冲突判定输出：容忍代码块围栏与前后废话。 */
export function parseConflicts(output) {
  const text = String(output ?? '').trim()
  const start = text.indexOf('[')
  const end = text.lastIndexOf(']')
  if (start === -1 || end <= start) return []
  let parsed
  try {
    parsed = JSON.parse(text.slice(start, end + 1))
  } catch {
    return []
  }
  if (!Array.isArray(parsed)) return []
  return parsed
    .filter((item) => item && typeof item.oldId === 'string' && item.oldId.trim())
    .map((item) => ({
      oldId: item.oldId.trim(),
      newIndex: Number.isInteger(item.newIndex) ? item.newIndex : 0,
      confidence: Number.isFinite(Number(item.confidence)) ? Number(item.confidence) : null,
      reason: typeof item.reason === 'string' ? item.reason.trim().slice(0, 200) : '',
    }))
}

const MAX_TRANSCRIPT_CHARS = 12000
const MIN_TRANSCRIPT_CHARS = 60
const MAX_MESSAGE_CHARS = 800
const MAX_TAIL_MESSAGES = 40

function blockText(content) {
  if (typeof content === 'string') return content
  if (!Array.isArray(content)) return ''
  return content
    .map((block) => (block && block.type === 'text' ? String(block.text ?? '') : ''))
    .join('')
}

/**
 * 是不是「真人说的」用户消息。
 *
 * DSH 会把 goal 轮、runtime-context、skill-catalog、时间上下文等系统通知
 * 也以 role=user 送进会话。它们不是主人的原话，不能当记忆/人格的证据。
 */
export function isRealUserMessage(message) {
  if (!message || message.role !== 'user') return false
  const kind = message.source?.kind
  return kind === undefined || kind === 'user'
}

/** 证据比对用的归一化：只压空白和大小写，不删标点，避免把代码/数字改得面目全非。 */
export function normalizeForMatch(value) {
  return String(value ?? '').replace(/\s+/g, '').toLowerCase()
}

/** 防编造：摘要/正文里出现的 4 位数字必须在材料里出现过（年份、版本号、金额都算）。 */
export function fourDigitNumbers(value) {
  return [...String(value ?? '').matchAll(/(?<!\d)\d{4}(?!\d)/g)].map((match) => match[0])
}

/** 至少一条真人用户消息；纯助手/工具轮不产生「用户记忆」。 */
export function hasRealUserTurn(messages) {
  return (Array.isArray(messages) ? messages : []).some((message) => (
    isRealUserMessage(message) && blockText(message.content).trim().length > 0
  ))
}

/**
 * 证据闸门（P0-1/2）：reason 必须是原话子串；用户事实必须来自 user turn；
 * 正文/摘要里的 4 位数字必须在材料里出现。返回可解释的失败原因，调用方决定降候选还是丢弃。
 */
/** 模型常在原话外面包一层「用户说/用户原话」；剥掉包装再比对，避免把包装当证据。 */
function unwrapQuote(value) {
  let quote = String(value ?? '').replace(/\s+/g, ' ').trim()
  quote = quote.replace(/^(?:用户原话|用户说|原话|用户)[:：]?\s*/, '').trim()
  const wrapped = quote.match(/^[「“"'](.+)[」”"']$/)
  return wrapped ? wrapped[1].trim() : quote
}

export function groundFact(fact = {}, messages = []) {
  const quote = unwrapQuote(fact.reason ?? fact.evidence?.quote ?? '')
  if (quote.length < 4) return { ok: false, reason: 'no-evidence', quote }
  const list = Array.isArray(messages) ? messages : []
  const userMessages = list.filter((message) => isRealUserMessage(message))
  const userText = userMessages.map((message) => blockText(message.content)).join('\n')
  const allText = list
    .filter((message) => message && (message.role === 'user' || message.role === 'assistant'))
    .map((message) => blockText(message.content))
    .join('\n')
  const about = fact.about === 'project' ? 'project' : 'user'
  const material = about === 'user' ? userText : allText
  if (!normalizeForMatch(material).includes(normalizeForMatch(quote))) {
    return {
      ok: false,
      reason: about === 'user' ? 'evidence-not-from-user' : 'evidence-not-found',
      quote,
      about,
    }
  }
  const numbers = [...new Set(fourDigitNumbers(`${fact.text ?? ''} ${fact.summary ?? ''}`))]
  const missing = numbers.filter((number) => !material.includes(number))
  if (missing.length) return { ok: false, reason: 'number-not-in-source', quote, about, missing }
  // 找到引用出自哪条消息，给 evidence 留 messageId/seq（P2-10）。
  const sourceMessage = [...userMessages, ...list.filter((message) => message?.role === 'assistant')]
    .find((message) => normalizeForMatch(blockText(message.content)).includes(normalizeForMatch(quote))) ?? null
  return { ok: true, quote, about, numberChecked: numbers.length, sourceMessage }
}

/** 把 grounding 结果落成 evidence 对象；messageId/seq 有就带，没有就只留会话与时间。 */
export function evidenceFrom(grounding, { sessionId = '', at = Date.now() } = {}) {
  if (!grounding?.ok) return null
  const message = grounding.sourceMessage ?? null
  const messageId = String(message?.id ?? message?.messageId ?? '').trim()
  const seq = Number(message?.seq ?? 0) || 0
  return {
    quote: grounding.quote,
    sessionId,
    at,
    ...(messageId ? { messageId } : {}),
    ...(seq ? { seq } : {}),
  }
}

/** 只取用户与助手的文本，系统通知、工具结果、系统提示不进提炼材料。 */
export function renderTranscript(messages) {
  const tail = messages
    .filter((message) => message && (
      message.role === 'assistant' || isRealUserMessage(message)
    ))
    .slice(-MAX_TAIL_MESSAGES)
  const lines = []
  let used = 0
  // 从最新一条往前取：超预算时应该丢掉旧的，而不是把刚说的内容裁掉。
  for (let index = tail.length - 1; index >= 0; index -= 1) {
    const message = tail[index]
    const who = message.role === 'user' ? '用户' : '助手'
    const text = stripChannelPreamble(blockText(message.content)).replace(/\s+/g, ' ').trim()
    if (!text) continue
    const line = `[${who}] ${text.length > MAX_MESSAGE_CHARS ? `${text.slice(0, MAX_MESSAGE_CHARS)}…` : text}`
    if (used + line.length + 1 > MAX_TRANSCRIPT_CHARS) break
    lines.push(line)
    used += line.length + 1
  }
  return lines.reverse().join('\n')
}

/** 从模型输出里抠出 JSON 数组；容忍 ```json 围栏与前后废话。 */
export function parseFacts(output) {
  const text = String(output ?? '').trim()
  const start = text.indexOf('[')
  const end = text.lastIndexOf(']')
  if (start === -1 || end <= start) return []
  let parsed
  try {
    parsed = JSON.parse(text.slice(start, end + 1))
  } catch {
    return []
  }
  if (!Array.isArray(parsed)) return []
  return parsed
    .filter((item) => item && typeof item.text === 'string' && item.text.trim())
    .map((item) => ({
      summary: typeof item.summary === 'string' ? item.summary.trim() : '',
      text: item.text.trim(),
      kind: typeof item.kind === 'string' ? item.kind : 'semantic',
      // 稳定事实的定位键：同键新条目只会软取代旧条目，减少「改写重复」。
      factKey: typeof item.factKey === 'string' ? item.factKey.trim() : '',
      // 巩固只产出 owner 的全局事实：workspace/session 需要目标上下文，
      // 模型自己编一个只会变成谁都看不见的孤儿条目。
      scope: 'global',
      about: item.about === 'project' ? 'project' : 'user',
      reason: typeof item.reason === 'string' ? item.reason.trim() : '',
      confidence: Number.isFinite(Number(item.confidence)) ? Number(item.confidence) : null,
    }))
}

/**
 * auto 写入四判据（命中 ≥2 才算一条「值得直写」的事实）：
 *   1. 命令/配置/代码原文（可复现的做法）；
 *   2. 具体数字、日期、版本、数量（不是「很多」「最近」）；
 *   3. 失败案例/踩坑（有错误、原因或修复）；
 *   4. 成体系（至少 80 字且多分句/多条）。
 *
 * 人格营销/口播直接丢弃，不占候选；没有原话依据的也不直写。
 * 纯函数，方便页面/测试解释「为什么这条没进记忆」。
 */
export function evaluateAutoWrite(fact = {}) {
  const summary = String(fact.summary ?? '')
  const text = String(fact.text ?? '')
  const source = `${summary} ${text}`
  const clauses = (text.match(/[；;。]/g) || []).length
  const bullets = (text.match(/(?:^|\n)\s*(?:[-*]|\d+[.、])/g) || []).length
  const criteria = {
    command: /(?:^|[\s(（])(?:npm|pnpm|npx|node|python|pip|git|dsh|curl|wget|powershell|pwsh|cmd|bash|cd|mkdir|rmdir|rm|cp|mv|touch|chmod|export|import|const|let|var|function|class|await|async)\b/i.test(source)
      || /(?:命令|配置|脚本|路径|环境变量|安装|打包|部署|仓库|分支)/.test(source)
      || /(?:[A-Za-z]:\\|\/[\w.-]+\/|\.(?:js|ts|json|md|ps1|cmd|py|ya?ml)\b)/i.test(source),
    number: /\d{2,}|v?\d+\.\d+(?:\.\d+)?|\d{4}-\d{2}-\d{2}|\d+%|\d+\s*(?:条|次|天|小时|分钟|秒|mb|kb|gb|tokens?|人|个)/i.test(source),
    failure: /(?:失败|报错|错误|异常|崩溃|超时|冲突|不生效|没生效|踩坑|坑|bug|error|fail|timeout|crash|blocked|不兼容|挂了)/i.test(source),
    systematic: text.length >= 80 && (clauses >= 2 || bullets >= 2),
  }
  const hits = Object.values(criteria).filter(Boolean).length
  const marketing = /(?:口播|营销|带货|文案|卖课|引流|私域|爆款|流量|人设|加微信|涨粉|变现|IP打造)/i.test(source)
  const hasEvidence = String(fact.reason ?? '').trim().length >= 8
  const reason = marketing
    ? 'marketing'
    : !hasEvidence
      ? 'no-evidence'
      : hits < 2
        ? 'criteria'
        : ''
  return {
    eligible: reason === '',
    reason,
    hits,
    criteria,
    marketing,
    hasEvidence,
  }
}

/** 今天已经直写了几条 auto，用于日配额。 */
export function autoWritesToday(store, at = Date.now()) {
  const start = new Date(at)
  start.setHours(0, 0, 0, 0)
  const since = start.getTime()
  return store.list().filter((item) => item.source === 'auto' && Number(item.createdAt) >= since).length
}

export const DEFAULT_STREAM_TIMEOUT_MS = 120_000

export async function streamText(llm, provider, model, prompt, { timeoutMs = DEFAULT_STREAM_TIMEOUT_MS, onUsage = null } = {}) {
  let text = ''
  let timer
  const stream = llm.stream({
    provider,
    model,
    messages: [{ role: 'user', content: [{ type: 'text', text: prompt }] }],
  })
  const consume = (async () => {
    for await (const chunk of stream) {
      if (!chunk) continue
      if (chunk.type === 'text-delta') {
        text += String(chunk.text ?? '')
        continue
      }
      // usage 分片：只上报，不影响正文；回调抛错也不能打断主流程。
      if (chunk.type === 'usage') {
        try { onUsage?.(chunk.usage ?? chunk, { provider, model }) } catch { /* 记账失败不影响生成 */ }
        continue
      }
      // 终止分片是 { type:'finish', reason:{ kind, failure? } }，不是 chunk.kind。
      // 只把 error / aborted 当失败；stop、length、tool-calls 等都算正常结束。
      if (chunk.type === 'finish') {
        if (chunk.usage) {
          try { onUsage?.(chunk.usage, { provider, model }) } catch { /* ignore */ }
        }
        const reason = chunk.reason ?? {}
        if (reason.kind === 'error' || reason.kind === 'aborted') {
          const code = reason.failure?.code ?? reason.kind
          throw new Error(`模型调用未完成：${code}`)
        }
      }
    }
    return text
  })()
  const timeout = new Promise((_, reject) => {
    const wait = Math.max(100, Number(timeoutMs) || DEFAULT_STREAM_TIMEOUT_MS)
    timer = setTimeout(() => {
      const error = new Error(`模型调用超时（${Math.round(wait / 1000)} 秒）`)
      error.code = 'timeout'
      reject(error)
    }, wait)
    timer.unref?.()
  })
  try {
    return await Promise.race([consume, timeout])
  } catch (error) {
    if (error?.code === 'timeout') {
      try { await stream.return?.() } catch { /* 停止底层流失败不影响超时结果 */ }
    }
    throw error
  } finally {
    clearTimeout(timer)
  }
}

export function createConsolidator({ settings, store, candidates, options, logger, isContact = () => false, recordUsage = null, now = () => Date.now() }) {
  let llm = null
  let sessions = null
  let timer = null
  let running = false
  let lastRunAt = 0
  let lastError = ''
  let lastResult = null
  let retryAt = 0
  const watermarks = new Map()

  function setDeps(deps = {}) {
    llm = deps.llm ?? null
    sessions = deps.sessions ?? null
  }

  function ready() {
    return Boolean(llm && sessions)
  }

  /** 最近一个有新事件的会话（优先活跃的那个）。联系人会话不参与定时巩固。 */
  function pickSession() {
    let list = []
    try { list = sessions.list() ?? [] } catch { return null }
    for (let index = list.length - 1; index >= 0; index -= 1) {
      const session = list[index]
      if (!session?.id || isContact(session.id)) continue
      const seq = Number(session?.seq) || 0
      if (seq > (watermarks.get(session.id) ?? 0)) return session
    }
    return null
  }

  async function runOnce({ force = false } = {}) {
    const config = settings.get().consolidate
    if (!force && !config.enabled) return { ok: false, reason: 'disabled' }
    if (!ready()) return { ok: false, reason: 'not-ready' }
    if (!config.provider || !config.model) return { ok: false, reason: 'no-model' }
    if (running) return { ok: false, reason: 'busy' }
    // 模型失败后短暂退避，避免每个定时器都对着同一段对话反复调模型。
    if (!force && retryAt && now() < retryAt) return { ok: false, reason: 'backoff', retryAt }

    running = true
    try {
      const session = pickSession()
      if (!session) return { ok: true, added: 0, reason: 'no-new-activity' }

      const messages = typeof session.deriveMessages === 'function' ? session.deriveMessages() : []
      const transcript = renderTranscript(messages)
      if (transcript.length < MIN_TRANSCRIPT_CHARS) {
        watermarks.set(session.id, session.seq)
        return { ok: true, added: 0, reason: 'too-short' }
      }
      // P0-2：纯助手/工具轮不产生用户记忆；避免自动化会话把「助手说的」记成主人事实。
      if (!hasRealUserTurn(messages)) {
        watermarks.set(session.id, session.seq)
        return { ok: true, added: 0, reason: 'no-user-turn' }
      }

      const output = await streamText(
        llm,
        config.provider,
        config.model,
        `${buildConsolidationPrompt(config.maxCandidates)}\n\n${transcript}`,
        {
          onUsage: (usage, meta) => recordUsage?.({
            principal: 'owner',
            usage,
            provider: meta?.provider,
            model: meta?.model,
            source: 'consolidate',
          }),
        },
      )
      const facts = parseFacts(output).slice(0, config.maxCandidates)
      // A：近重复查重索引（基线快照；冲突检测复用同一份索引与条目快照）
      const baselineItems = store.list()
      const known = new Set(baselineItems.map((item) => item.text.toLowerCase()))
      const dedupeThreshold = Number(config.dedupeThreshold) || 0.62
      const similarityIndex = buildSimilarityIndex(baselineItems)
      const conflictFloor = Number(config.conflictSimilarity) || 0.3
      const conflictPairs = []
      for (const [factIndex, fact] of facts.entries()) {
        const conflictCands = findConflictCandidates(`${fact.summary ?? ''} ${fact.text ?? ''}`, similarityIndex, {
          floor: conflictFloor,
          ceiling: dedupeThreshold,
          limit: 3,
        })
        for (const candidate of conflictCands) conflictPairs.push({ factIndex, oldId: candidate.id })
      }
      // 同一 factKey 的旧条目即使字面不相似，也进入冲突候选：事实键就是
      // 「同一件事」的显式声明，交给模型判断是否已被新事实取代。
      for (const [factIndex, fact] of facts.entries()) {
        const key = String(fact.factKey ?? '').trim().toLowerCase()
        if (!key) continue
        for (const item of baselineItems) {
          if (!item.id || item.kind !== 'semantic') continue
          if (String(item.factKey ?? '').trim().toLowerCase() !== key) continue
          conflictPairs.push({ factIndex, oldId: item.id })
        }
      }
      const written = []
      const threshold = Number(config.autoWriteThreshold) || 0.8
      const perDay = Math.max(1, Number(config.autoWritePerDay) || 10)
      let quotaLeft = Math.max(0, perDay - autoWritesToday(store, now()))
      let autoWritten = 0
      let proposed = 0
      let rejected = 0
      const rejectedReasons = { marketing: 0, secret: 0, tooLong: 0, storage: 0, ungrounded: 0, duplicate: 0 }
      const maxText = Number(options.maxTextChars) || 2000

      for (const [factIndex, fact] of facts.entries()) {
        const rawText = String(fact.text ?? '')
        // 单条超长/空正文不能把整轮巩固打挂：跳过并计数，水位照常推进。
        if (!rawText.trim() || rawText.length > maxText) {
          rejected += 1
          rejectedReasons.tooLong += 1
          continue
        }
        // 证据闸门：原话对不上、用户事实来自助手、数字编造，都不进记忆/候选。
        const grounding = groundFact(fact, messages)
        if (!grounding.ok) {
          rejected += 1
          rejectedReasons.ungrounded += 1
          continue
        }
        const key = rawText.toLowerCase()
        if (known.has(key)) continue
        // A：同义改写也不算新事实——插件内置体检阈值是 0.82，抓不到 0.5~0.6 的改写，这里先拦一道。
        const nearDuplicate = findNearDuplicate(`${fact.summary ?? ''} ${rawText}`, similarityIndex, dedupeThreshold)
        if (nearDuplicate) {
          rejected += 1
          rejectedReasons.duplicate += 1
          continue
        }
        if (looksLikeSecret(fact.text)) {
          rejected += 1
          rejectedReasons.secret += 1
          continue
        }
        const gate = evaluateAutoWrite(fact)
        // 人格营销/口播：连候选都不进，只留计数，避免把候选队列也污染。
        if (gate.reason === 'marketing') {
          rejected += 1
          rejectedReasons.marketing += 1
          continue
        }
        const autoInput = {
          ...fact,
          source: 'auto',
          namespace: 'owner',
          originSessionId: session.id,
          originChannel: 'consolidate',
          evidence: evidenceFrom(grounding, { sessionId: session.id, at: now() }),
          confidence: fact.confidence ?? null,
        }
        let why = gate.reason
        if (!why && !config.autoWrite) why = 'auto-write-off'
        if (!why && (fact.confidence ?? 0) < threshold) why = 'low-confidence'
        if (!why && quotaLeft <= 0) why = 'quota'
        if (!why) {
          try {
            const result = store.add({ ...autoInput, maxTextChars: options.maxTextChars })
            if (!result.deduped) {
              autoWritten += 1
              quotaLeft -= 1
              known.add(key)
              similarityIndex.push(similarityIndexEntry(result.item))
              written.push({ factIndex, id: result.item.id, inStore: true })
            }
          } catch {
            rejected += 1
            rejectedReasons.storage += 1
          }
          continue
        }
        try {
          const result = candidates.add({
            ...autoInput,
            reason: [fact.reason, `闸门：${why}`].filter(Boolean).join('；'),
            maxTextChars: options.maxTextChars,
          })
          if (!result.deduped) {
            proposed += 1
            known.add(key)
            similarityIndex.push(similarityIndexEntry(result.item))
            written.push({ factIndex, id: result.item.id, inStore: false })
          }
        } catch {
          rejected += 1
          rejectedReasons.storage += 1
        }
      }

      // C：冲突检测——相似但不到近重复的旧记忆，交给模型判断是否已被新事实取代。
      let conflicts = 0
      let deferred = 0
      let conflictVerdicts = 0
      const conflictHints = []
      const writtenIndexes = new Set(written.map((item) => item.factIndex))
      const writtenFacts = written.map((item) => ({ id: item.id, inStore: item.inStore, text: facts[item.factIndex]?.text ?? '' }))
      const oldIds = [...new Set(conflictPairs.filter((pair) => writtenIndexes.has(pair.factIndex)).map((pair) => pair.oldId))]
      if (config.conflictDetect !== false && writtenFacts.length && oldIds.length) {
        const oldById = new Map(baselineItems.map((item) => [item.id, item]))
        const olds = oldIds.map((id) => oldById.get(id)).filter(Boolean)
        const minConfidence = Number(config.conflictConfidence) || 0.75
        try {
          const verdictOutput = await streamText(llm, config.provider, config.model, buildConflictPrompt(writtenFacts, olds), {
            onUsage: (usage, meta) => recordUsage?.({
              principal: 'owner',
              usage,
              provider: meta?.provider,
              model: meta?.model,
              source: 'consolidate-conflict',
            }),
          })
          for (const verdict of parseConflicts(verdictOutput)) {
            const old = oldById.get(verdict.oldId)
            const fact = writtenFacts[verdict.newIndex] ?? writtenFacts[0]
            if (!old || !fact) continue
            if (verdict.confidence !== null && verdict.confidence < minConfidence) continue
            if (conflictHints.some((hint) => hint.oldId === old.id)) continue
            conflictVerdicts += 1
            conflictHints.push({ oldId: old.id, factId: fact.id, confidence: verdict.confidence, reason: verdict.reason })
            if (fact.inStore) {
              store.update(old.id, {
                invalidAt: now(),
                possibleSupersededBy: fact.id,
                links: [...new Set([...(old.links ?? []), fact.id])],
                feedbackHistory: [
                  ...(old.feedbackHistory ?? []),
                  { kind: 'superseded', at: now(), note: `自动冲突检测：被 #${fact.id} 取代${verdict.reason ? `（${verdict.reason}）` : ''}` },
                ],
              })
              conflicts += 1
            } else {
              // 新结论还只是候选：把「取代关系」记在候选上，等用户确认后再落到
              // 旧记忆。不能直接把 possibleSupersededBy 指向 cand_*：候选转正会换
              // 成 mem_*，旧指针永远悬空，旧记忆会被永久挤出注入。
              try { candidates.update?.(fact.id, { supersedes: old.id }) } catch { /* 候选可能已过期 */ }
              deferred += 1
            }
          }
        } catch (error) {
          try { logger?.warn?.(`[dsh-memory] 冲突检测失败：${String(error?.message ?? error)}`) } catch { /* 忽略 */ }
        }
      }

      watermarks.set(session.id, session.seq)
      lastRunAt = now()
      lastError = ''
      retryAt = 0
      lastResult = {
        ok: true,
        added: autoWritten + proposed,
        autoWritten,
        proposed,
        rejected,
        rejectedReasons,
        conflicts,
        deferredConflicts: deferred,
        conflictCandidates: oldIds.length,
        conflictVerdicts,
        conflictHints: conflictHints.slice(0, 5),
        quotaLeft,
        autoWritePerDay: perDay,
        found: facts.length,
        rawChars: output.length,
        sessionId: session.id,
      }
      return lastResult
    } catch (error) {
      lastError = String(error?.message ?? error)
      const reason = error?.code === 'timeout' ? 'timeout' : 'error'
      retryAt = now() + 5 * 60_000
      lastResult = { ok: false, reason, error: lastError, retryAt }
      try { logger?.warn?.(`[dsh-memory] 巩固失败：${lastError}`) } catch { /* 日志失败不影响 */ }
      return lastResult
    } finally {
      running = false
    }
  }

  /** 定时器：到点先看开关与就绪状态，都不满足时直接返回，不发请求。 */
  function start(intervalMs) {
    if (timer) return () => {}
    timer = setInterval(() => { runOnce().catch(() => {}) }, Math.max(60_000, Number(intervalMs) || 1_800_000))
    timer.unref?.()
    return () => {
      if (timer) clearInterval(timer)
      timer = null
    }
  }

  function status() {
    return {
      ready: ready(),
      running,
      lastRunAt,
      lastError,
      lastResult,
      retryAt,
    }
  }

  return { setDeps, runOnce, start, status }
}

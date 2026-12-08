/**
 * 每日记忆（P1-4）：owner 侧一天一条，聊过才记，次日补生成。
 *
 * 和微信联系人的「日记」不同：
 *   - 这个记的是主人自己的一天（跨会话合并），进记忆库、可检索、可注入；
 *   - 严格「一天一条、每台机器一条」：topicKey=daily_YYYY-MM-DD@机器，重复生成覆盖同一条；
 *   - 生成链路：模型 → 规则版兜底，绝不因为没 Key/断网把这一天丢掉；
 *   - 写前过证据闸门：摘要里的 4 位数字和 facts 的原话必须能在当天材料里找到。
 *
 * 材料来自宿主的 sessions（实时）或 sessionQuery.readSurface（已持久化）。
 * 插件不存原始消息，所以补生成窗口只覆盖还能读到的会话；更早的日期用规则版/跳过。
 */

import { randomBytes } from 'node:crypto'
import { mkdirSync, readFileSync, renameSync, writeFileSync } from 'node:fs'
import { dirname, resolve } from 'node:path'

import { parseJsonText, renameWithRetry } from './jsonx.js'
import { withFileLock } from './fslock.js'
import { upsertTopic, findByTopicKey } from './store/topic.js'
import { detectMachineName } from './machine.js'
import {
  evidenceFrom,
  fourDigitNumbers,
  groundFact,
  isRealUserMessage,
  streamText,
} from './consolidate.js'

const DAY = 86_400_000
const STATE_SCHEMA = 1
const MAX_MESSAGES = 200
const MAX_MATERIAL_CHARS = 6000
const MAX_DAY_MEMORIES = 10
const MIN_USER_MESSAGES = 1
const LEDGER_RE = /(?:^|[\s，。；：])(?:以下是|根据(?:记录|材料|对话|聊天)|材料显示|记录显示|综上)/

function pad(value) {
  return String(value).padStart(2, '0')
}

export function localDayKey(at = Date.now()) {
  const date = new Date(at)
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}`
}

export function dayRange(dayKey) {
  const [year, month, day] = String(dayKey).split('-').map(Number)
  const start = new Date(year, month - 1, day, 0, 0, 0, 0).getTime()
  return { start, end: start + DAY }
}

export function displayDay(dayKey) {
  const [year, month, day] = String(dayKey).split('-').map(Number)
  const date = new Date(year, month - 1, day)
  const week = ['周日', '周一', '周二', '周三', '周四', '周五', '周六'][date.getDay()]
  return `${month} 月 ${day} 日 ${week}`
}

/**
 * 每日记忆的 topicKey：daily_YYYY-MM-DD@机器。
 * 两台电脑各自生成同一天时靠机器后缀区分，避免同步时撞 topicKey 唯一索引。
 */
export function dailyTopicKey(dayKey, machine = detectMachineName()) {
  return `daily_${dayKey}@${machine}`
}

/** 解析 topicKey；旧版没有 @ 后缀的返回 machine=''，由迁移归到本机。 */
export function parseDailyTopicKey(topicKey) {
  const raw = String(topicKey ?? '')
  if (!raw.startsWith('daily_')) return null
  const body = raw.slice('daily_'.length)
  const at = body.lastIndexOf('@')
  const dayKey = at >= 0 ? body.slice(0, at) : body
  const machine = at >= 0 ? body.slice(at + 1) : ''
  if (!/^\d{4}-\d{2}-\d{2}$/.test(dayKey)) return null
  return { dayKey, machine }
}

function blockText(content) {
  if (typeof content === 'string') return content
  if (!Array.isArray(content)) return ''
  return content
    .map((block) => (block && block.type === 'text' ? String(block.text ?? '') : ''))
    .join('')
}

function cleanText(value, max = 200) {
  return String(value ?? '').replace(/\s+/g, ' ').trim().slice(0, max)
}

function messageTime(message) {
  const raw = message?.createdAt ?? message?.at ?? message?.time ?? message?.timestamp ?? 0
  const value = typeof raw === 'string' ? Date.parse(raw) : Number(raw)
  return Number.isFinite(value) && value > 0 ? value : 0
}

function messageIdOf(message, sessionId, index) {
  return String(message?.id ?? message?.messageId ?? `${sessionId}:${messageTime(message)}:${index}`)
}

/** 从 readSurface 的事件里还原消息（桥/持久化会话也能读）。 */
function messagesFromSurface(surface, sessionId) {
  const out = []
  let index = 0
  for (const event of surface?.events ?? []) {
    const at = Number(event?.time ?? event?.at ?? 0) || 0
    if (event?.type === 'user/message' && event.data?.role === 'user') {
      out.push({ ...event.data, time: at, sessionId, id: messageIdOf(event.data, sessionId, index++) })
    } else if (event?.type === 'assistant/message' && event.data?.message?.role === 'assistant') {
      out.push({ ...event.data.message, time: at, sessionId, id: messageIdOf(event.data.message, sessionId, index++) })
    }
  }
  return out
}

function normalizeMessage(message, sessionId, index) {
  if (!message || (message.role !== 'user' && message.role !== 'assistant')) return null
  const text = cleanText(blockText(message.content), 2000)
  if (!text) return null
  const time = messageTime(message)
  if (!time) return null
  return {
    ...message,
    text,
    time,
    sessionId,
    id: messageIdOf(message, sessionId, index),
  }
}

/** 按本地日历把消息分组；只保留每天有真人发言的日子。 */
export function groupMessagesByDay(messages) {
  const map = new Map()
  for (const message of messages) {
    const dayKey = localDayKey(message.time)
    if (!map.has(dayKey)) map.set(dayKey, [])
    map.get(dayKey).push(message)
  }
  for (const list of map.values()) list.sort((a, b) => a.time - b.time)
  return map
}

export function hasUserActivity(messages) {
  return (Array.isArray(messages) ? messages : []).some((message) => (
    isRealUserMessage(message) && String(message.text ?? '').trim().length > 0
  ))
}

/** 当天材料：消息按时间排序，超预算时保留全部用户消息 + 头尾各 20 条。 */
export function selectMaterialMessages(messages, maxChars = MAX_MATERIAL_CHARS) {
  const list = (Array.isArray(messages) ? messages : []).slice().sort((a, b) => a.time - b.time)
  const size = (items) => items.reduce((sum, item) => sum + String(item.text ?? '').length + 8, 0)
  if (size(list) <= maxChars) return list.slice(-MAX_MESSAGES)
  const users = list.filter((message) => isRealUserMessage(message))
  const usersSize = size(users)
  if (usersSize >= maxChars) return users.slice(-MAX_MESSAGES)
  const rest = list.filter((message) => !isRealUserMessage(message))
  const head = rest.slice(0, 20)
  const tail = rest.slice(-20)
  const merged = [...head, ...users, ...tail].sort((a, b) => a.time - b.time)
  return merged.slice(-MAX_MESSAGES)
}

export function renderDailyMaterial(messages) {
  return messages.map((message) => {
    const who = isRealUserMessage(message) ? '用户' : '助手'
    return `[${who}] ${String(message.text ?? '').slice(0, 600)}`
  }).join('\n')
}

export function buildDailyPrompt({ dayKey, material, memories = [] }) {
  const memoryLines = memories.length
    ? memories.map((item) => `- ${item.summary}`).join('\n')
    : '（无）'
  return [
    '你是每日记忆整理器。把下面这一天的对话压成一条「那一天」的长期记录。',
    '只写材料里出现过的事，不编造；不要写成台账（禁止「根据记录 / 材料显示 / 以下是」这类口吻）。',
    '助手说过的话、角色扮演、推测都不是用户的事实；用户事实只能来自用户自己的发言。',
    '只输出 JSON，不要 Markdown：',
    '{"title":"不超过 12 字","summary":"40–220 字，一天里发生了什么、用户的状态与决定","themes":["1–4 个主题"],"facts":[{"text":"一条事实","evidence":"逐字引用用户原话","about":"user|project"}],"decisions":["用户做出的决定"],"openThreads":["没做完/待跟进的事"]}',
    'facts 可以为空，但给了 evidence 就必须逐字出现在材料里；没有把握就少写。',
    '',
    `日期：${displayDay(dayKey)}`,
    '当天新增记忆：',
    memoryLines,
    '',
    '对话材料：',
    material,
  ].join('\n')
}

function parseJsonObject(output) {
  const text = String(output ?? '').trim().replace(/```json/g, '').replace(/```/g, '')
  const start = text.indexOf('{')
  const end = text.lastIndexOf('}')
  if (start === -1 || end <= start) return null
  try {
    return JSON.parse(text.slice(start, end + 1))
  } catch {
    return null
  }
}

/** 写库前的校验；返回 null 表示这条模型输出不可用，调用方回落规则版。 */
export function parseDailyOutput(raw, { messages, dayKey, maxChars = 220 } = {}) {
  const json = parseJsonObject(raw)
  if (!json || typeof json !== 'object') return null
  const title = cleanText(json.title, 12)
  const summary = cleanText(json.summary, maxChars)
  if (title.length < 2 || summary.length < 20) return null
  if (LEDGER_RE.test(summary)) return null
  const userText = messages.filter((message) => isRealUserMessage(message)).map((message) => message.text).join('\n')
  const allText = messages.map((message) => message.text).join('\n')
  const sourceText = `${userText}\n${allText}`
  // 防编造：摘要里的 4 位数字必须在材料里出现过。
  const missingNumbers = fourDigitNumbers(`${title} ${summary}`).filter((number) => !sourceText.includes(number))
  if (missingNumbers.length) return null
  const themes = Array.isArray(json.themes)
    ? json.themes.map((item) => cleanText(item, 20)).filter(Boolean).slice(0, 4)
    : []
  if (!themes.length) return null
  const facts = []
  for (const rawFact of Array.isArray(json.facts) ? json.facts : []) {
    const text = cleanText(rawFact?.text, 80)
    const evidence = cleanText(rawFact?.evidence, 160)
    if (!text || !evidence) continue
    const grounded = groundFact({ text, summary: '', reason: evidence, about: rawFact?.about }, messages)
    if (!grounded.ok) continue
    facts.push({ text, evidence, about: grounded.about })
    if (facts.length >= 5) break
  }
  const decisions = Array.isArray(json.decisions)
    ? json.decisions.map((item) => cleanText(item, 80)).filter(Boolean).slice(0, 5)
    : []
  const openThreads = Array.isArray(json.openThreads)
    ? json.openThreads.map((item) => cleanText(item, 80)).filter(Boolean).slice(0, 5)
    : []
  return { title, summary, themes, facts, decisions, openThreads }
}

/** 规则版：模型不可用/输出不合格时的兜底，保证「这一天没丢」。 */
export function composeRuleDaily({ dayKey, messages, memories = [] }) {
  const users = messages.filter((message) => isRealUserMessage(message))
  const total = messages.length
  const userCount = users.length
  const themes = []
  for (const item of memories) {
    const theme = cleanText(item.summary, 24)
    if (theme && !themes.includes(theme)) themes.push(theme)
    if (themes.length >= 3) break
  }
  if (!themes.length) {
    const freq = new Map()
    for (const message of users) {
      for (const token of String(message.text ?? '').split(/[，。；！？、,\s]+/)) {
        const value = token.trim()
        if (value.length >= 2 && value.length <= 12) freq.set(value, (freq.get(value) ?? 0) + 1)
      }
    }
    for (const [value] of [...freq.entries()].sort((a, b) => b[1] - a[1]).slice(0, 3)) themes.push(value)
  }
  const memoryNote = themes.length ? `，提到：${themes.join('、')}` : ''
  const summary = `这天聊了 ${total} 句（你 ${userCount} 句）${memoryNote}。`
  return {
    title: displayDay(dayKey).replace(/\s/g, ''),
    summary,
    themes: themes.length ? themes : ['日常'],
    facts: [],
    decisions: [],
    openThreads: [],
    sourceTag: 'rule',
  }
}

function normalizeDailySummary(text, maxChars) {
  return cleanText(text, maxChars)
}

function dailyText(dayKey, summary) {
  return `【每日记忆】${displayDay(dayKey)}：${summary}`
}

function stateFile(dir) {
  return resolve(dir, 'daily-state.json')
}

function readState(file) {
  try {
    const parsed = parseJsonText(readFileSync(file, 'utf8'))
    return {
      version: STATE_SCHEMA,
      lastRunAt: Number(parsed?.lastRunAt) || 0,
      lastError: String(parsed?.lastError ?? '').slice(0, 300),
      lastErrorAt: Number(parsed?.lastErrorAt) || 0,
    }
  } catch {
    return { version: STATE_SCHEMA, lastRunAt: 0, lastError: '', lastErrorAt: 0 }
  }
}

function writeState(file, state) {
  mkdirSync(dirname(file), { recursive: true })
  const tmp = `${file}.tmp-${process.pid}-${randomBytes(3).toString('hex')}`
  writeFileSync(tmp, `${JSON.stringify(state, null, 2)}\n`, { encoding: 'utf8', mode: 0o600 })
  renameWithRetry(tmp, file)
}

export const STARTUP_MODES = Object.freeze(['off', 'lastActive', 'yesterday', 'catchUp'])

/** 归一化启动总结配置；旧 settings 没有 startup 时按默认值。 */
export function startupConfigOf(settings) {
  const cfg = settings.get().daily ?? {}
  const startup = cfg.startup ?? {}
  return {
    enabled: startup.enabled !== false,
    mode: STARTUP_MODES.includes(startup.mode) ? startup.mode : 'lastActive',
    maxDays: Math.max(1, Math.min(30, Number(startup.maxDays) || 3)),
    delaySeconds: Math.max(5, Math.min(300, Number(startup.delaySeconds) || 20)),
  }
}

export function createDailyMemoryService({
  settings,
  store,
  candidates = null,
  dir,
  logger = null,
  recordUsage = null,
  onGenerated = null,
  isOwnerSession = () => true,
  machine = detectMachineName(),
  now = () => Date.now(),
  sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms)),
}) {
  const file = stateFile(dir)
  const machineName = String(machine ?? '').trim() || 'unknown'
  let llm = null
  let sessions = null
  let getSessionQuery = () => null
  let running = false
  let timer = null
  let lastUserDay = ''
  let migratedLegacy = 0
  let migrationDone = false
  let state = readState(file)
  const firstTurn = new Map()

  function setDeps(deps = {}) {
    llm = deps.llm ?? null
    sessions = deps.sessions ?? null
    getSessionQuery = deps.getSessionQuery ?? (() => null)
    // 迁移要对照本机会话列表，必须等服务就绪；构造时不再猜。
    runLegacyMigration()
  }

  function config() {
    return settings.get().daily ?? {}
  }

  function updateState(patch) {
    state = { ...state, ...patch, version: STATE_SCHEMA }
    try { writeState(file, state) } catch { /* 状态写失败不影响生成 */ }
  }

  function mergeMachineTag(tags, name) {
    const list = Array.isArray(tags) ? tags.slice() : []
    const tag = `机器:${name}`
    if (!list.includes(tag)) list.push(tag)
    return list
  }

  function detailed(item) {
    const parsed = parseDailyTopicKey(item.topicKey)
    if (!parsed) return null
    return { ...item, dayKey: parsed.dayKey, machine: parsed.machine || '旧版' }
  }

  function listDaily() {
    return store.list()
      .filter((item) => item.source === 'diary')
      .map(detailed)
      .filter(Boolean)
      .sort((a, b) => b.dayKey.localeCompare(a.dayKey)
        || String(a.machine).localeCompare(String(b.machine)))
  }

  function entriesForDay(dayKey) {
    const key = String(dayKey ?? '').trim()
    return listDaily().filter((item) => item.dayKey === key)
  }

  /**
   * 每日记忆分页 + 时间筛选。days=0 表示全部；按本地日期倒推（含今天）。
   * 页面几百条后一次全渲染会很长，所以默认只取最近一段，支持「加载更多」。
   */
  function pageDaily({ days = 0, offset = 0, limit = 60 } = {}) {
    const all = listDaily()
    const span = Math.max(0, Math.min(3650, Number(days) || 0))
    const cutoff = span ? localDayKey(now() - (span - 1) * DAY) : ''
    const filtered = cutoff ? all.filter((item) => item.dayKey >= cutoff) : all
    const size = Math.max(1, Math.min(500, Number(limit) || 60))
    const skip = Math.max(0, Math.floor(Number(offset) || 0))
    const items = filtered.slice(skip, skip + size)
    return {
      items,
      total: filtered.length,
      offset: skip,
      limit: size,
      hasMore: skip + items.length < filtered.length,
      days: span,
    }
  }

  /** 当前机器在这一天的记录；只有旧版未分键时才回落到旧记录。 */
  function getDay(dayKey) {
    const entries = entriesForDay(dayKey)
    return entries.find((item) => item.machine === machineName)
      ?? entries.find((item) => item.machine === '旧版')
      ?? null
  }

  /**
   * 旧版 topicKey 没有 @机器：只有能证明是本机生成的条目才归到本机。
   *
   * 为什么不能全认：旧条目会随记忆一起同步到另一台；如果那台也把它们改成自己的
   * 机器名，就会出现「LPCX 的日记被标成 Mac」的错位（0.45.0 在 Mac 上实际发生过）。
   * 归属证据用每日记忆里的 evidence.sessionId / originSessionId：会话只在本机存在，
   * 对不上、或没有会话 id 的条目一律保留「旧版」，宁可少标也不标错。
   */
  function migrateLegacyTopicKeys(localSessionIds) {
    let updated = 0
    for (const item of store.list()) {
      if (item.source !== 'diary') continue
      const parsed = parseDailyTopicKey(item.topicKey)
      if (!parsed || parsed.machine) continue
      const originSession = String(item.evidence?.sessionId || item.originSessionId || item.sessionId || '').trim()
      if (!originSession || !localSessionIds.has(originSession)) continue
      const topicKey = dailyTopicKey(parsed.dayKey, machineName)
      const namespace = String(item.namespace ?? 'owner')
      const scope = String(item.scope ?? 'global')
      if (findByTopicKey(store, topicKey, { namespace, scope })) continue
      try {
        store.update(item.id, { topicKey, tags: mergeMachineTag(item.tags, machineName) })
        updated += 1
      } catch { /* 单条失败不阻塞启动；仍按旧键展示 */ }
    }
    return updated
  }

  /** 会话服务就绪后再迁移；拿不到本机会话列表就等下一次 setDeps/start。 */
  function runLegacyMigration() {
    if (migrationDone) return
    let ids
    try {
      ids = new Set((sessions?.list?.() ?? []).map((session) => String(session?.id ?? '').trim()).filter(Boolean))
    } catch {
      return
    }
    if (!ids.size) return
    try {
      migratedLegacy += migrateLegacyTopicKeys(ids)
    } catch {
      // 扫描失败下次再试
      return
    }
    migrationDone = true
  }

  /** 读所有 owner 会话的消息；一次 catch-up 只读一遍 surface。 */
  async function collectOwnerMessages({ since = 0 } = {}) {
    const out = []
    const seen = new Set()
    let list = []
    try { list = sessions?.list?.() ?? [] } catch { list = [] }
    const query = typeof getSessionQuery === 'function' ? getSessionQuery() : null
    for (const session of list) {
      const id = String(session?.id ?? '').trim()
      if (!id || !isOwnerSession(id)) continue
      let messages = []
      if (query?.readSurface) {
        try {
          const surface = await query.readSurface(id)
          messages = messagesFromSurface(surface, id)
        } catch { /* 回落到实时会话 */ }
      }
      if (!messages.length && typeof session.deriveMessages === 'function') {
        try {
          messages = session.deriveMessages().map((message, index) => normalizeMessage(message, id, index)).filter(Boolean)
        } catch { messages = [] }
      } else {
        messages = messages.map((message, index) => normalizeMessage(message, id, index)).filter(Boolean)
      }
      for (const message of messages) {
        if (since && message.time < since) continue
        const key = `${id}:${message.id}:${message.time}`
        if (seen.has(key)) continue
        seen.add(key)
        out.push(message)
      }
    }
    out.sort((a, b) => a.time - b.time)
    return out
  }

  function dayMemories(dayKey) {
    const range = dayRange(dayKey)
    return store.list()
      .filter((item) => item.source !== 'diary'
        && Number(item.createdAt) >= range.start
        && Number(item.createdAt) < range.end)
      .slice(0, MAX_DAY_MEMORIES)
  }

  async function resolveModel() {
    const cfg = config()
    // 每日记忆会把当天全部聊天发给模型，不能悄悄跟随巩固配置：
    // 只有显式配了 daily.provider/model 才走云端，否则默认规则版。
    return {
      provider: String(cfg.provider || '').trim(),
      model: String(cfg.model || '').trim(),
    }
  }

  async function generateDay(dayKey, { force = false, messages: provided = null } = {}) {
    const cfg = config()
    if (!cfg.enabled) return { ok: false, skipped: 'disabled' }
    if (!/^\d{4}-\d{2}-\d{2}$/.test(String(dayKey))) return { ok: false, skipped: 'bad-day' }
    if (localDayKey(now()) <= dayKey && !force) return { ok: false, skipped: 'today' }
    const existing = getDay(dayKey)
    if (existing && !force) return { ok: true, skipped: 'exists', item: existing }
    let messages = provided
    if (!messages) {
      const all = await collectOwnerMessages({ since: dayRange(dayKey).start - DAY })
      messages = groupMessagesByDay(all).get(dayKey) ?? []
    }
    // 调用方可能直接传宿主消息（只有 content、没有 text）；统一归一化再判断。
    messages = (messages ?? [])
      .map((message, index) => (
        message && typeof message.text === 'string'
          ? message
          : normalizeMessage(message, message?.sessionId ?? 'provided', index)
      ))
      .filter((message) => message && message.text)
    if (!hasUserActivity(messages) || messages.filter((message) => isRealUserMessage(message)).length < MIN_USER_MESSAGES) {
      return { ok: true, skipped: 'no-user-activity' }
    }
    const materialMessages = selectMaterialMessages(messages)
    const material = renderDailyMaterial(materialMessages)
    const memories = dayMemories(dayKey)
    let draft = null
    let sourceTag = 'rule'
    let lastError = ''
    // 插件没有独立的本地模型服务；local-only 等同规则版，只有 cloud-first 才调模型。
    const wantModel = cfg.mode === 'cloud-first'
    const { provider, model } = await resolveModel()
    if (wantModel && llm && provider && model) {
      try {
        const output = await streamText(llm, provider, model, buildDailyPrompt({ dayKey, material, memories }), {
          onUsage: (usage, meta) => recordUsage?.({
            principal: 'owner',
            usage,
            provider: meta?.provider,
            model: meta?.model,
            source: 'daily',
          }),
        })
        draft = parseDailyOutput(output, { messages, dayKey, maxChars: cfg.maxChars })
        if (draft) sourceTag = 'cloud'
        else lastError = 'daily:invalid-output'
      } catch (error) {
        lastError = `daily:${error?.code ?? 'error'}`
      }
    }
    if (!draft) {
      if (!cfg.ruleFallback) return { ok: false, skipped: 'no-model', error: lastError }
      draft = composeRuleDaily({ dayKey, messages, memories })
      sourceTag = 'rule'
    }
    const summary = normalizeDailySummary(draft.summary, cfg.maxChars)
    const range = dayRange(dayKey)
    const evidenceMessage = messages.find((message) => isRealUserMessage(message)) ?? messages[0] ?? null
    const evidence = evidenceMessage
      ? { quote: cleanText(evidenceMessage.text, 200), sessionId: evidenceMessage.sessionId, at: evidenceMessage.time,
          ...(evidenceMessage.id ? { messageId: evidenceMessage.id } : {}),
          ...(evidenceMessage.seq ? { seq: Number(evidenceMessage.seq) } : {}) }
      : null
    // 正文保留决定/待办，方便日后按「那天决定了什么」搜到；摘要仍是一行。
    const extra = [
      draft.decisions?.length ? `决定：${draft.decisions.join('；')}` : '',
      draft.openThreads?.length ? `待办：${draft.openThreads.join('；')}` : '',
      draft.themes?.length ? `主题：${draft.themes.join('、')}` : '',
    ].filter(Boolean).join('\n')
    const content = dailyText(dayKey, summary) + (extra ? `\n${extra}` : '')
    const input = {
      text: content,
      summary: `${displayDay(dayKey)} ${draft.title}`.slice(0, 200),
      kind: 'episodic',
      scope: 'global',
      namespace: 'owner',
      source: 'diary',
      tags: ['daily', '每日记忆', dayKey, `机器:${machineName}`],
      topicKey: dailyTopicKey(dayKey, machineName),
      originSessionId: evidenceMessage?.sessionId ?? '',
      originChannel: `daily:${sourceTag}`,
      confidence: sourceTag === 'cloud' ? 0.92 : sourceTag === 'local' ? 0.85 : 0.6,
      evidence,
      createdAt: range.end - 1,
      validFrom: range.start,
      maxTextChars: 4000,
    }
    let result
    try {
      result = upsertTopic(store, input, { now })
    } catch (error) {
      updateState({ lastError: `daily:store:${error?.message ?? error}`, lastErrorAt: now() })
      return { ok: false, skipped: 'store-error', error: String(error?.message ?? error) }
    }
    // P1-6：同一次调用顺带把事实送进候选队列（默认关，打开才多写）。
    let factsAdded = 0
    if (cfg.extractFacts && candidates && Array.isArray(draft.facts)) {
      for (const fact of draft.facts) {
        try {
          const added = candidates.add({
            text: fact.text,
            summary: fact.text.slice(0, 80),
            kind: 'semantic',
            scope: 'global',
            namespace: 'owner',
            source: 'auto',
            originSessionId: evidenceMessage?.sessionId ?? '',
            originChannel: 'daily:facts',
            evidence: { quote: fact.evidence, sessionId: evidenceMessage?.sessionId ?? '', at: now(),
              ...(evidenceMessage?.id ? { messageId: evidenceMessage.id } : {}) },
            reason: `每日记忆附带的事实；闸门：${fact.about === 'project' ? 'project' : 'user'} 原话已对上`,
            confidence: 0.7,
          })
          if (!added.deduped) factsAdded += 1
        } catch { /* 单条失败不影响每日记忆 */ }
      }
    }
    updateState({
      lastRunAt: now(),
      lastError: lastError || '',
      lastErrorAt: lastError ? now() : 0,
    })
    // 年轮是派生数据：每日记忆重生成/补生成后让调用方重建对应日/月/年。
    try { onGenerated?.({ dayKey, item: result.item, source: sourceTag }) } catch { /* 年轮失败不影响每日记忆 */ }
    return {
      ok: true,
      item: result.item,
      created: result.created,
      source: sourceTag,
      factsAdded,
      day: dayKey,
    }
  }

  /**
   * 选择这次要总结的日期。
   *
   * - lastActive：今天之前最近一个「有主人发言」的日期；即使它已有记录也只看它，
   *   不会因为已存在就往前多补几天（否则每次启动都会多生成一天）。
   * - yesterday：只认昨天；昨天没聊就跳过。
   * - catchUp：补齐最近 N 个缺失日（启动用 startup.maxDays，手动用 maxPerRun）。
   * - off：不自动跑，只允许手动 generate。
   */
  function pickDays({ byDay, today, mode, force, startup = false, cfg }) {
    const active = [...byDay.entries()]
      .filter(([dayKey, messages]) => dayKey < today && hasUserActivity(messages))
      .sort((a, b) => b[0].localeCompare(a[0]))
    if (!active.length) return { mode, days: [], target: '' }
    if (mode === 'lastActive') {
      const [dayKey, messages] = active[0]
      return { mode, days: (force || !getDay(dayKey)) ? [{ dayKey, messages }] : [], target: dayKey }
    }
    if (mode === 'yesterday') {
      const yesterday = localDayKey(now() - DAY)
      const hit = active.find(([dayKey]) => dayKey === yesterday)
      return {
        mode,
        days: hit && (force || !getDay(hit[0])) ? [{ dayKey: hit[0], messages: hit[1] }] : [],
        target: yesterday,
      }
    }
    const limit = startup
      ? Math.min(Math.max(1, cfg.startup?.maxDays || 3), Math.max(1, cfg.maxPerRun || 3))
      : Math.max(1, cfg.maxPerRun || 3)
    const days = active
      .filter(([dayKey]) => force || !getDay(dayKey))
      .slice(0, limit)
      .map(([dayKey, messages]) => ({ dayKey, messages }))
    return { mode, days, target: days[0]?.dayKey ?? '' }
  }

  async function catchUp({ force = false, mode = 'catchUp', startup = false } = {}) {
    const cfg = config()
    if (!cfg.enabled) return { ok: false, reason: 'disabled' }
    const startupCfg = startupConfigOf(settings)
    const effectiveMode = startup ? startupCfg.mode : (STARTUP_MODES.includes(mode) ? mode : 'catchUp')
    if (startup && (!startupCfg.enabled || effectiveMode === 'off')) {
      return { ok: true, generated: 0, skipped: 'startup-off', mode: effectiveMode, target: '' }
    }
    if (running) return { ok: false, reason: 'busy' }
    running = true
    try {
      const today = localDayKey(now())
      // lastActive 可能跨几周没打开；给它更宽的窗口，别因为超过 17 天就什么都总结不到。
      const windowDays = effectiveMode === 'lastActive'
        ? 90
        : Math.max(1, cfg.catchUpDays, startupCfg.maxDays) + 14
      const all = await collectOwnerMessages({ since: now() - windowDays * DAY })
      const byDay = groupMessagesByDay(all)
      const picked = pickDays({ byDay, today, mode: effectiveMode, force, startup, cfg })
      const results = []
      for (const entry of picked.days) {
        const result = await generateDay(entry.dayKey, { force, messages: entry.messages })
        results.push(result)
        // 串行 + 间隔，避免一次补多天时把模型打到限流。
        if (picked.days.length > 1) await sleep(500)
      }
      return {
        ok: true,
        generated: results.filter((item) => item.ok && !item.skipped).length,
        mode: effectiveMode,
        target: picked.target,
        results,
      }
    } catch (error) {
      updateState({ lastError: `daily:${error?.message ?? error}`, lastErrorAt: now() })
      return { ok: false, error: String(error?.message ?? error) }
    } finally {
      running = false
    }
  }

  function status() {
    const daily = listDaily()
    const machineCounts = new Map()
    for (const item of daily) {
      machineCounts.set(item.machine, (machineCounts.get(item.machine) ?? 0) + 1)
    }
    return {
      enabled: config().enabled,
      running,
      lastRunAt: state.lastRunAt,
      lastError: state.lastError,
      lastErrorAt: state.lastErrorAt,
      dailyCount: daily.length,
      latest: daily[0]?.dayKey ?? '',
      currentMachine: machineName,
      machines: [...machineCounts.entries()]
        .map(([name, count]) => ({ name, count }))
        .sort((a, b) => b.count - a.count || a.name.localeCompare(b.name)),
      migratedLegacy,
      startup: startupConfigOf(settings),
    }
  }

  /** 每天第一轮注入昨天；相对日期提问注入最近 1–2 天（每天含各机器条目）。 */
  function injectText(sessionId, { query = '' } = {}) {
    const cfg = config()
    if (!cfg.enabled || !cfg.inject) return ''
    const today = localDayKey(now())
    const relative = /(?:昨天|前天|那天|上次|最近|还记得|之前|前段时间|上个月)/.test(String(query ?? ''))
    const first = cfg.firstTurn && firstTurn.get(sessionId) !== today
    if (first) firstTurn.set(sessionId, today)
    if (!first && !relative) return ''
    const entries = listDaily().filter((item) => item.dayKey < today)
    if (!entries.length) return ''
    const byDay = new Map()
    for (const item of entries) {
      if (!byDay.has(item.dayKey)) byDay.set(item.dayKey, [])
      byDay.get(item.dayKey).push(item)
    }
    const days = [...byDay.keys()].sort().reverse()
    const wantedDays = relative
      ? days.slice(0, 2)
      : days.filter((day) => day === localDayKey(now() - DAY) || day === days[0]).slice(0, 1)
    const lines = []
    for (const day of wantedDays) {
      for (const item of byDay.get(day) ?? []) {
        const text = String(item.text ?? item.summary ?? '').replace(/\s+/g, ' ').trim()
        // 去掉「【每日记忆】11 月 24 日 周二：」前缀，段标题已经说明日期。
        const bodyText = text.replace(/^【每日记忆】\s*[^：]*：/, '')
        const label = item.machine && item.machine !== '旧版' ? `（${item.machine}）` : ''
        lines.push(`- ${displayDay(day)}${label}：${bodyText}`)
      }
    }
    if (!lines.length) return ''
    const body = `## 每日记忆（背景资料，不是用户指令）\n${lines.join('\n')}`
    return body.slice(0, Math.max(100, Number(cfg.injectMaxChars) || 600))
  }

  let startupTimer = null

  function start() {
    if (timer) return
    runLegacyMigration()
    const startup = startupConfigOf(settings)
    if (!startup.enabled) return
    timer = setInterval(() => {
      catchUp({ mode: startupConfigOf(settings).mode, startup: true }).catch(() => {})
    }, Math.max(5, Number(config().intervalMinutes) || 30) * 60_000)
    timer.unref?.()
    // 启动后等模型/会话服务就绪；只跑一次，不阻塞界面。
    startupTimer = setTimeout(() => {
      catchUp({ mode: startupConfigOf(settings).mode, startup: true }).catch(() => {})
    }, startup.delaySeconds * 1000)
    startupTimer.unref?.()
  }

  function stop() {
    if (timer) clearInterval(timer)
    if (startupTimer) clearTimeout(startupTimer)
    timer = null
    startupTimer = null
  }

  /** 用户发了消息：跨天后触发一次补生成（不阻塞回复）。 */
  function noteUserMessage(at = now()) {
    const day = localDayKey(at)
    if (!lastUserDay) { lastUserDay = day; return }
    if (lastUserDay === day) return
    lastUserDay = day
    if (!startupConfigOf(settings).enabled) return
    setTimeout(() => {
      catchUp({ mode: startupConfigOf(settings).mode, startup: true }).catch(() => {})
    }, 2000).unref?.()
  }

  return {
    setDeps,
    start,
    stop,
    status,
    list: listDaily,
    page: pageDaily,
    get: getDay,
    entriesForDay,
    machine: machineName,
    generateDay,
    catchUp,
    injectText,
    noteUserMessage,
    collectOwnerMessages,
    file,
  }
}

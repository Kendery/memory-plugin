/**
 * 群聊记忆自动保存（默认关，owner 在微信页按群打开）。
 *
 * 与人格演化的区别：
 *   - 只写记忆，不碰人格；
 *   - 只写该 room 的 session 范围，不共享给其他联系人；
 *   - 只在桌面端定时跑，桥进程不参与。
 */

import { randomBytes } from 'node:crypto'
import { mkdirSync, readFileSync, renameSync, statSync, writeFileSync } from 'node:fs'
import { dirname, resolve } from 'node:path'

import { parseJsonText, renameWithRetry } from './jsonx.js'
import { looksLikeSecret } from './secret.js'
import { renderTranscript, streamText } from './consolidate.js'

const SCHEMA = 1
const MAX_BATCH = 3

function text(value, max = 300) {
  return String(value ?? '').replace(/\s+/g, ' ').trim().slice(0, max)
}

function messagesFromSurface(surface) {
  const out = []
  for (const event of surface?.events ?? []) {
    if (event?.type === 'user/message' && event.data?.role === 'user') out.push(event.data)
    else if (event?.type === 'assistant/message' && event.data?.message?.role === 'assistant') out.push(event.data.message)
  }
  return out
}

export function buildRoomMemoryPrompt(maxItems = MAX_BATCH) {
  const limit = Math.max(1, Number(maxItems) || MAX_BATCH)
  return [
    '你是一个群聊记忆整理器。下面是一个微信群最近的对话。',
    '只提炼群里明确说过、以后还用得上的事情：决定、约定、事实、大家的偏好。',
    '不要提炼：猜测、玩笑、隐私、密钥、一次性闲聊、助手自己的话。',
    '每条必须引用群友原话作为证据；没有原话就不输出。',
    `最多 ${limit} 条，只输出 JSON 数组，不要解释。每条形如：`,
    '{"summary":"一句话","text":"自包含的正文","kind":"episodic|semantic|procedural","evidence":{"quote":"群友原话"},"confidence":0.0}',
    '没有可记的就输出 []。',
  ].join('\n')
}

export function parseRoomMemories(output) {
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
  return parsed.map((item) => {
    if (!item || typeof item !== 'object') return null
    const body = text(item.text, 2000)
    if (!body) return null
    const rawQuote = typeof item.evidence === 'string' ? item.evidence : item.evidence?.quote
    const quote = rawQuote ? text(rawQuote, 300) : ''
    if (!quote) return null
    return {
      summary: text(item.summary, 200) || body.slice(0, 60),
      text: body,
      kind: ['episodic', 'semantic', 'procedural'].includes(item.kind) ? item.kind : 'semantic',
      evidence: { quote },
      confidence: Number.isFinite(Number(item.confidence)) ? Math.min(1, Math.max(0, Number(item.confidence))) : 0.7,
    }
  }).filter(Boolean).slice(0, MAX_BATCH)
}

function createStore(file, { now = () => Date.now() } = {}) {
  const path = resolve(file)
  mkdirSync(dirname(path), { recursive: true })
  let state = { version: SCHEMA, rooms: {} }
  try {
    const parsed = parseJsonText(readFileSync(path, 'utf8'))
    if (parsed && typeof parsed.rooms === 'object') state = { version: SCHEMA, rooms: parsed.rooms }
  } catch { /* 新文件 */ }
  let stamp = ''
  try { stamp = `${statSync(path).mtimeMs}:${statSync(path).size}` } catch { /* 无文件 */ }
  let lastStamp = stamp

  function refresh() {
    let next = ''
    try { const stat = statSync(path); next = `${stat.mtimeMs}:${stat.size}` } catch { return }
    if (next === lastStamp) return
    try {
      const parsed = parseJsonText(readFileSync(path, 'utf8'))
      if (parsed && typeof parsed.rooms === 'object') state = { version: SCHEMA, rooms: parsed.rooms }
      lastStamp = next
    } catch { /* 保持内存状态 */ }
  }

  function write(next) {
    const tmp = `${path}.tmp-${process.pid}-${randomBytes(3).toString('hex')}`
    writeFileSync(tmp, `${JSON.stringify(next, null, 2)}\n`, { encoding: 'utf8', mode: 0o600 })
    renameWithRetry(tmp, path)
    state = next
    try { const stat = statSync(path); lastStamp = `${stat.mtimeMs}:${stat.size}` } catch { /* ignore */ }
  }

  return {
    path,
    get(sessionId) {
      refresh()
      return state.rooms[String(sessionId ?? '')] ?? { watermark: 0, lastRunAt: 0, lastAdded: 0 }
    },
    set(sessionId, patch) {
      refresh()
      const id = String(sessionId ?? '')
      const rooms = { ...state.rooms, [id]: { ...(state.rooms[id] ?? {}), ...patch, updatedAt: now() } }
      write({ version: SCHEMA, rooms })
      return rooms[id]
    },
    remove(sessionId) {
      refresh()
      const id = String(sessionId ?? '')
      if (!state.rooms[id]) return false
      const rooms = { ...state.rooms }
      delete rooms[id]
      write({ version: SCHEMA, rooms })
      return true
    },
  }
}

export function createRoomMemoryService({
  settings, store, contacts, getSessionQuery, audit, logger, now = () => Date.now(),
}) {
  const stateFile = createStore(`${dirname(store.path)}/room-memory.json`, { now })
  let llm = null
  let running = false
  let lastResult = null

  function setDeps(deps = {}) {
    llm = deps.llm ?? null
  }

  async function runOnce() {
    if (running) return { ok: false, reason: 'busy' }
    const config = settings.get().wechat?.groupMemory ?? {}
    const rooms = (contacts?.list?.() ?? []).filter((entry) => entry.kind === 'room' && entry.autoMemory === true)
    if (!rooms.length) return { ok: true, reason: 'no-room' }
    const query = typeof getSessionQuery === 'function' ? getSessionQuery() : null
    if (!llm || !query?.readSurface) return { ok: false, reason: 'not-ready' }
    const provider = String(settings.get().consolidate?.provider || '').trim()
    const model = String(settings.get().consolidate?.model || '').trim()
    if (!provider || !model) return { ok: false, reason: 'no-model' }

    running = true
    try {
      const minNew = Math.max(1, Number(config.minNewMessages) || 5)
      const idleMs = Math.max(1, Number(config.idleMinutes) || 30) * 60_000
      const intervalMs = Math.max(60_000, Number(config.intervalMs) || 600_000)
      const maxBatch = Math.max(1, Math.min(Number(config.maxPerBatch) || MAX_BATCH, MAX_BATCH))
      for (const room of rooms) {
        const previous = stateFile.get(room.sessionId)
        if (previous.lastRunAt && now() - previous.lastRunAt < intervalMs) continue
        let surface
        try { surface = await query.readSurface(room.sessionId) } catch { continue }
        const seq = Number(surface?.capturedThroughSeq) || 0
        if (seq <= (Number(previous.watermark) || 0)) continue
        const events = (surface.events ?? []).filter((event) => Number(event.seq) > (Number(previous.watermark) || 0))
        const userEvents = events.filter((event) =>
          event?.type === 'user/message' && event.data?.source?.kind === 'user')
        if (!userEvents.length) continue
        const lastTime = events.reduce((max, event) => Math.max(max, Number(event.time) || 0), 0)
        const idle = lastTime > 0 && now() - lastTime >= idleMs
        if (userEvents.length < minNew && !(idle && userEvents.length >= 1)) continue

        const transcript = renderTranscript(messagesFromSurface(surface))
        if (transcript.length < 80) {
          stateFile.set(room.sessionId, { watermark: seq })
          continue
        }
        const output = await streamText(llm, provider, model, `${buildRoomMemoryPrompt(maxBatch)}\n\n${transcript}`)
        const facts = parseRoomMemories(output)
        let added = 0
        for (const fact of facts.slice(0, maxBatch)) {
          if (looksLikeSecret(fact.text) || looksLikeSecret(fact.evidence.quote)) continue
          if (!transcript.replace(/\s+/g, ' ').includes(fact.evidence.quote.replace(/\s+/g, ' '))) continue
          const result = store.add({
            text: fact.text,
            summary: fact.summary,
            kind: fact.kind,
            scope: 'session',
            // 与 principalOf 保持同一口径：群主体是 room:<群 wxid>，不是会话 id。
            namespace: `room:${room.wxid || room.sessionId}`,
            sessionId: room.sessionId,
            tags: '群聊,自动保存',
            evidence: { quote: fact.evidence.quote, sessionId: room.sessionId },
            source: 'auto',
            originChannel: 'wechat',
            originSessionId: room.sessionId,
            maxTextChars: 2000,
          })
          if (!result.deduped) added += 1
        }
        stateFile.set(room.sessionId, { watermark: seq, lastRunAt: now(), lastAdded: added })
        audit?.append?.({
          action: 'memory.auto.room',
          target: room.sessionId,
          detail: { added, found: facts.length },
        })
        lastResult = { ok: true, sessionId: room.sessionId, added, found: facts.length }
        return lastResult
      }
      lastResult = { ok: true, reason: 'no-activity' }
      return lastResult
    } catch (error) {
      const result = { ok: false, reason: 'error', error: String(error?.message ?? error) }
      lastResult = result
      try { logger?.warn?.(`[dsh-memory] 群记忆自动保存失败：${result.error}`) } catch { /* ignore */ }
      return result
    } finally {
      running = false
    }
  }

  return { setDeps, runOnce, forget: (sessionId) => stateFile.remove(sessionId), status: () => ({ running, lastResult }) }
}

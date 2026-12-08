/**
 * 0.33 M-25：mood.appraise 的真实模型评价。
 *
 * 只给用户原话做一次小调用，输出情绪/精力的增量；置信度太低或模型不可用时
 * 返回 skipped，由调用方回退到关键词 signals。状态仍按 principal 隔离，
 * 只影响语气，不决定主动是否发送。
 */

import { streamText, DEFAULT_STREAM_TIMEOUT_MS } from './consolidate.js'
import { applyDelta, decayOf } from './mood.js'

const MAX_DELTA = 0.6

function clamp(value, min, max) {
  const number = Number(value)
  if (!Number.isFinite(number)) return 0
  return Math.max(min, Math.min(max, number))
}

function text(value, max = 200) {
  return String(value ?? '').replace(/\s+/g, ' ').trim().slice(0, max)
}

export function buildMoodAppraisePrompt({ message = '', current = null, label = '' } = {}) {
  const cur = current || {}
  return [
    `你在判断一段微信聊天里对方的话会让「${text(label, 40) || '助手'}」的情绪和精力怎么变化。`,
    '只输出 JSON，不要 Markdown 代码块：',
    '{"dv":0,"da":0,"dd":0,"de":0,"confidence":0.0,"reason":""}',
    '含义与范围：',
    '- dv：愉悦度变化，-0.6–0.6（负=难过/不爽，正=开心）',
    '- da：激活度变化，-0.6–0.6（正=兴奋/紧张，负=平静/放松）',
    '- dd：支配感变化，-0.6–0.6（正=更有底气，负=被压住）',
    '- de：精力变化，-0.6–0.6（正=更有劲，负=累/想休息）',
    '- confidence：0–1，只有你确实从原话读出情绪时才给高置信度',
    '- reason：一句话依据，不超过 40 字',
    '注意：普通陈述、事实问答、事务安排通常没有情绪变化，全部给 0；不要因为礼貌用语就加情绪。',
    '',
    `当前状态：愉悦 ${cur.v ?? 0}，激活 ${cur.a ?? 0.25}，支配 ${cur.d ?? 0}，精力 ${cur.e ?? 0.55}`,
    `对方原话：${text(message, 1000) || '（空）'}`,
  ].join('\n')
}

/** 解析模型输出；至少一个非零增量且置信度有效才算成功。 */
export function parseMoodAppraisal(output) {
  const raw = String(output ?? '').trim()
  if (!raw) return null
  const start = raw.indexOf('{')
  const end = raw.lastIndexOf('}')
  if (start < 0 || end <= start) return null
  try {
    const parsed = JSON.parse(raw.slice(start, end + 1))
    const appraisal = {
      dv: clamp(parsed.dv, -MAX_DELTA, MAX_DELTA),
      da: clamp(parsed.da, -MAX_DELTA, MAX_DELTA),
      dd: clamp(parsed.dd, -MAX_DELTA, MAX_DELTA),
      de: clamp(parsed.de, -MAX_DELTA, MAX_DELTA),
      confidence: clamp(parsed.confidence ?? 0, 0, 1),
      reason: text(parsed.reason, 80),
    }
    const moved = [appraisal.dv, appraisal.da, appraisal.dd, appraisal.de].some((value) => Math.abs(value) >= 0.01)
    return moved ? appraisal : null
  } catch {
    return null
  }
}

export function createMoodAppraiser({ settings, moodStore, recordUsage = null, logger = null, now = () => Date.now() } = {}) {
  let llm = null
  const lastCallAt = new Map()

  function setDeps(deps = {}) {
    llm = deps.llm ?? null
  }

  function config() {
    const mood = settings.get().mood ?? {}
    const appraise = mood.appraise ?? {}
    return {
      ...mood,
      appraise: {
        model: text(appraise.model, 80),
        minConfidence: clamp(appraise.minConfidence ?? 0.45, 0, 1),
        minIntervalSeconds: Math.max(0, Math.min(3600, Number(appraise.minIntervalSeconds) || 0)),
        maxChars: Math.max(40, Math.min(2000, Number(appraise.maxChars) || 800)),
      },
    }
  }

  function modelOf(cfg) {
    const consolidate = settings.get().consolidate ?? {}
    return {
      provider: text(consolidate.provider, 80),
      model: text(cfg.appraise.model || consolidate.model, 80),
    }
  }

  async function appraise({ principal = '', message = '' } = {}) {
    const id = text(principal, 160)
    const body = text(message, 2000)
    if (!id || !body) return { applied: 0, reason: 'empty' }
    const cfg = config()
    if (cfg.enabled !== true) return { applied: 0, reason: 'disabled' }
    if (cfg.perception !== 'appraise') return { applied: 0, reason: 'not-appraise' }
    const isContact = id.startsWith('contact:') || id.startsWith('room:')
    if (isContact && cfg.contacts?.enabled === false) return { applied: 0, reason: 'contacts-off' }
    if (!isContact && cfg.owner?.enabled === false) return { applied: 0, reason: 'owner-off' }
    const at = now()
    const last = Number(lastCallAt.get(id) || 0)
    if (cfg.appraise.minIntervalSeconds > 0 && at - last < cfg.appraise.minIntervalSeconds * 1000) {
      return { applied: 0, reason: 'rate-limit' }
    }
    lastCallAt.set(id, at)
    const { provider, model } = modelOf(cfg)
    if (!llm || !provider || !model) return { applied: 0, reason: 'no-model' }
    const current = decayOf(moodStore?.get?.(id) ?? {}, cfg, at)
    let output = ''
    try {
      output = await streamText(llm, provider, model, buildMoodAppraisePrompt({
        message: body.slice(0, cfg.appraise.maxChars),
        current,
        label: id === 'owner' ? '主人助手' : '这个子助手',
      }), {
        timeoutMs: DEFAULT_STREAM_TIMEOUT_MS,
        onUsage: (usage, meta) => recordUsage?.({
          principal: id,
          usage,
          provider: meta?.provider || provider,
          model: meta?.model || model,
          source: 'mood-appraise',
        }),
      })
    } catch (error) {
      try { logger?.warn?.(`[dsh-memory] mood appraise 失败：${error?.message ?? error}`) } catch { /* ignore */ }
      return { applied: 0, reason: 'error' }
    }
    const appraisal = parseMoodAppraisal(output)
    if (!appraisal) return { applied: 0, reason: 'empty' }
    if (appraisal.confidence < cfg.appraise.minConfidence) {
      return { applied: 0, reason: 'low-confidence', appraisal }
    }
    const scale = appraisal.confidence
    moodStore.update(id, (state) => applyDelta(state, {
      dv: appraisal.dv * scale,
      da: appraisal.da * scale,
      dd: appraisal.dd * scale,
      de: appraisal.de * scale,
    }, cfg, now(), `appraise:${appraisal.reason || ''}`))
    return { applied: 1, appraisal, reason: 'applied' }
  }

  return { setDeps, appraise, config }
}

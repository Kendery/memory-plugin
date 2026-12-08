/**
 * 0.33 M-25：从用户原话里抽取轻量情绪信号。
 *
 * 只做关键词/否定式匹配，不调用模型：
 *   - perception=manual：完全跳过；
 *   - perception=signals：按 0.6 强度施加；
 *   - perception=appraise：优先走 mood-appraise 的模型评价；失败/低置信度/限流时回退弱信号。
 *     这里的 1.0 强度只用于直接调用 applyMoodSignals 的兜底路径。
 *
 * 信号只影响语气，不决定主动是否发送；状态仍由 mood-store 按 principal 隔离。
 */

import { applyEventCapped, PERCEPTION_DEFAULTS } from './mood.js'

const RULES = [
  {
    kind: 'sad',
    patterns: [/难过/g, /伤心/g, /想哭/g, /哭了/g, /失落/g, /委屈/g, /郁闷/g, /难受/g, /不开心/g, /不高兴/g, /没意思/g],
  },
  {
    kind: 'nervous',
    patterns: [/紧张/g, /焦虑/g, /担心/g, /害怕/g, /心慌/g, /压力/g, /来不及/g, /睡不着/g],
  },
  {
    kind: 'excited',
    patterns: [/激动/g, /兴奋/g, /期待/g, /迫不及待/g, /太棒了/g, /冲了/g],
  },
  {
    kind: 'happy',
    patterns: [/开心/g, /高兴/g, /太好了/g, /哈哈/g, /嘿嘿/g, /笑死/g, /爽/g, /喜欢/g, /棒/g],
  },
  {
    kind: 'comfort',
    patterns: [/抱抱/g, /辛苦了/g, /安慰/g, /没事的/g, /别难过/g, /摸摸/g],
  },
  {
    kind: 'rest',
    patterns: [/累了/g, /好困/g, /困了/g, /想睡/g, /休息/g, /摆烂/g, /躺平/g],
  },
]

function countMatches(text, pattern) {
  const matches = text.match(pattern)
  return Array.isArray(matches) ? matches.length : 0
}

/**
 * @param {string} text 用户原话
 * @returns {Array<{kind:string,intensity:number,matched:string}>} 最多一条
 */
export function detectMoodSignals(text) {
  const value = String(text ?? '').trim()
  if (!value) return []
  const normalized = value.replace(/\s+/g, ' ')
  let best = null
  for (const rule of RULES) {
    let count = 0
    let matched = ''
    for (const pattern of rule.patterns) {
      const hits = countMatches(normalized, pattern)
      if (hits > 0) {
        count += hits
        if (!matched) matched = String(pattern).replace(/\/g$/, '').replace(/^\//, '').split('|')[0]
      }
    }
    if (!count) continue
    const intensity = Math.min(0.9, Math.max(0.2, 0.3 + count * 0.12))
    if (!best || count > best.count) best = { kind: rule.kind, count, matched, intensity }
  }
  if (!best) return []
  return [{ kind: best.kind, intensity: Math.round(best.intensity * 100) / 100, matched: best.matched }]
}

/**
 * 读取配置并把信号写进 mood-store；返回 {applied, signals, reason}。
 * 联系人/群用 mood.contacts 开关，owner 用 mood.owner 开关。
 *
 * 0.37 P2-8：perceptionCaps 现在真的生效——单条消息与滚动一小时都有预算上限；
 * 同一条消息（dedupeKey）重复投递不会再叠加一次情绪。
 */
export function applyMoodSignals({ moodStore, principal, text, config, dedupeKey = '', now = () => Date.now() } = {}) {
  const cfg = config ?? {}
  if (!moodStore || !principal) return { applied: 0, signals: [], reason: 'no-store' }
  if (cfg.enabled !== true) return { applied: 0, signals: [], reason: 'disabled' }
  if (cfg.perception === 'manual' || cfg.perception === undefined) return { applied: 0, signals: [], reason: 'manual' }
  const isContact = String(principal).startsWith('contact:') || String(principal).startsWith('room:')
  if (isContact && cfg.contacts?.enabled === false) return { applied: 0, signals: [], reason: 'contacts-off' }
  if (!isContact && cfg.owner?.enabled === false) return { applied: 0, signals: [], reason: 'owner-off' }
  const signals = detectMoodSignals(text)
  if (!signals.length) return { applied: 0, signals: [], reason: 'no-signal' }
  const scale = cfg.perception === 'appraise' ? 1 : 0.6
  const at = typeof now === 'function' ? now() : now
  const caps = {
    perMessage: Number.isFinite(Number(cfg.perceptionCaps?.perMessage))
      ? Number(cfg.perceptionCaps.perMessage)
      : PERCEPTION_DEFAULTS.perMessage,
    perHour: Number.isFinite(Number(cfg.perceptionCaps?.perHour))
      ? Number(cfg.perceptionCaps.perHour)
      : PERCEPTION_DEFAULTS.perHour,
  }
  const key = String(dedupeKey ?? '').slice(0, 120)
  const before = (() => { try { return moodStore.get?.(principal) ?? null } catch { return null } })()
  if (key && before?.lastSignalKey === key && at - Number(before.lastSignalAt || 0) < 10 * 60_000) {
    return { applied: 0, signals, reason: 'duplicate' }
  }
  moodStore.update(principal, (state) => {
    let next = state
    for (const signal of signals) {
      next = applyEventCapped(next, {
        kind: signal.kind,
        intensity: signal.intensity * scale,
        why: 'signals',
        ...(key ? { key } : {}),
      }, cfg, at, caps)
    }
    return next
  })
  return { applied: signals.length, signals, reason: 'applied' }
}

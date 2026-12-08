/**
 * 上下文占用提醒：只读宿主的 token meter，不改任何请求。
 *
 * 宿主在每次成功调用后记录提供方报告的提示词规模与模型上下文窗口，所以这里
 * 不需要自己估算 token；拿不到这两个数就静默返回空串，不影响对话。
 */

const DEFAULT_WARN_AT = 0.6
const DEFAULT_HANDOFF_AT = 0.7

function numberOr(value, fallback) {
  const number = Number(value)
  return Number.isFinite(number) ? number : fallback
}

function shortTokens(value) {
  const number = Number(value) || 0
  return number >= 1000 ? `${Math.round(number / 1000)}k` : String(number)
}

function percent(value) {
  return `${Math.round(value * 100)}%`
}

export function createContextPressure({ getMeter, getSessions, settings } = {}) {
  function contextSettings() {
    try {
      return settings?.get?.().context ?? {}
    } catch {
      return {}
    }
  }

  function meter() {
    try {
      return getMeter?.() ?? null
    } catch {
      return null
    }
  }

  function sessionOf(sessionId) {
    if (!sessionId) return null
    try {
      return getSessions?.()?.get?.(sessionId) ?? null
    } catch {
      return null
    }
  }

  /** 返回一份只读快照；没有数据时返回 null。 */
  function snapshot(sessionId) {
    const config = contextSettings()
    if (config.enabled === false) return null
    const session = sessionOf(typeof sessionId === 'string' ? sessionId : '')
    if (!session) return null
    const service = meter()
    if (!service || typeof service.contextPressure !== 'function') return null

    let pressure
    try {
      pressure = service.contextPressure(session)
    } catch {
      return null
    }
    const pressureTokens = Number(pressure?.pressureTokens)
    const contextWindow = Number(pressure?.contextWindow)
    if (!Number.isFinite(pressureTokens) || !Number.isFinite(contextWindow) || pressureTokens <= 0 || contextWindow <= 0) {
      return null
    }

    const warnAt = Math.min(0.95, Math.max(0.1, numberOr(config.warnAt, DEFAULT_WARN_AT)))
    const handoffAt = Math.min(1, Math.max(warnAt, numberOr(config.handoffAt, DEFAULT_HANDOFF_AT)))
    const ratio = pressureTokens / contextWindow
    const level = ratio >= handoffAt ? 2 : ratio >= warnAt ? 1 : 0
    return {
      sessionId: session.id ?? '',
      pressureTokens,
      contextWindow,
      ratio: Math.round(ratio * 1000) / 1000,
      warnAt,
      handoffAt,
      level,
    }
  }

  /** 注入用文本：低于提醒阈值时为空串。 */
  function reminder(sessionId, { contact = false } = {}) {
    // 联系人会话没有 memory_handoff，不要让模型看到无法执行的交接指令。
    if (contact) return ''
    const info = snapshot(sessionId)
    if (!info || info.level === 0) return ''
    const usage = `${percent(info.ratio)}（${shortTokens(info.pressureTokens)} / ${shortTokens(info.contextWindow)}）`
    if (info.level >= 2) {
      return `【上下文占用】已用 ${usage}，进入交接警戒区。请先调用 memory_handoff 写清结论/待办/下次从哪继续，再开新会话继续。`
    }
    return `【上下文占用】已用 ${usage}。建议现在调用 memory_handoff 交接；还可以继续，但越晚交接，整理成本越高。`
  }

  return { snapshot, reminder }
}

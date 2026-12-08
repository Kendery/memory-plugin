/**
 * 联系人 token 预算（M-40）。
 *
 * 额度配置存在联系人注册表里（插件与桥共用），**已用不落盘**：每次按账本
 * `wechat-usage.json` + 周期起点 + `resetAt` 实时计算。好处是：
 *   - 桥、插件、手动回填都记同一份账本，不存在两份计数对不上；
 *   - 周期滚动不需要定时任务，读的时候按 `periodStart` 换窗口；
 *   - owner 重置只写 `resetAt`，旧账本仍可查。
 *
 * 本模块只做纯计算：周期起点、用量汇总、状态判定、提醒去重。
 * 读写注册表在 contacts.js；桥侧有一份同口径的 Python 实现。
 */

export const BUDGET_PERIODS = Object.freeze(['daily', 'weekly', 'monthly', 'total'])
export const MAX_LIMIT_TOKENS = 1_000_000_000

export const BUDGET_DEFAULTS = Object.freeze({
  enabled: false,
  limitTokens: 200_000,
  period: 'monthly',
  resetAt: 0,
  // null = 按账本算；数字 = owner 手动指定的「已用」（绝对 tokens）。
  usedOverride: null,
  exhaustedAt: 0,
  reminderSentAt: 0,
  warnSentAt: 0,
  updatedAt: 0,
})

export const BUDGET_SETTING_DEFAULTS = Object.freeze({
  enabled: false,
  limitTokens: 200_000,
  period: 'monthly',
  warnEnabled: false,
  warnPercent: 80,
  reminderText: '这条聊天助手这个周期的额度用完了，先停一下；需要继续请让主人重置额度。',
  warnText: '这条聊天助手这个周期的额度快用完了（已用 {percent}%），用完会先停一下。',
})

function int(value, fallback, min = 0, max = Number.MAX_SAFE_INTEGER) {
  const number = Number(value)
  if (!Number.isFinite(number)) return fallback
  return Math.min(max, Math.max(min, Math.trunc(number)))
}

function bool(value, fallback) {
  return typeof value === 'boolean' ? value : fallback
}

function text(value, max = 200) {
  return typeof value === 'string' ? value.trim().slice(0, max) : ''
}

/** 注册表里单个联系人的 budget；坏字段回落默认，不因一个错值让整条联系人失效。 */
export function normalizeBudget(raw, defaults = BUDGET_DEFAULTS) {
  const base = { ...BUDGET_DEFAULTS, ...(defaults && typeof defaults === 'object' ? defaults : {}) }
  const value = raw && typeof raw === 'object' ? raw : {}
  const override = value.usedOverride === null || value.usedOverride === undefined
    ? null
    : int(value.usedOverride, 0, 0)
  return {
    enabled: bool(value.enabled, base.enabled),
    limitTokens: int(value.limitTokens, base.limitTokens, 0, MAX_LIMIT_TOKENS),
    period: BUDGET_PERIODS.includes(value.period) ? value.period : base.period,
    resetAt: int(value.resetAt, base.resetAt),
    usedOverride: override,
    exhaustedAt: int(value.exhaustedAt, base.exhaustedAt),
    reminderSentAt: int(value.reminderSentAt, base.reminderSentAt),
    warnSentAt: int(value.warnSentAt, base.warnSentAt),
    updatedAt: int(value.updatedAt, base.updatedAt),
  }
}

/** settings.wechat.budget：新联系人的默认额度与提醒文案。 */
export function normalizeBudgetSettings(raw, defaults = BUDGET_SETTING_DEFAULTS) {
  const base = { ...BUDGET_SETTING_DEFAULTS, ...(defaults && typeof defaults === 'object' ? defaults : {}) }
  const value = raw && typeof raw === 'object' ? raw : {}
  const enabled = bool(value.enabled, base.enabled)
  const limitTokens = int(value.limitTokens, base.limitTokens, 0, MAX_LIMIT_TOKENS)
  return {
    enabled,
    // 启用后额度必须是正数；否则新联系人会拿到一个「开着但永远不生效」的预算。
    limitTokens: enabled && limitTokens <= 0 ? (base.limitTokens > 0 ? base.limitTokens : 200_000) : limitTokens,
    period: BUDGET_PERIODS.includes(value.period) ? value.period : base.period,
    warnEnabled: bool(value.warnEnabled, base.warnEnabled),
    warnPercent: int(value.warnPercent, base.warnPercent, 1, 99),
    reminderText: text(value.reminderText, 200) || base.reminderText,
    warnText: text(value.warnText, 200) || base.warnText,
  }
}

/** 从完整 settings 取预算默认值；缺省/损坏都回落内置默认。 */
export function budgetSettingsFrom(settings) {
  return normalizeBudgetSettings(settings?.wechat?.budget)
}

/** 新联系人首次写入注册表时的 budget 种子（未启用就只写默认值）。 */
export function newBudgetFromSettings(settings) {
  const cfg = budgetSettingsFrom(settings)
  return {
    ...BUDGET_DEFAULTS,
    enabled: cfg.enabled === true,
    limitTokens: cfg.limitTokens,
    period: cfg.period,
    updatedAt: Date.now(),
  }
}

/**
 * 周期起点（本地时区）：日=今天 00:00；周=周一 00:00；月=1 号 00:00；total=0。
 * 用本地日期构造，避免夏令时/时区偏移把 00:00 算成前一天。
 */
export function budgetPeriodStart(period, at = Date.now()) {
  const date = new Date(Number(at) || 0)
  if (!Number.isFinite(date.getTime())) return 0
  const year = date.getFullYear()
  const month = date.getMonth()
  const day = date.getDate()
  if (period === 'total') return 0
  if (period === 'daily') return new Date(year, month, day).getTime()
  if (period === 'weekly') {
    const weekday = (new Date(year, month, day).getDay() + 6) % 7 // 周一=0
    return new Date(year, month, day - weekday).getTime()
  }
  return new Date(year, month, 1).getTime()
}

/**
 * 这个联系人/群在账本里的 principal 形式。
 *
 * 联系人：`contact:<wxid>`；群：桥记 `room:<sessionId>`，回填记 `room:<wxid>`，
 * 两种都算，避免换主键后历史用量对不上。
 */
export function budgetPrincipalsFor(entry, sessionId = '') {
  const out = []
  const wxid = text(entry?.wxid, 120)
  const sid = text(sessionId || entry?.sessionId, 200)
  const kind = entry?.kind === 'room' ? 'room' : 'contact'
  if (wxid) out.push(`${kind}:${wxid}`)
  if (kind === 'room' && sid) out.push(`room:${sid}`)
  if (!wxid && sid) out.push(`contact-session:${sid}`)
  return out
}

/** 账本里从 `since` 起的用量；没有 usage store 时按 0 处理。 */
export function budgetUsedFromLedger(usage, principals, since = 0) {
  if (!usage || typeof usage.sum !== 'function') return 0
  try {
    return Number(usage.sum({ principals, since }).totalTokens) || 0
  } catch {
    return 0
  }
}

/**
 * 判定当前状态。
 *
 * @param {object} options
 * @param {object} options.budget normalizeBudget 后的值
 * @param {number} options.used 已用 tokens
 * @param {number} [options.at]
 * @param {boolean} [options.warnEnabled]
 * @param {number} [options.warnPercent] 1–99
 * @returns {{state:'off'|'ok'|'warn'|'exhausted', enabled:boolean, limitTokens:number,
 *   used:number, remaining:number, ratio:number, percent:number, periodStart:number,
 *   since:number, needReminder:boolean, needWarn:boolean}}
 */
export function evaluateBudget({
  budget,
  used = 0,
  at = Date.now(),
  warnEnabled = false,
  warnPercent = 80,
} = {}) {
  const b = normalizeBudget(budget)
  const value = Math.max(0, Math.trunc(Number(used) || 0))
  const periodStart = budgetPeriodStart(b.period, at)
  const since = Math.max(periodStart, b.resetAt)
  const enabled = b.enabled === true && b.limitTokens > 0
  const limitTokens = b.limitTokens
  const remaining = enabled ? Math.max(0, limitTokens - value) : 0
  const ratio = enabled ? Math.min(1, value / limitTokens) : 0
  const percent = Math.round(ratio * 1000) / 10
  let state = 'off'
  if (enabled) {
    if (value >= limitTokens) state = 'exhausted'
    else if (warnEnabled && ratio >= Math.max(1, Math.min(99, Number(warnPercent) || 80)) / 100) state = 'warn'
    else state = 'ok'
  }
  return {
    state,
    enabled,
    limitTokens,
    used: value,
    remaining,
    ratio,
    percent,
    period: b.period,
    periodStart,
    since,
    // 一个周期只提醒一次；重置会清 reminderSentAt，周期滚动后 since 前移自动再提醒。
    needReminder: state === 'exhausted' && Number(b.reminderSentAt) < since,
    needWarn: state === 'warn' && Number(b.warnSentAt) < since,
  }
}

/**
 * 给 API/UI 的完整视图：额度 + 实时用量 + 状态 + 提醒去重信息。
 * @param {object} entry 联系人注册表条目
 * @param {{usage?: object, at?: number, settings?: object, sessionId?: string}} options
 */
export function budgetView(entry, { usage = null, at = Date.now(), settings = null, sessionId = '' } = {}) {
  const cfg = budgetSettingsFrom(settings)
  const budget = normalizeBudget(entry?.budget)
  const principals = budgetPrincipalsFor(entry, sessionId || entry?.sessionId)
  const periodStart = budgetPeriodStart(budget.period, at)
  const since = Math.max(periodStart, budget.resetAt)
  const fromOverride = budget.usedOverride !== null
  const used = fromOverride ? budget.usedOverride : budgetUsedFromLedger(usage, principals, since)
  const evaluated = evaluateBudget({
    budget,
    used,
    at,
    warnEnabled: cfg.warnEnabled,
    warnPercent: cfg.warnPercent,
  })
  return {
    ...evaluated,
    enabled: evaluated.enabled,
    limitTokens: budget.limitTokens,
    period: budget.period,
    resetAt: budget.resetAt,
    usedOverride: budget.usedOverride,
    usedSource: fromOverride ? 'manual' : 'ledger',
    exhaustedAt: budget.exhaustedAt,
    reminderSentAt: budget.reminderSentAt,
    warnSentAt: budget.warnSentAt,
    updatedAt: budget.updatedAt,
    warnEnabled: cfg.warnEnabled,
    warnPercent: cfg.warnPercent,
    principals,
    sessionId: text(sessionId || entry?.sessionId, 200),
    wxid: text(entry?.wxid, 120),
    name: text(entry?.name, 80),
    kind: entry?.kind === 'room' ? 'room' : 'contact',
  }
}

/** 一句话描述，给页面/日志用；不包含聊天内容。 */
export function describeBudget(view) {
  if (!view || view.enabled !== true) return '未设预算'
  const used = `${view.used}/${view.limitTokens}`
  const suffix = view.state === 'exhausted' ? '已用完' : view.state === 'warn' ? '接近上限' : '正常'
  return `${used}（${view.percent}%）· ${suffix}`
}

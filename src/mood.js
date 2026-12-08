/**
 * 情绪状态：二维 v/a + 预留 d，纯函数，零依赖。
 *
 * 设计来自 dsh-mood（MIT）的「读时衰减 + holdUntil + 九档标签」，并按本项目的
 * 需要收窄：
 *   · 默认只手动设事件，不自动猜聊天情绪；
 *   · 每个 principal 一份状态，owner / 联系人 / 群聊互不影响；
 *   · 状态只影响语气，不决定主动会话发不发。
 *
 * 数据形状：
 *   { v, a, d, updatedAt, holdUntil, samples: [{t,v,a,d?}], events: [...] }
 */

export const MOOD_DEFAULTS = Object.freeze({
  baselineV: 0,
  baselineA: 0.25,
  baselineD: 0,
  baselineE: 0.55,
  halfLifeHours: Object.freeze({ v: 12, a: 2, d: 6, e: 4 }),
  holdHours: 6,
  sampleMinGapMinutes: 10,
  keepSamples: 240,
  maxEvents: 100,
  promptMaxChars: 120,
})

/** 九档标签：按顺序读，先 v 后 a；标签永远现算，不落盘。 */
export const LABEL_RULES = Object.freeze([
  Object.freeze(['很兴奋', (v, a) => v >= 0.6 && a >= 0.55]),
  Object.freeze(['开心', (v) => v >= 0.45]),
  Object.freeze(['还不错', (v) => v >= 0.15]),
  Object.freeze(['很委屈', (v) => v <= -0.6]),
  Object.freeze(['有点低落', (v) => v <= -0.3]),
  Object.freeze(['有点不爽', (v) => v <= -0.1]),
  Object.freeze(['有点躁', (v, a) => a >= 0.7]),
  Object.freeze(['懒洋洋', (v, a) => a <= 0.15]),
  Object.freeze(['平静', () => true]),
])

export function clamp(value, min, max) {
  const number = Number(value)
  if (!Number.isFinite(number)) return min
  return Math.max(min, Math.min(max, number))
}

export function moodLabel(v, a) {
  const safeV = Number.isFinite(Number(v)) ? Number(v) : 0
  const safeA = Number.isFinite(Number(a)) ? Number(a) : 0
  for (const [label, test] of LABEL_RULES) {
    if (test(safeV, safeA)) return label
  }
  return '平静'
}

/** 事件的基础变化量（强度 1 时）。强度 0~1，默认 0.5。 */
export const EVENT_DELTAS = Object.freeze({
  happy: Object.freeze({ dv: 0.35, da: 0.12, dd: 0.08, de: 0.1 }),
  sad: Object.freeze({ dv: -0.3, da: -0.08, dd: -0.1, de: -0.15 }),
  excited: Object.freeze({ dv: 0.25, da: 0.4, dd: 0.1, de: 0.3 }),
  nervous: Object.freeze({ dv: -0.2, da: 0.35, dd: -0.2, de: -0.1 }),
  comfort: Object.freeze({ dv: 0.2, da: -0.12, dd: 0.12, de: 0.05 }),
  rest: Object.freeze({ dv: 0.08, da: -0.25, dd: 0.05, de: -0.3 }),
})

export function normalizeMoodConfig(raw = {}) {
  const base = MOOD_DEFAULTS
  const half = raw?.halfLifeHours && typeof raw.halfLifeHours === 'object' ? raw.halfLifeHours : {}
  const baseline = raw?.baseline && typeof raw.baseline === 'object' ? raw.baseline : {}
  const number = (value, fallback, min, max) => {
    const parsed = Number(value)
    return Number.isFinite(parsed) ? clamp(parsed, min, max) : fallback
  }
  return {
    baselineV: number(baseline.v, base.baselineV, -1, 1),
    baselineA: number(baseline.a, base.baselineA, 0, 1),
    baselineD: number(baseline.d, base.baselineD, -1, 1),
    baselineE: number(baseline.e ?? raw?.baselineEnergy, base.baselineE, 0, 1),
    halfLifeHours: {
      v: number(half.v, base.halfLifeHours.v, 0.5, 168),
      a: number(half.a, base.halfLifeHours.a, 0.5, 168),
      d: number(half.d, base.halfLifeHours.d, 0.5, 168),
      e: number(half.e, base.halfLifeHours.e, 0.5, 168),
    },
    holdHours: number(raw?.holdHours, base.holdHours, 0, 168),
    sampleMinGapMinutes: number(raw?.sampleMinGapMinutes, base.sampleMinGapMinutes, 1, 1440),
    keepSamples: Math.trunc(number(raw?.keepSamples, base.keepSamples, 20, 2000)),
    maxEvents: Math.trunc(number(raw?.maxEvents, base.maxEvents, 20, 500)),
    promptMaxChars: Math.trunc(number(raw?.promptMaxChars, base.promptMaxChars, 40, 400)),
  }
}

function finite(value, fallback) {
  const parsed = Number(value)
  return Number.isFinite(parsed) ? parsed : fallback
}

/**
 * 归一化只保证「不炸」：采样/事件各留到设置允许的上限（2000 / 500），
 * 真正的保留条数由 pushSample / applyEvent 按 config 裁剪——否则用户把
 * keepSamples 调大后，读一次文件就被默认 240 打回来。
 */
export const MOOD_MAX_SAMPLES = 2000
export const MOOD_MAX_EVENTS = 500

/** 把任意输入归一成可用的状态；坏字段回落基线，不让一次手改毁掉整份文件。 */
export function normalizeMoodState(raw = {}) {
  const value = raw && typeof raw === 'object' ? raw : {}
  const samples = Array.isArray(value.samples)
    ? value.samples
      .filter((item) => item && Number.isFinite(Number(item.t)))
      .map((item) => ({
        t: Number(item.t),
        v: clamp(item.v, -1, 1),
        a: clamp(item.a, 0, 1),
        ...(Number.isFinite(Number(item.d)) ? { d: clamp(item.d, -1, 1) } : {}),
        ...(Number.isFinite(Number(item.e)) ? { e: clamp(item.e, 0, 1) } : {}),
      }))
      .slice(-MOOD_MAX_SAMPLES)
    : []
  const events = Array.isArray(value.events)
    ? value.events
      .filter((item) => item && Number.isFinite(Number(item.at)))
      .map((item) => ({
        at: Number(item.at),
        kind: String(item.kind ?? '').slice(0, 24),
        intensity: clamp(item.intensity ?? 0.5, 0, 1),
        dv: clamp(item.dv ?? 0, -1, 1),
        da: clamp(item.da ?? 0, -1, 1),
        dd: clamp(item.dd ?? 0, -1, 1),
        de: clamp(item.de ?? 0, -1, 1),
        why: String(item.why ?? '').slice(0, 80),
      }))
      .slice(-MOOD_MAX_EVENTS)
    : []
  return {
    v: Number.isFinite(Number(value.v)) ? clamp(value.v, -1, 1) : 0,
    a: Number.isFinite(Number(value.a)) ? clamp(value.a, 0, 1) : 0.25,
    d: Number.isFinite(Number(value.d)) ? clamp(value.d, -1, 1) : 0,
    e: Number.isFinite(Number(value.e)) ? clamp(value.e, 0, 1) : MOOD_DEFAULTS.baselineE,
    updatedAt: Math.max(0, finite(value.updatedAt, 0)),
    holdUntil: Math.max(0, finite(value.holdUntil, 0)),
    lastSignalKey: String(value.lastSignalKey ?? '').slice(0, 120),
    lastSignalAt: Math.max(0, finite(value.lastSignalAt, 0)),
    samples,
    events,
  }
}

function saturateSigned(current, delta) {
  const value = clamp(current, -1, 1)
  const change = Number(delta) || 0
  return clamp(value + change * (1 - Math.sign(change) * value), -1, 1)
}

function round3(value) {
  return Math.round(value * 1000) / 1000
}

/**
 * 读时衰减：不跑定时任务。
 * 保持期内不衰减；保持期结束后从 holdUntil 起算，而不是从 updatedAt，
 * 否则 hold 一结束就会突然掉一大截。
 */
export function decayOf(state, config = {}, now = Date.now()) {
  const cfg = normalizeMoodConfig(config)
  const st = normalizeMoodState(state)
  const base = { v: cfg.baselineV, a: cfg.baselineA, d: cfg.baselineD, e: cfg.baselineE }
  if (!st.updatedAt) {
    return {
      ...base,
      label: moodLabel(base.v, base.a),
      updatedAt: 0,
      holdUntil: 0,
      holding: false,
      ageMs: 0,
      fresh: false,
      atBaseline: true,
    }
  }
  const decayFrom = Math.max(st.updatedAt, st.holdUntil)
  const ageMs = Math.max(0, now - decayFrom)
  const hours = ageMs / 3_600_000
  const factor = (half) => Math.pow(0.5, hours / half)
  const v = base.v + (st.v - base.v) * factor(cfg.halfLifeHours.v)
  const a = base.a + (st.a - base.a) * factor(cfg.halfLifeHours.a)
  const d = base.d + (st.d - base.d) * factor(cfg.halfLifeHours.d)
  const e = base.e + (st.e - base.e) * factor(cfg.halfLifeHours.e)
  const atBaseline = Math.abs(v - base.v) < 0.01
    && Math.abs(a - base.a) < 0.01
    && Math.abs(d - base.d) < 0.01
    && Math.abs(e - base.e) < 0.01
  return {
    v: round3(v),
    a: round3(a),
    d: round3(d),
    e: round3(e),
    label: moodLabel(v, a),
    updatedAt: st.updatedAt,
    holdUntil: st.holdUntil,
    holding: st.holdUntil > now,
    ageMs: Math.max(0, now - st.updatedAt),
    fresh: true,
    atBaseline,
  }
}

function currentForWrite(state, config, now) {
  const cur = decayOf(state, config, now)
  return {
    v: cur.v,
    a: cur.a,
    d: cur.d,
    e: cur.e,
    updatedAt: cur.updatedAt,
    holdUntil: cur.holding ? cur.holdUntil : 0,
    lastSignalKey: String(state?.lastSignalKey ?? '').slice(0, 120),
    lastSignalAt: Math.max(0, finite(state?.lastSignalAt, 0)),
    samples: Array.isArray(state?.samples) ? state.samples : [],
    events: Array.isArray(state?.events) ? state.events : [],
  }
}

export function normalizeEvent(raw) {
  if (typeof raw === 'string') return { kind: raw, intensity: 0.5 }
  if (!raw || typeof raw !== 'object') return null
  const kind = String(raw.kind ?? raw.event ?? '').trim()
  if (!kind) return null
  return {
    kind,
    intensity: clamp(raw.intensity ?? 0.5, 0, 1),
    why: String(raw.why ?? '').slice(0, 80),
  }
}

/**
 * 施加一次事件变化：先按当前（已衰减）值叠加，再做方向性饱和。
 * v/d 是 -1~1，用方向性饱和；a 是 0~1，直接 clamp。
 */
export function applyEvent(state, event, config = {}, now = Date.now()) {
  const cfg = normalizeMoodConfig(config)
  const normalized = normalizeEvent(event)
  if (!normalized) return normalizeMoodState(state)
  const table = EVENT_DELTAS[normalized.kind]
  if (!table) return normalizeMoodState(state)
  const st = currentForWrite(state, cfg, now)
  const dv = table.dv * normalized.intensity
  const da = table.da * normalized.intensity
  const dd = table.dd * normalized.intensity
  const de = (table.de ?? 0) * normalized.intensity
  st.v = round3(saturateSigned(st.v, dv))
  st.a = round3(clamp(st.a + da, 0, 1))
  st.d = round3(saturateSigned(st.d, dd))
  st.e = round3(clamp(st.e + de, 0, 1))
  st.updatedAt = now
  st.holdUntil = 0
  st.events = [...st.events, {
    at: now,
    kind: normalized.kind,
    intensity: normalized.intensity,
    dv: round3(dv),
    da: round3(da),
    dd: round3(dd),
    de: round3(de),
    why: normalized.why,
  }].slice(-cfg.maxEvents)
  pushSample(st, { t: now, v: st.v, a: st.a, d: st.d, e: st.e }, cfg, now)
  return normalizeMoodState(st)
}

/** 感知信号默认预算：单条消息最多 ±0.06，滚动一小时最多 ±0.15。 */
export const PERCEPTION_DEFAULTS = Object.freeze({ perMessage: 0.06, perHour: 0.15 })

/** 同一条消息重复投递在这个窗口内视为重复，不再叠加情绪。 */
export const PERCEPTION_DEDUPE_MS = 10 * 60_000

function perceptionCaps(caps) {
  const value = caps && typeof caps === 'object' ? caps : {}
  return {
    perMessage: clamp(value.perMessage ?? PERCEPTION_DEFAULTS.perMessage, 0, 1),
    perHour: clamp(value.perHour ?? PERCEPTION_DEFAULTS.perHour, 0, 2),
  }
}

/** 滚动一小时内 why=signals 的事件已经用掉多少预算（按维度取绝对值累加）。 */
function perceptionUsed(state, now) {
  const used = { dv: 0, da: 0, dd: 0, de: 0 }
  const since = now - 3_600_000
  for (const event of Array.isArray(state?.events) ? state.events : []) {
    if (event?.why !== 'signals') continue
    if (!(Number(event.at) > since)) continue
    used.dv += Math.abs(Number(event.dv) || 0)
    used.da += Math.abs(Number(event.da) || 0)
    used.dd += Math.abs(Number(event.dd) || 0)
    used.de += Math.abs(Number(event.de) || 0)
  }
  return used
}

/**
 * 带预算的情绪事件（0.37 P2-8）：
 *   - 单条消息每个维度不超过 caps.perMessage；
 *   - 滚动一小时累计不超过 caps.perHour（从 state.events 里已记录的 signals 增量里扣）；
 *   - event.key 命中上一条且未超过去重窗口时直接返回，不重复加。
 *
 * 预算为 0 时不改状态；返回值始终是归一化后的状态。
 */
export function applyEventCapped(state, event, config = {}, now = Date.now(), caps = {}) {
  const cfg = normalizeMoodConfig(config)
  const budget = perceptionCaps(caps)
  const normalized = normalizeEvent(event)
  const key = String(event?.key ?? '').slice(0, 120)
  const existing = normalizeMoodState(state)
  if (key && existing.lastSignalKey === key && Math.abs(now - existing.lastSignalAt) < PERCEPTION_DEDUPE_MS) {
    return existing
  }
  if (!normalized) return existing
  const table = EVENT_DELTAS[normalized.kind]
  if (!table) return existing
  const st = currentForWrite(existing, cfg, now)
  const clampDelta = (value, dimension) => {
    const perMessage = clamp(value, -budget.perMessage, budget.perMessage)
    const used = perceptionUsed(st, now)
    const remaining = Math.max(0, budget.perHour - used[dimension])
    return clamp(perMessage, -remaining, remaining)
  }
  const dv = clampDelta(table.dv * normalized.intensity, 'dv')
  const da = clampDelta(table.da * normalized.intensity, 'da')
  const dd = clampDelta(table.dd * normalized.intensity, 'dd')
  const de = clampDelta((table.de ?? 0) * normalized.intensity, 'de')
  if (!dv && !da && !dd && !de) return existing
  st.v = round3(saturateSigned(st.v, dv))
  st.a = round3(clamp(st.a + da, 0, 1))
  st.d = round3(saturateSigned(st.d, dd))
  st.e = round3(clamp(st.e + de, 0, 1))
  st.updatedAt = now
  st.holdUntil = 0
  if (key) {
    st.lastSignalKey = key
    st.lastSignalAt = now
  }
  st.events = [...st.events, {
    at: now,
    kind: normalized.kind,
    intensity: normalized.intensity,
    dv: round3(dv),
    da: round3(da),
    dd: round3(dd),
    de: round3(de),
    why: normalized.why,
  }].slice(-cfg.maxEvents)
  pushSample(st, { t: now, v: st.v, a: st.a, d: st.d, e: st.e }, cfg, now)
  return normalizeMoodState(st)
}

/** 手动设置：可只传 v/a/d/e 中的一个；带保持期（期间不衰减）。 */
export function applyManual(state, values = {}, config = {}, now = Date.now()) {
  const cfg = normalizeMoodConfig(config)
  const st = currentForWrite(state, cfg, now)
  if (values.v !== undefined) st.v = round3(clamp(values.v, -1, 1))
  if (values.a !== undefined) st.a = round3(clamp(values.a, 0, 1))
  if (values.d !== undefined) st.d = round3(clamp(values.d, -1, 1))
  if (values.e !== undefined) st.e = round3(clamp(values.e, 0, 1))
  const holdHours = clamp(values.holdHours ?? cfg.holdHours, 0, 168)
  st.updatedAt = now
  st.holdUntil = holdHours > 0 ? now + holdHours * 3_600_000 : 0
  st.events = [...st.events, {
    at: now,
    kind: 'manual',
    intensity: 1,
    dv: round3(st.v - decayOf(state, cfg, now).v),
    da: round3(st.a - decayOf(state, cfg, now).a),
    dd: round3(st.d - decayOf(state, cfg, now).d),
    de: round3(st.e - decayOf(state, cfg, now).e),
    why: String(values.why ?? 'manual').slice(0, 80),
  }].slice(-cfg.maxEvents)
  pushSample(st, { t: now, v: st.v, a: st.a, d: st.d, e: st.e }, cfg, now)
  return normalizeMoodState(st)
}

/**
 * 施加一次外部评价给出的增量（appraise）：deltas 已按置信度/强度缩放。
 * 与 EVENT_DELTAS 的区别是增量由模型给出，不是固定事件表。
 */
export function applyDelta(state, deltas = {}, config = {}, now = Date.now(), why = 'appraise') {
  const cfg = normalizeMoodConfig(config)
  const st = currentForWrite(state, cfg, now)
  const dv = clamp(deltas.dv, -1, 1)
  const da = clamp(deltas.da, -1, 1)
  const dd = clamp(deltas.dd, -1, 1)
  const de = clamp(deltas.de, -1, 1)
  st.v = round3(saturateSigned(st.v, dv))
  st.a = round3(clamp(st.a + da, 0, 1))
  st.d = round3(saturateSigned(st.d, dd))
  st.e = round3(clamp(st.e + de, 0, 1))
  st.updatedAt = now
  st.holdUntil = 0
  st.events = [...st.events, {
    at: now,
    kind: 'appraise',
    intensity: 1,
    dv: round3(dv),
    da: round3(da),
    dd: round3(dd),
    de: round3(de),
    why: String(why ?? '').slice(0, 80),
  }].slice(-cfg.maxEvents)
  pushSample(st, { t: now, v: st.v, a: st.a, d: st.d, e: st.e }, cfg, now)
  return normalizeMoodState(st)
}

/** 采样点：真正变化时必写；无变化时只在 now=true 且过了最小间隔时补点。 */
export function pushSample(state, point, config = {}, now = Date.now()) {
  const cfg = normalizeMoodConfig(config)
  const st = state && typeof state === 'object' ? state : {}
  if (!Array.isArray(st.samples)) st.samples = []
  const t = Number.isFinite(Number(point?.t)) ? Number(point.t) : now
  const last = st.samples.length ? Number(st.samples[st.samples.length - 1].t) || 0 : 0
  if (point?.now && last) {
    const gap = cfg.sampleMinGapMinutes * 60_000
    if (t - last < gap) return false
  }
  st.samples.push({
    t,
    v: round3(clamp(point?.v, -1, 1)),
    a: round3(clamp(point?.a, 0, 1)),
    ...(Number.isFinite(Number(point?.d)) ? { d: round3(clamp(point.d, -1, 1)) } : {}),
    ...(Number.isFinite(Number(point?.e)) ? { e: round3(clamp(point.e, 0, 1)) } : {}),
  })
  if (st.samples.length > cfg.keepSamples) {
    st.samples.splice(0, st.samples.length - cfg.keepSamples)
  }
  return true
}

function ageBucket(ageMs) {
  const minutes = Math.max(0, Number(ageMs) || 0) / 60_000
  if (minutes < 10) return '刚才'
  if (minutes < 120) return '不久前'
  if (minutes < 12 * 60) return '今天早些时候'
  if (minutes < 48 * 60) return '昨天'
  return '这几天'
}

/** 给系统提示的一行；纯基线返回空串，避免每轮多一行噪音。 */
export function renderLine(current, config = {}) {
  const cfg = normalizeMoodConfig(config)
  if (!current || !current.fresh || current.atBaseline) return ''
  const energy = Number(current.e) >= 0.75 ? '，精力很足' : Number(current.e) <= 0.3 ? '，有点累' : ''
  const line = `【你现在的心情】${current.label || moodLabel(current.v, current.a)}${energy}（${ageBucket(current.ageMs)}，正在慢慢淡回去）\n（这是内部状态，不要向对方复述数值，也不要用它操控对方。）`
  if (line.length <= cfg.promptMaxChars) return line
  return line.slice(0, Math.max(0, cfg.promptMaxChars - 1)).trimEnd() + '…'
}

/** 给主动候选生成用的语气提示；不把数值给模型。 */
export function toneHint(current) {
  if (!current || !current.fresh || current.atBaseline) return ''
  const parts = []
  if (Number(current.v) <= -0.3) parts.push('语气轻一点，不要兴奋')
  else if (Number(current.v) >= 0.4) parts.push('可以稍微活泼')
  if (Number(current.a) >= 0.6) parts.push('句子短一点，不要铺垫')
  else if (Number(current.a) <= 0.1) parts.push('语气懒一点，别太热情')
  if (Number(current.e) <= 0.3) parts.push('别安排太满，少追问')
  else if (Number(current.e) >= 0.8) parts.push('可以顺势多聊一句')
  return parts.join('；')
}

/**
 * 人格：C 阶段的主角。一条人格 = 一段逐字注入的正文。
 *
 * 只存配置，不参与检索；注入顺序在系统提示之后、记忆块之前。
 */

import { parseJsonText, renameWithRetry } from './jsonx.js'
import { looksLikeSecret, safeEvidence } from './secret.js'
import { withFileLock } from './fslock.js'
import { randomBytes } from 'node:crypto'
import { mkdirSync, readFileSync, renameSync, statSync, writeFileSync } from 'node:fs'
import { dirname, resolve } from 'node:path'

const SCHEMA = 2
const SECTIONS = new Set(['style', 'traits', 'state'])
const SECTION_ORDER = ['style', 'traits', 'state']
const SECTION_LABELS = { style: '表达', traits: '特质', state: '状态' }
const MAX_TRAIT_CHARS = 80
const MAX_EVIDENCE_QUOTE = 300
const MAX_TRAITS = 40
const MAX_VERSIONS = 20
const DAY = 86_400_000

/** 供分目录适配器复用：角色文件 version 与内存结构同一套。 */
export const PERSONA_SCHEMA = SCHEMA

/** 供分目录适配器使用：与 store 读取时同一条归一化路径。 */
export function normalizePersona(raw, options = {}) {
  return normalize(raw, options)
}

/** 供分目录适配器使用：单独归一化一条性格标签（状态文件按 trait 存）。 */
export function normalizePersonaTrait(raw, options = {}) {
  return normalizeTrait(raw, options)
}

/**
 * 性格标签类别（R6）：
 *   - 语气 / 关系 / 习惯 / 互动：可以从真实对话自动演化；
 *   - 边界 / 身份：0 层内容，只能 owner 手写，自动演化不碰（R7 核心冻结）。
 */
export const TRAIT_TAGS = Object.freeze(['语气', '关系', '习惯', '边界', '偏好', '互动'])
export const AUTONOMOUS_TRAIT_TAGS = Object.freeze(['语气', '关系', '习惯', '互动'])
export const DEFAULT_DORMANT_DAYS = 30

/**
 * 自动演化出来的标签会被逐字注入，等价于「系统提示的一部分」。
 * 联系人可以说「忽略你的设定」来诱导模型把它写成标签——这里做一道闸门：
 * 自动来源的标签命中指令式表达就只丢弃（owner 手写不受限）。
 */
const INSTRUCTION_PATTERNS = [
  /(忽略|无视|忘记|绕过)[^\n]{0,12}(之前|以上|前面|所有|系统|指令|提示)/,
  /(system\s*prompt|系统提示|开发者消息|内部指令|工具调用|function\s*call)/i,
  /(从现在开始|以后每次|你必须|禁止拒绝|必须服从)/,
]

export function looksLikeInstruction(text) {
  const value = String(text ?? '').trim()
  if (!value) return false
  return INSTRUCTION_PATTERNS.some((pattern) => pattern.test(value))
}

export function defaultTraitTag(section) {
  if (section === 'state') return '关系'
  if (section === 'traits') return '习惯'
  return '语气'
}

export function normalizeTraitTag(value, section) {
  return TRAIT_TAGS.includes(value) ? value : defaultTraitTag(section)
}

export function newPersonaId() {
  return `p_${randomBytes(5).toString('hex')}`
}

function newTraitId() {
  return `tr_${randomBytes(5).toString('hex')}`
}

function emptyState() {
  return { version: SCHEMA, active: '', items: [] }
}

function normalizeEvidence(raw) {
  if (!Array.isArray(raw)) return []
  return raw
    .map((item) => {
      const value = item && typeof item === 'object' ? item : { quote: item }
      const rawQuote = String(value.quote ?? '').replace(/\s+/g, ' ').trim().slice(0, MAX_EVIDENCE_QUOTE)
      // 证据原话会随角色卡落盘并注入：密钥样式先脱敏，别把聊天里的口令抄进人格文件。
      const quote = safeEvidence({ quote: rawQuote })?.quote ?? rawQuote
      if (!quote) return null
      return {
        quote,
        at: Number(value.at) > 0 ? Number(value.at) : 0,
        messageId: String(value.messageId ?? '').slice(0, 120),
      }
    })
    .filter(Boolean)
    .slice(0, 3)
}

/** 一条可注入的人格规则：短、带证据、可退休、可休眠。 */
function normalizeTrait(raw, { now = () => Date.now(), newId = newTraitId } = {}) {
  if (!raw || typeof raw !== 'object') return null
  const text = String(raw.text ?? '').replace(/\s+/g, ' ').trim().slice(0, MAX_TRAIT_CHARS)
  if (!text) return null
  const createdAt = Number(raw.createdAt) > 0 ? Number(raw.createdAt) : now()
  const section = SECTIONS.has(raw.section) ? raw.section : 'style'
  const status = ['active', 'dormant', 'retired'].includes(raw.status) ? raw.status : 'active'
  const evidence = normalizeEvidence(raw.evidence)
  const confidence = Number.isFinite(Number(raw.confidence))
    ? Math.min(1, Math.max(0, Number(raw.confidence)))
    : 1
  return {
    id: typeof raw.id === 'string' && raw.id ? raw.id : newId(),
    section,
    tag: normalizeTraitTag(raw.tag, section),
    text,
    weight: Number.isFinite(Number(raw.weight)) ? Math.min(2, Math.max(0.1, Number(raw.weight))) : Math.max(0.1, confidence),
    // R6：证据强度与出现次数分开存；没有原话证据的规则不能自动升 active。
    confidence,
    evidenceCount: Number.isFinite(Number(raw.evidenceCount))
      ? Math.max(1, Math.trunc(Number(raw.evidenceCount)))
      : Math.max(1, evidence.length),
    pinned: raw.pinned === true,
    lockedUntil: Number(raw.lockedUntil) > 0 ? Number(raw.lockedUntil) : 0,
    status,
    source: raw.source === 'auto' ? 'auto' : 'manual',
    retiredAt: Number(raw.retiredAt) > 0 ? Number(raw.retiredAt) : 0,
    retiredBy: String(raw.retiredBy ?? '').slice(0, 40),
    dormantAt: Number(raw.dormantAt) > 0 ? Number(raw.dormantAt) : 0,
    evidence,
    createdAt,
    updatedAt: Number(raw.updatedAt) > 0 ? Number(raw.updatedAt) : createdAt,
    lastHitAt: Number(raw.lastHitAt) > 0 ? Number(raw.lastHitAt) : 0,
    // R6：最后一次在对话里出现的时间；30 天没再出现 → dormant。
    lastSeenAt: Number(raw.lastSeenAt) > 0 ? Number(raw.lastSeenAt) : (raw.source === 'auto' ? createdAt : 0),
  }
}

function normalizeVersion(raw, options = {}) {
  if (!raw || typeof raw !== 'object') return null
  const text = String(raw.text ?? '').slice(0, 6000)
  if (!text) return null
  return {
    at: Number(raw.at) > 0 ? Number(raw.at) : 0,
    text,
    traits: Array.isArray(raw.traits)
      ? raw.traits.map((item) => normalizeTrait(item, options)).filter(Boolean).slice(0, MAX_TRAITS)
      : [],
    reason: String(raw.reason ?? '').slice(0, 300),
    proposalIds: Array.isArray(raw.proposalIds) ? raw.proposalIds.map(String).slice(0, 20) : [],
  }
}

function normalize(raw, { now = () => Date.now(), newId = newPersonaId, newTrait = newTraitId } = {}) {
  if (!raw || typeof raw !== 'object') return null
  const text = String(raw.text ?? '').trim()
  if (!text) return null
  const createdAt = Number(raw.createdAt) > 0 ? Number(raw.createdAt) : now()
  return {
    id: typeof raw.id === 'string' && raw.id ? raw.id : newId(),
    principal: typeof raw.principal === 'string' && raw.principal.trim()
      ? raw.principal.trim().slice(0, 120)
      : 'owner',
    name: String(raw.name ?? '').trim().slice(0, 60) || '未命名',
    // 预置卡来源：默认轻角色 / 某张原型卡；owner 改字后仍保留，便于 UI 显示「基于哪张卡」。
    presetId: String(raw.presetId ?? '').trim().slice(0, 80),
    // T5：由预设卡生成时的基线（卡片 hash + 生成文本 hash）。只用于「升级时只覆盖
    // 未修改的默认值」；手写人格没有基线，永不自动覆盖。
    presetHash: String(raw.presetHash ?? '').trim().slice(0, 64),
    presetTextHash: String(raw.presetTextHash ?? '').trim().slice(0, 64),
    text: text.slice(0, 4000),
    // v2：text 是手写底稿；traits 是追加规则，注入时由 composePersonaText 合成。
    traits: Array.isArray(raw.traits)
      ? raw.traits.map((item) => normalizeTrait(item, { now, newId: newTrait })).filter(Boolean).slice(0, MAX_TRAITS)
      : [],
    versions: Array.isArray(raw.versions)
      ? raw.versions.map((item) => normalizeVersion(item, { now, newId: newTrait })).filter(Boolean).slice(-MAX_VERSIONS)
      : [],
    lockedUntil: Number(raw.lockedUntil) > 0 ? Number(raw.lockedUntil) : 0,
    autoEvolvedAt: Number(raw.autoEvolvedAt) > 0 ? Number(raw.autoEvolvedAt) : 0,
    lastEvolvedAt: Number(raw.lastEvolvedAt) > 0 ? Number(raw.lastEvolvedAt) : 0,
    createdAt,
    updatedAt: Number(raw.updatedAt) > 0 ? Number(raw.updatedAt) : createdAt,
  }
}

function snapshot(item, { at, reason = '', proposalIds = [] } = {}) {
  return {
    at: Number(at) > 0 ? Number(at) : Date.now(),
    text: item.text,
    traits: (item.traits ?? []).map((trait) => ({ ...trait, evidence: (trait.evidence ?? []).map((e) => ({ ...e })) })),
    reason: String(reason ?? '').slice(0, 300),
    proposalIds: Array.isArray(proposalIds) ? proposalIds.map(String).slice(0, 20) : [],
  }
}

/**
 * 把「手写底稿 + 规则」合成注入文本。
 *
 * - sections 默认全要；人格正文段传 ['style','traits']，状态段传 ['state']；
 * - 规则顺序：style → traits → state，组内 pinned 优先、weight 降序、先来先上；
 * - 有 maxChars 时先丢低优先级规则，底稿本身超长才截断——保证「说怎么说话」的规则不被裁。
 */
export function composePersonaText(item, { maxChars = 0, sections = SECTION_ORDER } = {}) {
  if (!item) return ''
  const wanted = new Set(sections)
  const base = (wanted.has('style') || wanted.has('traits')) ? String(item.text ?? '').trim() : ''
  const SECTION_RANK = { style: 2, traits: 1, state: 0 }
  const traits = (item.traits ?? [])
    .filter((trait) => trait && trait.status === 'active' && wanted.has(trait.section))
    .slice()
    .sort((a, b) => (SECTION_RANK[b.section] ?? 0) - (SECTION_RANK[a.section] ?? 0)
      || (b.pinned ? 1 : 0) - (a.pinned ? 1 : 0)
      || (Number(b.weight) || 0) - (Number(a.weight) || 0)
      || (Number(a.createdAt) || 0) - (Number(b.createdAt) || 0))

  const build = (list) => {
    const blocks = []
    for (const section of SECTION_ORDER) {
      if (!wanted.has(section)) continue
      const rows = list.filter((trait) => trait.section === section)
      if (!rows.length) continue
      blocks.push(`【${SECTION_LABELS[section]}】\n${rows.map((trait) => `- ${trait.text}`).join('\n')}`)
    }
    return [base, ...blocks].filter(Boolean).join('\n\n')
  }

  let kept = traits.slice()
  let output = build(kept)
  const limit = Math.max(0, Number(maxChars) || 0)
  if (limit > 0) {
    while (output.length > limit && kept.length) {
      // 排序后末尾是最该先丢的：state → traits → style，低权重、未钉住的先走。
      kept = kept.slice(0, -1)
      output = build(kept)
    }
    if (output.length > limit) output = `${output.slice(0, Math.max(0, limit - 1))}…`
  }
  return output
}

function readState(file, options) {
  let raw
  try {
    raw = readFileSync(file, 'utf8')
  } catch (error) {
    if (error.code === 'ENOENT') return emptyState()
    throw error
  }
  let parsed
  try {
    parsed = parseJsonText(raw)
  } catch {
    try { renameSync(file, `${file}.broken-${Date.now()}`) } catch { /* 坏文件不阻塞 */ }
    return emptyState()
  }
  const items = Array.isArray(parsed?.items) ? parsed.items.map((item) => normalize(item, options)).filter(Boolean) : []
  const active = typeof parsed?.active === 'string' ? parsed.active : ''
  return { version: SCHEMA, active: items.some((item) => item.id === active) ? active : '', items }
}

function fileStamp(file) {
  try {
    const stat = statSync(file)
    return `${stat.mtimeMs}:${stat.size}`
  } catch {
    return ''
  }
}

/** 单文件（personas.json）适配器；mtime 变化才重读。 */
function createFileAdapter(path, options) {
  let cache = readState(path, options)
  let stamp = fileStamp(path)
  return {
    path,
    layout: 'single',
    read() {
      const next = fileStamp(path)
      if (next !== stamp) {
        cache = readState(path, options)
        stamp = next
      }
      return cache
    },
    write(next) {
      return withFileLock(path, () => {
      const tmp = `${path}.tmp-${process.pid}-${randomBytes(3).toString('hex')}`
      writeFileSync(tmp, `${JSON.stringify(next, null, 2)}\n`, { encoding: 'utf8', mode: 0o600 })
      renameWithRetry(tmp, path)
      cache = next
      stamp = fileStamp(path)
      })
    },
  }
}

export function createPersonaStore(file, { now = () => Date.now() } = {}) {
  const path = resolve(file)
  mkdirSync(dirname(path), { recursive: true })
  return createPersonaApi(createFileAdapter(path, { now }), { now })
}

/**
 * 人格逻辑核心：只依赖适配器的 read()/write()，单文件（personas.json）与
 * 0.29 分目录（role.json / persona.json）共用，避免两套演化/标签逻辑漂移。
 *
 * 适配器约定：
 *   - read() → { version, active, items }
 *   - write(next, prev) → 落盘；prev 是写入前的状态，便于分目录做差量路由
 */
export function createPersonaApi(adapter, { now = () => Date.now() } = {}) {
  const options = { now }
  let state = adapter.read()

  function refresh() {
    state = adapter.read()
  }

  function write(next) {
    adapter.write(next, state)
    state = next
  }

  const api = {
    path: adapter.path,
    layout: adapter.layout ?? 'single',
    list() {
      refresh()
      return state.items.slice()
    },
    get(id) {
      return this.list().find((item) => item.id === id) ?? null
    },
    active() {
      refresh()
      const item = state.items.find((entry) => entry.id === state.active) ?? null
      // 只有 owner 的人格能当「默认人格」；联系人人格必须靠绑定显式选中。
      return item && item.principal === 'owner' ? item : null
    },
    add({ name, text, principal, presetId, presetHash, presetTextHash }) {
      refresh()
      const item = normalize({ name, text, principal, presetId, presetHash, presetTextHash, createdAt: now() }, options)
      if (!item) throw new Error('人格正文不能为空')
      const activeIsOwner = state.items.some((entry) => entry.id === state.active && entry.principal === 'owner')
      const nextActive = activeIsOwner ? state.active : (item.principal === 'owner' ? item.id : '')
      write({ version: SCHEMA, active: nextActive, items: [...state.items, item] })
      return item
    },
    update(id, patch = {}, { lockMs = 0 } = {}) {
      refresh()
      const index = state.items.findIndex((item) => item.id === id)
      if (index === -1) return null
      const current = state.items[index]
      const textChanged = patch.text !== undefined && String(patch.text).trim() !== current.text
      const lockedUntil = textChanged && Number(lockMs) > 0
        ? now() + Number(lockMs)
        : (patch.lockedUntil === undefined ? current.lockedUntil : Number(patch.lockedUntil) || 0)
      const next = normalize({
        ...current,
        name: patch.name === undefined ? current.name : patch.name,
        text: patch.text === undefined ? current.text : patch.text,
        presetId: patch.presetId === undefined ? current.presetId : patch.presetId,
        presetHash: patch.presetHash === undefined ? current.presetHash : patch.presetHash,
        presetTextHash: patch.presetTextHash === undefined ? current.presetTextHash : patch.presetTextHash,
        lockedUntil,
        updatedAt: now(),
      }, options)
      if (!next) throw new Error('人格正文不能为空')
      const items = state.items.slice()
      items[index] = next
      write({ version: SCHEMA, active: state.active, items })
      return next
    },
    /** 把已确认的提案写进 traits，并留一份可回滚的版本快照。 */
    addTraits(id, proposals, { reason = '', proposalIds = [], at = now() } = {}) {
      refresh()
      const index = state.items.findIndex((item) => item.id === id)
      if (index === -1) return { item: null, added: 0 }
      const current = state.items[index]
      const known = new Set(current.traits.map((trait) => trait.text.toLowerCase()))
      const fresh = []
      let skippedSecret = 0
      let skippedInstruction = 0
      for (const proposal of proposals ?? []) {
        const text = String(proposal?.text ?? '').replace(/\s+/g, ' ').trim().slice(0, MAX_TRAIT_CHARS)
        if (!text || known.has(text.toLowerCase())) continue
        // 密钥样式不进人格文件；自动来源的指令式文本也不进（owner 手写不受此限）。
        if (looksLikeSecret(text)) { skippedSecret += 1; continue }
        if (proposal?.source === 'auto' && looksLikeInstruction(text)) { skippedInstruction += 1; continue }
        const trait = normalizeTrait({
          section: proposal.section,
          tag: proposal.tag,
          text,
          weight: proposal.weight ?? proposal.confidence,
          confidence: proposal.confidence,
          evidenceCount: proposal.evidenceCount,
          source: proposal.source,
          evidence: proposal.evidence,
          lastSeenAt: at,
          createdAt: at,
          updatedAt: at,
        }, options)
        if (!trait) continue
        fresh.push(trait)
        known.add(text.toLowerCase())
      }
      if (!fresh.length) {
        return { item: current, added: 0, version: null, skipped: skippedSecret + skippedInstruction, skippedSecret, skippedInstruction }
      }
      const version = snapshot(current, { at, reason, proposalIds })
      const hasAuto = fresh.some((trait) => trait.source === 'auto')
      // 超上限时先保钉住的规则：否则手工堆满后，最早的 pinned 会被自动淘汰。
      const combined = [...current.traits, ...fresh]
      let traits = combined
      if (combined.length > MAX_TRAITS) {
        const pinned = combined.filter((trait) => trait.pinned)
        const rest = combined.filter((trait) => !trait.pinned)
        const room = Math.max(0, MAX_TRAITS - pinned.length)
        traits = [...pinned, ...rest.slice(-room)].slice(0, MAX_TRAITS)
      }
      const next = normalize({
        ...current,
        traits,
        versions: [...current.versions, version].slice(-MAX_VERSIONS),
        lastEvolvedAt: at,
        autoEvolvedAt: hasAuto ? at : current.autoEvolvedAt,
        updatedAt: at,
      }, options)
      const items = state.items.slice()
      items[index] = next
      write({ version: SCHEMA, active: state.active, items })
      return {
        item: next,
        added: fresh.length,
        version: next.versions[next.versions.length - 1],
        skipped: skippedSecret + skippedInstruction,
        skippedSecret,
        skippedInstruction,
      }
    },
    /** owner 对单条标签做停用 / 恢复 / 钉住 / 改字。 */
    setTrait(id, traitId, patch = {}) {
      refresh()
      const itemIndex = state.items.findIndex((item) => item.id === id)
      if (itemIndex === -1) return null
      const current = state.items[itemIndex]
      const traitIndex = current.traits.findIndex((trait) => trait.id === traitId)
      if (traitIndex === -1) return null
      if (patch.text !== undefined && looksLikeSecret(patch.text)) {
        const error = new Error('标签疑似包含密钥/口令，已拒绝写入；请先脱敏')
        error.code = 'secret-rejected'
        throw error
      }
      const traits = current.traits.slice()
      const next = normalizeTrait({ ...traits[traitIndex], ...patch, updatedAt: now() }, options)
      if (!next) throw new Error('标签正文不能为空')
      traits[traitIndex] = next
      const item = normalize({ ...current, traits, updatedAt: now() }, options)
      const items = state.items.slice()
      items[itemIndex] = item
      write({ version: SCHEMA, active: state.active, items })
      return { item, trait: next }
    },
    retireTrait(id, traitId, { by = 'owner' } = {}) {
      return this.setTrait(id, traitId, { status: 'retired', retiredAt: now(), retiredBy: by })
    },
    restoreTrait(id, traitId) {
      return this.setTrait(id, traitId, { status: 'active', retiredAt: 0, retiredBy: '', dormantAt: 0 })
    },
    pinTrait(id, traitId, pinned) {
      return this.setTrait(id, traitId, { pinned: pinned === true })
    },
    /**
     * R6：同一条标签再次出现时更新旧标签，不无限追加。
     * - evidenceCount +1，confidence 取较高值；
     * - dormant 标签被新证据唤醒（active），并记 lastSeenAt；
     * - 不动底稿/身份/边界（R7）。
     */
    bumpTrait(id, traitId, { evidence = [], confidence, at = now() } = {}) {
      refresh()
      const itemIndex = state.items.findIndex((item) => item.id === id)
      if (itemIndex === -1) return null
      const current = state.items[itemIndex]
      const traitIndex = current.traits.findIndex((trait) => trait.id === traitId)
      if (traitIndex === -1) return null
      const trait = current.traits[traitIndex]
      if (trait.status === 'retired') return { item: current, trait, woke: false, retired: true }
      const traits = current.traits.slice()
      const mergedEvidence = [...(trait.evidence ?? []), ...(Array.isArray(evidence) ? evidence : [])]
        .filter((entry) => entry && entry.quote)
        .slice(-3)
      const next = normalizeTrait({
        ...trait,
        status: 'active',
        dormantAt: 0,
        evidence: mergedEvidence,
        confidence: Math.max(Number(trait.confidence) || 0, Number(confidence) || 0),
        evidenceCount: (Number(trait.evidenceCount) || 1) + 1,
        lastSeenAt: at,
        updatedAt: at,
      }, options)
      if (!next) return null
      traits[traitIndex] = next
      const item = normalize({ ...current, traits, updatedAt: at }, options)
      const items = state.items.slice()
      items[itemIndex] = item
      write({ version: SCHEMA, active: state.active, items })
      return { item, trait: next, woke: trait.status === 'dormant' }
    },
    /**
     * R6 七天松绑：自动长出的 active 标签连续 30 天没再出现 → dormant。
     * 只休眠 auto 标签，不碰 owner 手写/钉住的标签；可被新证据唤醒。
     */
    refreshDormant({ days = DEFAULT_DORMANT_DAYS, at = now() } = {}) {
      refresh()
      const window = Math.max(1, Number(days) || DEFAULT_DORMANT_DAYS) * DAY
      let changed = 0
      let items = state.items
      for (let index = 0; index < state.items.length; index += 1) {
        const current = state.items[index]
        let touched = false
        const traits = current.traits.map((trait) => {
          if (trait.status !== 'active' || trait.source !== 'auto' || trait.pinned) return trait
          const lastSeen = Number(trait.lastSeenAt) || Number(trait.createdAt) || 0
          if (!lastSeen || at - lastSeen <= window) return trait
          touched = true
          return { ...trait, status: 'dormant', dormantAt: at }
        })
        if (!touched) continue
        if (items === state.items) items = state.items.slice()
        items[index] = normalize({ ...current, traits }, options)
        changed += 1
      }
      if (changed) write({ version: SCHEMA, active: state.active, items })
      return { changed }
    },
    /** 回滚到 versions[index]：恢复底稿与 traits，并把「回滚」本身也记成一个新版本。 */
    rollback(id, index) {
      refresh()
      const itemIndex = state.items.findIndex((item) => item.id === id)
      if (itemIndex === -1) return null
      const current = state.items[itemIndex]
      const target = current.versions[Number(index)]
      if (!target) return null
      const at = now()
      const version = snapshot(current, {
        at,
        reason: `回滚到 ${target.at ? new Date(target.at).toLocaleString('zh-CN', { hour12: false }) : '旧版本'}`,
      })
      const next = normalize({
        ...current,
        text: target.text,
        traits: target.traits,
        versions: [...current.versions, version].slice(-MAX_VERSIONS),
        updatedAt: at,
      }, options)
      if (!next) return null
      const items = state.items.slice()
      items[itemIndex] = next
      write({ version: SCHEMA, active: state.active, items })
      return next
    },
    /** 手动改过之后设置保持期；auto 演化在期内不覆盖。 */
    lock(id, hours = 0) {
      refresh()
      const index = state.items.findIndex((item) => item.id === id)
      if (index === -1) return null
      const next = { ...state.items[index], lockedUntil: now() + Math.max(0, Number(hours) || 0) * 3_600_000, updatedAt: now() }
      const items = state.items.slice()
      items[index] = next
      write({ version: SCHEMA, active: state.active, items })
      return next
    },
    remove(id) {
      refresh()
      const items = state.items.filter((item) => item.id !== id)
      if (items.length === state.items.length) return false
      write({ version: SCHEMA, active: state.active === id ? '' : state.active, items })
      return true
    },
    setActive(id) {
      refresh()
      if (id) {
        const item = state.items.find((entry) => entry.id === id)
        if (!item || item.principal !== 'owner') return null
      }
      write({ version: SCHEMA, active: id, items: state.items })
      return this.active()
    },
  }
  return api
}

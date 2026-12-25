/**
 * 事实新鲜度 / 冲突「只读侦察」。
 *
 * 定位：不是裁决器，也不是自动取代器。它把「可能已经过时/口径不同」的候选找出来，
 * 附上证据与原因，交给 owner 用 memory_resolve / memory_feedback / memory_resolve
 * 页面或工具做人工决定。不会修改任何记忆。
 *
 * 三条原则：
 *   1. 先后顺序优先看 evidence.at（用户说出这句话的时间），没有才退回记录时间；
 *      自动巩固的 created_at 是「什么时候被提炼」，不等于「什么时候为真」。
 *   2. 主题相似用 IDF 加权的摘要词元重合，去掉「方案/项目/用户/决定」这类高频泛词，
 *      避免只因共享一个「方案」就误判同主题。
 *   3. 更新措辞（统一/改为/不再/取消/…）只在「新条独有、旧条没有」时作为候选信号，
 *      而且始终只作为待人工复核的候选，不直接写库。
 */

import { tokenize } from './score.js'

/** 摘要里只表示说话方式、不表示主题的高频词元。 */
const GENERIC_SUMMARY_TOKENS = new Set([
  '方案', '项目', '用户', '决定', '采用', '问题', '方式', '方法', '现在', '以后',
  '需要', '可以', '已经', '一个', '这个', '那个', '我们', '你们', '他们', '进行',
  '使用', '通过', '如果', '因为', '所以', '但是', '还是', '没有', '不是', '就是',
  '目前', '当前', '建议', '确认', '要求', '希望', '应该', '继续', '仍然',
])
// 先在摘要字符串里把泛词替换成空格再切词元：否则「项目/决定」「方案/采用」会
// 产生「目决/定采/用方」这类跨词碎片，让任意两条含「项目…方案」的记忆都假相似。
const GENERIC_SUMMARY_RE = new RegExp(
  [...GENERIC_SUMMARY_TOKENS].sort((a, b) => b.length - a.length).join('|'),
  'g',
)

const CHANGE_CUES = /统一|改为|改成|换成|改用|不再|取消|停止|下线|移除|废弃|替代|最终|定死|只保留|仅保留|仅开放|只开放|换型|更换|重新设计|重新做/g
const CONTINUITY_CUES = /仍|仍然|继续|保持|沿用|不变|未变/g
const VERSION_RE = /\bv?\d+(?:\.\d+){1,}(?:-[a-z0-9.]+)*/gi
const DATE_RE = /\d{4}[-/]\d{1,2}[-/]\d{1,2}/g
const NEGATION_WORDS = ['不', '没', '没有', '未', '无', '禁止', '不要', '不能', '并非']

/** 用户说出该事实的时间（evidence.at，毫秒）；缺失时退回 createdAt / updatedAt。 */
export function evidenceTimeOf(item) {
  const at = Number(item?.evidence?.at)
  if (Number.isFinite(at) && at > 0) return at
  return recordTimeOf(item)
}

export function recordTimeOf(item) {
  return Number(item?.updatedAt) || Number(item?.createdAt) || 0
}

function tagsOf(item) {
  return Array.isArray(item?.tags) ? item.tags.map((t) => String(t).toLowerCase()) : []
}

export function isFreshnessPoolItem(item) {
  if (!item?.id) return false
  if (item.invalidAt !== null && item.invalidAt !== undefined) return false
  if (item.source === 'diary') return false
  const tags = tagsOf(item)
  if (tags.includes('snapshot') || tags.includes('快照')) return false
  if (tags.includes('handoff') || tags.includes('交接')) return false
  if (tags.includes('handoff-archived')) return false
  return item.kind === 'semantic' || item.kind === 'procedural'
}

/** 摘要主题词元：去掉高频泛词与单字噪声。 */
export function topicTokensOf(item) {
  const cleaned = String(item?.summary ?? '').replace(GENERIC_SUMMARY_RE, ' ')
  return new Set(tokenize(cleaned))
}

/** 在当前池上建 IDF；只在同一次扫描里使用。 */
export function buildTopicIdf(items) {
  const df = new Map()
  let docs = 0
  for (const item of items) {
    if (!isFreshnessPoolItem(item)) continue
    docs += 1
    for (const token of topicTokensOf(item)) df.set(token, (df.get(token) || 0) + 1)
  }
  const idf = new Map()
  for (const token of df.keys()) {
    idf.set(token, Math.log((docs + 1) / (df.get(token) + 1)) + 0.1)
  }
  return { idf, docs }
}

/**
 * IDF 加权的主题重合度：共享词元的权重 / 两侧较小总权重。
 * 取值范围 0~1；只看摘要（高信噪比），不受正文长度影响。
 */
export function weightedSummaryOverlap(a, b, idf) {
  const left = topicTokensOf(a)
  const right = topicTokensOf(b)
  if (!left.size || !right.size) return 0
  const weight = (token) => idf.get(token) ?? 1
  let totalLeft = 0
  let totalRight = 0
  let shared = 0
  for (const token of left) totalLeft += weight(token)
  for (const token of right) totalRight += weight(token)
  for (const token of left) if (right.has(token)) shared += weight(token)
  const min = Math.min(totalLeft, totalRight)
  return min > 0 ? Math.min(1, shared / min) : 0
}

/** 更新/延续措辞。只用于生成「请复核」候选，不据此选边。 */
export function cueTermsOf(item) {
  const source = `${item?.summary ?? ''} ${item?.text ?? ''}`
  return {
    change: new Set(source.match(CHANGE_CUES) || []),
    continuity: new Set(source.match(CONTINUITY_CUES) || []),
  }
}

function keyFactsOf(item) {
  const summary = String(item?.summary ?? '')
  const body = String(item?.text ?? '').slice(0, 300)
  const source = `${summary} ${body}`
  const versions = new Set([...source.matchAll(VERSION_RE)].map((m) => m[0].toLowerCase()))
  const dates = new Set([...source.matchAll(DATE_RE)].map((m) => m[0]))
  const rest = summary.replace(VERSION_RE, ' ').replace(DATE_RE, ' ')
  const numbers = new Set([...rest.matchAll(/\d{2,}/g)].map((m) => m[0]))
  const negative = NEGATION_WORDS.some((word) => source.includes(word))
  return { versions, dates, numbers, negative }
}

function sameSet(a, b) {
  return a.size === b.size && [...a].every((x) => b.has(x))
}

/**
 * 关键事实是否不同。与 grade.js 的同名规则保持同一口径；仅作复核提示，可能误报
 * （例如一个说 36V、一个补了 48.4V 并不一定冲突）。
 */
export function volatileFactsDiffer(a, b) {
  const left = keyFactsOf(a)
  const right = keyFactsOf(b)
  const differences = []
  if (left.versions.size && right.versions.size && !sameSet(left.versions, right.versions)) differences.push('版本')
  if (left.dates.size && right.dates.size && !sameSet(left.dates, right.dates)) differences.push('日期')
  if (left.numbers.size && right.numbers.size && !sameSet(left.numbers, right.numbers)) differences.push('数字')
  if (left.negative !== right.negative) differences.push('否定口径')
  return differences
}

function normalizeKey(value) {
  return String(value ?? '').trim().toLowerCase()
}

/**
 * 扫描活跃知识库，返回只读候选报告。
 *
 * @param {object[]} items 全部记忆（会自行过滤到活跃 non-handoff/non-diary 知识）
 * @param {object} [options]
 * @param {number} [options.minTopicScore=0.35] 主题重合度下限
 * @param {number} [options.maxCandidates=120] 每类最多返回多少条
 * @param {number} [options.maxSameKeyGroups=60]
 */
export function scanFreshness(items, {
  minTopicScore = 0.35,
  maxCandidates = 120,
  maxSameKeyGroups = 60,
} = {}) {
  const pool = (Array.isArray(items) ? items : []).filter(isFreshnessPoolItem)
  const { idf } = buildTopicIdf(pool)
  const updates = []
  const flags = []

  for (let i = 0; i < pool.length; i += 1) {
    for (let j = i + 1; j < pool.length; j += 1) {
      const a = pool[i]
      const b = pool[j]
      if (a.kind !== b.kind) continue
      const keyA = normalizeKey(a.factKey)
      const keyB = normalizeKey(b.factKey)
      if (keyA && keyB && keyA === keyB) continue // 同键关系单独报告
      const tA = evidenceTimeOf(a)
      const tB = evidenceTimeOf(b)
      if (!tA || !tB || tA === tB) continue
      const older = tA < tB ? a : b
      const newer = tA < tB ? b : a
      const overlap = weightedSummaryOverlap(older, newer, idf)
      if (overlap < minTopicScore) continue
      const oldCues = cueTermsOf(older)
      const newCues = cueTermsOf(newer)
      const newOnly = [...newCues.change].filter((cue) => !oldCues.change.has(cue))
      if (newOnly.length) {
        const reasons = [`新条出现旧条没有的更新措辞「${newOnly.join('/')}」`]
        const continuity = [...oldCues.continuity]
        if (continuity.length) reasons.push(`旧条使用延续性口径「${continuity.slice(0, 2).join('/')}」`)
        if (newCues.change.size > 0 && oldCues.change.size > 0) reasons.push('两条都含更新措辞，方向需人工判断')
        updates.push({
          kind: 'update',
          olderId: older.id,
          newerId: newer.id,
          olderSummary: String(older.summary ?? ''),
          newerSummary: String(newer.summary ?? ''),
          olderTime: tA < tB ? tA : tB,
          newerTime: tA < tB ? tB : tA,
          overlap: Math.round(overlap * 1000) / 1000,
          newCues: newOnly,
          reasons,
        })
      }
      const differences = volatileFactsDiffer(older, newer)
      if (differences.length) {
        flags.push({
          kind: 'facts-differ',
          olderId: older.id,
          newerId: newer.id,
          olderSummary: String(older.summary ?? ''),
          newerSummary: String(newer.summary ?? ''),
          overlap: Math.round(overlap * 1000) / 1000,
          differences,
          reasons: [`关键事实（${differences.join('/')}）不同，可能只是补充，也可能口径已变`],
        })
      }
    }
  }

  updates.sort((a, b) => b.overlap - a.overlap || b.newerTime - a.newerTime)
  flags.sort((a, b) => b.overlap - a.overlap)

  // 同 factKey 分组：重合度高是“细化/重复”，低到不足以相关时提示“同键不同主题”。
  const byKey = new Map()
  for (const item of pool) {
    const key = normalizeKey(item.factKey)
    if (!key) continue
    const group = byKey.get(key) ?? []
    group.push(item)
    byKey.set(key, group)
  }
  const sameKeyGroups = []
  for (const [key, group] of byKey.entries()) {
    if (group.length < 2) continue
    let minOverlap = 1
    let maxOverlap = 0
    for (let i = 0; i < group.length; i += 1) {
      for (let j = i + 1; j < group.length; j += 1) {
        const score = weightedSummaryOverlap(group[i], group[j], idf)
        minOverlap = Math.min(minOverlap, score)
        maxOverlap = Math.max(maxOverlap, score)
      }
    }
    sameKeyGroups.push({
      key,
      // 同键本来就是「同一件事」的声明；只有主题几乎完全不相干（重叠 <0.15）才怀疑撞键。
      classification: maxOverlap >= 0.15 ? 'same-key-related' : 'same-key-collision',
      minOverlap: Math.round(minOverlap * 1000) / 1000,
      maxOverlap: Math.round(maxOverlap * 1000) / 1000,
      items: group.map((item) => ({
        id: item.id,
        summary: String(item.summary ?? ''),
        kind: item.kind,
        evidenceTime: evidenceTimeOf(item),
      })),
    })
  }
  sameKeyGroups.sort((a, b) => b.maxOverlap - a.maxOverlap)

  return {
    scannedAt: Date.now(),
    poolSize: pool.length,
    minTopicScore,
    counts: {
      updateCandidates: updates.length,
      factsDifferCandidates: flags.length,
      sameKeyGroups: sameKeyGroups.length,
      sameKeyCollisions: sameKeyGroups.filter((g) => g.classification === 'same-key-collision').length,
    },
    updateCandidates: updates.slice(0, maxCandidates),
    factsDifferCandidates: flags.slice(0, maxCandidates),
    sameKeyGroups: sameKeyGroups.slice(0, maxSameKeyGroups),
  }
}

function fmtTime(ms) {
  if (!ms) return '-'
  const d = new Date(ms)
  const p = (n) => String(n).padStart(2, '0')
  return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())} ${p(d.getHours())}:${p(d.getMinutes())}`
}

/** 人类可读文本（tools/mem-freshness.mjs 共用）。 */
export function formatFreshnessReport(report) {
  const lines = []
  lines.push('== 事实新鲜度 / 冲突候选（只读，不自动修改任何记忆） ==')
  lines.push(`扫描 ${report.poolSize} 条活跃知识（非交接/非日记/非快照）｜主题重合阈值 ${report.minTopicScore}`)
  lines.push(`候选：更新措辞 ${report.counts.updateCandidates} 对｜关键事实差异 ${report.counts.factsDifferCandidates} 对｜同键组 ${report.counts.sameKeyGroups}（其中疑似同键不同主题 ${report.counts.sameKeyCollisions}）`)
  lines.push('')
  lines.push('-- 更新措辞候选（先看这些；仅候选，需人工确认方向） --')
  if (!report.updateCandidates.length) lines.push('（无）')
  for (const c of report.updateCandidates) {
    lines.push(`  [重合 ${c.overlap.toFixed(2)}] ${c.olderId}（${fmtTime(c.olderTime)}）→ ${c.newerId}（${fmtTime(c.newerTime)}）`)
    lines.push(`    旧：${c.olderSummary.slice(0, 72)}`)
    lines.push(`    新：${c.newerSummary.slice(0, 72)}`)
    lines.push(`    原因：${c.reasons.join('；')}`)
  }
  lines.push('')
  lines.push('-- 关键事实差异候选（版本/日期/数字/否定口径；误报较多，只供复核） --')
  if (!report.factsDifferCandidates.length) lines.push('（无）')
  for (const c of report.factsDifferCandidates.slice(0, 30)) {
    lines.push(`  [重合 ${c.overlap.toFixed(2)}｜${c.differences.join('/')}] ${c.olderId}（${c.olderSummary.slice(0, 48)}） → ${c.newerId}（${c.newerSummary.slice(0, 48)}）`)
  }
  lines.push('')
  lines.push('-- 同 factKey 组（related=疑似同一事实的细化/重复；collision=同键但主题不相关，考虑改键） --')
  if (!report.sameKeyGroups.length) lines.push('（无）')
  for (const g of report.sameKeyGroups) {
    lines.push(`  [${g.classification}｜重合 ${g.maxOverlap.toFixed(2)}~${g.minOverlap.toFixed(2)}] ${g.key}`)
    for (const item of g.items) lines.push(`    ${item.id}｜${item.kind}｜${fmtTime(item.evidenceTime)}｜${item.summary.slice(0, 66)}`)
  }
  return lines.join('\n')
}

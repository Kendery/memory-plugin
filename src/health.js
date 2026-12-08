/**
 * 记忆体检：只读分析，不改任何数据。
 *
 * 信号（0.26 R3 增强）：
 *   - 重复：正文归一化后相同（大小写不敏感）；
 *   - 近似重复：正文 2-gram Jaccard ≥ 阈值，但不完全相同；
 *   - 同键：factKey 或「归一化摘要」相同、正文不同的多条（可能冲突/需合并）；
 *   - 无出处：source=auto 且没有 evidence/originSessionId 的旧自动条目；
 *   - 超长：正文超过 maxTextChars（默认 2000）；
 *   - 衰减候选：已归档或 strength 偏低、可考虑清理/合并的条目；
 *   - 过期：invalidAt 已到；
 *   - 长期未用：未置顶、从未被检索/引用、且最后更新时间超过 staleDays。
 *
 * 压缩快照带 `snapshot` 标签、本来就是归档用的，不参与体检，避免报告被自动
 * 生成的内容淹没。
 */

import { isExpired, layerOf } from './store/entry.js'

const DAY = 86_400_000
export const DEFAULT_STALE_DAYS = 90
export const DEFAULT_MAX_TEXT_CHARS = 2000
// 0.62 而不是 0.82：巩固生成的「同义改写」实测 Jaccard 只有 0.5~0.6，
// 0.82 阈值下体检永远报不出来，重复会一直积累。阈值可由设置覆盖。
export const DEFAULT_NEAR_DUPLICATE_THRESHOLD = 0.62
const NEAR_DUPLICATE_THRESHOLD = DEFAULT_NEAR_DUPLICATE_THRESHOLD

function tagsOf(item) {
  return Array.isArray(item?.tags) ? item.tags : []
}

function ageDays(ts, now) {
  if (!ts) return 0
  return Math.max(0, Math.floor((now - ts) / DAY))
}

function isSnapshot(item) {
  return tagsOf(item).includes('snapshot')
}

/** 每日记忆按机器分键：同一日期、不同机器的条目是两份数据，不能当重复。 */
function diaryMachine(item) {
  if (item?.source !== 'diary') return ''
  const tag = tagsOf(item).find((entry) => /^机器[:：]/.test(String(entry)))
  return tag ? String(tag).split(/[:：]/)[1] : ''
}

function sameDiaryFamily(left, right) {
  const a = diaryMachine(left)
  const b = diaryMachine(right)
  if (!a || !b) return true
  return a === b
}

function normalizeText(text) {
  return String(text ?? '').replace(/\s+/g, ' ').trim().toLowerCase()
}

function keyOf(item) {
  if (typeof item?.factKey === 'string' && item.factKey.trim()) return item.factKey.trim().toLowerCase()
  const summary = normalizeText(item?.summary)
    .replace(/[，。；：、！？,.!?;:()[\]{}（）【】"'“”‘’]/g, '')
    .slice(0, 40)
  return summary
}

function bigrams(text) {
  const source = normalizeText(text).replace(/\s+/g, '')
  const set = new Set()
  for (let index = 0; index < source.length - 1; index += 1) set.add(source.slice(index, index + 2))
  return set
}

function jaccard(left, right) {
  if (!left.size || !right.size) return 0
  let common = 0
  for (const token of left) if (right.has(token)) common += 1
  return common / (left.size + right.size - common)
}

export function analyzeHealth(items, {
  now = Date.now(),
  staleDays = DEFAULT_STALE_DAYS,
  maxTextChars = DEFAULT_MAX_TEXT_CHARS,
  nearDuplicateThreshold = NEAR_DUPLICATE_THRESHOLD,
} = {}) {
  const threshold = Number(nearDuplicateThreshold) > 0 ? Number(nearDuplicateThreshold) : NEAR_DUPLICATE_THRESHOLD
  const source = Array.isArray(items) ? items : []
  const list = source.filter((item) => !isSnapshot(item))
  // 已失效条目在「过期」里单独报告；已归档交接也只剩搜索价值。都不再参与
  // 重复/近似重复/同键，否则合并过的旧条目会一直留在重复列表里。
  const active = list.filter((item) => !isExpired(item, now)
    && !tagsOf(item).includes('handoff-archived'))

  const byText = new Map()
  for (const item of active) {
    const key = String(item.text ?? '').trim().toLowerCase()
    if (!key) continue
    const group = byText.get(key) ?? []
    group.push(item)
    byText.set(key, group)
  }
  const duplicates = [...byText.values()]
    .filter((group) => group.length > 1)
    .map((group) => ({
      summary: group[0].summary,
      count: group.length,
      ids: group.map((item) => item.id),
    }))
    .sort((a, b) => b.count - a.count)

  // 近似重复：2-gram Jaccard；完全相同的正文已在 duplicates 里，不重复报。
  const exactIds = new Set(duplicates.flatMap((group) => group.ids))
  const grams = new Map(active.map((item) => [item.id, bigrams(item.text)]))
  const nearGroups = []
  const assigned = new Set()
  for (let i = 0; i < active.length; i += 1) {
    const left = active[i]
    if (!left?.id || assigned.has(left.id) || exactIds.has(left.id)) continue
    const group = []
    let best = 0
    for (let j = i + 1; j < active.length; j += 1) {
      const right = active[j]
      if (!right?.id || assigned.has(right.id) || exactIds.has(right.id)) continue
      // 不同机器的同日每日记忆本来就该各存一份（0.45.0 按机器分键），不能建议合并。
      if (!sameDiaryFamily(left, right)) continue
      const score = jaccard(grams.get(left.id), grams.get(right.id))
      if (score >= threshold) {
        group.push(right)
        assigned.add(right.id)
        if (score > best) best = score
      }
    }
    if (group.length) {
      assigned.add(left.id)
      nearGroups.push({
        summary: left.summary,
        ids: [left.id, ...group.map((item) => item.id)],
        similarity: Math.round(best * 100) / 100,
      })
    }
  }
  nearGroups.sort((a, b) => b.ids.length - a.ids.length || b.similarity - a.similarity)

  // 同键：factKey / 归一化摘要相同，但正文不同；交接和失败条目不参与。
  const byKey = new Map()
  for (const item of active) {
    const key = keyOf(item)
    if (!key) continue
    // 每日记忆按机器分键，标题天然相同；不参与同键检测，避免跨机误报。
    if (item.source === 'diary') continue
    if (tagsOf(item).some((tag) => String(tag).toLowerCase() === 'handoff' || tag === '交接')) continue
    const group = byKey.get(key) ?? []
    group.push(item)
    byKey.set(key, group)
  }
  const sameKey = [...byKey.entries()]
    .map(([key, group]) => ({ key, items: group }))
    .filter((group) => group.items.length > 1
      && new Set(group.items.map((item) => String(item.text ?? '').trim())).size > 1)
    .map((group) => ({
      key: group.key,
      ids: group.items.map((item) => item.id),
      summaries: group.items.map((item) => item.summary).slice(0, 5),
    }))
    .sort((a, b) => b.ids.length - a.ids.length)

  const expired = []
  const stale = []
  const noEvidence = []
  const tooLong = []
  const decay = []
  const limit = Math.max(1, Number(maxTextChars) || DEFAULT_MAX_TEXT_CHARS)
  for (const item of list) {
    if (isExpired(item, now)) {
      expired.push({ id: item.id, summary: item.summary, invalidAt: item.invalidAt })
      continue
    }
    if (item.source === 'auto' && !(item.evidence?.quote || item.evidence?.sessionId || item.originSessionId)) {
      noEvidence.push({ id: item.id, summary: item.summary, source: item.source })
    }
    if (String(item.text ?? '').length > limit) {
      tooLong.push({ id: item.id, summary: item.summary, length: String(item.text ?? '').length })
    }
    const layer = layerOf(item, { now, archiveAfterDays: 180 })
    if (layer === 'archive' || Number(item.strength) <= 0.3) {
      decay.push({ id: item.id, summary: item.summary, layer, strength: Number(item.strength) || 0 })
    }
    const lastTouched = Math.max(item.updatedAt || 0, item.usedAt || 0, item.lastUsedAt || 0)
    if (item.pinned || tagsOf(item).includes('handoff') || Number(item.useCount) > 0) continue
    if (now - lastTouched > staleDays * DAY) {
      stale.push({
        id: item.id,
        summary: item.summary,
        updatedAt: item.updatedAt,
        ageDays: ageDays(lastTouched, now),
      })
    }
  }

  // S3 召回覆盖：曝光（检索命中）和 read（真正读正文）分开统计。
  const recallWindow = 7 * DAY
  const neverRecalled = list.filter((item) => (Number(item.useCount) || 0) === 0)
  const covered = list.filter((item) => Math.max(
    Number(item.lastExposedAt) || 0,
    Number(item.lastReadAt) || 0,
    Number(item.lastUsedAt) || 0,
  ) >= now - recallWindow)
  const searchedNotRead = list.filter((item) => (Number(item.exposeCount) || 0) > 0 && (Number(item.readCount) || 0) === 0)

  return {
    total: list.length,
    ignoredSnapshots: source.length - list.length,
    checkedAt: now,
    staleDays,
    maxTextChars: limit,
    recall: {
      total: list.length,
      neverRecalled: { count: neverRecalled.length, items: neverRecalled.slice(0, 20).map((item) => ({ id: item.id, summary: item.summary })) },
      coverage7d: {
        windowDays: 7,
        count: covered.length,
        ratio: list.length ? Math.round((covered.length / list.length) * 1000) / 1000 : 0,
      },
      searchedNotRead: {
        count: searchedNotRead.length,
        items: searchedNotRead.slice(0, 20).map((item) => ({ id: item.id, summary: item.summary, exposeCount: Number(item.exposeCount) || 0 })),
      },
    },
    duplicates: { count: duplicates.length, groups: duplicates.slice(0, 20) },
    nearDuplicates: { count: nearGroups.length, threshold, groups: nearGroups.slice(0, 20) },
    sameKey: { count: sameKey.length, groups: sameKey.slice(0, 20) },
    noEvidence: { count: noEvidence.length, items: noEvidence.slice(0, 20) },
    tooLong: { count: tooLong.length, items: tooLong.slice(0, 20) },
    decay: { count: decay.length, items: decay.slice(0, 20) },
    expired: { count: expired.length, items: expired.slice(0, 20) },
    stale: { count: stale.length, items: stale.slice(0, 20) },
  }
}

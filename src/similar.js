/**
 * 近重复判断：写入前给模型一个「已有相似条目」的提示，避免同一件事反复新增。
 *
 * 阈值比分级里的 duplicate 宽松一点（摘要重合 ≥70%、正文 ≥90%），
 * 只用来提醒，不自动覆盖；确要认真新建可以传 force=true。
 */

import { tokenize } from './score.js'

function normalizeBody(text) {
  return String(text ?? '').replace(/\s+/g, ' ').trim().toLowerCase()
}

function overlap(a, b) {
  const left = new Set(tokenize(a ?? ''))
  const right = new Set(tokenize(b ?? ''))
  if (!left.size || !right.size) return { common: 0, score: 0 }
  let common = 0
  for (const token of left) {
    if (right.has(token)) common += 1
  }
  return { common, score: common / Math.min(left.size, right.size) }
}

export function findNearDuplicate(items, { summary = '', text = '', kind = '' } = {}) {
  const target = normalizeBody(text)
  if (!target) return null
  for (const item of items) {
    if (!item || !item.id) continue
    if (kind && item.kind !== kind) continue
    if (normalizeBody(item.text) === target) continue
    const title = overlap(item.summary, summary)
    if (title.common < 2 || title.score < 0.7) continue
    if (overlap(item.text, text).score < 0.9) continue
    return item
  }
  return null
}

// ---------- 候选转正前的去重：比 findNearDuplicate 宽一档 ----------

function characterBigrams(value) {
  const text = normalizeBody(value).replace(/[\s\p{P}\p{S}]/gu, '')
  const grams = new Set()
  for (let index = 0; index < text.length - 1; index += 1) grams.add(text.slice(index, index + 2))
  return grams
}

function jaccard(left, right) {
  if (!left.size || !right.size) return 0
  let common = 0
  for (const gram of left) if (right.has(gram)) common += 1
  return common / (left.size + right.size - common)
}

function numberSet(value) {
  return new Set(String(value ?? '').match(/\d+(?:\.\d+)?/g) ?? [])
}

/**
 * 候选确认前的近重复检查。
 *
 * 强条件：正文 2-gram Jaccard ≥ 0.62（与巩固查重同一口径）。
 * 弱条件：正文 ≥ 0.5 且摘要 ≥ 0.5（专抓「同一句换说法」；真实数据里
 * 0.50–0.57 的改写靠这一条）。
 * 两条都要求候选没有旧条目里没有的数字：数值变了说明是更新/冲突，不能当重复。
 * 跨 namespace/scope、交接、每日记忆、快照都不参与。
 */
export function findDuplicateForKeep(items, {
  summary = '', text = '', namespace = '', scope = 'global',
} = {}, { strong = 0.62, textFloor = 0.5, summaryFloor = 0.5 } = {}) {
  const target = characterBigrams(`${summary} ${text}`)
  if (!target.size) return null
  const targetSummary = characterBigrams(summary)
  const targetNumbers = numberSet(`${summary} ${text}`)
  let best = null
  for (const item of items) {
    if (!item?.id || item.invalidAt) continue
    const leftNamespace = String(item.namespace ?? '')
    const rightNamespace = String(namespace ?? '')
    if (leftNamespace && rightNamespace && leftNamespace !== rightNamespace) continue
    if (String(item.scope ?? 'global') !== String(scope ?? 'global')) continue
    if (item.source === 'diary') continue
    const tags = item.tags ?? []
    if (tags.some((tag) => ['handoff', '交接', 'snapshot'].includes(String(tag).toLowerCase()))) continue
    const score = jaccard(target, characterBigrams(`${item.summary ?? ''} ${item.text ?? ''}`))
    if (score < textFloor) continue
    const summaryScore = jaccard(targetSummary, characterBigrams(item.summary))
    if (score < strong && summaryScore < summaryFloor) continue
    const itemNumbers = numberSet(`${item.summary ?? ''} ${item.text ?? ''}`)
    if ([...targetNumbers].some((value) => !itemNumbers.has(value))) continue
    if (!best || score > best.score) best = { item, score, summaryScore }
  }
  return best
}

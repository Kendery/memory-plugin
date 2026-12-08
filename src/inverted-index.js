/**
 * S5：词项倒排索引（只做候选预筛，不改打分）。
 *
 * 目标是在 2000+ 条时避免每次查询都 tokenize 全部正文；候选集必须是
 * 「全量扫描会命中」的超集，否则会改变检索结果：
 *   - 词元命中（摘要/正文/标签/别名）→ postings；
 *   - 查询汉字的覆盖率兜底 → 索引单字；
 *   - ASCII 5+ 词元的编辑距离兜底 → 只对同首字母、长度 ±1 的词表键做扩展；
 *   - 别名组命中无法只靠词元判断 → 直接回退全量扫描（结果与旧实现一致）。
 *
 * 索引按 items 的「数量 + 最大 updatedAt/createdAt + 首尾 id」签名懒建；
 * 写路径都会更新 updatedAt，所以签名变化即可重建。
 */

import { createHash } from 'node:crypto'

const DAY = 86_400_000
const CJK = /[\p{Script=Han}\p{Script=Hiragana}\p{Script=Katakana}\p{Script=Hangul}]/u
const FUZZY = /^[a-z][a-z0-9]{4,}$/
const ASCII_TOKEN = /^[a-z][a-z0-9._-]*$/i

let cache = { signature: '', index: null, buildMs: 0, lastCandidates: 0, lastQueryMs: 0, queries: 0 }

function signatureOf(items) {
  // 不能只用「条数+首尾 id」：owner/联系人 A/B 两个可见池可能同长度、同首尾共享记忆，
  // 中间条目不同却复用同一份 index，候选位置会串池。这里把完整 id + 时间戳纳入签名。
  const hash = createHash('sha1')
  hash.update(String(items.length))
  for (const item of items) {
    hash.update(`\u0000${item?.id ?? ''}:${Number(item?.updatedAt) || 0}:${Number(item?.createdAt) || 0}`)
  }
  return hash.digest('hex')
}

function editDistance(a, b) {
  if (a === b) return 0
  if (Math.abs(a.length - b.length) > 1) return 2
  const previous = Array.from({ length: b.length + 1 }, (_, index) => index)
  for (let i = 1; i <= a.length; i += 1) {
    let diagonal = previous[0]
    previous[0] = i
    for (let j = 1; j <= b.length; j += 1) {
      const above = previous[j]
      previous[j] = Math.min(previous[j] + 1, previous[j - 1] + 1, diagonal + (a[i - 1] === b[j - 1] ? 0 : 1))
      diagonal = above
    }
  }
  return previous[b.length]
}

function buildIndex(items, { tokenize }) {
  const started = Date.now()
  const postings = new Map()
  const push = (token, index) => {
    if (!token) return
    const list = postings.get(token)
    if (list) {
      if (list[list.length - 1] !== index) list.push(index)
    } else {
      postings.set(token, [index])
    }
  }
  for (let index = 0; index < items.length; index += 1) {
    const item = items[index]
    const hay = `${item?.summary ?? ''} ${item?.text ?? ''} ${(item?.tags ?? []).join(' ')} ${(item?.aliases ?? []).join(' ')}`.toLowerCase()
    for (const token of tokenize(hay)) push(token, index)
    // 单字索引给 charCoverage 兜底：查询里 2-gram 对不上、但汉字覆盖 ≥0.5 时仍要命中。
    const seenChars = new Set()
    for (const ch of hay) {
      if (!CJK.test(ch) || seenChars.has(ch)) continue
      seenChars.add(ch)
      push(ch, index)
    }
  }
  const vocab = [...postings.keys()].filter((token) => FUZZY.test(token))
  return { postings, vocab, buildMs: Date.now() - started }
}

function ensureIndex(items, tokenize) {
  const signature = signatureOf(items)
  if (cache.index && cache.signature === signature) return cache.index
  const index = buildIndex(items, { tokenize })
  cache = { ...cache, signature, index, buildMs: index.buildMs }
  return index
}

function fuzzyTokens(index, token) {
  if (!FUZZY.test(token)) return []
  const out = []
  for (const candidate of index.vocab) {
    if (candidate === token) continue
    if (candidate[0] !== token[0]) continue
    if (Math.abs(candidate.length - token.length) > 1) continue
    if (editDistance(token, candidate) <= 1) out.push(candidate)
  }
  return out
}

function aliasForcesFullScan(query, aliasGroups) {
  if (!Array.isArray(aliasGroups) || !aliasGroups.length) return false
  const text = String(query ?? '').toLowerCase()
  if (text.length < 2) return false
  for (const group of aliasGroups) {
    const list = Array.isArray(group) ? group : []
    for (const member of list) {
      const value = String(member ?? '').toLowerCase()
      if (value.length >= 2 && (text.includes(value) || value.includes(text))) return true
    }
  }
  return false
}

/**
 * 返回候选条目（保持原顺序）；返回 null 表示「应回退全量扫描」。
 * @param {Array} items
 * @param {string} query
 * @param {{ tokenize: Function, queryChars: Function, aliasGroups?: any[], maxRatio?: number }} deps
 */
export function queryCandidates(items, query, { tokenize, queryChars, aliasGroups, maxRatio = 0.85 } = {}) {
  const started = Date.now()
  const list = Array.isArray(items) ? items : []
  const text = String(query ?? '').trim()
  if (!list.length || !text || typeof tokenize !== 'function') return null
  if (aliasForcesFullScan(text, aliasGroups)) return null
  const index = ensureIndex(list, tokenize)
  const tokens = tokenize(text)
  const chars = typeof queryChars === 'function' ? queryChars(text) : []
  if (!tokens.length && !chars.length) return null
  // scoreText 用 doc.includes(token) 判命中：ASCII 词元可能命中更长词（git ⊂ digital）。
  // postings 只登记完整词元，覆盖不了子串；短词或词表存在超串时回退全量，保证不静默少结果。
  for (const token of tokens) {
    if (!ASCII_TOKEN.test(token)) continue
    // 单字母（如查询里的 X）不单独触发回退；2 字以上才需要防子串漏召回。
    if (token.length < 3) continue
    if (token.length < 5 || index.vocab.some((word) => word !== token && word.includes(token))) return null
  }

  const chosen = new Set()
  for (const token of tokens) {
    for (const position of index.postings.get(token) ?? []) chosen.add(position)
    for (const near of fuzzyTokens(index, token)) {
      for (const position of index.postings.get(near) ?? []) chosen.add(position)
    }
  }
  for (const ch of chars) {
    for (const position of index.postings.get(ch) ?? []) chosen.add(position)
  }
  cache.lastCandidates = chosen.size
  cache.lastQueryMs = Date.now() - started
  cache.queries += 1
  // 空候选/候选过大时不值得走索引：直接全量，保证「无结果」也正确。
  if (!chosen.size || chosen.size > list.length * Math.max(0.1, Math.min(1, Number(maxRatio) || 0.85))) return null
  return list.filter((_, position) => chosen.has(position))
}

/** 诊断/测试用：索引规模与最近一次查询统计。 */
export function indexStats() {
  return {
    signature: cache.signature,
    tokens: cache.index ? cache.index.postings.size : 0,
    vocab: cache.index ? cache.index.vocab.length : 0,
    buildMs: cache.buildMs,
    lastCandidates: cache.lastCandidates,
    lastQueryMs: cache.lastQueryMs,
    queries: cache.queries,
  }
}

/** 测试/长驻进程换库时清缓存。 */
export function resetIndex() {
  cache = { signature: '', index: null, buildMs: 0, lastCandidates: 0, lastQueryMs: 0, queries: 0 }
}

export { DAY }

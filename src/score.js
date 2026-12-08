/**
 * 检索层：中文双字 + 标识符切分的轻量打分。
 *
 * 两段思路（借 sage-mem 的结论）：摘要命中比正文命中更可信，所以摘要权重高；
 * 正文兜底，避免「摘要没写到的细节永远搜不到」。不引向量、不引分词器——
 * 记忆量在几千条以内，词面 + 权重足够，且结果可解释。
 */

import { hasAliasHit } from './aliases.js'
import { queryCandidates } from './inverted-index.js'

const STOP_CHARS = new Set([
  '的', '了', '是', '在', '和', '就', '也', '吗', '呢', '啊', '这', '那',
  '我', '你', '他', '她', '它', '们', '个', '有', '不', '要', '会', '把',
  '被', '让', '给', '对', '从', '到', '与', '及', '或', '而', '但', '很',
  '都', '还', '又', '再', '才', '只', '没', '说', '做', '去', '来', '上',
  '下', '里', '外', '时', '年', '月', '日', '请', '帮', '我',
])

const STOP_BIGRAMS = new Set([
  '什么', '怎么', '可以', '这个', '那个', '我们', '你们', '他们', '就是',
  '还是', '因为', '所以', '但是', '如果', '没有', '这样', '那样', '一下',
  '一个', '现在', '知道', '告诉', '记得', '之前', '然后', '已经', '在哪',
])

const CJK = /[\p{Script=Han}\p{Script=Hiragana}\p{Script=Katakana}\p{Script=Hangul}]/u
const RUN = /[\p{Script=Han}\p{Script=Hiragana}\p{Script=Katakana}\p{Script=Hangul}]+|[A-Za-z0-9][A-Za-z0-9_.\-/\\]*/gu
const ASCII_SEP = /[_.\-/\\]+/

/** 切词：CJK 连续段取双字，ASCII 取原形 + 分隔后的片段（`lib/index.js` 能被 `index` 搜到）。 */
export function tokenize(text) {
  const source = String(text ?? '').toLowerCase()
  const out = []
  for (const run of source.match(RUN) ?? []) {
    if (CJK.test(run)) {
      if (run.length === 1) {
        if (!STOP_CHARS.has(run)) out.push(run)
      } else {
        // 停用词覆盖到的字位整段跳过：问句里的「在什」「么版」是跨词碎片，
        // 留着只会把覆盖率分母撑大；「版本」「进行」这类实义词仍会保留。
        const stopPositions = new Set()
        for (let i = 0; i < run.length - 1; i += 1) {
          if (STOP_BIGRAMS.has(run.slice(i, i + 2))) {
            stopPositions.add(i)
            stopPositions.add(i + 1)
          }
        }
        for (let i = 0; i < run.length - 1; i += 1) {
          const bigram = run.slice(i, i + 2)
          if (STOP_BIGRAMS.has(bigram)) continue
          if (stopPositions.has(i) || stopPositions.has(i + 1)) continue
          if (!(STOP_CHARS.has(bigram[0]) && STOP_CHARS.has(bigram[1]))) out.push(bigram)
        }
      }
      continue
    }
    out.push(run)
    for (const part of run.split(ASCII_SEP)) {
      if (part.length >= 2) out.push(part)
    }
  }
  return [...new Set(out)]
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
      previous[j] = Math.min(
        previous[j] + 1,
        previous[j - 1] + 1,
        diagonal + (a[i - 1] === b[j - 1] ? 0 : 1),
      )
      diagonal = above
    }
  }
  return previous[b.length]
}

function fuzzyCandidate(token) {
  return /^[a-z][a-z0-9]{4,}$/.test(token)
}

/**
 * 一段文本对查询词元的覆盖情况。
 * fuzzy=true 时只对 5 字母以上的纯 ASCII 词元做「相距 1 个编辑」的兜底，
 * 中文错别字仍靠双字/字符覆盖，拼音不做（避免引入词典依赖）。
 */
export function scoreText(queryTokens, text, { fuzzy = false } = {}) {
  if (!queryTokens.length) return { hits: 0, coverage: 0, matched: [], fuzzyMatched: [] }
  const doc = String(text ?? '').toLowerCase()
  const docTokens = new Set(tokenize(doc))
  const docList = [...docTokens]
  const matched = []
  const fuzzyMatched = []
  for (const token of queryTokens) {
    if (docTokens.has(token) || doc.includes(token)) {
      matched.push(token)
      continue
    }
    if (!fuzzy || !fuzzyCandidate(token)) continue
    const near = docList.find((candidate) => fuzzyCandidate(candidate)
      && editDistance(token, candidate) <= 1)
    if (near) {
      matched.push(token)
      fuzzyMatched.push(token)
    }
  }
  return {
    hits: matched.length,
    coverage: matched.length / queryTokens.length,
    matched,
    fuzzyMatched,
  }
}

/** 查询里剩下的实义汉字。双字词元对不上时，用它兜底（同义词仍要靠 aliases/摘要，词面检索的天然上限）。 */
export function queryChars(text) {
  return [...new Set([...String(text ?? '').toLowerCase()].filter((ch) => CJK.test(ch) && !STOP_CHARS.has(ch)))]
}

const DAY = 86_400_000

/** 不同认知类型的「新鲜」半衰期：事实比一次发生的事更耐久，交接最易过时。 */
const KIND_HALF_LIFE_DAYS = {
  semantic: 90,
  procedural: 180,
  episodic: 30,
}
const HANDOFF_HALF_LIFE_DAYS = 14

function freshnessOf(item, ageDays) {
  if (!item) return 0
  if (item.source === 'diary') return 0.1 * Math.pow(0.5, ageDays / 3650)
  const handoff = Array.isArray(item.tags)
    && (item.tags.includes('handoff') || item.tags.includes('交接'))
  const halfLife = handoff ? HANDOFF_HALF_LIFE_DAYS : (KIND_HALF_LIFE_DAYS[item.kind] ?? 90)
  return 0.1 * Math.pow(0.5, ageDays / halfLife)
}

/** 用户反馈与使用次数形成的「重要度」：确认/常用加分，标错/过时减分。 */
function importanceOf(item) {
  const strength = Number.isFinite(Number(item.strength)) ? Math.min(1, Math.max(0, Number(item.strength))) : 1
  const useCount = Math.max(0, Number(item.useCount) || 0)
  const feedback = item.feedback?.kind
  return 0.2 * strength
    + 0.05 * Math.log1p(useCount)
    + (feedback === 'confirm' ? 0.1 : 0)
    - (feedback === 'wrong' ? 1.2 : 0)
    - (feedback === 'stale' ? 0.4 : 0)
}

/**
 * 检索：摘要权重 1.6、正文 1.0，再加精确子串、置顶、新鲜度、重要度的小项。
 * 返回 `matchedBy` 让人能看出「为什么它被选中」。
 */
export function searchItems(items, query, { limit = 8, now = Date.now(), aliasGroups, useIndex = true } = {}) {
  const text = String(query ?? '').trim()
  if (!text) return []
  const tokens = tokenize(text)
  if (!tokens.length) return []

  const chars = queryChars(text)
  const queryText = text.toLowerCase()
  // S5：先用倒排索引把候选压到很小；null 表示回退全量（别名组/空候选/候选过大）。
  // 候选比例上限可调：默认 0.85；库更大时调到 0.6 左右可再快一点，但会牺牲少量长尾召回。
  const rawRatio = Number(process.env.DSH_MEMORY_INDEX_MAX_RATIO || 0.85)
  const maxRatio = Number.isFinite(rawRatio) ? Math.max(0.1, Math.min(1, rawRatio)) : 0.85
  const candidates = useIndex && process.env.DSH_MEMORY_DISABLE_INDEX !== '1'
    ? queryCandidates(items, text, { tokenize, queryChars, aliasGroups, maxRatio })
    : null
  const pool = candidates ?? items
  const rows = []
  for (const item of pool) {
    const aliases = Array.isArray(item.aliases) ? item.aliases : []
    const aliasText = aliases.join(' ')
    const summary = scoreText(tokens, `${item.summary} ${item.tags.join(' ')} ${aliasText}`, { fuzzy: true })
    const body = scoreText(tokens, `${item.text} ${aliasText}`, { fuzzy: true })
    const docChars = new Set([...`${item.summary} ${item.text} ${item.tags.join(' ')} ${aliasText}`].filter((ch) => CJK.test(ch)))
    const charCoverage = chars.length ? chars.filter((ch) => docChars.has(ch)).length / chars.length : 0
    // 每条记忆自己的别名：查询里出现别名，或别名包含查询（至少 2 字）都算命中。
    const ownAlias = aliases.find((alias) => {
      const value = String(alias ?? '').toLowerCase()
      return value.length >= 2 && queryText.length >= 2
        && (queryText.includes(value) || value.includes(queryText))
    })
    const aliasHit = hasAliasHit(text, `${item.summary} ${item.text} ${item.tags.join(' ')} ${aliasText}`, aliasGroups)
      || Boolean(ownAlias)
    if (!summary.hits && !body.hits && charCoverage < 0.5 && !aliasHit) continue

    const exact = item.text.toLowerCase().includes(text.toLowerCase())
      || item.summary.toLowerCase().includes(text.toLowerCase())
    const stamp = Number(item.updatedAt) || Number(item.createdAt) || 0
    const ageDays = stamp ? Math.max(0, (now - stamp) / DAY) : 0
    const tagSet = new Set(item.tags.map((tag) => String(tag).toLowerCase()))
    const tagExact = tokens.some((token) => tagSet.has(token))
    const importance = importanceOf(item)
    const freshness = freshnessOf(item, ageDays)
    const score = 1.6 * summary.coverage
      + body.coverage
      + 0.5 * charCoverage
      + (exact ? 0.8 : 0)
      + (aliasHit ? 0.8 : 0)
      + (item.pinned ? 0.15 : 0)
      + freshness
      + importance

    rows.push({
      item,
      score: Number(score.toFixed(4)),
      matchedBy: [...new Set([
        ...summary.matched.map((t) => `${summary.fuzzyMatched.includes(t) ? '近似' : '摘要'}:${t}`),
        ...body.matched.map((t) => `${body.fuzzyMatched.includes(t) ? '近似' : '正文'}:${t}`),
        ...(ownAlias ? [`别名:${ownAlias}`] : []),
      ])].slice(0, 8),
      // 分级不再猜聚合分，直接读这些拆开的证据；score 保留给排序与向后兼容。
      features: {
        queryTokens: tokens.length,
        summaryCoverage: Number(summary.coverage.toFixed(4)),
        bodyCoverage: Number(body.coverage.toFixed(4)),
        charCoverage: Number(charCoverage.toFixed(4)),
        exact,
        pinned: item.pinned === true,
        tagExact,
        aliasHit,
        fuzzyHit: summary.fuzzyMatched.length > 0 || body.fuzzyMatched.length > 0,
        ageDays: Math.floor(ageDays),
        importance: Number(importance.toFixed(4)),
        freshness: Number(freshness.toFixed(4)),
        strength: Number.isFinite(Number(item.strength)) ? Number(item.strength) : 1,
        useCount: Number(item.useCount) || 0,
        feedback: item.feedback?.kind ?? '',
      },
    })
  }

  rows.sort((a, b) => b.score - a.score || b.item.updatedAt - a.item.updatedAt)
  return rows.slice(0, Math.max(1, limit))
}

/**
 * R4 检索评分试验（不改默认 searchItems）。
 *
 * 与默认版的差异：
 *   - IDF：稀有词元权重更高；
 *   - 标题/摘要权重可调（默认 1.8）；
 *   - 正文长度惩罚（默认 1.0，越长的条目越轻微降权）；
 *   - 近似命中加一点小分（默认 0.15），给错别字/缩写兜底。
 *
 * 只用于 eval/对比；默认检索仍走 searchItems。
 */
export function searchItemsExperimental(items, query, {
  limit = 8,
  now = Date.now(),
  aliasGroups,
  titleWeight = 1.8,
  lengthPenalty = 1,
  nearMissBonus = 0.15,
} = {}) {
  const text = String(query ?? '').trim()
  if (!text) return []
  const tokens = tokenize(text)
  if (!tokens.length) return []
  const chars = queryChars(text)
  const queryText = text.toLowerCase()

  // 文档频率：按「摘要 + 正文 + 标签 + 别名」是否包含词元计算。
  const df = new Map(tokens.map((token) => [token, 0]))
  const haystacks = items.map((item) => `${item.summary} ${item.text} ${(item.tags ?? []).join(' ')} ${(item.aliases ?? []).join(' ')}`.toLowerCase())
  for (const hay of haystacks) {
    for (const token of tokens) if (hay.includes(token)) df.set(token, (df.get(token) ?? 0) + 1)
  }
  const total = items.length
  const idf = new Map(tokens.map((token) => [token, Math.log((total + 1) / ((df.get(token) ?? 0) + 1)) + 1]))
  const idfTotal = tokens.reduce((sum, token) => sum + (idf.get(token) ?? 1), 0) || 1
  const weighted = (matched) => (matched ?? []).reduce((sum, token) => sum + (idf.get(token) ?? 1), 0) / idfTotal

  const rows = []
  for (const item of items) {
    const aliases = Array.isArray(item.aliases) ? item.aliases : []
    const aliasText = aliases.join(' ')
    const summary = scoreText(tokens, `${item.summary} ${item.tags.join(' ')} ${aliasText}`, { fuzzy: true })
    const body = scoreText(tokens, `${item.text} ${aliasText}`, { fuzzy: true })
    const docChars = new Set([...`${item.summary} ${item.text} ${item.tags.join(' ')} ${aliasText}`].filter((ch) => CJK.test(ch)))
    const charCoverage = chars.length ? chars.filter((ch) => docChars.has(ch)).length / chars.length : 0
    const ownAlias = aliases.find((alias) => {
      const value = String(alias ?? '').toLowerCase()
      return value.length >= 2 && queryText.length >= 2
        && (queryText.includes(value) || value.includes(queryText))
    })
    const aliasHit = hasAliasHit(text, `${item.summary} ${item.text} ${item.tags.join(' ')} ${aliasText}`, aliasGroups)
      || Boolean(ownAlias)
    if (!summary.hits && !body.hits && charCoverage < 0.5 && !aliasHit) continue

    const exact = item.text.toLowerCase().includes(queryText) || item.summary.toLowerCase().includes(queryText)
    const stamp = Number(item.updatedAt) || Number(item.createdAt) || 0
    const ageDays = stamp ? Math.max(0, (now - stamp) / DAY) : 0
    const tagSet = new Set(item.tags.map((tag) => String(tag).toLowerCase()))
    const tagExact = tokens.some((token) => tagSet.has(token))
    const importance = importanceOf(item)
    const freshness = freshnessOf(item, ageDays)
    const length = String(item.text ?? '').length
    const penalty = 1 / (1 + Math.max(0, Number(lengthPenalty) || 0) * Math.log1p(length / 500))
    const near = (summary.fuzzyMatched.length + body.fuzzyMatched.length) > 0 ? Math.max(0, Number(nearMissBonus) || 0) : 0
    const score = (weighted(summary.matched) * Math.max(0, Number(titleWeight) || 1) + weighted(body.matched)) * penalty
      + 0.5 * charCoverage
      + (exact ? 0.8 : 0)
      + (aliasHit ? 0.8 : 0)
      + (item.pinned ? 0.15 : 0)
      + freshness
      + importance
      + near

    rows.push({
      item,
      score: Number(score.toFixed(4)),
      matchedBy: [...new Set([
        ...summary.matched.map((token) => `${summary.fuzzyMatched.includes(token) ? '近似' : '摘要'}:${token}`),
        ...body.matched.map((token) => `${body.fuzzyMatched.includes(token) ? '近似' : '正文'}:${token}`),
        ...(ownAlias ? [`别名:${ownAlias}`] : []),
      ])].slice(0, 8),
      features: {
        queryTokens: tokens.length,
        summaryCoverage: Number(summary.coverage.toFixed(4)),
        bodyCoverage: Number(body.coverage.toFixed(4)),
        charCoverage: Number(charCoverage.toFixed(4)),
        exact,
        pinned: item.pinned === true,
        tagExact,
        aliasHit,
        fuzzyHit: summary.fuzzyMatched.length > 0 || body.fuzzyMatched.length > 0,
        ageDays: Math.floor(ageDays),
        importance: Number(importance.toFixed(4)),
        freshness: Number(freshness.toFixed(4)),
        strength: Number.isFinite(Number(item.strength)) ? Number(item.strength) : 1,
        useCount: Number(item.useCount) || 0,
        feedback: item.feedback?.kind ?? '',
        idf: Object.fromEntries(tokens.map((token) => [token, Number((idf.get(token) ?? 1).toFixed(3))])),
        lengthPenalty: Number(penalty.toFixed(4)),
        nearMissBonus: near,
      },
    })
  }

  rows.sort((a, b) => b.score - a.score || b.item.updatedAt - a.item.updatedAt)
  return rows.slice(0, Math.max(1, limit))
}

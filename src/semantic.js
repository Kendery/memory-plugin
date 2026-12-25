/**
 * 可选语义检索通道（默认关闭）。
 *
 * 定位：给现有词法检索补一把「换说法也能想起来」的召回臂，不替换词法、不自动
 * 写库、不改变默认行为。开启后 memory_search 内部执行：
 *   词法 searchItems（原样） + 本地向量余弦 topK → 门控 RRF 融合 → 仍交给 gradeHits 分级。
 *
 * 设计边界：
 *   - 模型运行时是可选依赖：不写进主 package.json，按需从配置的 runtimeDir 或宿主
 *     node_modules 动态 import `@huggingface/transformers`；失败只回退词法。
 *   - 向量缓存落在用户缓存目录的 sidecar SQLite（默认 ~/.dsh/cache/dsh-memory-semantic），
 *     不改 memories.sqlite 的 schema。
 *   - 语义独有命中的 features 被封顶（summaryCoverage ≤ 0.5），只能到「需谨慎」，
 *     不能直接成为「可引用」；词法+语义同时命中的强证据仍按原分级。
 */

import { createHash } from 'node:crypto'
import { createRequire } from 'node:module'
import { mkdirSync } from 'node:fs'
import { join } from 'node:path'
import { pathToFileURL } from 'node:url'
import { DatabaseSync } from 'node:sqlite'

export const SEMANTIC_DEFAULTS = Object.freeze({
  model: 'Xenova/bge-small-zh-v1.5',
  dtype: 'q8',
  lexGate: 1.0,
  lexWeight: 1.5,
  lexAnchor: 1.5,
  minSim: 0.3,
  rrfK: 60,
  topK: 30,
  batchSize: 16,
})

const DAY = 86_400_000
// 技术标识符（含字母、长度≥4）：如 Cx_TraversingProbeV1.1 / XDA315 / refreshTick。
const TECHNICAL_TOKEN_RE = /(?=[A-Za-z0-9_./-]*[A-Za-z])[A-Za-z0-9][A-Za-z0-9_./-]{3,}/

/** 给一条记忆生成嵌入输入：摘要优先，正文截前 1000 字符（模型上下文 512 token 再截）。 */
export function semanticEmbedText(item) {
  return `${item?.summary ?? ''}\n${String(item?.text ?? '').slice(0, 1000)}`
}

export function semanticHash(text, { model = SEMANTIC_DEFAULTS.model, dtype = SEMANTIC_DEFAULTS.dtype } = {}) {
  return createHash('sha256').update(`${model}\0${dtype}\0${text}`).digest('hex').slice(0, 24)
}

export function cosineSimilarity(a, b) {
  let sum = 0
  for (let i = 0; i < a.length; i += 1) sum += a[i] * b[i]
  return sum
}

/**
 * 融合：词法优先锚定 + 加权门控 RRF。
 *   - 技术锚定：查询里带技术标识符（型号/函数名/版本串）且词法 top-score >= lexAnchor（默认 1.5）时，
 *     直接保留词法顺序，再把语义新发现追加在后——型号/标识符查询不会被向量噪声拖出前 5
 *     （扩写评测中 P80「Cx_TraversingProbeV1.1 286 …」词法第 1、纯 RRF 第 16 就是这样救回的）。
 *   - 其余查询：词法臂仅当 top-score >= lexGate 时纳入；词法权重 lexWeight（默认 1.5）高于语义 1；
 *     公式 lexWeight/(rrfK + rankLex) + 1/(rrfK + rankSem)；弱词法噪声不压过语义 top1。
 *
 * @param {object} input
 * @param {Array} input.lexRows 现有 searchItems 返回的行（{item, score, matchedBy, features}）
 * @param {Array<{id:string, sim:number}>} input.semHits
 * @param {object[]} input.pool
 * @param {number} [input.lexGate=1]
 * @param {number} [input.lexWeight=1.5]
 * @param {number} [input.lexAnchor=1.5]
 * @param {number} [input.rrfK=60]
 * @param {number} [input.limit=50]
 * @param {number} [input.now]
 * @param {string} [input.query] 给技术锚定判断用
 */
export function fuseHybrid({
  lexRows = [],
  semHits = [],
  pool = [],
  lexGate = SEMANTIC_DEFAULTS.lexGate,
  lexWeight = SEMANTIC_DEFAULTS.lexWeight,
  lexAnchor = SEMANTIC_DEFAULTS.lexAnchor,
  rrfK = SEMANTIC_DEFAULTS.rrfK,
  limit = 50,
  now = Date.now(),
  query = '',
} = {}) {
  const topSem = (Array.isArray(semHits) ? semHits : [])
    .filter((hit) => hit && hit.id && Number.isFinite(Number(hit.sim)))
    .slice(0, Math.max(1, limit))
  if (!topSem.length) return lexRows
  const max = Math.max(1, Math.floor(Number(limit) || 50))
  const gate = Number.isFinite(Number(lexGate)) ? Number(lexGate) : SEMANTIC_DEFAULTS.lexGate
  const wLex = Number.isFinite(Number(lexWeight)) && Number(lexWeight) > 0 ? Number(lexWeight) : SEMANTIC_DEFAULTS.lexWeight
  const anchorScore = Number.isFinite(Number(lexAnchor)) ? Number(lexAnchor) : SEMANTIC_DEFAULTS.lexAnchor
  const k = Math.max(1, Math.floor(Number(rrfK) || SEMANTIC_DEFAULTS.rrfK))
  const byId = new Map(pool.filter((item) => item?.id).map((item) => [item.id, item]))
  const lexById = new Map(lexRows.filter((row) => row?.item?.id).map((row) => [row.item.id, row]))
  const semById = new Map(topSem.map((hit) => [hit.id, Number(hit.sim)]))
  const lexTop = Number(lexRows[0]?.score) || 0
  const anchored = anchorScore > 0 && lexRows.length > 0 && lexTop >= anchorScore
    && TECHNICAL_TOKEN_RE.test(String(query ?? ''))

  // ordered: [{ id, rrf, lexical }]
  let ordered
  if (anchored) {
    const ids = [...lexRows.slice(0, max).map((row) => row.item.id)]
    for (const hit of topSem) {
      if (!lexById.has(hit.id)) ids.push(hit.id)
    }
    ordered = ids.slice(0, max).map((id) => ({
      id,
      rrf: null,
      lexical: lexById.has(id) ? Number(lexById.get(id).score) || 0 : 0,
    }))
  } else {
    const fused = new Map()
    const lexicalArm = lexRows.length > 0 && lexTop >= gate
    if (lexicalArm) {
      lexRows.slice(0, max).forEach((row, index) => {
        const id = row.item.id
        fused.set(id, (fused.get(id) || 0) + wLex / (k + index + 1))
      })
    }
    topSem.forEach((hit, index) => {
      fused.set(hit.id, (fused.get(hit.id) || 0) + 1 / (k + index + 1))
    })
    const sorted = [...fused.entries()].sort((a, b) => b[1] - a[1]).slice(0, max)
    ordered = sorted.map(([id, rrf]) => ({
      id,
      rrf: Number(rrf.toFixed(6)),
      lexical: lexById.has(id) && lexicalArm ? Number(lexById.get(id).score) || 0 : 0,
    }))
  }

  const rows = []
  for (const { id, rrf, lexical } of ordered) {
    const semantic = semById.has(id) ? semById.get(id) : null
    const lex = lexById.get(id)
    if (lex) {
      let features = lex.features
      if (semantic !== null && features) {
        // 词法只有零星弱命中、语义却很强时，别让弱的词法特征把语义证据盖掉：
        // 摘要覆盖取两者较大值；仍封顶 0.5，语义补强不能单独把等级抬到「可引用」。
        const semanticCoverage = Math.min(0.5, Math.max(0.25, semantic * 0.6))
        features = {
          ...features,
          summaryCoverage: Math.max(Number(features.summaryCoverage) || 0, semanticCoverage),
          charCoverage: Number(features.charCoverage) || 0,
        }
      }
      rows.push({
        ...lex,
        score: rrf === null ? lex.score : rrf,
        features,
        matchedBy: semantic === null ? lex.matchedBy : [...new Set([...(lex.matchedBy ?? []), `语义:${semantic.toFixed(3)}`])],
        hybrid: { rrf, lexical, semantic, anchored },
      })
      continue
    }
    const item = byId.get(id)
    if (!item || semantic === null) continue
    const stamp = Number(item.updatedAt) || Number(item.createdAt) || 0
    const ageDays = stamp ? Math.max(0, (now - stamp) / DAY) : 0
    // 语义独有：queryFit 封顶在 0.5×0.6=0.30，到不了「可引用」的 0.55 门槛；
    // 分级会落「需谨慎」，既能让模型看到，又要求它核对原文/标出处。
    rows.push({
      item,
      score: rrf === null ? Number((semantic * 0.5).toFixed(6)) : rrf,
      matchedBy: [`语义:${semantic.toFixed(3)}`],
      features: {
        queryTokens: 0,
        summaryCoverage: Math.min(0.5, Math.max(0.25, semantic * 0.6)),
        bodyCoverage: 0,
        charCoverage: 0,
        exact: false,
        pinned: item.pinned === true,
        tagExact: false,
        aliasHit: false,
        ageDays,
      },
      hybrid: { rrf, lexical: 0, semantic, anchored },
    })
  }
  return rows
}

/** 默认运行时加载器：transformers.js 本地 ONNX；runtimeDir 可指向自带依赖的目录。 */
async function loadTransformers({ runtimeDir }) {
  if (runtimeDir) {
    const requireFromRuntime = createRequire(join(runtimeDir, 'package.json'))
    const entry = requireFromRuntime.resolve('@huggingface/transformers')
    return import(pathToFileURL(entry).href)
  }
  return import('@huggingface/transformers')
}

/**
 * 创建语义索引服务。真正的模型/缓存/SQLite 都延迟到第一次 search/warm 才打开，
 * 所以默认 enabled=false 时插件启动成本为 0。
 */
export function createSemanticIndex({ config = {}, logger = null, loadRuntime = loadTransformers } = {}) {
  const cfg = { ...SEMANTIC_DEFAULTS, ...config }
  const enabled = cfg.enabled === true
  let embedder = null
  let dim = 0
  let cache = null
  let modelReady = null
  let queue = Promise.resolve()
  const vectors = new Map()

  function log(level, message) {
    try { logger?.[level]?.(message) } catch { /* 日志失败不影响检索 */ }
  }

  function serialize(task) {
    const run = queue.then(task, task)
    queue = run.then(() => {}, () => {})
    return run
  }

  async function ensureModel() {
    if (embedder) return embedder
    if (!modelReady) {
      modelReady = (async () => {
        const mod = await loadRuntime({ runtimeDir: cfg.runtimeDir ?? '' })
        const hf = mod.env
        if (hf) {
          hf.cacheDir = join(cfg.cacheDir, 'models')
          if (cfg.endpoint) hf.remoteHost = String(cfg.endpoint).replace(/\/?$/, '/')
        }
        const extractor = await mod.pipeline('feature-extraction', cfg.model, { dtype: cfg.dtype })
        embedder = {
          async embed(texts) {
            const out = await extractor(texts, {
              pooling: 'cls', normalize: true, truncation: true, max_length: 512,
            })
            const size = out.dims[1]
            const data = out.data
            return texts.map((_, index) => data.slice(index * size, (index + 1) * size))
          },
        }
        return embedder
      })()
      modelReady.catch(() => { modelReady = null })
    }
    return modelReady
  }

  async function ensureCache() {
    if (cache) return cache
    mkdirSync(cfg.cacheDir, { recursive: true })
    const db = new DatabaseSync(join(cfg.cacheDir, 'semantic-index.sqlite'))
    db.exec(`CREATE TABLE IF NOT EXISTS semantic_vectors (
      id TEXT PRIMARY KEY,
      model TEXT NOT NULL,
      text_hash TEXT NOT NULL,
      dim INTEGER NOT NULL,
      vector BLOB NOT NULL,
      updated_at INTEGER NOT NULL
    )`)
    cache = {
      db,
      get: db.prepare('SELECT text_hash, dim, vector FROM semantic_vectors WHERE id = ? AND model = ?'),
      put: db.prepare(`INSERT INTO semantic_vectors (id, model, text_hash, dim, vector, updated_at)
        VALUES (?, ?, ?, ?, ?, ?)
        ON CONFLICT(id) DO UPDATE SET model=excluded.model, text_hash=excluded.text_hash, dim=excluded.dim,
          vector=excluded.vector, updated_at=excluded.updated_at`),
    }
    return cache
  }

  function decode(blob) {
    const buffer = Buffer.from(blob)
    const copy = new Float32Array(buffer.length / 4)
    copy.set(new Float32Array(buffer.buffer, buffer.byteOffset, buffer.byteLength / 4))
    return copy
  }

  function encode(vector) {
    return Buffer.from(vector.buffer, vector.byteOffset, vector.byteLength)
  }

  async function ensureVectors(items, embed) {
    const store = await ensureCache()
    const missing = []
    for (const item of items) {
      if (!item?.id) continue
      const text = semanticEmbedText(item)
      const hash = semanticHash(text, cfg)
      const row = store.get.get(item.id, cfg.model)
      if (row && row.text_hash === hash && Number(row.dim) > 0) {
        if (!vectors.has(item.id)) vectors.set(item.id, decode(row.vector))
        continue
      }
      if (!vectors.has(item.id) || row?.text_hash !== hash) missing.push({ item, text, hash })
    }
    const batchSize = Math.max(1, Number(cfg.batchSize) || SEMANTIC_DEFAULTS.batchSize)
    for (let i = 0; i < missing.length; i += batchSize) {
      const batch = missing.slice(i, i + batchSize)
      const embedded = await embed.embed(batch.map((entry) => entry.text))
      dim = embedded[0]?.length || dim
      batch.forEach((entry, index) => {
        const vector = embedded[index]
        vectors.set(entry.item.id, vector)
        store.put.run(entry.item.id, cfg.model, entry.hash, vector.length, encode(vector), Date.now())
      })
    }
    return missing.length
  }

  async function searchUnlocked(query, items, { limit = cfg.topK, minSim = cfg.minSim } = {}) {
    const text = String(query ?? '').trim()
    if (!text) return []
    const embed = await ensureModel()
    const pool = (Array.isArray(items) ? items : []).filter((item) => item?.id)
    await ensureVectors(pool, embed)
    const [queryVector] = await embed.embed([text])
    const hits = []
    for (const item of pool) {
      const vector = vectors.get(item.id)
      if (!vector || vector.length !== queryVector.length) continue
      const sim = cosineSimilarity(queryVector, vector)
      if (sim >= Number(minSim)) hits.push({ id: item.id, sim })
    }
    hits.sort((a, b) => b.sim - a.sim || String(a.id).localeCompare(String(b.id)))
    return hits.slice(0, Math.max(1, Number(limit) || cfg.topK))
  }

  return {
    enabled,
    config: cfg,
    /** 预热：提前把当前池的向量算好并落 sidecar 缓存；失败只记日志。 */
    warm(items, { limit = Infinity } = {}) {
      if (!enabled) return Promise.resolve({ skipped: true })
      const pool = (Array.isArray(items) ? items : []).slice(0, Number.isFinite(limit) ? limit : undefined)
      return serialize(async () => {
        try {
          const embed = await ensureModel()
          const added = await ensureVectors(pool, embed)
          log('info', `[dsh-memory] 语义索引预热完成：池 ${pool.length} 条，本次补算 ${added} 条，维度 ${dim}`)
          return { ok: true, pool: pool.length, added, dim }
        } catch (error) {
          log('warn', `[dsh-memory] 语义索引预热失败（检索仍会回退词法）：${String(error?.message ?? error)}`)
          return { ok: false, error: String(error?.message ?? error) }
        }
      })
    },
    /** memory_search 调用；失败时由调用方 catch 并回退纯词法。 */
    search(query, items, options = {}) {
      if (!enabled) return Promise.resolve(null)
      return serialize(() => searchUnlocked(query, items, options))
    },
    async close() {
      try { cache?.db?.close?.() } catch { /* 忽略 */ }
      cache = null
      vectors.clear()
      embedder = null
    },
  }
}

import test from 'node:test'
import assert from 'node:assert/strict'
import { mkdtempSync, rmSync, existsSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

import {
  cosineSimilarity,
  createSemanticIndex,
  fuseHybrid,
  semanticEmbedText,
  semanticHash,
} from '../src/semantic.js'
import { resolveConfig } from '../src/config.js'
import { openStore } from '../src/store/index.js'
import { createCandidateStore } from '../src/candidates.js'
import { buildTools } from '../src/tools.js'

const NOW = 1_000_000_000_000

function item(id, summary, extra = {}) {
  return {
    id, summary, text: extra.text ?? summary, kind: extra.kind ?? 'semantic',
    tags: extra.tags ?? [], source: 'auto', reviewedAt: NOW - 1000,
    createdAt: NOW - 2 * 86_400_000, updatedAt: NOW - 2 * 86_400_000,
    invalidAt: null, pinned: false, namespace: 'owner', scope: 'global',
  }
}

function lexRow(it, score, matchedBy = ['摘要:测试']) {
  return {
    item: it,
    score,
    matchedBy,
    features: {
      queryTokens: 2, summaryCoverage: 1, bodyCoverage: 1, charCoverage: 1,
      exact: false, pinned: false, tagExact: false, aliasHit: false, ageDays: 2,
    },
  }
}

test('semanticEmbedText / semanticHash / cosineSimilarity 基础行为', () => {
  assert.equal(semanticEmbedText({ summary: '摘要', text: '正文' }), '摘要\n正文')
  assert.match(semanticHash('abc'), /^[0-9a-f]{24}$/)
  assert.notEqual(semanticHash('abc'), semanticHash('abcd'))
  assert.notEqual(semanticHash('abc', { model: 'a' }), semanticHash('abc', { model: 'b' }))
  assert.equal(cosineSimilarity(new Float32Array([1, 0]), new Float32Array([1, 0])), 1)
  assert.equal(cosineSimilarity(new Float32Array([1, 0]), new Float32Array([0, 1])), 0)
})

test('fuseHybrid：空语义命中时原样返回词法结果', () => {
  const a = item('a', 'alpha'); const b = item('b', 'beta')
  const lexRows = [lexRow(a, 2.1), lexRow(b, 1.2)]
  assert.equal(fuseHybrid({ lexRows, semHits: [], pool: [a, b] }), lexRows)
})

test('fuseHybrid：语义独有命中带 hybrid 标记，features 封顶避免直接可引用', () => {
  const a = item('a', 'alpha'); const b = item('b', 'beta')
  const lexRows = [lexRow(a, 2.0)]
  const rows = fuseHybrid({
    lexRows,
    semHits: [{ id: 'b', sim: 0.82 }],
    pool: [a, b],
    lexGate: 1.0,
    limit: 10,
    now: NOW,
  })
  assert.equal(rows.length, 2)
  const semOnly = rows.find((r) => r.item.id === 'b')
  assert.deepEqual(semOnly.matchedBy, ['语义:0.820'])
  assert.ok(semOnly.features.summaryCoverage <= 0.5)
  assert.ok(semOnly.features.summaryCoverage >= 0.25)
  assert.equal(semOnly.hybrid.lexical, 0)
  assert.equal(semOnly.hybrid.semantic, 0.82)
  const both = rows.find((r) => r.item.id === 'a')
  assert.equal(both.hybrid.lexical, 2.0)
  assert.equal(both.hybrid.semantic, null)
})

test('fuseHybrid：词法 top 分低于门限时忽略词法臂，语义 top1 不会被弱词法噪声挤下去', () => {
  const target = item('target', '目标语义条')
  const noise = Array.from({ length: 12 }, (_, i) => item(`noise${i}`, `噪声条 ${i}`))
  const pool = [target, ...noise]
  const lexRows = noise.map((it, i) => lexRow(it, 0.82 - i * 0.01)) // 全部低于 gate=1.0
  const rows = fuseHybrid({
    lexRows,
    semHits: [{ id: 'target', sim: 0.77 }],
    pool,
    lexGate: 1.0,
    limit: 10,
  })
  assert.equal(rows[0].item.id, 'target')
  assert.equal(rows.length, 1) // 词法臂被门控掉，语义臂只有 target
})

test('fuseHybrid：词法强命中时仍保留词法优势（关键词查询不被差语义拖走）', () => {
  const kw = item('kw', 'refreshTick requestRefresh DeviceTreeProvider 三个符号')
  const weak = item('weak', '其他主题')
  const lexRows = [lexRow(kw, 3.2, ['摘要:refreshTick'])]
  const rows = fuseHybrid({
    lexRows,
    semHits: [{ id: 'weak', sim: 0.62 }],
    pool: [kw, weak],
    lexGate: 1.0,
    limit: 10,
  })
  assert.equal(rows[0].item.id, 'kw')
  const kwRow = rows.find((r) => r.item.id === 'kw')
  assert.equal(kwRow.hybrid.lexical, 3.2)
  assert.ok(rows.some((r) => r.item.id === 'weak' && r.hybrid.lexical === 0))
})

test('fuseHybrid：带技术标识符的查询在词法分≥lexAnchor时锚定词法顺序（P80 形状）', () => {
  const kw = item('kw', '最新的 SCA3300 探头程序是 Cx_TraversingProbeV1.1（V2.8.6/286）')
  const noise = Array.from({ length: 8 }, (_, i) => item(`n${i}`, `286 固件相关噪声条 ${i}`))
  const semOnly = item('semonly', '只在语义臂命中的补充条目')
  const pool = [kw, ...noise, semOnly]
  const lexRows = [lexRow(kw, 1.81, ['摘要:Cx']), ...noise.map((it, i) => lexRow(it, 1.1 - i * 0.01))]
  const semHits = [...noise.map((it, i) => ({ id: it.id, sim: 0.65 - i * 0.01 })), { id: 'semonly', sim: 0.58 }]
  const rows = fuseHybrid({
    lexRows, semHits, pool, lexGate: 1.0, lexAnchor: 1.5, limit: 10,
    query: 'Cx_TraversingProbeV1.1 286 支持哪两种芯片',
  })
  assert.equal(rows[0].item.id, 'kw')
  assert.equal(rows[0].hybrid.anchored, true)
  assert.equal(rows[0].hybrid.lexical, 1.81)
  assert.ok(rows.some((r) => r.hybrid.lexical === 0 && r.hybrid.semantic !== null))

  // 同样分数但不带技术标识符（中文换说法）：不锚定，让语义臂参与融合。
  const rows2 = fuseHybrid({
    lexRows, semHits, pool, lexGate: 1.0, lexAnchor: 1.5, limit: 10,
    query: '286 固件相关噪声条有哪些',
  })
  assert.equal(rows2[0].hybrid.anchored, false)
})

test('createSemanticIndex：默认关闭时不加载模型、不写缓存；search 返回 null', async () => {
  let loaded = 0
  const index = createSemanticIndex({
    config: { enabled: false, cacheDir: join(tmpdir(), `sem-never-${Date.now()}`) },
    loadRuntime: async () => { loaded += 1; throw new Error('不应加载') },
  })
  assert.equal(index.enabled, false)
  assert.equal(await index.search('查询', [item('a', '内容')]), null)
  assert.deepEqual(await index.warm([item('a', '内容')]), { skipped: true })
  assert.equal(loaded, 0)
  await index.close()
})

test('createSemanticIndex：假嵌入器下标量&缓存工作，重复查询不重算已有向量，文本变更会重算', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'dsh-memory-sem-'))
  let embedCalls = 0
  const fakePipeline = async (texts) => {
    embedCalls += 1
    const data = new Float32Array(texts.length * 3)
    texts.forEach((text, i) => {
      const group = /开机|关机|视频|壁纸|kling/.test(text) ? 0 : (/温漂|标定/.test(text) ? 1 : 2)
      data[i * 3 + group] = 1
    })
    return { dims: [texts.length, 3], data }
  }
  const fakeRuntime = async () => ({ env: {}, pipeline: async () => fakePipeline })
  const index = createSemanticIndex({
    config: { enabled: true, cacheDir: dir, model: 'fake-model', dtype: 'q8', minSim: 0.4, topK: 5, batchSize: 2 },
    loadRuntime: fakeRuntime,
  })
  try {
    const pool = [
      item('video', '开机、关机和桌面动态壁纸统一使用 kling 视频', { text: '开机动画、关机动画、动态壁纸都用 kling 视频。' }),
      item('cal', '温漂标定采用 2℃ 间隔自动打卡', { text: '温漂标定每 2℃ 自动打卡。' }),
      item('other', '网关计费与官方一致不加价', { text: '网关没有加价。' }),
    ]
    const hits = await index.search('电脑启动画面用哪个视频', pool, { limit: 5 })
    assert.equal(hits[0].id, 'video')
    assert.ok(hits[0].sim > 0.9)
    assert.ok(hits.every((h) => h.id !== 'other'))
    assert.ok(existsSync(join(dir, 'semantic-index.sqlite')))
    const callsAfterFirst = embedCalls
    assert.ok(callsAfterFirst >= 2) // 批量补向量 + 查询向量

    // 第二次同一池：只嵌入查询（1 次），向量从 sidecar 缓存命中。
    const hits2 = await index.search('温漂标定要隔几度', pool, { limit: 5 })
    assert.equal(hits2[0].id, 'cal')
    assert.equal(embedCalls, callsAfterFirst + 1)

    // 修改 pool[0] 文本后：该条 hash 变化，会重算（+1 批）+ 查询向量（+1）。
    const changed = pool.map((x) => (x.id === 'video' ? item('video', '新摘要：重启动画素材', { text: '完全不同的动画说明' }) : x))
    await index.search('重启动画素材', changed, { limit: 5 })
    assert.equal(embedCalls, callsAfterFirst + 3)

    // warm：池全部已缓存时不增加嵌入调用。
    const beforeWarm = embedCalls
    const warmed = await index.warm(changed)
    assert.equal(warmed.ok, true)
    assert.equal(warmed.added, 0)
    assert.equal(embedCalls, beforeWarm)
  } finally {
    await index.close()
    rmSync(dir, { recursive: true, force: true })
  }
})

test('createSemanticIndex：嵌入器加载失败时 search 抛错（由 memory_search 捕获回退词法）', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'dsh-memory-sem-fail-'))
  const index = createSemanticIndex({
    config: { enabled: true, cacheDir: dir, model: 'fake', dtype: 'q8' },
    loadRuntime: async () => { throw new Error('runtime-missing') },
    logger: { warn() {} },
  })
  try {
    await assert.rejects(() => index.search('查询', [item('a', '内容')]), /runtime-missing/)
  } finally {
    await index.close()
    rmSync(dir, { recursive: true, force: true })
  }
})

test('resolveConfig：语义通道默认关闭；可按配置或环境变量开启并解析参数', () => {
  const old = { DSH_MEMORY_SEMANTIC: process.env.DSH_MEMORY_SEMANTIC, DSH_HOME: process.env.DSH_HOME, HF_ENDPOINT: process.env.HF_ENDPOINT }
  delete process.env.DSH_MEMORY_SEMANTIC
  delete process.env.HF_ENDPOINT
  process.env.DSH_HOME = '<DSH_HOME>'
  try {
    const off = resolveConfig({ path: 'x.json' })
    assert.equal(off.semantic.enabled, false)
    assert.equal(off.semantic.model, 'Xenova/bge-small-zh-v1.5')
    assert.equal(off.semantic.dtype, 'q8')
    assert.equal(off.semantic.lexGate, 1)
    assert.match(off.semantic.cacheDir, /cache[\\/]dsh-memory-semantic$/)

    const on = resolveConfig({
      path: 'x.json',
      semantic: { enabled: true, model: 'custom/model', dtype: 'fp32', lexGate: 1.15, minSim: 0.42, topK: 12, rrfK: 30, endpoint: 'https://mirror.example/' },
    })
    assert.equal(on.semantic.enabled, true)
    assert.equal(on.semantic.model, 'custom/model')
    assert.equal(on.semantic.dtype, 'fp32')
    assert.equal(on.semantic.lexGate, 1.15)
    assert.equal(on.semantic.minSim, 0.42)
    assert.equal(on.semantic.topK, 12)
    assert.equal(on.semantic.rrfK, 30)
    assert.equal(on.semantic.endpoint, 'https://mirror.example/')

    process.env.DSH_MEMORY_SEMANTIC = '1'
    assert.equal(resolveConfig({ path: 'x.json' }).semantic.enabled, true)
  } finally {
    for (const [key, value] of Object.entries(old)) {
      if (value === undefined) delete process.env[key]
      else process.env[key] = value
    }
  }
})

test('memory_search 集成：开启语义通道时语义独有命中进结果并标 semantic/需谨慎；语义失败自动回退词法', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'dsh-memory-sem-tool-'))
  const store = openStore({ path: join(dir, 'memories.json') })
  const candidates = createCandidateStore(join(dir, 'candidates.json'))
  const options = resolveConfig({ path: join(dir, 'memories.json'), semantic: { enabled: true } })
  const video = store.add({
    text: '用户要求把开机动画、关机动画和桌面动态壁纸都换成指定的 kling 视频。',
    summary: '开机、关机和桌面动态壁纸统一使用 kling 视频',
    kind: 'semantic', source: 'chat', reviewedAt: NOW - 1000,
    createdAt: NOW - 2 * 86_400_000,
  }).item
  store.add({
    text: '网关没有加价，扣费与 DeepSeek 官方一致。',
    summary: '网关计费与官方一致、不加价',
    kind: 'semantic', source: 'chat', reviewedAt: NOW - 1000,
    createdAt: NOW - 2 * 86_400_000,
  })
  const make = (semantic) => buildTools({
    defineTool: (definition) => definition,
    store, candidates, options,
    consolidator: { runOnce: async () => ({ ok: true }) },
    audit: { append() {} },
    context: () => ({ sessionId: 'session-sem-1', workspace: 'S:\\ws' }),
    grading: () => ({ enabled: true, strictness: 'standard' }),
    semantic,
  }).search
  try {
    const enabled = make({
      enabled: true,
      async search(query, pool) {
        assert.ok(pool.some((x) => x.id === video.id))
        return [{ id: video.id, sim: 0.83 }]
      },
    })
    const result = await enabled.execute({ query: '电脑启动画面用的什么片子', limit: 5 })
    const hit = result.rows.find((row) => row.id === video.id)
    assert.ok(hit, '语义命中应出现在结果中')
    assert.ok(hit.matchedBy.some((m) => m.startsWith('语义:')))
    assert.ok(hit.flags.includes('semantic'))
    assert.equal(hit.gradeLabel, '需谨慎')
    assert.notEqual(hit.grade, 'cite')
    assert.match(hit.gradeReason, /语义相似度 0\.830/)

    // 关键词词法命中 + 语义也返回：走融合，词法强项保留
    const keyword = await enabled.execute({ query: '网关计费 官方 不加价', limit: 5 })
    assert.ok(keyword.rows.some((row) => /网关计费/.test(row.summary)))

    // 语义服务抛错：不向上抛，仍返回词法结果
    const broken = make({ enabled: true, async search() { throw new Error('model-missing') } })
    const fallback = await broken.execute({ query: '网关计费 官方 不加价', limit: 5 })
    assert.ok(fallback.rows.some((row) => /网关计费/.test(row.summary)))
    assert.equal(fallback.rows.every((row) => !row.flags?.includes('semantic')), true)
  } finally {
    store.close?.()
    rmSync(dir, { recursive: true, force: true })
  }
})

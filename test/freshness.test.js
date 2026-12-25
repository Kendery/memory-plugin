import test from 'node:test'
import assert from 'node:assert/strict'

import {
  evidenceTimeOf,
  formatFreshnessReport,
  scanFreshness,
  weightedSummaryOverlap,
  buildTopicIdf,
} from '../src/freshness.js'
import { gradeHits } from '../src/grade.js'

const DAY = 86_400_000
const NOW = 1_000_000_000_000

function item(over = {}) {
  return {
    id: over.id,
    kind: over.kind ?? 'semantic',
    summary: over.summary ?? '',
    text: over.text ?? over.summary ?? '',
    tags: over.tags ?? [],
    source: over.source ?? 'auto',
    factKey: over.factKey ?? '',
    createdAt: over.createdAt ?? NOW - 10 * DAY,
    updatedAt: over.updatedAt ?? over.createdAt ?? NOW - 10 * DAY,
    evidence: over.evidence ?? null,
    invalidAt: over.invalidAt ?? null,
  }
}

test('evidenceTimeOf：优先用户说出时间 evidence.at，缺失才退回记录时间', () => {
  const t = NOW - 5 * DAY
  assert.equal(evidenceTimeOf({ createdAt: NOW, updatedAt: NOW, evidence: { at: t } }), t)
  assert.equal(evidenceTimeOf({ createdAt: t, updatedAt: NOW, evidence: { at: 0 } }), NOW)
  assert.equal(evidenceTimeOf({ createdAt: t, updatedAt: 0 }), t)
})

test('扫描：开机动画口径更新（P06 形状）被列为更新措辞候选，方向按 evidence.at 而非记录时间', () => {
  // 旧事实的记录 created/updated 反而比新事实晚：真实库中 12-07 一起提炼、但旧话说于 12-05 16:00。
  const oldFact = item({
    id: 'mem_old', factKey: 'boot_media.assets',
    summary: '用户指定开机动画使用其桌面视频、关机页面使用其桌面图片。',
    text: '开机第一屏是黑屏，然后开机动画加上开机动画.mp4；关机页面也是 image.jpeg。',
    createdAt: NOW - 2 * DAY, updatedAt: NOW - 2 * DAY,
    evidence: { at: NOW - 5 * DAY },
  })
  const newFact = item({
    id: 'mem_new', factKey: 'animation.source',
    summary: '用户指定开机、关机和桌面动态壁纸统一使用该 kling 视频。',
    text: '用户要求把开机动画、关机动画和桌面动态壁纸都换成指定的 kling 视频文件，并保持静音。',
    createdAt: NOW - DAY, updatedAt: NOW - DAY,
    evidence: { at: NOW - 2 * DAY },
  })
  // 只用两条样本时 IDF 没有语料统计意义，这里把门限调低，专测方向/措辞判定；
  // 真实库（约 1000 条知识）默认 0.35 下该对重合度足够（见 tools/mem-freshness.mjs）。
  const r = scanFreshness([oldFact, newFact], { minTopicScore: 0.1 })
  assert.equal(r.counts.updateCandidates, 1)
  const c = r.updateCandidates[0]
  assert.equal(c.olderId, 'mem_old')
  assert.equal(c.newerId, 'mem_new')
  assert.ok(c.overlap > 0, `overlap=${c.overlap}`)
  assert.ok(c.newCues.includes('统一'))
  assert.match(c.reasons.join('；'), /更新措辞/)
})

test('扫描：只共享泛词「方案/项目/用户」不算同主题；真实无关新旧条不产生候选', () => {
  const a = item({
    id: 'mem_wg', summary: '项目决定回到 WireGuard 方案', text: '项目决定回到 WireGuard 方案，作为公司远程接入方案。',
    createdAt: NOW - 4 * DAY, evidence: { at: NOW - 4 * DAY },
  })
  const b = item({
    id: 'mem_plan', summary: '项目决定采用方案 A 重构金安桥历史数据', text: '项目决定采用方案 A 重构金安桥历史数据，不再采用方案 B。',
    createdAt: NOW - DAY, evidence: { at: NOW - DAY },
  })
  const r = scanFreshness([a, b])
  assert.equal(r.updateCandidates.length, 0)
  assert.equal(r.factsDifferCandidates.length, 0)
})

test('扫描：无变化措辞的普通主题相关条目不报更新候选；真正的更新措辞才报', () => {
  const oldA = item({ id: 'a1', summary: '温漂测量条件：关风机、自然升降、慢速率、不动夹具', text: '温漂校准测量条件约定：关风机、自然升降、慢速率。', createdAt: NOW - 8 * DAY })
  const newA = item({ id: 'a2', summary: '温漂测量的现场条件：关风机、自然升降、慢速率、不动夹具', text: '温漂校准测量条件约定：关风机、自然升降、慢速率。', createdAt: NOW - 6 * DAY })
  const noCue = scanFreshness([oldA, newA])
  assert.equal(noCue.updateCandidates.length, 0)
  const changed = item({ id: 'a3', summary: '温漂测量条件改为：关风机、自然升降、慢速率、不动夹具', text: '温漂校准改为关闭风机、自然升降。', createdAt: NOW - DAY })
  const cue = scanFreshness([oldA, newA, changed])
  assert.ok(cue.updateCandidates.some((c) => c.olderId === 'a1' && c.newerId === 'a3'))
})

test('扫描：同键分组区分同主题细化与同键不同主题', () => {
  const relatedOld = item({ id: 'k1', factKey: 'gateway.model_policy', summary: '网关模型策略确定为仅开放 deepseek-flash，不开放 pro', text: '公司网关只保留 deepseek-flash 路由，不开放 deepseek-v4-pro。' })
  const relatedNew = item({ id: 'k2', factKey: 'gateway.model_policy', summary: '用户决定公司网关只开放 deepseek-flash，不开放 pro。', text: '公司网关仅开放 deepseek-flash；pro 路由已下线。' })
  const colA = item({ id: 'c1', factKey: 'project.stack', summary: '后端使用 net8.0 并监听 22088，数据库为 MySQL 8.4.9', text: '后端 net8.0，数据库 MySQL。' })
  const colB = item({ id: 'c2', factKey: 'project.stack', summary: 'InclinometerTestTool 采用 .NET 8，包含 Core、WinForms 和测试项目', text: '测试工具解决方案采用 WinForms 与 xUnit。' })
  const r = scanFreshness([relatedOld, relatedNew, colA, colB])
  const related = r.sameKeyGroups.find((g) => g.key === 'gateway.model_policy')
  const collision = r.sameKeyGroups.find((g) => g.key === 'project.stack')
  assert.equal(related.classification, 'same-key-related')
  assert.equal(collision.classification, 'same-key-collision')
  assert.equal(r.counts.sameKeyGroups, 2)
  assert.equal(r.counts.sameKeyCollisions, 1)
})

test('扫描：交接、日记、快照、失效条目都不进池', () => {
  const base = { summary: '开机动画统一使用 kling 视频', evidence: { at: NOW - DAY } }
  const r = scanFreshness([
    item({ ...base, id: 'm1' }),
    item({ ...base, id: 'm2', tags: ['handoff'] }),
    item({ ...base, id: 'm3', source: 'diary' }),
    item({ ...base, id: 'm4', tags: ['snapshot'] }),
    item({ ...base, id: 'm5', invalidAt: NOW - 1 }),
    item({ ...base, id: 'm6', evidence: { at: NOW - 2 * DAY } }),
  ])
  assert.equal(r.poolSize, 2)
})

test('IDF 主题重合：泛词权重低，专名/技术词权重高', () => {
  const pool = [
    item({ id: 'x1', summary: '项目决定采用方案 A' }),
    item({ id: 'x2', summary: '项目决定采用方案 B' }),
    item({ id: 'x3', summary: '方案 A 使用 TEC 制冷片和硅胶加热片' }),
    item({ id: 'x4', summary: 'TEC 制冷片需要铝块均温' }),
  ]
  const { idf } = buildTopicIdf(pool)
  const genericPair = weightedSummaryOverlap(pool[0], pool[1], idf)
  const technicalPair = weightedSummaryOverlap(pool[2], pool[3], idf)
  assert.ok(technicalPair > genericPair, `technical=${technicalPair} generic=${genericPair}`)
  // 词元里没有低频词时的退化：不抛错
  assert.equal(weightedSummaryOverlap({ summary: '' }, pool[0], idf), 0)
})

test('formatFreshnessReport：包含只读声明、分类与候选 id', () => {
  const oldFact = item({ id: 'mem_old', summary: '开机动画使用桌面视频、关机页面使用桌面图片', text: '开机动画使用桌面视频；关机页面使用桌面图片。', createdAt: NOW - 4 * DAY, evidence: { at: NOW - 4 * DAY } })
  const newFact = item({ id: 'mem_new', summary: '开机、关机和桌面动态壁纸统一使用 kling 视频', text: '三类动画统一换成 kling 视频并静音。', createdAt: NOW - DAY, evidence: { at: NOW - DAY } })
  const text = formatFreshnessReport(scanFreshness([oldFact, newFact], { minTopicScore: 0.1 }))
  assert.match(text, /只读/)
  assert.match(text, /mem_old/)
  assert.match(text, /mem_new/)
})

function gradeRow(itemObj, featuresOver = {}) {
  return {
    item: itemObj,
    score: 1,
    matchedBy: ['摘要:测试'],
    features: {
      queryTokens: 2, summaryCoverage: 1, bodyCoverage: 1, charCoverage: 1,
      exact: false, pinned: false, tagExact: false, aliasHit: false, ageDays: 2,
      ...featuresOver,
    },
  }
}

test('分级：跨事实键的软指针在目标更新且主题相关时生效，并给出“核对”理由', () => {
  const oldItem = item({
    id: 'mem_old', factKey: 'boot_media.assets', source: 'chat', reviewedAt: NOW,
    summary: '用户指定开机动画使用其桌面视频、关机页面使用其桌面图片。',
    text: '开机动画使用桌面视频，关机页面使用桌面图片。',
    createdAt: NOW - 2 * DAY, updatedAt: NOW - 2 * DAY,
    evidence: { at: NOW - 5 * DAY },
  })
  oldItem.possibleSupersededBy = 'mem_new'
  const newItem = item({
    id: 'mem_new', factKey: 'animation.source', source: 'chat', reviewedAt: NOW,
    summary: '用户指定开机、关机和桌面动态壁纸统一使用该 kling 视频。',
    text: '开机、关机与桌面动态壁纸统一使用 kling 视频。',
    createdAt: NOW - DAY, updatedAt: NOW - DAY,
    evidence: { at: NOW - 2 * DAY },
  })
  const graded = gradeHits({
    rows: [gradeRow(oldItem)],
    query: '开机动画用什么视频',
    pool: [oldItem, newItem],
    context: { sessionId: 's1', principal: 'owner' },
    now: NOW,
  })[0]
  assert.equal(graded.flags.includes('possible-superseded'), true)
  assert.equal(graded.possibleSupersededBy, 'mem_new')
  assert.match(graded.reason, /主题相近且已被标为可能取代/)
  assert.notEqual(graded.grade, 'cite')
})

test('分级：跨事实键指针目标不相关或按说出时间更旧时忽略；同键旧指针口径不受影响', () => {
  const base = item({
    id: 'mem_a', factKey: 'a.key', source: 'chat', reviewedAt: NOW,
    summary: '温漂测量条件：关风机、自然升降、慢速率、不动夹具',
    text: '温漂校准测量条件约定：关风机、自然升降、慢速率、不动夹具。',
    createdAt: NOW - 2 * DAY, updatedAt: NOW - 2 * DAY, evidence: { at: NOW - 4 * DAY },
  })
  const unrelated = item({
    id: 'mem_b', factKey: 'b.key', source: 'chat', reviewedAt: NOW,
    summary: '网关计费与官方一致、不加价', text: '网关没有加价。',
    createdAt: NOW - DAY, updatedAt: NOW - DAY, evidence: { at: NOW - DAY },
  })
  const aWithPointer = { ...base, possibleSupersededBy: 'mem_b' }
  const graded = gradeHits({
    rows: [gradeRow(aWithPointer)], query: '温漂条件', pool: [aWithPointer, unrelated], now: NOW,
  })[0]
  assert.equal(graded.flags.includes('possible-superseded'), false)

  // 目标说出时间比旧条更早：即使记录更晚也不认这个指针。
  const olderTarget = { ...unrelated, id: 'mem_c', summary: base.summary, text: base.text, evidence: { at: NOW - 9 * DAY } }
  const aPointer2 = { ...base, possibleSupersededBy: 'mem_c' }
  const graded2 = gradeHits({
    rows: [gradeRow(aPointer2)], query: '温漂条件', pool: [aPointer2, olderTarget], now: NOW,
  })[0]
  assert.equal(graded2.flags.includes('possible-superseded'), false)

  // 同 factKey 的旧指针（M-01）不要求主题相似度，继续生效。
  const sameKeyOld = { ...unrelated, id: 'mem_oldkey', factKey: 'same.key', summary: '旧口径', text: '旧口径正文', possibleSupersededBy: 'mem_newkey', evidence: null, createdAt: NOW - 2 * DAY, updatedAt: NOW - 2 * DAY }
  const sameKeyNew = { ...sameKeyOld, id: 'mem_newkey', summary: '完全不同的新摘要', text: '完全不同正文', possibleSupersededBy: '', createdAt: NOW - DAY, updatedAt: NOW - DAY }
  const graded3 = gradeHits({
    rows: [gradeRow(sameKeyOld)], query: '旧口径', pool: [sameKeyOld, sameKeyNew], now: NOW,
  })[0]
  assert.equal(graded3.flags.includes('possible-superseded'), true)
  assert.equal(graded3.possibleSupersededBy, 'mem_newkey')
})

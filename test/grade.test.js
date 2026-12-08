import test from 'node:test'
import assert from 'node:assert/strict'

import {
  GRADE_ORDER,
  STRICTNESS,
  detectIntent,
  freshnessOf,
  gradeHit,
  gradeHits,
  halfLifeOf,
  queryFitOf,
  scopeWeightOf,
  sourceWeightOf,
} from '../src/grade.js'

const DAY = 86_400_000
const NOW = 1_000_000_000_000

function mem(over = {}) {
  return {
    id: over.id ?? 'mem_test01',
    kind: over.kind ?? 'semantic',
    scope: over.scope ?? 'global',
    workspace: over.workspace ?? '',
    sessionId: over.sessionId ?? '',
    summary: over.summary ?? '测试摘要',
    text: over.text ?? '测试正文',
    tags: over.tags ?? [],
    evidence: over.evidence ?? null,
    feedback: over.feedback ?? null,
    pinned: over.pinned ?? false,
    source: over.source ?? 'chat',
    reviewedAt: over.reviewedAt ?? null,
    confirmedBy: over.confirmedBy ?? '',
    createdAt: over.createdAt ?? NOW - 2 * DAY,
    updatedAt: over.updatedAt ?? NOW - 2 * DAY,
    invalidAt: over.invalidAt ?? null,
  }
}

function features(over = {}) {
  return {
    queryTokens: over.queryTokens ?? 2,
    summaryCoverage: over.summaryCoverage ?? 1,
    bodyCoverage: over.bodyCoverage ?? 1,
    charCoverage: over.charCoverage ?? 1,
    exact: over.exact ?? false,
    pinned: over.pinned ?? false,
    tagExact: over.tagExact ?? false,
    aliasHit: over.aliasHit ?? false,
    ageDays: over.ageDays ?? 2,
  }
}

function row(item, over = {}) {
  return {
    item,
    score: over.score ?? 1,
    matchedBy: over.matchedBy ?? ['摘要:测试'],
    features: over.features ?? features(over),
  }
}

function gradeAll(rows, { query = '测试', pool, context = {}, now = NOW, strictness = 'standard', handoffHalfLifeDays } = {}) {
  return gradeHits({
    rows,
    query,
    pool: pool ?? rows.map((entry) => entry.item),
    context,
    now,
    strictness,
    handoffHalfLifeDays,
  })
}

test('查询意图：现在 / 以前 / 中性，混合时按中性', () => {
  assert.equal(detectIntent('记忆插件现在什么版本'), 'current')
  assert.equal(detectIntent('最新交接是什么'), 'current')
  assert.equal(detectIntent('以前 P0 做了什么'), 'historical')
  assert.equal(detectIntent('当时为什么这么定'), 'historical')
  assert.equal(detectIntent('部署'), 'neutral')
  assert.equal(detectIntent('之前和现在有什么区别'), 'neutral')
})

test('来源权重：chat/manual 最高，import 次之，auto 最低；auto 封顶需谨慎', () => {
  const strong = features()
  const chat = gradeAll([row(mem({ source: 'chat' }), strong)])[0]
  const manual = gradeAll([row(mem({ source: 'manual' }), strong)])[0]
  const imported = gradeAll([row(mem({ source: 'import' }), strong)])[0]
  const auto = gradeAll([row(mem({ source: 'auto' }), strong)])[0]
  const reviewedAuto = gradeAll([row(mem({
    source: 'auto',
    reviewedAt: NOW - DAY,
    confirmedBy: 'owner',
  }), strong)])[0]

  assert.equal(chat.grade, 'cite')
  assert.equal(manual.grade, 'cite')
  assert.ok(chat.confidence > imported.confidence)
  assert.ok(imported.confidence > auto.confidence)
  assert.equal(auto.grade, 'cautious')
  assert.ok(auto.flags.includes('auto'))
  assert.match(auto.reason, /自动提炼/)
  assert.equal(reviewedAuto.grade, 'cite')
  assert.ok(reviewedAuto.flags.includes('reviewed'))
  assert.match(reviewedAuto.reason, /人工确认/)

  assert.equal(sourceWeightOf(mem({ source: 'chat' })), 1)
  assert.equal(sourceWeightOf(mem({ source: 'import' })), 0.8)
  assert.equal(sourceWeightOf(mem({ source: 'auto' })), 0.6)
  assert.equal(sourceWeightOf(mem({ source: 'auto', reviewedAt: NOW - DAY })), 1)
})

test('half-life：procedural > semantic > episodic，handoff/state/snapshot 更短', () => {
  assert.equal(halfLifeOf(mem({ kind: 'procedural' })), 365)
  assert.equal(halfLifeOf(mem({ kind: 'semantic' })), 180)
  assert.equal(halfLifeOf(mem({ kind: 'episodic' })), 60)
  assert.equal(halfLifeOf(mem({ kind: 'procedural', tags: ['handoff'] })), 14)
  assert.equal(halfLifeOf(mem({ kind: 'semantic', tags: ['state'] })), 7)
  assert.equal(halfLifeOf(mem({ kind: 'semantic', tags: ['snapshot'] })), 0)

  const procedural = freshnessOf(mem({ kind: 'procedural' }), 100)
  const semantic = freshnessOf(mem({ kind: 'semantic' }), 100)
  const episodic = freshnessOf(mem({ kind: 'episodic' }), 100)
  assert.ok(procedural > semantic)
  assert.ok(semantic > episodic)
  assert.equal(freshnessOf(mem({ kind: 'semantic', tags: ['snapshot'] }), 1), 0)
})

test('handoff half-life 可由设置覆盖，默认仍是 14 天', () => {
  const item = mem({ kind: 'procedural', tags: ['handoff'], updatedAt: NOW - 30 * DAY, createdAt: NOW - 30 * DAY })
  assert.equal(halfLifeOf(item), 14)
  assert.equal(halfLifeOf(item, { handoffHalfLifeDays: 30 }), 30)
  assert.ok(freshnessOf(item, 30, { handoffHalfLifeDays: 30 }) > freshnessOf(item, 30))

  const late = gradeAll([row(item, features())], { handoffHalfLifeDays: 30 })[0]
  const early = gradeAll([row(item, features())], { handoffHalfLifeDays: 3 })[0]
  assert.ok(late.freshness > early.freshness)
})

test('证据链：有原文摘录的 source 权重略高，并带 has-evidence 标记', () => {
  const plain = gradeAll([row(mem({ source: 'chat' }), features())])[0]
  const withEvidence = gradeAll([row(mem({
    source: 'chat',
    evidence: { quote: '用户原话', sessionId: 's1', at: NOW - 2 * DAY },
  }), features())])[0]

  assert.ok(withEvidence.confidence > plain.confidence)
  assert.ok(withEvidence.flags.includes('has-evidence'))
  assert.match(withEvidence.reason, /有来源摘录/)
})

test('新鲜、摘要强命中、用户写入 → 可引用，并带置信度/依据/flags', () => {
  const [result] = gradeAll([row(mem(), features())])
  assert.equal(result.grade, 'cite')
  assert.equal(result.label, '可引用')
  assert.ok(result.confidence >= STRICTNESS.standard.cite)
  assert.ok(result.flags.includes('summary-hit'))
  assert.ok(result.flags.includes('recent'))
  assert.match(result.reason, /摘要命中/)
  assert.match(result.reason, /用户明确写入/)
  assert.equal(result.intent, 'neutral')
  assert.equal(result.features.summaryCoverage, 1)
})

test('仅正文命中即使精确子串也不判可引用；字符弱命中落仅联想', () => {
  const bodyOnly = gradeAll([row(mem(), { summaryCoverage: 0, bodyCoverage: 1, charCoverage: 1, exact: true })])[0]
  assert.equal(bodyOnly.grade, 'cautious')
  assert.ok(bodyOnly.flags.includes('body-hit'))
  assert.match(bodyOnly.reason, /仅正文命中/)

  const weak = gradeAll([row(mem(), { summaryCoverage: 0.1, bodyCoverage: 0, charCoverage: 0.1 })])[0]
  assert.equal(weak.grade, 'associate')
  assert.ok(weak.flags.includes('weak'))
  assert.match(weak.reason, /匹配度低/)
})

test('时效：旧的 semantic 不判可引用，旧的 procedural 仍可按 half-life 保留', () => {
  const oldSemantic = gradeAll([row(
    mem({ kind: 'semantic', updatedAt: NOW - 400 * DAY, createdAt: NOW - 400 * DAY }),
    features(),
  )])[0]
  assert.notEqual(oldSemantic.grade, 'cite')
  assert.ok(oldSemantic.flags.includes('stale'))
  assert.ok(oldSemantic.freshness < STRICTNESS.standard.minFreshness)

  const oldProcedural = gradeAll([row(
    mem({ kind: 'procedural', updatedAt: NOW - 300 * DAY, createdAt: NOW - 300 * DAY }),
    features(),
  )])[0]
  assert.equal(oldProcedural.grade, 'cite')
  assert.ok(oldProcedural.freshness > oldSemantic.freshness)
})

test('已失效与压缩快照直接仅联想，置信度归零', () => {
  const expired = gradeAll([row(mem({ invalidAt: NOW - 1 }), features())])[0]
  assert.equal(expired.grade, 'associate')
  assert.equal(expired.confidence, 0)
  assert.ok(expired.flags.includes('expired'))
  assert.match(expired.reason, /已失效/)

  const snapshot = gradeAll([row(mem({ tags: ['compaction', 'snapshot'] }), features())])[0]
  assert.equal(snapshot.grade, 'associate')
  assert.equal(snapshot.confidence, 0)
  assert.ok(snapshot.flags.includes('snapshot'))
  assert.match(snapshot.reason, /压缩快照/)
})

test('正反馈 confirm：带 user-confirmed 标记并轻微提分', () => {
  const baseItem = mem({ summary: '部署走 S 盘', text: '部署走 S 盘，不碰 C 盘' })
  const confirmedItem = mem({
    summary: '部署走 S 盘',
    text: '部署走 S 盘，不碰 C 盘',
    feedback: { kind: 'confirm', at: NOW - DAY },
  })
  const base = gradeAll([row(baseItem)], { query: '部署' })[0]
  const confirmed = gradeAll([row(confirmedItem)], { query: '部署' })[0]
  assert.ok(confirmed.flags.includes('user-confirmed'))
  assert.match(confirmed.reason, /确认过这条有用/)
  assert.ok(confirmed.confidence > base.confidence)
})

test('交接取代：同项目最新一条正常，旧交接标 superseded 并说明被谁取代', () => {
  const project = '项目：<PROJECT_ROOT>，源码在这里。'
  const older = mem({
    id: 'mem_handoff_old',
    tags: ['handoff'],
    summary: '交接：dsh-memory v0.7，下一步做检索分级',
    text: `${project}旧交接正文。`,
    createdAt: NOW - 3 * DAY,
    updatedAt: NOW - 3 * DAY,
  })
  const latest = mem({
    id: 'mem_handoff_new',
    tags: ['handoff'],
    summary: '交接：dsh-memory v0.8，检索分级已完成',
    text: `${project}新交接正文。`,
    createdAt: NOW - 1 * DAY,
    updatedAt: NOW - 1 * DAY,
  })
  const [oldResult, newResult] = gradeAll([row(older), row(latest)], { query: '最新交接' })

  assert.equal(newResult.grade, 'cite')
  assert.ok(!newResult.flags.includes('superseded'))
  assert.equal(oldResult.grade, 'associate')
  assert.ok(oldResult.flags.includes('superseded'))
  assert.match(oldResult.reason, /#mem_handoff_new/)
})

test('交接取代：问「以前」时旧交接保留为需谨慎，而不是直接仅联想', () => {
  const project = '项目：<PROJECT_ROOT>。'
  const older = mem({
    id: 'mem_handoff_old',
    tags: ['handoff'],
    summary: '交接：dsh-memory v0.7，P0 待做',
    text: `${project}旧交接正文。`,
    createdAt: NOW - 3 * DAY,
    updatedAt: NOW - 3 * DAY,
  })
  const latest = mem({
    id: 'mem_handoff_new',
    tags: ['handoff'],
    summary: '交接：dsh-memory v0.8，P0 已完成',
    text: `${project}新交接正文。`,
    createdAt: NOW - 1 * DAY,
    updatedAt: NOW - 1 * DAY,
  })
  const [oldResult] = gradeAll([row(older), row(latest)], { query: '以前 P0 做了什么' })
  assert.equal(detectIntent('以前 P0 做了什么'), 'historical')
  assert.equal(oldResult.grade, 'cautious')
  assert.ok(oldResult.flags.includes('superseded'))
})

test('交接取代：不同项目的 handoff 不互相取代', () => {
  const dsh = mem({
    id: 'mem_handoff_dsh',
    tags: ['handoff'],
    summary: '交接：dsh-memory v0.8',
    text: '项目：<PROJECT_ROOT>。',
    createdAt: NOW - 1 * DAY,
    updatedAt: NOW - 1 * DAY,
  })
  const wechat = mem({
    id: 'mem_handoff_wechat',
    tags: ['handoff'],
    summary: '微信桥已打通',
    text: '项目：<BRIDGE_DIR>。',
    createdAt: NOW - 2 * DAY,
    updatedAt: NOW - 2 * DAY,
  })
  const results = gradeAll([row(dsh), row(wechat)], { query: '交接' })
  assert.ok(!results[0].flags.includes('superseded'))
  assert.ok(!results[1].flags.includes('superseded'))
})

test('重复正文：最新一条正常，旧条标 duplicate 并最多需谨慎', () => {
  const older = mem({
    id: 'mem_dup_old',
    summary: '旧摘要',
    text: '完全相同的正文',
    createdAt: NOW - 4 * DAY,
    updatedAt: NOW - 4 * DAY,
  })
  const latest = mem({
    id: 'mem_dup_new',
    summary: '新摘要',
    text: '完全相同的正文',
    createdAt: NOW - 1 * DAY,
    updatedAt: NOW - 1 * DAY,
  })
  const [oldResult, newResult] = gradeAll([row(older), row(latest)], { query: '正文' })
  assert.equal(newResult.grade, 'cite')
  assert.ok(!newResult.flags.includes('duplicate'))
  assert.equal(oldResult.grade, 'cautious')
  assert.ok(oldResult.flags.includes('duplicate'))
  assert.match(oldResult.reason, /#mem_dup_new/)
})

test('同主题高相似且旧条目超过 30 天 → possible-superseded 并降一级', () => {
  const older = mem({
    id: 'mem_status_old',
    kind: 'semantic',
    tags: ['项目'],
    summary: 'dsh-memory 项目现状：v0.7.0，140 项测试',
    text: '旧的现状正文：v0.7.0，140 项测试。',
    updatedAt: NOW - 60 * DAY,
    createdAt: NOW - 60 * DAY,
  })
  const latest = mem({
    id: 'mem_status_new',
    kind: 'semantic',
    tags: ['项目'],
    summary: 'dsh-memory 项目现状：v0.8.0，147 项测试',
    text: '新的现状正文：v0.8.0，147 项测试。',
    updatedAt: NOW - 1 * DAY,
    createdAt: NOW - 1 * DAY,
  })
  const [result] = gradeAll([row(older)], { query: '项目现状', pool: [older, latest] })
  assert.ok(result.flags.includes('possible-superseded'))
  assert.equal(result.grade, 'cautious')
  assert.match(result.reason, /#mem_status_new/)
})

test('两条都强匹配、同主题、关键版本/数字不同 → possible-conflict，最多需谨慎', () => {
  const older = mem({
    id: 'mem_conflict_a',
    tags: ['项目'],
    summary: 'dsh-memory 版本 v0.7.1，140 项测试',
    text: '旧口径：v0.7.1，140 项测试。',
    updatedAt: NOW - 4 * DAY,
    createdAt: NOW - 10 * DAY,
  })
  const newer = mem({
    id: 'mem_conflict_b',
    tags: ['项目'],
    summary: 'dsh-memory 版本 v0.8.0，147 项测试',
    text: '新口径：v0.8.0，147 项测试。',
    updatedAt: NOW - 2 * DAY,
    createdAt: NOW - 8 * DAY,
  })
  const results = gradeAll([row(older), row(newer)], { query: 'dsh-memory 版本' })
  for (const result of results) {
    assert.ok(result.flags.includes('possible-conflict'))
    assert.notEqual(result.grade, 'cite')
    assert.match(result.reason, /可能冲突/)
  }
})

test('scope 权重：同会话 1.0、同工作区 0.92、全局 0.78、其它 0.65', () => {
  assert.equal(scopeWeightOf(mem({ scope: 'session', sessionId: 's1' }), { sessionId: 's1' }), 1)
  assert.equal(scopeWeightOf(mem({ scope: 'session', sessionId: 's1' }), { sessionId: 's2' }), 0.65)
  assert.equal(scopeWeightOf(mem({ scope: 'workspace', workspace: 'S:\\ws' }), { workspace: 'S:\\ws' }), 0.92)
  assert.equal(scopeWeightOf(mem({ scope: 'workspace', workspace: 'S:\\ws' }), { workspace: 'S:\\other' }), 0.65)
  assert.equal(scopeWeightOf(mem({ scope: 'global' }), {}), 0.78)
})

test('严格度：只调阈值，不改变特征计算', () => {
  const borderline = { summaryCoverage: 0.7, bodyCoverage: 0.5, charCoverage: 0.5 }
  const standard = gradeAll([row(mem(), borderline)], { strictness: 'standard' })[0]
  const strict = gradeAll([row(mem(), borderline)], { strictness: 'strict' })[0]
  assert.equal(standard.grade, 'cite')
  assert.equal(strict.grade, 'cautious')
  assert.equal(standard.confidence, strict.confidence)
  assert.ok(STRICTNESS.strict.cite > STRICTNESS.standard.cite)
})

test('标签精确命中会给 queryFit 加成，问句里的剩余词不拖垮强标签', () => {
  const item = mem({ tags: ['部署'], summary: '数据与配置位置', text: '这里不写部署两个字' })
  const [result] = gradeAll([row(item, features({
    summaryCoverage: 1 / 3,
    bodyCoverage: 0,
    charCoverage: 0.5,
    tagExact: true,
  }))], { query: '部署走哪' })
  assert.ok(result.queryFit >= 0.55)
  assert.equal(result.grade, 'cite')
})

test('查询版本与条目版本不同 → 版本不符，不判可引用', () => {
  const item = mem({ summary: 'dsh-memory 版本 v0.7.2', text: '当前版本是 v0.7.2。' })
  const [result] = gradeAll([row(item, features())], { query: 'dsh-memory v0.8.0' })
  assert.equal(result.grade, 'associate')
  assert.ok(result.flags.includes('version-mismatch'))
  assert.match(result.reason, /版本不符/)
})

test('同项目 handoff 用全角括号写路径也能正确取代', () => {
  const older = mem({
    id: 'mem_video_old',
    tags: ['handoff'],
    summary: '交接：字幕插件 v0.1.0',
    text: '项目：<WORKSPACE>\\demo-project（示例 Host 插件）',
    createdAt: NOW - 3 * DAY,
    updatedAt: NOW - 3 * DAY,
  })
  const latest = mem({
    id: 'mem_video_new',
    tags: ['handoff'],
    summary: '最新交接：字幕插件验证完成',
    text: '项目：<WORKSPACE>\\demo-project（v0.1.0）',
    createdAt: NOW - 1 * DAY,
    updatedAt: NOW - 1 * DAY,
  })
  const [oldResult, newResult] = gradeAll([row(older), row(latest)], { query: '最新交接' })
  assert.ok(oldResult.flags.includes('superseded'))
  assert.match(oldResult.reason, /#mem_video_new/)
  assert.ok(!newResult.flags.includes('superseded'))
})

test('用户反馈：标不对/已过时都直接仅联想，置信度归零', () => {
  const wrong = gradeAll([row(mem({
    feedback: { kind: 'wrong', at: NOW - DAY },
  }), features())])[0]
  assert.equal(wrong.grade, 'associate')
  assert.equal(wrong.confidence, 0)
  assert.ok(wrong.flags.includes('user-rejected'))
  assert.match(wrong.reason, /标记过这条不对/)

  const stale = gradeAll([row(mem({
    invalidAt: NOW - 1,
    feedback: { kind: 'stale', at: NOW - DAY },
  }), features())])[0]
  assert.equal(stale.grade, 'associate')
  assert.equal(stale.confidence, 0)
  assert.ok(stale.flags.includes('user-marked-stale'))
  assert.match(stale.reason, /标记过这条已过时/)
})

test('别名命中：中文问法命中英文名条目时带 alias-hit', () => {
  const item = mem({ summary: 'dsh-memory 项目现状', text: '当前版本 v0.8.2' })
  const [result] = gradeAll([row(item, features({
    summaryCoverage: 0,
    bodyCoverage: 0,
    charCoverage: 0,
    aliasHit: true,
  }))], { query: '记忆插件现在什么版本' })
  assert.ok(result.queryFit >= 0.25)
  assert.ok(result.flags.includes('alias-hit'))
  assert.match(result.reason, /别名命中/)
})

test('30 天内的状态更新：关键版本不同也标 possible-superseded', () => {
  const older = mem({
    id: 'mem_status_old',
    kind: 'semantic',
    tags: ['项目'],
    summary: '项目状态：v0.7.2，140 项测试',
    text: '旧状态正文：v0.7.2，140 项测试。',
    updatedAt: NOW - 5 * DAY,
    createdAt: NOW - 20 * DAY,
  })
  const newer = mem({
    id: 'mem_status_new',
    kind: 'semantic',
    tags: ['项目'],
    summary: '项目状态：v0.8.0，147 项测试',
    text: '新状态正文：v0.8.0，147 项测试。',
    updatedAt: NOW - 1 * DAY,
    createdAt: NOW - 10 * DAY,
  })
  const [result] = gradeAll([row(older)], { query: '项目状态', pool: [older, newer] })
  assert.ok(result.flags.includes('possible-superseded'))
  assert.match(result.reason, /#mem_status_new/)
  assert.notEqual(result.grade, 'cite')
})

test('近重复：正文高度相似但不同，旧条标 duplicate', () => {
  const older = mem({
    id: 'mem_near_old',
    summary: '部署流程 v1',
    text: '部署流程第一步：备份数据库；第二步：上传文件；第三步：重启服务。',
    updatedAt: NOW - 2 * DAY,
    createdAt: NOW - 2 * DAY,
  })
  const newer = mem({
    id: 'mem_near_new',
    summary: '部署流程 v2',
    text: '部署流程第一步：备份数据库；第二步：上传文件；第三步：重启服务并验证。',
    updatedAt: NOW - 1 * DAY,
    createdAt: NOW - 1 * DAY,
  })
  const [oldResult, newResult] = gradeAll([row(older), row(newer)], { query: '部署流程' })
  assert.ok(oldResult.flags.includes('duplicate'))
  assert.match(oldResult.reason, /#mem_near_new/)
  assert.ok(!newResult.flags.includes('duplicate'))
})

test('冲突关键事实可从正文前 300 字识别', () => {
  const older = mem({
    id: 'mem_conflict_body_a',
    tags: ['项目'],
    summary: '项目状态',
    text: '当前版本 v0.7.2，140 项测试。',
    updatedAt: NOW - 4 * DAY,
    createdAt: NOW - 10 * DAY,
  })
  const newer = mem({
    id: 'mem_conflict_body_b',
    tags: ['项目'],
    summary: '项目状态',
    text: '当前版本 v0.8.0，147 项测试。',
    updatedAt: NOW - 2 * DAY,
    createdAt: NOW - 8 * DAY,
  })
  const results = gradeAll([row(older), row(newer)], { query: '项目状态' })
  assert.ok(results[0].flags.includes('possible-conflict'))
  assert.ok(results[1].flags.includes('possible-conflict'))
})

test('旧数据/缺字段：缺时间降级、空条目返回仅联想、旧调用不崩', () => {
  const noTime = gradeHit({
    item: mem({ updatedAt: 0, createdAt: 0 }),
    score: 1,
    matchedBy: ['摘要:测试'],
    now: NOW,
  })
  assert.equal(noTime.grade, 'associate')
  assert.match(noTime.reason, /缺少更新时间/)

  const missing = gradeHit({ item: null, now: NOW })
  assert.equal(missing.grade, 'associate')
  assert.match(missing.reason, /没有条目信息/)

  // v0.7.2 的调用只传 score/matchedBy，没有 features：补保守特征后仍能工作。
  const legacy = gradeHit({
    item: mem({ summary: '部署走 S 盘' }),
    score: 1.2,
    matchedBy: ['摘要:部署'],
    now: NOW,
  })
  assert.equal(legacy.grade, 'cite')
  assert.equal(legacy.features.summaryCoverage, 1)
})

test('queryFitOf：摘要权重最高，exact 有加分，结果夹在 0–1', () => {
  const summaryOnly = queryFitOf(features({ summaryCoverage: 1, bodyCoverage: 0, charCoverage: 0 }))
  const bodyOnly = queryFitOf(features({ summaryCoverage: 0, bodyCoverage: 1, charCoverage: 0 }))
  assert.ok(summaryOnly > bodyOnly)
  assert.ok(queryFitOf(features({ summaryCoverage: 1, bodyCoverage: 1, charCoverage: 1, exact: true })) <= 1)
  assert.equal(GRADE_ORDER.join(','), 'associate,cautious,cite')
})

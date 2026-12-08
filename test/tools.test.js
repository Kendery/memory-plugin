import test from 'node:test'
import assert from 'node:assert/strict'
import { mkdtemp } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'

import { openStore } from '../src/store/index.js'
import { createCandidateStore } from '../src/candidates.js'
import { resolveConfig } from '../src/config.js'
import { buildTools } from '../src/tools.js'
import { createWeeklyService } from '../src/weekly.js'
import { dayRange } from '../src/daily.js'

const defineTool = (definition) => definition

async function setup(contextValue = { sessionId: 'session-1', workspace: 'S:\\ws' }, gradingValue = null, extra = {}) {
  const dir = await mkdtemp(join(tmpdir(), 'dsh-memory-tools-'))
  const file = join(dir, 'memories.json')
  const store = openStore({ path: file })
  const candidates = createCandidateStore(join(dirname(file), 'candidates.json'))
  const options = resolveConfig({ path: file })
  const consolidator = { runOnce: async () => ({ ok: true, added: 2, autoWritten: 1, proposed: 1, rejected: 0, found: 2, rawChars: 120 }) }
  const audit = { entries: [], append(entry) { this.entries.push(entry) } }
  let context = contextValue
  const tools = buildTools({
    defineTool, store, candidates, options, consolidator, audit,
    context: () => context,
    grading: gradingValue ? () => gradingValue : undefined,
    ...extra,
  })
  return { dir, file, store, candidates, consolidator, tools, audit, setContext: (next) => { context = next } }
}

test('注册 22 个工具，名字固定', async () => {
  const { tools } = await setup()
  assert.deepEqual(Object.keys(tools).sort(), [
    'archiveHistory', 'archiveList', 'archiveProject', 'archiveRestore',
    'daily', 'distill', 'feedback', 'forget', 'handoff', 'list', 'miss', 'propose', 'read', 'resolve',
    'restore', 'review', 'search', 'timeline', 'trash', 'update', 'weekly', 'write',
  ])
})

test('memory_weekly：generate / status 走周报服务', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'dsh-memory-tools-weekly-'))
  const store = openStore({ path: join(dir, 'memories.json') })
  store.add({
    text: '【每日记忆】11 月 24 日 周一：把周报做了\n主题：周报',
    summary: '11 月 24 日 周一',
    source: 'diary',
    scope: 'global',
    namespace: 'owner',
    topicKey: 'daily_2026-11-24@TESTPC',
    createdAt: dayRange('2026-11-24').end - 1,
  })
  const weekly = createWeeklyService({ store, dir, now: () => new Date(2026, 11, 1, 9).getTime() })
  const { tools } = await setup(undefined, null, { weekly })
  const generated = await tools.weekly.execute({ action: 'generate', week: 'last' })
  assert.equal(generated.ok, true)
  assert.match(generated.message, /已生成/)
  const status = await tools.weekly.execute({ action: 'status' })
  assert.match(status.message, /周报：1 条/)
  const listed = await tools.weekly.execute({ action: 'list' })
  assert.equal(listed.count, 1)
})

test('memory_distill 把巩固结果转成一句话', async () => {
  const { tools } = await setup()
  const result = await tools.distill.execute({})
  assert.equal(result.ok, true)
  assert.match(result.message, /直写 1 条/)
  assert.match(result.message, /待审 1 条/)
})

test('memory_handoff：写成带 handoff/交接 标签的全局记忆，并自动补前缀', async () => {
  const { tools, store } = await setup()
  const result = await tools.handoff.execute({
    summary: '记忆插件 v0.5 交接',
    text: '结论：交接功能已加；待办：写文档；下次：验证新会话能看到。',
  })
  assert.match(result.message, /已交接/)
  const item = store.get(result.id)
  assert.equal(item.scope, 'global')
  assert.deepEqual(item.tags.slice(0, 2), ['handoff', '交接'])
  assert.ok(item.tags.some((tag) => /^ws:[0-9a-f]{12}$/.test(tag)), '新交接应带工作区标签')
  assert.equal(item.kind, 'procedural')
  assert.match(item.summary, /^最新交接：/)
})

test('memory_handoff：换工作区不取代别的项目交接', async () => {
  const { tools, store, setContext } = await setup({ sessionId: 's1', workspace: 'S:\\ws\\a' })
  const first = await tools.handoff.execute({ summary: 'A 项目', text: 'A 项目的交接正文' })
  setContext({ sessionId: 's2', workspace: 'S:\\ws\\b' })
  const second = await tools.handoff.execute({ summary: 'B 项目', text: 'B 项目的交接正文' })

  assert.equal(store.get(first.id).possibleSupersededBy, '')
  assert.equal(store.get(second.id).possibleSupersededBy, '')
})

test('memory_handoff：新交接给上一条写 possibleSupersededBy，历史仍可搜索', async () => {
  const { tools, store } = await setup()
  const first = await tools.handoff.execute({ summary: '第一次', text: '第一段交接正文' })
  await new Promise((resolve) => setTimeout(resolve, 5))
  const second = await tools.handoff.execute({ summary: '第二次', text: '第二段交接正文' })
  const old = store.get(first.id)
  assert.equal(old.possibleSupersededBy, second.id)
  assert.ok(old.possibleSupersededAt > 0)
  assert.equal(store.get(second.id).possibleSupersededBy, '')
  assert.equal(store.count(), 2)
})

test('memory_write / memory_propose：密钥内容被拒绝', async () => {
  const { tools, store, candidates } = await setup()
  await assert.rejects(
    () => tools.write.execute({ text: 'api_key = sk-abcdefghijklmnop' }),
    /密钥|口令/,
  )
  await assert.rejects(() => tools.propose.execute({ text: '密码：hunter2' }), /密钥|口令/)
  assert.equal(store.count(), 0)
  assert.equal(candidates.count(), 0)
})

test('memory_write：tags/aliases 里的密钥与超长摘要也拒绝', async () => {
  const { tools, store } = await setup()
  await assert.rejects(
    () => tools.write.execute({ text: '正文干净', tags: 'sk-abcdefghijklmnop' }),
    /密钥|口令/,
  )
  await assert.rejects(
    () => tools.write.execute({ text: '正文干净', aliases: 'api_key=abcdefghijklmnop' }),
    /密钥|口令/,
  )
  await assert.rejects(
    () => tools.write.execute({ text: '正文干净', summary: '摘'.repeat(201) }),
    /summary|摘要|上限/,
  )
  assert.equal(store.count(), 0)
})

test('memory_handoff：同文重复交接会刷新为最新', async () => {
  const { tools, store } = await setup()
  const first = await tools.handoff.execute({ summary: '第一次', text: '同一段交接正文' })
  const firstUpdated = store.get(first.id).updatedAt
  await new Promise((resolve) => setTimeout(resolve, 5))
  const second = await tools.handoff.execute({ summary: '第二次', text: '同一段交接正文' })
  assert.equal(second.id, first.id)
  assert.ok(store.get(second.id).updatedAt > firstUpdated)
  assert.match(store.get(second.id).summary, /第二次/)
})

test('工具优先使用 exec 里的会话上下文', async () => {
  const { tools, store } = await setup({ sessionId: 'session-A', workspace: 'S:\\wsA' })
  const written = await tools.write.execute(
    { text: 'B 会话的写入', scope: 'session' },
    { agent: { session: { id: 'session-B' } } },
  )
  const item = store.get(written.id)
  assert.equal(item.scope, 'session')
  assert.equal(item.sessionId, 'session-B')
  assert.equal(item.originSessionId, 'session-B')
})

test('memory_search：查询词过长直接拒绝', async () => {
  const { tools } = await setup()
  await assert.rejects(() => tools.search.execute({ query: 'x'.repeat(501) }), /query 过长/)
})

test('memory_write/update：每条 aliases 可写可改，read 显示使用次数', async () => {
  const { tools, store } = await setup()
  const written = await tools.write.execute({
    text: '部署走 S 盘，不碰 C 盘',
    summary: '部署位置',
    aliases: '数据盘, 部署盘',
  })
  const item = store.get(written.id)
  assert.deepEqual(item.aliases, ['数据盘', '部署盘'])

  const read = await tools.read.execute({ id: item.id })
  assert.match(read.rendered, /别名：数据盘, 部署盘/)
  assert.match(read.rendered, /使用 1 次/)
  assert.equal(store.get(item.id).useCount, 1)

  await tools.update.execute({ id: item.id, aliases: 'S盘' })
  assert.deepEqual(store.get(item.id).aliases, ['s盘'])
})

test('memory_update：why 进审计，只记摘要与哈希，不抄正文', async () => {
  const { tools, store, audit } = await setup()
  const written = await tools.write.execute({ text: '旧正文，含具体安排', summary: '旧摘要' })
  await tools.update.execute({ id: written.id, text: '新正文，安排改了', summary: '新摘要', why: '用户说安排变了' })
  const entry = audit.entries.find((row) => row.action === 'memory.update')
  assert.ok(entry)
  assert.equal(entry.detail.why, '用户说安排变了')
  assert.equal(entry.detail.before.summary, '旧摘要')
  assert.equal(entry.detail.after.summary, '新摘要')
  assert.ok(entry.detail.before.textHash)
  assert.ok(entry.detail.after.textHash)
  assert.notEqual(entry.detail.before.textHash, entry.detail.after.textHash)
  assert.ok(!JSON.stringify(entry).includes('旧正文，含具体安排'))
})

test('memory_update：联系人会话的修改不写全局审计', async () => {
  const { tools, store, audit, setContext } = await setup({ sessionId: 'wechat-a', workspace: '', contact: true, principal: 'contact:wxid_a' })
  const item = store.add({ text: '联系人私密', scope: 'session', sessionId: 'wechat-a' }).item
  await tools.update.execute({ id: item.id, summary: '改过的私密摘要', why: '私密原因' })
  assert.equal(audit.entries.some((row) => row.action === 'memory.update'), false)
})

test('memory_write：近重复默认提示，force 才新建', async () => {
  const { tools, store } = await setup()
  const first = await tools.write.execute({
    text: '部署走 S 盘，不碰 C 盘',
    summary: '部署走 S 盘',
  })
  const similar = await tools.write.execute({
    text: '部署走 S 盘，不碰 C 盘。',
    summary: '部署走 S 盘',
  })
  assert.equal(similar.status, 'similar')
  assert.equal(similar.id, first.id)
  assert.equal(store.count(), 1)

  const forced = await tools.write.execute({
    text: '部署走 S 盘，不碰 C 盘。',
    summary: '部署走 S 盘',
    force: true,
  })
  assert.ok(forced.id)
  assert.equal(store.count(), 2)
})

test('memory_feedback：confirm/wrong/clear 写历史与 sessionId', async () => {
  const { tools, store } = await setup()
  const written = await tools.write.execute({ text: '反馈工具测试' })
  const confirmed = await tools.feedback.execute({ id: written.id, kind: 'confirm', note: '有用' })
  assert.equal(confirmed.item.feedback.kind, 'confirm')
  assert.equal(confirmed.item.feedbackHistory[0].kind, 'confirm')
  assert.equal(confirmed.item.feedbackHistory[0].note, '有用')
  assert.equal(confirmed.item.feedbackHistory[0].sessionId, 'session-1')

  const cleared = await tools.feedback.execute({ id: written.id, kind: 'clear' })
  assert.equal(cleared.item.feedback, null)
  assert.equal(store.get(written.id).feedbackHistory.length, 2)

  // 先标过时，再确认有用：应恢复失效前的状态。
  await tools.feedback.execute({ id: written.id, kind: 'stale' })
  assert.ok(store.get(written.id).invalidAt > 0)
  const revived = await tools.feedback.execute({ id: written.id, kind: 'confirm' })
  assert.equal(revived.item.feedback.kind, 'confirm')
  assert.equal(revived.item.invalidAt, null)
})

test('标错后再次记住同文会新建，不命中隐藏的旧条目', async () => {
  const { tools, store } = await setup()
  const first = await tools.write.execute({ text: '标错后重记的内容' })
  await tools.feedback.execute({ id: first.id, kind: 'wrong' })
  const second = await tools.write.execute({ text: '标错后重记的内容' })
  assert.equal(second.deduped, false)
  assert.notEqual(second.id, first.id)
  assert.equal(store.count(), 2)
})

test('memory_resolve：winner 保留，loser 失效并互链', async () => {
  const { tools, store } = await setup()
  const winner = await tools.write.execute({ text: '版本 A' })
  const loser = await tools.write.execute({ text: '版本 B' })
  const result = await tools.resolve.execute({ winnerId: winner.id, loserId: loser.id })
  assert.equal(result.updated, true)
  const kept = store.get(winner.id)
  const dropped = store.get(loser.id)
  assert.equal(kept.invalidAt, null)
  assert.ok(dropped.invalidAt > 0)
  assert.ok(dropped.links.includes(winner.id))
  assert.ok(kept.links.includes(loser.id), 'winner 也应反向链接 loser')
  assert.equal(dropped.feedbackHistory.at(-1).kind, 'superseded')
})

test('memory_update：evidence 可编辑、可清空', async () => {
  const { tools, store } = await setup()
  const written = await tools.write.execute({ text: '证据编辑测试', evidence: '用户原话' })
  await tools.update.execute({ id: written.id, evidence: '新的摘录' })
  assert.equal(store.get(written.id).evidence.quote, '新的摘录')
  const read = await tools.read.execute({ id: written.id })
  assert.match(read.rendered, /新的摘录/)

  await tools.update.execute({ id: written.id, evidence: '' })
  assert.equal(store.get(written.id).evidence, null)
})

test('memory_search：最新交接可引用，同项目旧交接被取代', async () => {
  const { tools, store } = await setup()
  const now = Date.now()
  store.importItems([
    {
      id: 'mem_handoff_old',
      kind: 'procedural',
      scope: 'global',
      summary: '最新交接：dsh-memory v0.7 已完成',
      text: '项目：<PROJECT_ROOT>，旧交接正文。',
      tags: ['handoff'],
      source: 'chat',
      createdAt: now - 3 * 86_400_000,
      updatedAt: now - 3 * 86_400_000,
    },
    {
      id: 'mem_handoff_new',
      kind: 'procedural',
      scope: 'global',
      summary: '最新交接：dsh-memory v0.8 已完成',
      text: '项目：<PROJECT_ROOT>，新交接正文。',
      tags: ['handoff'],
      source: 'chat',
      createdAt: now - 86_400_000,
      updatedAt: now - 86_400_000,
    },
  ])
  const result = await tools.search.execute({ query: '最新交接', includeSuperseded: true })
  const byId = new Map(result.rows.map((row) => [row.id, row]))
  assert.equal(byId.get('mem_handoff_new').grade, 'cite')
  assert.equal(byId.get('mem_handoff_old').grade, 'associate')
  assert.ok(byId.get('mem_handoff_old').flags.includes('superseded'))
  assert.match(byId.get('mem_handoff_old').gradeReason, /#mem_handoff_new/)
})

test('memory_search：默认折叠被取代的旧交接，includeSuperseded 才展开', async () => {
  const { tools, store } = await setup()
  const now = Date.now()
  store.importItems([
    {
      id: 'mem_handoff_old2',
      kind: 'procedural',
      scope: 'global',
      summary: '最新交接：dsh-memory v0.7 已完成',
      text: '项目：<PROJECT_ROOT>，旧交接正文。',
      tags: ['handoff'],
      source: 'chat',
      createdAt: now - 3 * 86_400_000,
      updatedAt: now - 3 * 86_400_000,
    },
    {
      id: 'mem_handoff_new2',
      kind: 'procedural',
      scope: 'global',
      summary: '最新交接：dsh-memory v0.8 已完成',
      text: '项目：<PROJECT_ROOT>，新交接正文。',
      tags: ['handoff'],
      source: 'chat',
      createdAt: now - 86_400_000,
      updatedAt: now - 86_400_000,
    },
  ])
  const folded = await tools.search.execute({ query: '最新交接' })
  assert.deepEqual(folded.rows.map((row) => row.id), ['mem_handoff_new2'])
  assert.equal(folded.hiddenSuperseded, 1)
  assert.match(folded.rendered, /已折叠 1 条/)

  const all = await tools.search.execute({ query: '最新交接', includeSuperseded: true })
  assert.equal(all.rows.length, 2)
  assert.equal(all.hiddenSuperseded, 0)

  // 历史查询（「以前」）保留旧交接，不折叠。
  const history = await tools.search.execute({ query: '以前 v0.7 交接' })
  assert.ok(history.rows.some((row) => row.id === 'mem_handoff_old2'))
})

test('memory_search：输出查询意图与置信度依据', async () => {
  const { tools } = await setup()
  await tools.write.execute({ text: '项目部署走 S 盘', summary: '部署走 S 盘' })
  const result = await tools.search.execute({ query: '现在部署走哪' })
  assert.equal(result.intent, 'current')
  assert.match(result.rendered, /查询意图：当前/)
  assert.match(result.rendered, /置信度 \d+%/)
  assert.match(result.rendered, /依据：/)
})

test('memory_search：关闭 grading 时不返回等级字段，仍能检索', async () => {
  const { tools } = await setup(undefined, { enabled: false })
  await tools.write.execute({ text: '项目部署走 S 盘', summary: '部署走 S 盘' })
  const result = await tools.search.execute({ query: '部署' })
  assert.equal(result.grading, false)
  assert.equal(result.intent, null)
  assert.equal(result.rows[0].grade, undefined)
  assert.doesNotMatch(result.rendered, /分级：可引用/)
  assert.match(result.rendered, /检索分级已关闭/)
  assert.match(result.rendered, /部署走 S 盘/)
})

test('证据链：写入带摘录，read 能核对；候选确认后保留证据', async () => {
  const { tools, store, candidates } = await setup()
  const written = await tools.write.execute({
    text: '日期统一用 ISO 8601',
    summary: '日期用 ISO',
    evidence: '用户说：以后日期都用 ISO',
  })
  const item = store.get(written.id)
  assert.equal(item.evidence.quote, '用户说：以后日期都用 ISO')
  assert.equal(item.evidence.sessionId, 'session-1')
  assert.ok(item.evidence.at > 0)

  const read = await tools.read.execute({ id: written.id })
  assert.match(read.rendered, /证据：/)
  assert.match(read.rendered, /摘录「用户说：以后日期都用 ISO」/)

  const proposed = await tools.propose.execute({
    text: '候选也带证据',
    summary: '候选证据',
    evidence: '用户原话：候选也要能核对',
  })
  assert.equal(candidates.get(proposed.id).evidence.quote, '用户原话：候选也要能核对')
  await tools.review.execute({ action: 'keep', ids: proposed.id })
  const kept = store.list().find((entry) => entry.text === '候选也带证据')
  assert.equal(kept.evidence.quote, '用户原话：候选也要能核对')
})

test('写入 → 检索 → 读全文 → 置顶 → 删除 全链路', async () => {
  const { tools } = await setup()
  const written = await tools.write.execute({
    text: '插件数据默认落在 <DSH_HOME>\\storages\\dsh-memory',
    summary: '记忆默认存 S 盘',
    kind: 'procedural',
    scope: 'project',
    tags: '部署, 存储',
  })
  assert.match(written.message, /已记住/)
  assert.match(written.message, /\[程序\]/)
  const id = written.id

  const searched = await tools.search.execute({ query: '记忆默认存在哪' })
  assert.equal(searched.count, 1)
  assert.equal(searched.rows[0].id, id)
  assert.equal(searched.rows[0].grade, 'cite')
  assert.equal(searched.rows[0].gradeLabel, '可引用')
  assert.ok(searched.rows[0].confidence >= 0.75)
  assert.ok(searched.rows[0].flags.includes('summary-hit'))
  assert.ok(searched.rows[0].features.summaryCoverage > 0)
  assert.match(searched.rows[0].gradeReason, /摘要命中/)
  assert.match(searched.rendered, /分级：可引用/)
  assert.match(searched.rendered, /置信度 \d+%/)
  assert.match(searched.rendered, /依据：/)
  assert.match(searched.rendered, /分级说明/)

  const read = await tools.read.execute({ id })
  assert.equal(read.found, true)
  assert.match(read.rendered, /<DSH_HOME>/)

  const updated = await tools.update.execute({ id, pinned: true, kind: 'semantic' })
  assert.equal(updated.updated, true)
  assert.equal(updated.item.pinned, true)
  assert.equal(updated.item.kind, 'semantic')

  const listed = await tools.list.execute({ pinned: true })
  assert.equal(listed.total, 1)

  assert.equal((await tools.forget.execute({ id })).forgotten, true)
  assert.equal((await tools.search.execute({ query: '记忆默认存在哪' })).count, 0)
})

test('memory_forget：清反向链接/同文候选并写审计', async () => {
  const { tools, store, candidates, audit } = await setup()
  const target = store.add({ text: '要被忘记的记忆', summary: '忘记' }).item
  const linked = store.add({ text: '引用了它的记忆', summary: '引用', links: [target.id] }).item
  const pointer = store.add({ text: '软指针指向它', summary: '指针' }).item
  store.update(pointer.id, { possibleSupersededBy: target.id, possibleSupersededAt: Date.now() })
  candidates.add({ text: '要被忘记的记忆', source: 'model' })

  const result = await tools.forget.execute({ id: target.id })
  assert.equal(result.forgotten, true)
  assert.equal(result.unlinked, 2)
  assert.equal(result.droppedCandidates, 1)
  assert.equal(store.get(target.id), null)
  assert.deepEqual(store.get(linked.id).links, [])
  assert.equal(store.get(pointer.id).possibleSupersededBy, '')
  assert.equal(candidates.list().length, 0)
  const entry = audit.entries.find((item) => item.action === 'memory.forget')
  assert.ok(entry, '缺少 memory.forget 审计')
  assert.equal(entry.target, target.id)
})

test('propose → review list → keep → 进入记忆库', async () => {
  const { tools, store, candidates } = await setup()
  const proposed = await tools.propose.execute({
    text: '用户偏好：日期统一用 ISO 8601',
    summary: '日期用 ISO',
    kind: 'semantic',
    reason: '用户说「以后日期都用 ISO」',
    confidence: 0.9,
    aliases: 'ISO日期',
  })
  assert.equal(proposed.status, 'proposed')
  assert.equal(store.count(), 0, '候选不该直接进记忆库')
  assert.equal(candidates.count(), 1)

  const listed = await tools.review.execute({ action: 'list' })
  assert.equal(listed.count, 1)
  assert.match(listed.message, /依据：用户说/)

  const kept = await tools.review.execute({ action: 'keep', ids: proposed.id })
  assert.equal(kept.kept, 1)
  assert.equal(store.count(), 1)
  assert.equal(candidates.count(), 0)
  assert.equal(store.list()[0].source, 'chat')
  assert.deepEqual(store.list()[0].aliases, ['iso日期'])
  assert.equal(store.list()[0].originSessionId, 'session-1')
  assert.ok(store.list()[0].reviewedAt > 0)
  assert.equal(store.list()[0].confirmedBy, 'owner')
})

test('propose 同文已在记忆里时不进候选', async () => {
  const { tools, store, candidates } = await setup()
  await tools.write.execute({ text: '已经记过的事实' })
  const again = await tools.propose.execute({ text: '已经记过的事实' })
  assert.equal(again.status, 'existing')
  assert.equal(candidates.count(), 0)
  assert.equal(store.count(), 1)
})

test('drop 与 drop_all 清空候选', async () => {
  const { tools, candidates } = await setup()
  const a = await tools.propose.execute({ text: '候选一' })
  await tools.propose.execute({ text: '候选二' })
  assert.equal((await tools.review.execute({ action: 'drop', ids: a.id })).dropped, 1)
  assert.equal(candidates.count(), 1)
  assert.equal((await tools.review.execute({ action: 'drop_all' })).dropped, 1)
  assert.equal(candidates.count(), 0)
})

test('keep_all 跳过已存在的同文', async () => {
  const { tools, store, candidates } = await setup()
  await tools.write.execute({ text: '重复的事实' })
  await tools.propose.execute({ text: '新的事实' })
  const raw = await tools.review.execute({ action: 'keep_all' })
  assert.equal(raw.kept, 1)
  assert.equal(store.count(), 2)
  assert.equal(candidates.count(), 0)
})

test('review 非法 action 与缺 ids 会报错', async () => {
  const { tools } = await setup()
  await assert.rejects(() => tools.review.execute({ action: 'wat' }), /action/)
  await assert.rejects(() => tools.review.execute({ action: 'keep' }), /需要 ids/)
})

test('重复写入返回 deduped 且不新增', async () => {
  const { tools, store } = await setup()
  await tools.write.execute({ text: '同一句话' })
  const again = await tools.write.execute({ text: '同一句话' })
  assert.equal(again.deduped, true)
  assert.equal(store.count(), 1)
})

test('update 不给任何字段直接报错；超长正文被拒绝', async () => {
  const { tools } = await setup()
  const { id } = await tools.write.execute({ text: '某条' })
  await assert.rejects(() => tools.update.execute({ id }), /至少传一个/)
  await assert.rejects(() => tools.write.execute({ text: 'x'.repeat(2100) }), /超过上限/)
})

test('scope=session：写入后别的会话看不见，本会话可见', async () => {
  const { tools, setContext } = await setup()
  const written = await tools.write.execute({ text: '只在这个会话里', scope: 'session' })
  assert.match(written.message, /会话/)
  assert.equal((await tools.list.execute({})).total, 1)

  setContext({ sessionId: 'session-2', workspace: 'S:\\ws' })
  assert.equal((await tools.list.execute({})).total, 0)
  assert.equal((await tools.search.execute({ query: '这个会话' })).count, 0)
  assert.equal((await tools.read.execute({ id: written.id })).found, false)

  setContext({ sessionId: 'session-1', workspace: 'S:\\ws' })
  assert.equal((await tools.list.execute({})).total, 1)
})

test('scope=workspace：同工作区可见，换工作区不可见', async () => {
  const { tools, setContext } = await setup()
  await tools.write.execute({ text: '只在这个工作区里', scope: 'workspace' })

  setContext({ sessionId: 'session-9', workspace: 'S:\\ws' })
  assert.equal((await tools.list.execute({})).total, 1)

  setContext({ sessionId: 'session-9', workspace: 'S:\\other' })
  assert.equal((await tools.list.execute({})).total, 0)
})

test('拿不到上下文时，非全局范围降级为全局', async () => {
  const { tools } = await setup({ sessionId: '', workspace: '' })
  const written = await tools.write.execute({ text: '没有上下文', scope: 'session' })
  assert.match(written.message, /降级为全局/)
  const listed = await tools.list.execute({})
  assert.equal(listed.total, 1)
  assert.equal(listed.page[0].scope, 'global')
})

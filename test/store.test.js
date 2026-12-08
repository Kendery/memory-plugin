import test from 'node:test'
import assert from 'node:assert/strict'
import { mkdtemp, readFile, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

import { defaultStorePath, openStore } from '../src/store/index.js'
import { createJsonStore } from '../src/store/json.js'
import {
  KINDS,
  deriveSummary,
  isExpired,
  normalizeAliases,
  normalizeEntry,
  normalizeFeedbackHistory,
  normalizeTags,
  simulateArchive,
  visibleEntries,
} from '../src/store/entry.js'

async function setup() {
  const dir = await mkdtemp(join(tmpdir(), 'dsh-memory-'))
  const file = join(dir, 'memories.json')
  const store = openStore({ path: file })
  return { dir, file, store }
}

test('写入带全字段，并且落盘可恢复', async () => {
  const { file, store } = await setup()
  const { item, deduped } = store.add({
    text: '部署走 S 盘，不碰 C 盘',
    kind: 'semantic',
    scope: 'global',
    tags: 'ops, 部署',
    links: ['mem_other'],
    strength: 0.8,
  })
  assert.equal(deduped, false)
  assert.match(item.id, /^mem_[0-9a-f]{10}$/)
  assert.equal(item.kind, 'semantic')
  assert.deepEqual(item.tags, ['ops', '部署'])
  assert.deepEqual(item.links, ['mem_other'])
  assert.equal(item.strength, 0.8)
  assert.equal(item.summary, '部署走 S 盘，不碰 C 盘')
  assert.equal(item.validFrom, null)
  assert.equal(item.invalidAt, null)

  const reopened = openStore({ path: file })
  assert.equal(reopened.count(), 1)
  assert.equal(reopened.get(item.id).kind, 'semantic')
})

test('编辑正文清除「不对」反馈并恢复强度；只改置顶不清反馈', async () => {
  const { store } = await setup()
  const { item } = store.add({ text: '旧正文', strength: 1 })
  store.update(item.id, {
    feedback: { kind: 'wrong', at: 10, note: '用户说不对', previousStrength: 0.7 },
    strength: 0,
  })
  const edited = store.update(item.id, { text: '新正文，结论正好相反' })
  assert.equal(edited.feedback, null)
  assert.equal(edited.strength, 0.7)
  assert.equal(edited.text, '新正文，结论正好相反')
  assert.match(edited.summary, /结论正好相反/)
  assert.equal(edited.feedbackHistory.at(-1).kind, 'clear')
  assert.match(edited.feedbackHistory.at(-1).note, /正文已修改/)

  // 只改置顶/标签，没有改正文：保留原来的反馈。
  const wrong = store.update(item.id, {
    feedback: { kind: 'wrong', at: 20, note: '还是不对', previousStrength: 0.7 },
    strength: 0,
  })
  const pinned = store.update(wrong.id, { pinned: true })
  assert.equal(pinned.feedback.kind, 'wrong')
})

test('kind 非法值归一成 semantic，strength 夹到 0–1', async () => {
  const { store } = await setup()
  const a = store.add({ text: 'a', kind: '乱写' })
  const b = store.add({ text: 'b', strength: 9 })
  const c = store.add({ text: 'c', strength: -3 })
  assert.equal(a.item.kind, 'semantic')
  assert.equal(b.item.strength, 1)
  assert.equal(c.item.strength, 0)
  assert.deepEqual(KINDS, ['episodic', 'semantic', 'procedural'])
})

test('生命周期推演：只列会被新阈值归档的条目，置顶/用过/已失效不受影响', () => {
  const now = 1_000_000_000_000
  const old = now - 100 * 86_400_000
  const item = (over) => normalizeEntry({
    text: 'x', summary: 'x', tags: [], createdAt: old, updatedAt: old, ...over,
  }, { now: () => now })
  const rows = simulateArchive([
    item({ id: 'mem_old', summary: '一百天没动' }),
    item({ id: 'mem_pinned', summary: '置顶', pinned: true }),
    item({ id: 'mem_used', summary: '用过', lastUsedAt: old, useCount: 3 }),
    item({ id: 'mem_gone', summary: '已失效', invalidAt: old }),
  ], { now, archiveAfterDays: 60 })
  assert.deepEqual(rows.map((row) => row.id), ['mem_old'])
  assert.equal(rows[0].nextLayer, 'archive')
  assert.ok(rows[0].daysIdle >= 100)

  // 阈值放宽到 180 天：一百天没动的条目重新留在活跃层。
  assert.deepEqual(simulateArchive([
    item({ id: 'mem_old' }),
  ], { now, archiveAfterDays: 180 }), [])
})

test('同一正文重复写入只留一条', async () => {
  const { store } = await setup()
  const first = store.add({ text: '  记住：日期用 ISO  ' })
  const second = store.add({ text: '记住：日期用 ISO' })
  assert.equal(second.deduped, true)
  assert.equal(second.item.id, first.item.id)
  assert.equal(store.count(), 1)
})

test('update 只改传入字段，改正文会重算摘要', async () => {
  const { store } = await setup()
  const { item } = store.add({ text: '旧正文', summary: '旧摘要', tags: 'a' })
  const updated = store.update(item.id, { text: '新正文内容' })
  assert.equal(updated.text, '新正文内容')
  assert.equal(updated.summary, '新正文内容')
  assert.equal(updated.tags[0], 'a')

  const pinned = store.update(item.id, { pinned: true })
  assert.equal(pinned.pinned, true)

  const procedural = store.update(item.id, { kind: 'procedural' })
  assert.equal(procedural.kind, 'procedural')

  assert.equal(store.update(item.id, { pinned: false }).pinned, false)
})

test('remove 删除并返回是否存在', async () => {
  const { store } = await setup()
  const { item } = store.add({ text: '要删的' })
  assert.equal(store.remove(item.id), true)
  assert.equal(store.remove(item.id), false)
  assert.equal(store.count(), 0)
})

test('外部编辑文件后，下一次 list() 能看到', async () => {
  const { file, store } = await setup()
  store.add({ text: '原始记忆' })
  const raw = JSON.parse(await readFile(file, 'utf8'))
  raw.items.push({
    id: 'mem_external01',
    kind: 'episodic',
    scope: 'global',
    summary: '手写的',
    text: '手写进文件的一条',
    tags: [],
    pinned: false,
    source: 'manual',
    createdAt: 1,
    updatedAt: 1,
  })
  await writeFile(file, JSON.stringify(raw), 'utf8')
  const ids = store.list().map((item) => item.id)
  assert.ok(ids.includes('mem_external01'))
})

test('坏文件不丢证据：改名备份后从空库开始', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'dsh-memory-'))
  const file = join(dir, 'memories.json')
  await writeFile(file, '{ 这不是 JSON', 'utf8')
  const store = createJsonStore(file)
  assert.equal(store.count(), 0)
  assert.equal(store.add({ text: '还能继续写' }).deduped, false)
})

test('normalizeEntry：空正文拒收，摘要自动截断，标签/别名归一化', () => {
  assert.equal(normalizeEntry({ text: '   ' }), null)
  assert.equal(deriveSummary('短句'), '短句')
  assert.ok(deriveSummary('字'.repeat(80)).endsWith('…'))
  assert.deepEqual(normalizeTags(['A', 'a ', 'B']), ['a', 'b'])
  assert.deepEqual(normalizeTags('x,y、z'), ['x', 'y', 'z'])
  assert.deepEqual(normalizeAliases('记忆插件, dsh-memory'), ['记忆插件', 'dsh-memory'])
  assert.deepEqual(normalizeEntry({ text: 'x', aliases: ['A', 'a'] }).aliases, ['a'])
})

test('反馈历史：只保留已知 kind 与最近 20 条', () => {
  const history = normalizeFeedbackHistory([
    { kind: 'confirm', at: 1, note: 'ok' },
    { kind: 'bogus', at: 2 },
    { kind: 'clear', at: 3 },
  ])
  assert.deepEqual(history.map((entry) => entry.kind), ['confirm', 'clear'])
  assert.equal(normalizeEntry({ text: 'x' }).feedbackHistory.length, 0)
})

test('touch：记录使用次数，5 分钟内去重，不改 updatedAt', async () => {
  const { store } = await setup()
  const { item } = store.add({ text: '使用计数测试' })
  const before = store.get(item.id).updatedAt
  assert.equal(store.touch([item.id], 1000), 1)
  const first = store.get(item.id)
  assert.equal(first.useCount, 1)
  assert.equal(first.lastUsedAt, 1000)
  assert.equal(first.updatedAt, before)

  assert.equal(store.touch([item.id], 2000), 0)
  assert.equal(store.touch([item.id], 1000 + 6 * 60_000), 1)
  assert.equal(store.get(item.id).useCount, 2)
})

test('touch：expose 与 read 分开计数，互不去重', async () => {
  const { store } = await setup()
  const { item } = store.add({ text: '召回覆盖测试' })
  assert.equal(store.touch([item.id], 1000, 'expose'), 1)
  const exposed = store.get(item.id)
  assert.equal(exposed.exposeCount, 1)
  assert.equal(exposed.readCount, 0)
  assert.equal(exposed.lastExposedAt, 1000)
  assert.equal(exposed.useCount, 1)

  // 同一分钟内的 read 不能被 expose 的去重挡掉。
  assert.equal(store.touch([item.id], 1500, 'read'), 1)
  const read = store.get(item.id)
  assert.equal(read.exposeCount, 1)
  assert.equal(read.readCount, 1)
  assert.equal(read.lastReadAt, 1500)
  assert.equal(read.useCount, 2)

  // 同一分钟的重复 read 去重。
  assert.equal(store.touch([item.id], 1800, 'read'), 0)
})

test('evidence：来源会话/时间/摘录归一化，超长截断，旧数据为 null', () => {
  const entry = normalizeEntry({
    text: 'x',
    evidence: { quote: '  用户原话  ', sessionId: ' s1 ', at: 123 },
  })
  assert.deepEqual(entry.evidence, { quote: '用户原话', sessionId: 's1', at: 123 })
  const long = normalizeEntry({ text: 'x', evidence: { quote: '字'.repeat(600) } })
  assert.equal(long.evidence.quote.length, 500)
  assert.equal(normalizeEntry({ text: 'x' }).evidence, null)
  assert.equal(normalizeEntry({ text: 'x', evidence: {} }).evidence, null)
})

test('isExpired 按 invalidAt 判断', () => {
  assert.equal(isExpired({ invalidAt: null }), false)
  assert.equal(isExpired({ invalidAt: 1000 }, 2000), true)
  assert.equal(isExpired({ invalidAt: 3000 }, 2000), false)
})

test('旧数据里的 project 范围迁移为 global', () => {
  const entry = normalizeEntry({ text: 'x', scope: 'project' })
  assert.equal(entry.scope, 'global')
  assert.equal(entry.workspace, '')
})

test('originSessionId 在改范围后仍保留', () => {
  const entry = normalizeEntry({ text: 'x', scope: 'session', sessionId: 's-1', originSessionId: 's-1' })
  assert.equal(entry.originSessionId, 's-1')
  const global = normalizeEntry({ ...entry, scope: 'global' })
  assert.equal(global.originSessionId, 's-1')
  assert.equal(global.sessionId, '')
})

test('visibleEntries：全局 / 工作区 / 会话 三档过滤', () => {  const items = [
    { id: 'g', scope: 'global' },
    { id: 'w1', scope: 'workspace', workspace: 'S:\\ws' },
    { id: 'w2', scope: 'workspace', workspace: 'S:\\other' },
    { id: 's1', scope: 'session', sessionId: 's-1' },
    { id: 's2', scope: 'session', sessionId: 's-2' },
  ]
  const ids = visibleEntries(items, { sessionId: 's-1', workspace: 'S:\\ws' }).map((item) => item.id)
  assert.deepEqual(ids, ['g', 'w1', 's1'])
  assert.deepEqual(visibleEntries(items, { sessionId: 's-1', workspace: 's:/WS/' }).map((item) => item.id), ['g', 'w1', 's1'])
  assert.deepEqual(visibleEntries(items, {}).map((item) => item.id), ['g'])
})

test('默认路径跟着 DSH_HOME 走', () => {  const old = process.env.DSH_HOME
  process.env.DSH_HOME = '<DSH_HOME>'
  try {
    assert.match(defaultStorePath(), /storages[\\/]dsh-memory[\\/]memories\.json$/)
  } finally {
    if (old === undefined) delete process.env.DSH_HOME
    else process.env.DSH_HOME = old
  }
})

test('importItems：保留 id 与时间戳，按 id 去重，整批落盘', async () => {
  const { file, store } = await setup()
  store.add({ text: '已有的', summary: '已有' })
  const existing = store.list()[0]

  const result = store.importItems([
    {
      id: 'mem_import01',
      kind: 'procedural',
      scope: 'global',
      summary: '导入的摘要',
      text: '导入的正文',
      tags: ['导入'],
      source: 'chat',
      createdAt: 1000,
      updatedAt: 2000,
    },
    { id: existing.id, text: '撞 id 的', createdAt: 1, updatedAt: 1 },
    { id: 'mem_import01', text: '输入内重复 id', createdAt: 1, updatedAt: 1 },
    { id: 'mem_toolong', text: '字'.repeat(30), createdAt: 1, updatedAt: 1 },
    { text: '没有 id', createdAt: 1, updatedAt: 1 },
  ], { maxTextChars: 10 })

  assert.equal(result.total, 5)
  assert.equal(result.imported, 2)
  assert.equal(result.skipped, 3)
  assert.deepEqual(result.errors.map((error) => error.reason), ['duplicate-id', 'duplicate-id', 'too-long'])

  const imported = store.get('mem_import01')
  assert.equal(imported.kind, 'procedural')
  assert.equal(imported.createdAt, 1000)
  assert.equal(imported.updatedAt, 2000)
  assert.deepEqual(imported.tags, ['导入'])

  const generated = store.list().find((item) => item.text === '没有 id')
  assert.match(generated.id, /^mem_[0-9a-f]{10}$/)

  const reopened = openStore({ path: file })
  assert.equal(reopened.count(), 3)
  assert.ok(reopened.get('mem_import01'))
})

test('importItems：超长 id 被拒绝，不会进入内存/UI', async () => {
  const { store } = await setup()
  const result = store.importItems([
    { id: 'x'.repeat(200), text: '超长 id 的正文' },
    { id: 'mem_ok', text: '正常 id' },
  ])
  assert.equal(result.imported, 1)
  assert.equal(store.count(), 1)
  assert.equal(store.get('x'.repeat(200)), null)
  assert.ok(result.errors.some((error) => error.reason === 'id-too-long'))
})

test('importItems：非数组直接报错，空正文跳过', async () => {
  const { store } = await setup()
  assert.throws(() => store.importItems('nope'), /必须是数组/)
  const result = store.importItems([{ id: 'mem_empty', text: '   ' }])
  assert.equal(result.imported, 0)
  assert.equal(result.skipped, 1)
  assert.equal(result.errors[0].reason, 'empty')
})

test('密钥检查覆盖 tags / aliases / links', async () => {
  const { store } = await setup()
  const isSecret = (error) => error?.code === 'secret-rejected'
  assert.throws(() => store.add({ text: '正文干净', tags: ['sk-abcdefghijklmnop'] }), isSecret)
  assert.throws(() => store.add({ text: '正文干净', aliases: ['api_key=abcdefghijklmnop'] }), isSecret)
  assert.throws(() => store.add({ text: '正文干净', links: ['ghp_abcdefghijklmnopqrstuvwxyz'] }), isSecret)

  const { item } = store.add({ text: '更新测试', tags: ['正常'] })
  assert.throws(() => store.update(item.id, { tags: ['token: abcdefghijk'] }), isSecret)
})

test('summary / tag / alias / link 超长会拒绝写入，旧数据读取时截断', async () => {
  const { store } = await setup()
  const isTooLong = (error) => error?.code === 'field-too-long'
  assert.throws(() => store.add({ text: '正文', summary: '摘'.repeat(201) }), isTooLong)
  assert.throws(() => store.add({ text: '正文2', tags: ['标'.repeat(41)] }), isTooLong)
  assert.throws(() => store.add({ text: '正文3', aliases: ['别'.repeat(61)] }), isTooLong)
  assert.throws(() => store.add({ text: '正文4', links: ['l'.repeat(121)] }), isTooLong)

  const old = normalizeEntry({
    text: '旧数据',
    summary: '摘'.repeat(300),
    tags: ['标'.repeat(100)],
    aliases: ['别'.repeat(100)],
    links: ['l'.repeat(300)],
  })
  assert.equal(old.summary.length, 200)
  assert.equal(old.tags[0].length, 40)
  assert.equal(old.aliases[0].length, 60)
  assert.equal(old.links[0].length, 120)
})

test('handoff 即使标了 sharedWithContacts 也不会变成共享', async () => {
  const { store } = await setup()
  const { item } = store.add({
    text: 'owner 的交接正文',
    summary: '最新交接：测试',
    tags: 'handoff,交接',
    scope: 'global',
    sharedWithContacts: true,
  })
  assert.equal(item.sharedWithContacts, false)
  assert.equal(store.get(item.id).sharedWithContacts, false)
})


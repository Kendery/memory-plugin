import test from 'node:test'
import assert from 'node:assert/strict'
import { existsSync } from 'node:fs'
import { mkdtemp, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

import { openStore } from '../src/store/index.js'
import { createCandidateStore } from '../src/candidates.js'
import { createSettingsStore } from '../src/settings.js'
import { resolveConfig } from '../src/config.js'
import { createApi } from '../src/api.js'
import { createPersonaStore } from '../src/personas.js'
import { createSessionStore } from '../src/sessions.js'
import { createUsageStore } from '../src/wechat/usage.js'
import { createBackupService } from '../src/backup.js'

async function setup({ sessionMeta = null, pressure = null, wechat = null, jiri = null, ownerContext = null, audit = null, backupEncryption = '' } = {}) {
  const dir = await mkdtemp(join(tmpdir(), 'dsh-memory-api-'))
  const file = join(dir, 'memories.json')
  const store = openStore({ path: file })
  const candidates = createCandidateStore(join(dir, 'candidates.json'))
  const settings = createSettingsStore(join(dir, 'settings.json'))
  const personas = createPersonaStore(join(dir, 'personas.json'))
  const sessions = createSessionStore(join(dir, 'sessions.json'))
  const usage = createUsageStore(join(dir, 'wechat-usage.json'))
  const backups = backupEncryption
    ? createBackupService(dir, {
      encryption: () => (settings.get().backup?.encrypt === true
        ? { enabled: true, passphrase: backupEncryption }
        : { enabled: false }),
    })
    : createBackupService(dir)
  const options = resolveConfig({ path: file })
  let last = ''
  let ctx = { sessionId: '', workspace: '' }
  const api = createApi({
    store, candidates, settings, options, personas, sessions, sessionMeta, pressure, wechat, jiri, usage, backups, audit,
    backfillUsage: async () => ({ ok: true, added: 0, duplicates: 0, sessions: 0, scanned: 0, sinceDays: 30 }),
    lastSession: () => last,
    context: () => ctx,
    ...(ownerContext ? { ownerContext } : {}),
  })
  async function call(body) {
    const request = new Request('http://localhost/api', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: typeof body === 'string' ? body : JSON.stringify(body),
    })
    const response = await api(request)
    return { status: response.status, body: await response.json() }
  }
  return {
    dir, store, candidates, settings, personas, sessions, usage, backups, audit, call, api,
    setLast: (id) => { last = id },
    setContext: (next) => { ctx = next },
  }
}

test('archive：create/list/history/status 使用 settings.archive.root', async () => {
  const { settings, call } = await setup()
  const root = await mkdtemp(join(tmpdir(), 'dsh-memory-archive-root-'))
  const source = await mkdtemp(join(tmpdir(), 'dsh-memory-archive-src-'))
  await writeFile(join(source, 'a.txt'), 'A', 'utf8')
  settings.set({ archive: { root } })

  const created = await call({ action: 'archive.create', source, reason: 'test' })
  assert.equal(created.status, 200)
  assert.equal(created.body.ok, true)
  assert.equal(created.body.unchanged, false)

  const list = await call({ action: 'archive.list' })
  assert.equal(list.status, 200)
  assert.equal(list.body.items.length, 1)
  assert.equal(list.body.items[0].id, created.body.projectId)

  const history = await call({ action: 'archive.history', projectId: created.body.projectId })
  assert.equal(history.status, 200)
  assert.equal(history.body.items.length, 1)
  assert.equal(history.body.items[0].reason, 'test')

  const status = await call({ action: 'archive.status' })
  assert.equal(status.status, 200)
  assert.equal(status.body.archive.projects, 1)
  assert.ok(status.body.archive.bytes > 0)

  const prune = await call({ action: 'archive.prune', projectId: created.body.projectId, dryRun: true })
  assert.equal(prune.status, 200)
  assert.equal(prune.body.deleted, 0)

  const invalidOpen = await call({ action: 'archive.open', projectId: '../etc' })
  assert.equal(invalidOpen.status, 400)
  assert.equal(invalidOpen.body.error.code, 'invalid-project')
})

test('storage.status：返回布局/物理文件计数；doctor 同步带 storage', async () => {
  const { call } = await setup()
  const res = await call({ action: 'storage.status' })
  assert.equal(res.status, 200)
  assert.equal(res.body.storage.layout, 'single')
  assert.equal(res.body.storage.adapter, 'json')
  const doc = await call({ action: 'doctor' })
  assert.equal(doc.body.doctor.storage.layout, 'single')
  assert.equal(doc.body.doctor.storage.status, null)
})

test('storage.legacy：plan 只读列出可删旧归档', async () => {
  const { dir, call } = await setup()
  const { writeFile, utimes } = await import('node:fs/promises')
  await writeFile(join(dir, 'settings.json'), '{}', 'utf8')
  const now = Date.now()
  for (const [name, days] of [['memories.json.legacy-old', 60], ['memories.json.legacy-mid', 40], ['memories.json.legacy-new', 1]]) {
    const file = join(dir, name)
    await writeFile(file, 'x', 'utf8')
    const at = new Date(now - days * 86_400_000)
    await utimes(file, at, at)
  }
  const res = await call({ action: 'storage.legacy.plan' })
  assert.equal(res.status, 200)
  assert.equal(res.body.plan.total, 3)
  assert.equal(res.body.plan.deleteCount, 1)
  assert.equal(res.body.plan.deleteBytes, 1)
  assert.ok(res.body.plan.rows.every((row) => typeof row.name === 'string' && !row.path))
  assert.ok(existsSync(join(dir, 'memories.json.legacy-mid')))
})

test('API 边界：破坏性操作只允许 owner；跨域 Origin 拒绝', async () => {
  const { call, api, setContext } = await setup()
  setContext({ sessionId: 'wechat-a', workspace: '', contact: true })
  const legacy = await call({ action: 'storage.legacy.clean' })
  assert.equal(legacy.status, 400)
  assert.equal(legacy.body.error.code, 'owner-only')

  const purge = await call({ action: 'contacts.purge', sessionId: 'wechat-a', dryRun: false, confirm: true })
  assert.equal(purge.status, 400)
  assert.equal(purge.body.error.code, 'owner-only')

  const budget = await call({ action: 'contacts.budget.get', sessionId: 'wechat-a' })
  assert.equal(budget.status, 400)
  assert.equal(budget.body.error.code, 'owner-only')

  setContext({ sessionId: '', workspace: '' })
  const request = new Request('http://localhost/api', {
    method: 'POST',
    headers: { 'content-type': 'application/json', origin: 'http://evil.example' },
    body: JSON.stringify({ action: 'list' }),
  })
  const response = await api(request)
  assert.equal(response.status, 403)
})

test('usage：summary / principal / backfill 接口', async () => {
  const { call, usage } = await setup()
  const at = Date.now()
  usage.addMany([
    { id: 's:1', principal: 'contact:wxid_a', at, inputTokens: 10, outputTokens: 5, source: 'session-log' },
    { id: 's:2', principal: 'owner', at, inputTokens: 20, outputTokens: 5, source: 'direct' },
  ])
  const all = await call({ action: 'usage.summary' })
  assert.equal(all.status, 200)
  assert.equal(all.body.summary.total.totalTokens, 40)
  assert.equal(all.body.summary.byPrincipal.length, 2)
  assert.equal(all.body.pricing.configured, false)

  const contact = await call({ action: 'usage.principal', principal: 'contact:wxid_a' })
  assert.equal(contact.status, 200)
  assert.equal(contact.body.summary.total.totalTokens, 15)

  const missing = await call({ action: 'usage.principal' })
  assert.equal(missing.status, 400)

  const backfill = await call({ action: 'usage.backfill' })
  assert.equal(backfill.status, 200)
  assert.equal(backfill.body.result.ok, true)
})

test('backup：create/list/drill 接口，list 只读展示加密口令来源', async () => {
  const { call, store, settings, dir } = await setup()
  store.add({ text: '备份接口测试一', summary: '一' })
  store.add({ text: '备份接口测试二', summary: '二' })
  const created = await call({ action: 'backup.create', reason: 'test' })
  assert.equal(created.status, 200)
  assert.ok(created.body.item.id)
  assert.equal(created.body.item.counts.memories, 2)
  const list = await call({ action: 'backup.list' })
  assert.equal(list.body.items.length, 1)
  assert.deepEqual(list.body.encryption, { enabled: false, source: 'none' })
  const drill = await call({ action: 'backup.drill' })
  assert.equal(drill.status, 200)
  assert.equal(drill.body.result.ok, true)
  assert.equal(drill.body.result.actual.count, 2)

  const previous = process.env.DSH_MEMORY_BACKUP_PASSPHRASE
  delete process.env.DSH_MEMORY_BACKUP_PASSPHRASE
  try {
    settings.set({ backup: { encrypt: true } })
    const enabled = await call({ action: 'backup.list' })
    assert.deepEqual(enabled.body.encryption, { enabled: true, source: 'none' })
    // 只读状态查询不应偷偷生成 backup-key。
    assert.equal(existsSync(join(dir, 'backup-key')), false)
    process.env.DSH_MEMORY_BACKUP_PASSPHRASE = 'api-env-pass'
    const fromEnv = await call({ action: 'backup.list' })
    assert.deepEqual(fromEnv.body.encryption, { enabled: true, source: 'env' })
  } finally {
    if (previous === undefined) delete process.env.DSH_MEMORY_BACKUP_PASSPHRASE
    else process.env.DSH_MEMORY_BACKUP_PASSPHRASE = previous
    settings.set({ backup: { encrypt: false } })
  }
})

test('backup：设置页开关打开后新备份加密、演练通过；关闭后恢复明文', async () => {
  const { call, store, settings } = await setup({ backupEncryption: 'settings-pass' })
  store.add({ text: '设置页加密开关测试', summary: '加密' })
  const previous = process.env.DSH_MEMORY_BACKUP_PASSPHRASE
  delete process.env.DSH_MEMORY_BACKUP_PASSPHRASE
  try {
    const setOn = await call({ action: 'settings.set', backup: { encrypt: true } })
    assert.equal(setOn.body.settings.backup.encrypt, true)
    assert.equal(setOn.body.settings.backup.encrypt, settings.get().backup.encrypt)

    const created = await call({ action: 'backup.create', reason: 'encrypted' })
    assert.equal(created.body.item.encrypted, true)
    const list = await call({ action: 'backup.list' })
    assert.deepEqual(list.body.encryption, { enabled: true, source: 'none' })
    const drill = await call({ action: 'backup.drill', id: created.body.item.id })
    assert.equal(drill.body.result.ok, true)
    assert.equal(drill.body.result.encrypted, true)

    await call({ action: 'settings.set', backup: { encrypt: false } })
    const plain = await call({ action: 'backup.create', reason: 'plain' })
    assert.equal(plain.body.item.encrypted, false)
  } finally {
    if (previous === undefined) delete process.env.DSH_MEMORY_BACKUP_PASSPHRASE
    else process.env.DSH_MEMORY_BACKUP_PASSPHRASE = previous
    settings.set({ backup: { encrypt: false } })
  }
})

test('list 空库；write 后能列出', async () => {
  const { call } = await setup()
  const empty = await call({ action: 'list' })
  assert.equal(empty.status, 200)
  assert.deepEqual(empty.body.items, [])

  const written = await call({ action: 'write', text: '页面写入的一条', summary: '页面写入', kind: 'semantic', tags: 'ui' })
  assert.equal(written.body.ok, true)
  assert.equal(written.body.item.summary, '页面写入')

  const listed = await call({ action: 'list' })
  assert.equal(listed.body.items.length, 1)
  assert.equal(listed.body.items[0].kindLabel, '语义')
})

test('list：每日记忆（source=diary）不混进记忆库列表与计数，search 也不返回', async () => {
  const { store, call } = await setup()
  store.add({ text: '普通记忆一条', summary: '普通记忆' })
  store.add({ text: '11 月 24 日 周二：这天聊了 22 句', summary: '11 月 24 日 周二', source: 'diary', scope: 'global', namespace: 'owner' })

  const listed = await call({ action: 'list' })
  assert.equal(listed.body.total, 1)
  assert.equal(listed.body.counts.all, 1)
  assert.ok(listed.body.items.every((item) => item.source !== 'diary'))

  const searched = await call({ action: 'search', query: '这天聊了' })
  assert.equal(searched.body.rows.length, 0)

  // 记忆库藏起来，但数据库里仍保留，daily.list 能读到。
  assert.equal(store.list().filter((item) => item.source === 'diary').length, 1)
})

test('list：时间筛选 updatedAfter 只返回近期更新，counts 仍按全库', async () => {
  const { store, call } = await setup()
  const now = Date.now()
  store.importItems([
    { id: 'mem_old_time', text: '十天前的记忆', summary: '十天前', createdAt: now - 10 * 86400000, updatedAt: now - 10 * 86400000 },
    { id: 'mem_new_time', text: '一小时前的记忆', summary: '一小时前', createdAt: now - 3600000, updatedAt: now - 3600000 },
  ])
  const res = await call({ action: 'list', updatedAfter: now - 5 * 86400000 })
  assert.equal(res.body.total, 1)
  assert.equal(res.body.items.length, 1)
  assert.equal(res.body.items[0].summary, '一小时前')
  assert.equal(res.body.counts.all, 2)
})

test('list：会话/共享/来源筛选在服务端做，超出单页也能筛到（P2-9）', async () => {
  const { store, call } = await setup()
  for (let index = 0; index < 5; index += 1) {
    store.add({ text: `会话里的第 ${index} 条`, summary: `会话 ${index}`, scope: 'session', sessionId: 'wechat-x' })
  }
  // 时间戳拉开，保证会话条目落在第一页之外（页面按 updatedAt 倒序）。
  await new Promise((resolve) => setTimeout(resolve, 5))
  for (let index = 0; index < 30; index += 1) {
    store.add({ text: `全局第 ${index} 条`, summary: `全局 ${index}`, scope: 'global' })
  }
  store.add({ text: '共享给联系人的一条', summary: '共享', sharedWithContacts: true, originChannel: 'wechat' })

  const firstPage = await call({ action: 'list', limit: 10 })
  assert.equal(firstPage.body.total, 36)
  assert.equal(firstPage.body.items.length, 10)
  assert.equal(firstPage.body.items.some((item) => item.originSessionId === 'wechat-x'), false)

  const sessionOnly = await call({ action: 'list', limit: 10, sessionId: 'wechat-x' })
  assert.equal(sessionOnly.body.total, 5)
  assert.ok(sessionOnly.body.items.every((item) => item.originSessionId === 'wechat-x'))

  const none = await call({ action: 'list', sessionId: '__none__' })
  assert.equal(none.body.total, 31)

  const shared = await call({ action: 'list', shared: true })
  assert.equal(shared.body.total, 1)
  assert.equal(shared.body.items[0].summary, '共享')

  const channel = await call({ action: 'list', originChannel: 'wechat' })
  assert.equal(channel.body.total, 1)
})

test('write：evidence 写入、list 返回；候选确认后保留', async () => {
  const { call, store, candidates } = await setup()
  const written = await call({ action: 'write', text: '页面带证据', evidence: '用户原话：页面也要能核对' })
  assert.equal(written.body.item.evidence.quote, '用户原话：页面也要能核对')
  assert.equal((await call({ action: 'list' })).body.items[0].evidence.quote, '用户原话：页面也要能核对')

  const { item } = candidates.add({ text: '候选带证据', evidence: { quote: '候选原话' }, source: 'model' })
  await call({ action: 'review', ids: [item.id], decision: 'keep' })
  const kept = store.list().find((entry) => entry.text === '候选带证据')
  assert.equal(kept.evidence.quote, '候选原话')
})

test('feedback：wrong / stale / clear 影响条目与列表', async () => {
  const { call } = await setup()
  const written = await call({ action: 'write', text: '反馈测试' })
  const id = written.body.item.id

  const wrong = await call({ action: 'feedback', id, kind: 'wrong', note: '用户说不对' })
  assert.equal(wrong.body.item.feedback.kind, 'wrong')
  assert.equal(wrong.body.item.strength, 0)

  const clear = await call({ action: 'feedback', id, kind: 'clear' })
  assert.equal(clear.body.item.feedback, null)
  assert.equal(clear.body.item.strength, 1)

  const stale = await call({ action: 'feedback', id, kind: 'stale' })
  assert.equal(stale.body.item.feedback.kind, 'stale')
  assert.ok(stale.body.item.invalidAt > 0)

  const cleared = await call({ action: 'feedback', id, kind: 'clear' })
  assert.equal(cleared.body.item.feedback, null)
  assert.equal(cleared.body.item.invalidAt, null)
  assert.equal(cleared.body.item.strength, 1)

  assert.equal((await call({ action: 'feedback', id, kind: 'wat' })).status, 400)
})

test('feedback.clear：不复活快照和别的失效原因', async () => {
  const { call, store } = await setup()
  const { item } = store.add({
    text: '压缩快照正文',
    tags: 'snapshot,compaction',
    source: 'auto',
    invalidAt: 123,
  })
  const stale = await call({ action: 'feedback', id: item.id, kind: 'stale' })
  assert.ok(stale.body.item.invalidAt > 123)

  const cleared = await call({ action: 'feedback', id: item.id, kind: 'clear' })
  assert.equal(cleared.body.item.feedback, null)
  assert.equal(cleared.body.item.invalidAt, 123)

  // 没有反馈时再点 clear 也不能顺手清掉 invalidAt。
  const noop = await call({ action: 'feedback', id: item.id, kind: 'clear' })
  assert.equal(noop.body.cleared, false)
  assert.equal(noop.body.item.invalidAt, 123)
})

test('feedback.clear：恢复 wrong 之前的 strength', async () => {
  const { call, store } = await setup()
  const { item } = store.add({ text: '强度恢复测试', strength: 0.4 })
  await call({ action: 'feedback', id: item.id, kind: 'wrong' })
  const cleared = await call({ action: 'feedback', id: item.id, kind: 'clear' })
  assert.equal(cleared.body.item.strength, 0.4)
})

test('write：密钥内容拒绝并返回 400', async () => {
  const { call } = await setup()
  const res = await call({ action: 'write', text: 'api_key = sk-abcdefghijklmnop' })
  assert.equal(res.status, 400)
  assert.equal(res.body.error.code, 'secret-rejected')
  assert.match(res.body.error.message, /密钥|口令/)
})

test('write/update：aliases 保存、修改并返回', async () => {
  const { call } = await setup()
  const written = await call({
    action: 'write',
    text: '部署走 S 盘',
    summary: '部署位置',
    aliases: '数据盘,部署盘',
  })
  assert.deepEqual(written.body.item.aliases, ['数据盘', '部署盘'])
  await call({ action: 'update', id: written.body.item.id, aliases: 'S盘' })
  const listed = await call({ action: 'list' })
  assert.deepEqual(listed.body.items[0].aliases, ['s盘'])
})

test('update：why 进审计，旧/新摘要+哈希，不抄正文', async () => {
  const audit = { entries: [], append(entry) { this.entries.push(entry) } }
  const { call } = await setup({ audit })
  const written = await call({ action: 'write', text: '旧正文内容', summary: '旧摘要' })
  await call({ action: 'update', id: written.body.item.id, text: '新正文内容', summary: '新摘要', why: '用户改主意了' })
  const entry = audit.entries.find((row) => row.action === 'memory.update')
  assert.ok(entry)
  assert.equal(entry.detail.why, '用户改主意了')
  assert.equal(entry.detail.before.summary, '旧摘要')
  assert.equal(entry.detail.after.summary, '新摘要')
  assert.notEqual(entry.detail.before.textHash, entry.detail.after.textHash)
  assert.ok(!JSON.stringify(entry).includes('旧正文内容'))
})

test('feedback：confirm 记录正反馈与历史，clear 可撤销', async () => {
  const { call, setContext } = await setup()
  setContext({ sessionId: 'session-1', workspace: 'S:\\ws' })
  const written = await call({ action: 'write', text: '正反馈测试' })
  const id = written.body.item.id

  const confirmed = await call({ action: 'feedback', id, kind: 'confirm', note: '有用' })
  assert.equal(confirmed.body.item.feedback.kind, 'confirm')
  assert.equal(confirmed.body.item.feedbackHistory.length, 1)
  assert.equal(confirmed.body.item.feedbackHistory[0].kind, 'confirm')
  assert.equal(confirmed.body.item.feedbackHistory[0].note, '有用')
  assert.equal(confirmed.body.item.feedbackHistory[0].sessionId, 'session-1')
  assert.equal(confirmed.body.item.strength, 1)
  assert.ok(confirmed.body.item.reviewedAt > 0)
  assert.equal(confirmed.body.item.confirmedBy, 'session-1')

  const cleared = await call({ action: 'feedback', id, kind: 'clear' })
  assert.equal(cleared.body.item.feedback, null)
  assert.equal(cleared.body.item.feedbackHistory.length, 2)
  assert.equal(cleared.body.item.feedbackHistory[1].kind, 'clear')
})

test('resolve：以一条为准，另一条失效并互链', async () => {
  const { call, store } = await setup()
  const winner = await call({ action: 'write', text: '版本 A' })
  const loser = await call({ action: 'write', text: '版本 B' })
  const res = await call({
    action: 'resolve',
    winnerId: winner.body.item.id,
    loserId: loser.body.item.id,
  })
  assert.ok(res.body.loser.invalidAt > 0)
  assert.ok(res.body.loser.links.includes(winner.body.item.id))
  assert.equal(res.body.loser.feedbackHistory.at(-1).kind, 'superseded')
  assert.equal(store.get(winner.body.item.id).invalidAt, null)
})

test('archive.prune / archive.restore：默认 dry-run，执行要 confirm + reason 并写审计', async () => {
  const audit = { entries: [], append(entry) { this.entries.push(entry) } }
  const { settings, call } = await setup({ audit })
  const root = await mkdtemp(join(tmpdir(), 'dsh-memory-archive-m2-'))
  const source = await mkdtemp(join(tmpdir(), 'dsh-memory-archive-m2-src-'))
  await writeFile(join(source, 'a.txt'), 'A', 'utf8')
  settings.set({ archive: { root } })
  const created = await call({ action: 'archive.create', source, reason: 'm2 test' })
  assert.equal(created.body.ok, true)
  assert.ok(audit.entries.some((entry) => entry.action === 'archive.create'
    && entry.detail.reason === 'm2 test'))

  const prunePreview = await call({ action: 'archive.prune', projectId: created.body.projectId })
  assert.equal(prunePreview.status, 200)
  assert.equal(prunePreview.body.dryRun, true)
  assert.equal(prunePreview.body.requires.confirm, true)
  const pruneRefused = await call({ action: 'archive.prune', projectId: created.body.projectId, dryRun: false })
  assert.equal(pruneRefused.status, 400)
  assert.equal(pruneRefused.body.error.code, 'confirm-required')
  const pruned = await call({
    action: 'archive.prune', projectId: created.body.projectId, dryRun: false, confirm: true, reason: '测试清理',
  })
  assert.equal(pruned.status, 200)
  assert.equal(pruned.body.reason, '测试清理')
  assert.ok(audit.entries.some((entry) => entry.action === 'archive.prune'
    && entry.detail.reason === '测试清理'))

  const restorePreview = await call({ action: 'archive.restore', projectId: created.body.projectId })
  assert.equal(restorePreview.status, 200)
  assert.equal(restorePreview.body.dryRun, true)
  assert.ok(restorePreview.body.files >= 1)
  assert.ok(restorePreview.body.target)
  assert.equal(existsSync(restorePreview.body.target), false)
  const restoreRefused = await call({ action: 'archive.restore', projectId: created.body.projectId, dryRun: false })
  assert.equal(restoreRefused.status, 400)
  assert.equal(restoreRefused.body.error.code, 'confirm-required')
})

test('assets.status 校验内置资产；persona.presets 刷新默认 dry-run + confirm', async () => {
  const audit = { entries: [], append(entry) { this.entries.push(entry) } }
  const { call } = await setup({ audit })
  const assets = await call({ action: 'assets.status' })
  assert.equal(assets.status, 200)
  assert.equal(assets.body.assets.ok, true)
  assert.ok(assets.body.assets.total >= 2)
  assert.equal(assets.body.assets.missing.length, 0)
  assert.equal(assets.body.assets.mismatched.length, 0)

  const preview = await call({ action: 'persona.presets.refresh' })
  assert.equal(preview.status, 200)
  assert.equal(preview.body.dryRun, true)
  assert.equal(preview.body.requires.confirm, true)
  assert.equal(typeof preview.body.total, 'number')

  const refused = await call({ action: 'persona.presets.refresh', dryRun: false })
  assert.equal(refused.status, 400)
  assert.equal(refused.body.error.code, 'confirm-required')

  const applied = await call({
    action: 'persona.presets.refresh', dryRun: false, confirm: true, reason: '测试刷新',
  })
  assert.equal(applied.status, 200)
  assert.equal(applied.body.dryRun, false)
  assert.equal(applied.body.updated, 0)
  assert.ok(audit.entries.some((entry) => entry.action === 'persona.presets.refresh'
    && entry.detail.reason === '测试刷新'))
})

test('merge：重复组合并到最新，其余标为失效', async () => {
  const { call, store } = await setup()
  const first = await call({ action: 'write', text: '合并测试 A' })
  const second = await call({ action: 'write', text: '合并测试 B' })
  const preview = await call({ action: 'merge', ids: [first.body.item.id, second.body.item.id] })
  assert.equal(preview.status, 200)
  assert.equal(preview.body.dryRun, true)
  assert.equal(preview.body.losers.length, 1)
  assert.equal(preview.body.requires.confirm, true)
  const refused = await call({ action: 'merge', ids: [first.body.item.id, second.body.item.id], dryRun: false })
  assert.equal(refused.status, 400)
  assert.equal(refused.body.error.code, 'confirm-required')
  const res = await call({
    action: 'merge',
    ids: [first.body.item.id, second.body.item.id],
    dryRun: false,
    confirm: true,
    reason: '测试合并',
  })
  assert.equal(res.body.merged, 1)
  assert.equal(res.body.reason, '测试合并')
  const winner = store.get(res.body.winnerId)
  const loser = [first, second]
    .map((entry) => store.get(entry.body.item.id))
    .find((item) => item.id !== res.body.winnerId)
  assert.equal(winner.invalidAt, null)
  assert.ok(loser.invalidAt > 0)
  assert.ok(loser.links.includes(winner.id))
  assert.equal(loser.feedbackHistory.at(-1).kind, 'merged')
  assert.match(loser.feedbackHistory.at(-1).note, /测试合并/)
})

test('search：返回得分与检索分级', async () => {
  const { call } = await setup()
  await call({ action: 'write', text: '检索分级测试：部署走 S 盘', summary: '检索分级' })
  const res = await call({ action: 'search', query: '检索分级' })
  assert.equal(res.body.rows.length, 1)
  assert.ok(res.body.rows[0].score > 0)
  assert.equal(res.body.grading, true)
  assert.equal(res.body.rows[0].grade.grade, 'cite')
  assert.equal(res.body.rows[0].grade.label, '可引用')
  assert.ok(res.body.rows[0].grade.confidence >= 0.75)
  assert.ok(res.body.rows[0].grade.flags.includes('summary-hit'))
  assert.ok(res.body.rows[0].features.summaryCoverage > 0)
  assert.equal(res.body.intent, 'neutral')
})

test('search：关闭 grading 后仍返回检索结果，但不附等级/features', async () => {
  const { call } = await setup()
  await call({ action: 'write', text: '项目部署走 S 盘', summary: '部署走 S 盘' })
  const set = await call({ action: 'settings.set', grading: { enabled: false } })
  assert.equal(set.body.settings.grading.enabled, false)

  const res = await call({ action: 'search', query: '部署' })
  assert.equal(res.body.grading, false)
  assert.equal(res.body.rows.length, 1)
  assert.equal(res.body.rows[0].grade, undefined)
  assert.equal(res.body.rows[0].features, undefined)
  assert.ok(res.body.rows[0].score > 0)
})

test('settings.set：grading 严格度与交接半衰期热更新', async () => {
  const { call, settings } = await setup()
  const res = await call({
    action: 'settings.set',
    grading: { strictness: 'strict', handoffHalfLifeDays: 30 },
  })
  assert.equal(res.body.settings.grading.strictness, 'strict')
  assert.equal(res.body.settings.grading.handoffHalfLifeDays, 30)
  assert.equal(settings.get().grading.strictness, 'strict')
  assert.equal(settings.get().grading.handoffHalfLifeDays, 30)
})

test('update 置顶与 delete', async () => {
  const { call } = await setup()
  const { body } = await call({ action: 'write', text: '待改' })
  const id = body.item.id
  const updated = await call({ action: 'update', id, pinned: true })
  assert.equal(updated.body.item.pinned, true)
  const removed = await call({ action: 'delete', id })
  assert.equal(removed.body.removed, true)
  assert.equal((await call({ action: 'list' })).body.items.length, 0)
})

test('候选列表与 review keep', async () => {
  const { call, candidates, store } = await setup()
  candidates.add({ text: '候选一', summary: '候选一', reason: '测试', source: 'model' })
  const listed = await call({ action: 'candidates' })
  assert.equal(listed.body.items.length, 1)
  const id = listed.body.items[0].id

  const kept = await call({ action: 'review', ids: [id], decision: 'keep' })
  assert.equal(kept.body.done, 1)
  assert.equal(store.count(), 1)
  assert.equal(candidates.count(), 0)
})

test('review drop 丢弃候选', async () => {
  const { call, candidates, store } = await setup()
  const { item } = candidates.add({ text: '要丢的', source: 'auto' })
  const dropped = await call({ action: 'review', ids: [item.id], decision: 'drop' })
  assert.equal(dropped.body.done, 1)
  assert.equal(store.count(), 0)
  assert.equal(candidates.count(), 0)
})

test('settings.get / settings.set 即时生效', async () => {
  const { call } = await setup()
  const got = await call({ action: 'settings.get' })
  assert.equal(got.body.settings.inject.enabled, true)
  const set = await call({ action: 'settings.set', inject: { enabled: false, recentCount: 3 } })
  assert.equal(set.body.settings.inject.enabled, false)
  assert.equal(set.body.settings.inject.recentCount, 3)

  const aliases = await call({ action: 'settings.set', aliases: { groups: [['alpha', '贝塔']] } })
  assert.deepEqual(aliases.body.settings.aliases.groups, [['alpha', '贝塔']])
  const reread = await call({ action: 'settings.get' })
  assert.deepEqual(reread.body.settings.aliases.groups, [['alpha', '贝塔']])
})

test('doctor 报告路径与计数', async () => {
  const { call } = await setup()
  await call({ action: 'write', text: '一条', pinned: true })
  const { body } = await call({ action: 'doctor' })
  assert.match(body.doctor.path, /memories\.json$/)
  assert.equal(body.doctor.memories, 1)
  assert.equal(body.doctor.pinned, 1)
})

test('未知 action 与坏 JSON 返回 400，不抛 500', async () => {
  const { call } = await setup()
  assert.equal((await call({ action: 'nope' })).status, 400)
  const bad = await call('{ not json')
  assert.equal(bad.status, 400)
  assert.equal(bad.body.ok, false)
})

test('人格：新建、列表、更新、激活', async () => {
  const { call } = await setup()
  const added = await call({ action: 'persona.add', name: '搭档', text: '务实一点。' })
  assert.equal(added.body.item.name, '搭档')

  const listed = await call({ action: 'personas.list' })
  assert.equal(listed.body.items.length, 1)
  assert.equal(listed.body.active, added.body.item.id)

  const updated = await call({ action: 'persona.update', id: added.body.item.id, name: '新名字' })
  assert.equal(updated.body.item.name, '新名字')

  const second = await call({ action: 'persona.add', name: '第二个', text: '第二段。' })
  const activated = await call({ action: 'persona.activate', id: second.body.item.id })
  assert.equal(activated.body.active.id, second.body.item.id)
})

test('人格标签批量清理：预览、确认与审计', async () => {
  const audit = { entries: [], append(entry) { this.entries.push(entry) } }
  const { call, personas } = await setup({ audit })
  const persona = personas.add({ name: '清理测试', text: '底稿' })
  const added = personas.addTraits(persona.id, [{
    text: '低置信自动标签', section: 'style', source: 'auto', confidence: 0.3,
  }], { reason: 'test' })
  assert.equal(added.added, 1)

  const preview = await call({ action: 'persona.traits.cleanup', mode: 'low-confidence', dryRun: true })
  assert.equal(preview.status, 200)
  assert.equal(preview.body.count, 1)
  assert.equal(preview.body.candidates[0].text, '低置信自动标签')

  const blocked = await call({ action: 'persona.traits.cleanup', mode: 'low-confidence', dryRun: false })
  assert.equal(blocked.status, 400)
  assert.equal(blocked.body.error.code, 'confirm-required')

  const applied = await call({
    action: 'persona.traits.cleanup', mode: 'low-confidence', dryRun: false, confirm: true,
  })
  assert.equal(applied.status, 200)
  assert.equal(applied.body.retired, 1)
  const trait = personas.get(persona.id).traits.find((item) => item.text === '低置信自动标签')
  assert.equal(trait.status, 'retired')
  assert.ok(audit.entries.some((entry) => entry.action === 'persona.traits.cleanup'))
})

test('人格编辑审计：update/delete/rollback 只记摘要与 hash，不抄全文', async () => {
  const audit = { entries: [], append(entry) { this.entries.push(entry) } }
  const { call, personas } = await setup({ audit })
  const firstText = '第一段'.repeat(40)
  const added = await call({ action: 'persona.add', name: '审计角色', text: firstText })
  const id = added.body.item.id

  await call({ action: 'persona.update', id, text: '第二段'.repeat(40) })
  const update = audit.entries.find((entry) => entry.action === 'persona.update')
  assert.ok(update)
  assert.equal(update.target, id)
  assert.equal(update.detail.after.textChars, 120)
  assert.ok(update.detail.after.summary.length <= 80)
  assert.equal(update.detail.after.text, undefined)
  assert.match(update.detail.after.textHash, /^[0-9a-f]{16}$/)

  personas.addTraits(id, [{ text: '保持简洁', section: 'expression' }], { reason: 'test' })
  await call({ action: 'persona.rollback', id, index: 0 })
  const rollback = audit.entries.find((entry) => entry.action === 'persona.rollback')
  assert.ok(rollback)
  assert.equal(rollback.detail.index, 0)
  assert.match(rollback.detail.before.textHash, /^[0-9a-f]{16}$/)

  await call({ action: 'persona.delete', id })
  const removed = audit.entries.find((entry) => entry.action === 'persona.delete')
  assert.ok(removed)
  assert.equal(removed.target, id)
  assert.match(removed.detail.before.textHash, /^[0-9a-f]{16}$/)
})

test('会话：current 默认 normal，set 后变 persona', async () => {
  const { call, setLast } = await setup()
  setLast('session-1')
  const current = await call({ action: 'session.current' })
  assert.equal(current.body.sessionId, 'session-1')
  assert.equal(current.body.mode, 'normal')

  const set = await call({ action: 'session.set', mode: 'persona' })
  assert.equal(set.body.mode, 'persona')
  assert.equal((await call({ action: 'session.current' })).body.mode, 'persona')
})

test('没有活动会话时 session.set 返回 400', async () => {
  const { call } = await setup()
  const res = await call({ action: 'session.set', mode: 'persona' })
  assert.equal(res.status, 400)
  assert.equal(res.body.error.code, 'no-session')
})

test('export：写 Markdown 并返回路径', async () => {
  const { call } = await setup()
  await call({ action: 'write', text: '导出测试', summary: '导出' })
  const res = await call({ action: 'export', format: 'markdown' })
  assert.equal(res.body.export.count, 1)
  assert.match(res.body.export.path, /exports[\\/]memory-\d{4}-\d{2}-\d{2}\.md$/)
  const { readFile } = await import('node:fs/promises')
  const body = await readFile(res.body.export.path, 'utf8')
  assert.match(body, /导出测试/)
})

test('preview：没绑人格时只回记忆块', async () => {
  const { call, setLast } = await setup()
  setLast('session-1')
  await call({ action: 'write', text: '预览用记忆', summary: '预览' })
  const res = await call({ action: 'preview' })
  assert.equal(res.body.persona, '')
  assert.match(res.body.memory, /预览用记忆/)
})

test('update scope：会话范围打上当前 session，工作区范围打上 cwd', async () => {
  const { call, setContext } = await setup()
  setContext({ sessionId: 'session-9', workspace: 'S:\\ws' })
  const written = await call({ action: 'write', text: '改范围用' })
  const id = written.body.item.id

  const toSession = await call({ action: 'update', id, scope: 'session' })
  assert.equal(toSession.body.item.scope, 'session')
  assert.equal(toSession.body.item.sessionId, 'session-9')

  const toWorkspace = await call({ action: 'update', id, scope: 'workspace' })
  assert.equal(toWorkspace.body.item.scope, 'workspace')
  assert.equal(toWorkspace.body.item.workspace, 'S:\\ws')
})

test('update scope：编辑器保存沿用原 session，不绑到最后活动会话', async () => {
  const { call, setContext } = await setup()
  setContext({ sessionId: 'session-A', workspace: 'S:\\wsA' })
  const written = await call({ action: 'write', text: 'A 的会话记忆', scope: 'session' })
  const id = written.body.item.id
  assert.equal(written.body.item.sessionId, 'session-A')

  setContext({ sessionId: 'session-B', workspace: 'S:\\wsB' })
  const updated = await call({ action: 'update', id, scope: 'session', text: 'A 的会话记忆（改）' })
  assert.equal(updated.body.item.sessionId, 'session-A')
  assert.equal(updated.body.item.workspace, '')
})

test('defaultScope：设置后新写入不带 scope 就用它，拿不到上下文则降级', async () => {
  const { call, setContext } = await setup()
  setContext({ sessionId: 'session-9', workspace: 'S:\\ws' })
  await call({ action: 'settings.set', defaultScope: 'session' })
  const written = await call({ action: 'write', text: '默认会话范围' })
  assert.equal(written.body.item.scope, 'session')
  assert.equal(written.body.item.sessionId, 'session-9')

  setContext({ sessionId: '', workspace: '' })
  const fallback = await call({ action: 'write', text: '没有上下文' })
  assert.equal(fallback.body.item.scope, 'global')
})

test('sessions：按来源会话分组统计', async () => {
  const { call, setContext } = await setup()
  setContext({ sessionId: 's-1', workspace: 'S:\\ws' })
  await call({ action: 'write', text: '会话一的第一条' })
  await call({ action: 'write', text: '会话一的第二条' })
  setContext({ sessionId: 's-2', workspace: 'S:\\ws' })
  await call({ action: 'write', text: '会话二的一条' })

  const res = await call({ action: 'sessions' })
  const pairs = res.body.items.map((item) => [item.id, item.count])
  assert.deepEqual(pairs[0], ['s-1', 2])
  assert.deepEqual(pairs[1], ['s-2', 1])
})

test('batch：多选统一改范围与置顶', async () => {
  const { call, setContext } = await setup()
  setContext({ sessionId: 's-1', workspace: 'S:\\ws' })
  const a = await call({ action: 'write', text: '批量一' })
  const b = await call({ action: 'write', text: '批量二' })
  const ids = [a.body.item.id, b.body.item.id]

  const scoped = await call({ action: 'batch', ids, scope: 'session' })
  assert.equal(scoped.body.updated, 2)
  const listed = await call({ action: 'list' })
  for (const item of listed.body.items) {
    if (ids.includes(item.id)) {
      assert.equal(item.scope, 'session')
      assert.equal(item.sessionId, 's-1')
    }
  }

  const pinned = await call({ action: 'batch', ids, pinned: true })
  assert.equal(pinned.body.updated, 2)
  assert.equal((await call({ action: 'list' })).body.items.filter((item) => item.pinned).length, 2)
})

test('batch：空选择或空补丁返回 400', async () => {
  const { call } = await setup()
  assert.equal((await call({ action: 'batch', ids: [] })).status, 400)
  assert.equal((await call({ action: 'batch', ids: ['mem_x'] })).status, 400)
})

test('sessions：带上会话标题，读不到标题时返回空串', async () => {
  const titles = new Map([['s-1', '记忆梳理']])
  const sessionMeta = {
    async titlesFor(ids) {
      return new Map(ids.map((id) => [id, titles.get(id) ?? '']))
    },
    async existingSessionIds() { return new Set(['s-1', 's-2']) },
  }
  const { call, setContext } = await setup({ sessionMeta })
  setContext({ sessionId: 's-1', workspace: 'S:\\ws' })
  await call({ action: 'write', text: '会话一的一条' })
  setContext({ sessionId: 's-2', workspace: 'S:\\ws' })
  await call({ action: 'write', text: '会话二的一条' })

  const res = await call({ action: 'sessions' })
  const byId = new Map(res.body.items.map((item) => [item.id, item]))
  assert.equal(byId.get('s-1').title, '记忆梳理')
  assert.equal(byId.get('s-2').title, '')
})

test('session.current：带当前会话标题', async () => {
  const sessionMeta = {
    async titlesFor(ids) { return new Map(ids.map((id) => [id, '当前会话标题'])) },
  }
  const { call, setLast } = await setup({ sessionMeta })
  setLast('s-current')
  const res = await call({ action: 'session.current' })
  assert.equal(res.body.sessionId, 's-current')
  assert.equal(res.body.title, '当前会话标题')
})

test('import：接受导出 JSON，按 id 去重，重复导入不新增', async () => {
  const { call, store } = await setup()
  const payload = {
    format: 'dsh-memory-export',
    version: 1,
    items: [
      {
        id: 'mem_import01', kind: 'semantic', scope: 'global',
        summary: '导入摘要', text: '导入正文', tags: ['导入'], source: 'chat',
        createdAt: 1000, updatedAt: 2000,
      },
    ],
  }

  const first = await call({ action: 'import', text: JSON.stringify(payload) })
  assert.equal(first.body.imported.imported, 1)
  assert.equal(first.body.imported.skipped, 0)
  assert.equal(store.get('mem_import01').createdAt, 1000)

  const second = await call({ action: 'import', payload: payload })
  assert.equal(second.body.imported.imported, 0)
  assert.equal(second.body.imported.skipped, 1)
  assert.equal(store.count(), 1)
})

test('import：坏 JSON、错格式、缺 items 都返回 400', async () => {
  const { call } = await setup()
  assert.equal((await call({ action: 'import', text: '{ 不是 JSON' })).status, 400)
  assert.equal((await call({ action: 'import', payload: { format: 'other', version: 1, items: [] } })).status, 400)
  assert.equal((await call({ action: 'import', payload: { format: 'dsh-memory-export', version: 1 } })).status, 400)
})

test('doctor：列出会话已删的 session 范围记忆，batch 可一键改全局', async () => {
  const sessionMeta = {
    async existingSessionIds() { return new Set(['s-live']) },
  }
  const { call, setContext, store } = await setup({ sessionMeta })
  setContext({ sessionId: 's-gone', workspace: '' })
  const written = await call({ action: 'write', text: '会话已删的记忆', scope: 'session' })
  const id = written.body.item.id
  assert.equal(written.body.item.scope, 'session')

  setContext({ sessionId: 's-live', workspace: '' })
  const doctor = await call({ action: 'doctor' })
  assert.equal(doctor.body.doctor.orphanCheck, 'ok')
  assert.deepEqual(doctor.body.doctor.orphaned.map((item) => item.id), [id])

  const fixed = await call({ action: 'batch', ids: [id], scope: 'global' })
  assert.equal(fixed.body.updated, 1)
  assert.equal(store.get(id).scope, 'global')
  assert.deepEqual((await call({ action: 'doctor' })).body.doctor.orphaned, [])
})

test('doctor：会话存在或就是当前会话时不算已删', async () => {
  const sessionMeta = {
    async existingSessionIds() { return new Set(['s-live']) },
  }
  const { call, setContext } = await setup({ sessionMeta })
  setContext({ sessionId: 's-live', workspace: '' })
  await call({ action: 'write', text: '活着的会话记忆', scope: 'session' })
  setContext({ sessionId: 's-other', workspace: '' })
  await call({ action: 'write', text: '当前会话记忆', scope: 'session' })
  const doctor = await call({ action: 'doctor' })
  assert.deepEqual(doctor.body.doctor.orphaned, [])
})

test('doctor：带上当前上下文占用', async () => {
  const pressure = {
    snapshot(id) {
      return { sessionId: id, pressureTokens: 79360, contextWindow: 128000, ratio: 0.62, level: 1 }
    },
  }
  const { call, setLast } = await setup({ pressure })
  setLast('s-ctx')
  const res = await call({ action: 'doctor' })
  assert.equal(res.body.doctor.contextPressure.ratio, 0.62)
  assert.equal(res.body.doctor.contextPressure.level, 1)
})

test('health：只报告，不写库', async () => {
  const { call, store } = await setup()
  store.importItems([
    { id: 'mem_h1', text: '重复正文', summary: '一', createdAt: 1, updatedAt: 1 },
    { id: 'mem_h2', text: '重复正文', summary: '二', createdAt: 1, updatedAt: 1 },
    { id: 'mem_h3', text: '过期正文', summary: '三', createdAt: 1, updatedAt: 1, invalidAt: 1 },
  ])
  const before = store.count()
  const res = await call({ action: 'health' })
  assert.equal(res.body.health.duplicates.count, 1)
  assert.equal(res.body.health.expired.count, 1)
  assert.equal(store.count(), before, '体检不能改数据')
})

test('settings.set：上下文提醒与压缩快照开关也能热更新', async () => {
  const { call, settings } = await setup()
  const res = await call({
    action: 'settings.set',
    context: { enabled: false, warnAt: 0.5, handoffAt: 0.8 },
    snapshot: { enabled: false },
  })
  assert.equal(res.body.settings.context.enabled, false)
  assert.equal(res.body.settings.context.warnAt, 0.5)
  assert.equal(res.body.settings.context.handoffAt, 0.8)
  assert.equal(settings.get().snapshot.enabled, false)
})

test('wechat.state / switch：走控制器，settings.set 也走控制器', async () => {
  let enabled = false
  const calls = []
  const wechat = {
    state: () => ({ enabled, bridge: { running: false, pid: 0 } }),
    setEnabled: async (next) => {
      enabled = next
      calls.push(next)
      return { enabled, bridge: { running: false, pid: 0 } }
    },
  }
  const { call } = await setup({ wechat })

  const initial = await call({ action: 'wechat.state' })
  assert.equal(initial.body.enabled, false)

  const on = await call({ action: 'wechat.switch', enabled: true })
  assert.equal(on.body.enabled, true)
  assert.deepEqual(calls, [true])

  await call({ action: 'settings.set', wechat: { enabled: false, autoStart: false } })
  assert.deepEqual(calls, [true, false])
})

test('wechat.state：模块未加载时返回 available=false', async () => {
  const { call } = await setup()
  const res = await call({ action: 'wechat.state' })
  assert.equal(res.body.ok, true)
  assert.equal(res.body.enabled, false)
  assert.equal(res.body.available, false)
})

test('preview：包含待办简报（jiri 可用时）', async () => {
  const jiri = { briefSync: () => '【待办】未完成 1 条\n- 今天：交房租' }
  const { call } = await setup({ jiri })
  const res = await call({ action: 'preview' })
  assert.match(res.body.todos, /今天：交房租/)
})

test('list light：不返回正文与反馈历史，read 再取全文', async () => {
  const { call } = await setup()
  const written = await call({ action: 'write', text: '轻量列表的正文', evidence: '原话' })
  const id = written.body.item.id
  await call({ action: 'feedback', id, kind: 'confirm', note: '有用' })

  const light = await call({ action: 'list', light: true })
  assert.equal(light.body.items[0].text, null)
  assert.equal(light.body.items[0].textLength, '轻量列表的正文'.length)
  assert.deepEqual(light.body.items[0].feedbackHistory, [])
  assert.equal(light.body.items[0].feedbackHistoryCount, 1)
  assert.equal(light.body.items[0].evidence.quote, '原话', '摘要级证据仍保留，用于标记「有据」')

  const full = await call({ action: 'read', id })
  assert.equal(full.body.item.text, '轻量列表的正文')
  assert.equal(full.body.item.feedbackHistory.length, 1)

  const defaultList = await call({ action: 'list' })
  assert.equal(defaultList.body.items[0].text, '轻量列表的正文', '默认 list 保持向后兼容')
})

test('list 分页：total 是过滤后的总数，limit/offset 只切页', async () => {
  const { call } = await setup()
  for (const text of ['一', '二', '三']) await call({ action: 'write', text: '分页' + text })
  const page = await call({ action: 'list', limit: 2, offset: 1 })
  assert.equal(page.body.total, 3)
  assert.equal(page.body.items.length, 2)
  assert.equal(page.body.hasMore, false)
  const first = await call({ action: 'list', limit: 2 })
  assert.equal(first.body.hasMore, true)
})

test('revision：页面自动刷新用的轻量版本号，和 list 同口径', async () => {
  const { call, candidates } = await setup()
  const first = await call({ action: 'revision' })
  assert.equal(first.status, 200)
  assert.equal(typeof first.body.revision, 'string')
  assert.ok(first.body.revision.length > 0)

  // 两边口径必须一致，否则页面每 8 秒就会误判一次「有变化」。
  const list = await call({ action: 'list', light: true, limit: 1 })
  assert.equal(list.body.revision, first.body.revision)

  // 没变化就保持稳定（分页参数、排序都不该影响它）。
  const again = await call({ action: 'revision' })
  assert.equal(again.body.revision, first.body.revision)

  // 新增一条记忆 → 变。
  const written = await call({ action: 'write', text: 'revision 测试：新增记忆。' })
  const afterWrite = await call({ action: 'revision' })
  assert.notEqual(afterWrite.body.revision, first.body.revision)

  // 改一次内容 → 再变。
  await call({ action: 'update', id: written.body.item.id, text: 'revision 测试：改过正文。' })
  const afterUpdate = await call({ action: 'revision' })
  assert.notEqual(afterUpdate.body.revision, afterWrite.body.revision)

  // 候选队列也进版本号：助手提议的新候选要能把「待审」数字顶上去。
  candidates.add({ text: 'revision 测试：一条候选。', kind: 'semantic', scope: 'global' })
  const afterCandidate = await call({ action: 'revision' })
  assert.notEqual(afterCandidate.body.revision, afterUpdate.body.revision)
})

test('update：只传正文时摘要跟着正文重算（列表标题才看得出变化）', async () => {
  const { call } = await setup()
  const written = await call({ action: 'write', text: '旧正文，摘要应该被替换。', summary: '旧摘要' })
  const id = written.body.item.id
  const updated = await call({ action: 'update', id, text: '新正文第一句。第二句。' })
  assert.equal(updated.body.item.summary, '新正文第一句。第二句。')
  const read = await call({ action: 'read', id })
  assert.equal(read.body.item.summary, '新正文第一句。第二句。')
})

test('管理页写入：联系人会话活跃时，session scope 仍落在 owner 会话', async () => {
  const { call, store, setContext } = await setup({
    ownerContext: () => ({ sessionId: 'owner-session', workspace: '', contact: false, principal: 'owner' }),
  })
  setContext({ sessionId: 'wechat-a', workspace: '', contact: true, principal: 'contact:wxid_a' })
  const written = await call({ action: 'write', text: '主人从页面新建的会话记忆', scope: 'session' })
  assert.equal(written.body.item.scope, 'session')
  assert.equal(written.body.item.sessionId, 'owner-session')
  assert.equal(store.get(written.body.item.id).sessionId, 'owner-session')
})

test('管理页「本会话」：联系人活跃时仍指向 owner 会话', async () => {
  const { call, sessions, setLast } = await setup({
    ownerContext: () => ({ sessionId: 'owner-session', workspace: '', contact: false, principal: 'owner' }),
  })
  setLast('wechat-a')
  const current = await call({ action: 'session.current' })
  assert.equal(current.body.sessionId, 'owner-session')
  const set = await call({ action: 'session.set', mode: 'persona' })
  assert.equal(set.body.sessionId, 'owner-session')
  assert.equal(sessions.get('wechat-a'), null)
  assert.equal(sessions.get('owner-session').mode, 'persona')
})

test('lifecycle.simulate：返回推演结果且不改动数据', async () => {
  const { call, store } = await setup()
  await call({ action: 'write', text: '年轻的一条' })
  const res = await call({ action: 'lifecycle.simulate', days: 30 })
  assert.equal(res.body.ok, true)
  assert.equal(res.body.days, 30)
  assert.equal(res.body.count, 0, '刚写入的条目不会被 30 天阈值归档')
  assert.equal(store.count(), 1)

  const clamped = await call({ action: 'lifecycle.simulate', days: 99999 })
  assert.equal(clamped.body.days, 3650)
})




test('autoDigest：观察期清单，feedback confirm 后 reviewedAt 落库', async () => {
  const { store, call } = await setup()
  const added = store.add({
    text: '自动写入的一条事实：备份在 S 盘。', summary: '备份在 S 盘', kind: 'semantic', source: 'auto', confidence: 0.9,
  })
  const item = added.item
  const digest = await call({ action: 'autoDigest', days: 7 })
  assert.equal(digest.status, 200)
  assert.equal(digest.body.ok, true)
  assert.equal(digest.body.summary.total, 1)
  assert.equal(digest.body.summary.pending, 1)
  assert.equal(digest.body.items[0].id, item.id)

  const confirmed = await call({ action: 'feedback', id: item.id, kind: 'confirm' })
  assert.equal(confirmed.body.ok, true)
  // feedback.js 里 confirm 本来就写 reviewedAt；观察期靠这个字段结束。
  assert.ok(Number(confirmed.body.item.reviewedAt) > 0)

  const after = await call({ action: 'autoDigest', days: 7 })
  assert.equal(after.body.summary.pending, 0)
  assert.ok(Number(after.body.items[0].reviewedAt) > 0)
  const calibration = await call({ action: 'autoCalibration' })
  assert.equal(calibration.body.ok, true)
  assert.equal(calibration.body.summary.total, 1)
})

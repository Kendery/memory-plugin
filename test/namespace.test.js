import test from 'node:test'
import assert from 'node:assert/strict'
import { mkdtemp } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

import { normalizeNamespace, visibleEntries } from '../src/store/entry.js'
import { openStore } from '../src/store/index.js'
import { createCandidateStore } from '../src/candidates.js'
import { createSettingsStore } from '../src/settings.js'
import { resolveConfig } from '../src/config.js'
import { buildTools } from '../src/tools.js'
import { createApi } from '../src/api.js'

const defineTool = (definition) => definition

function entry(patch) {
  return {
    id: patch.id ?? `mem_${Math.random().toString(16).slice(2, 10)}`,
    text: patch.text ?? patch.id ?? 'x',
    summary: patch.summary ?? patch.id ?? 'x',
    scope: patch.scope ?? 'global',
    namespace: patch.namespace ?? '',
    workspace: patch.workspace ?? '',
    sessionId: patch.sessionId ?? '',
    sharedWithContacts: patch.sharedWithContacts === true,
    sharedWith: patch.sharedWith ?? [],
    tags: [],
    aliases: [],
    ...patch,
  }
}

test('normalizeNamespace：只接受四类主体', () => {
  assert.equal(normalizeNamespace('owner'), 'owner')
  assert.equal(normalizeNamespace('shared'), 'shared')
  assert.equal(normalizeNamespace('contact:wxid_a'), 'contact:wxid_a')
  assert.equal(normalizeNamespace('room:123@chatroom'), 'room:123@chatroom')
  assert.equal(normalizeNamespace('  owner  '), 'owner')
  assert.equal(normalizeNamespace('room:has space'), '')
  assert.equal(normalizeNamespace('contact:'), '')
  assert.equal(normalizeNamespace('other'), '')
  assert.equal(normalizeNamespace(undefined), '')
})

test('visibleEntries：owner / 子助手 / 群三方隔离，shared 只读可见', () => {
  const items = [
    entry({ id: 'owner-global', namespace: 'owner', scope: 'global' }),
    entry({ id: 'owner-session', namespace: 'owner', scope: 'session', sessionId: 'owner-s' }),
    entry({ id: 'shared', namespace: 'shared', scope: 'global', sharedWithContacts: true }),
    entry({ id: 'a', namespace: 'contact:wxid_a', scope: 'session', sessionId: 'wechat-a' }),
    entry({ id: 'b', namespace: 'contact:wxid_b', scope: 'session', sessionId: 'wechat-b' }),
    entry({ id: 'room', namespace: 'room:room@chatroom', scope: 'session', sessionId: 'wechat-room' }),
    entry({ id: 'legacy-owner', namespace: '', scope: 'global' }),
    entry({ id: 'legacy-a', namespace: '', scope: 'session', sessionId: 'wechat-a' }),
    entry({ id: 'legacy-shared', namespace: '', scope: 'global', sharedWithContacts: true }),
  ]
  const ids = (list) => list.map((item) => item.id).sort()

  assert.deepEqual(ids(visibleEntries(items, {
    sessionId: 'owner-s', principal: 'owner',
  })), ['legacy-owner', 'legacy-shared', 'owner-global', 'owner-session', 'shared'])

  assert.deepEqual(ids(visibleEntries(items, {
    sessionId: 'wechat-a', principal: 'contact:wxid_a',
  })), ['a', 'legacy-a', 'legacy-shared', 'shared'])

  assert.deepEqual(ids(visibleEntries(items, {
    sessionId: 'wechat-b', principal: 'contact:wxid_b',
  })), ['b', 'legacy-shared', 'shared'])

  assert.deepEqual(ids(visibleEntries(items, {
    sessionId: 'wechat-room', principal: 'room:room@chatroom',
  })), ['legacy-shared', 'room', 'shared'])
})

test('visibleEntries：owner 显式跨会话查询才看联系人/群；联系人无法反向看 owner', () => {
  const items = [
    entry({ id: 'a', namespace: 'contact:wxid_a', scope: 'session', sessionId: 'wechat-a' }),
    entry({ id: 'room', namespace: 'room:room@chatroom', scope: 'session', sessionId: 'wechat-room' }),
    entry({ id: 'owner', namespace: 'owner', scope: 'global' }),
  ]
  const ids = (list) => list.map((item) => item.id).sort()
  assert.deepEqual(ids(visibleEntries(items, {
    sessionId: 'owner-s', principal: 'owner',
    includeContactSessions: true,
    isContactSession: (id) => id.startsWith('wechat-'),
  })), ['a', 'owner', 'room'])
  // 联系人即使传 includeContactSessions 也不能跨主体。
  assert.deepEqual(ids(visibleEntries(items, {
    sessionId: 'wechat-a', principal: 'contact:wxid_a', includeContactSessions: true,
  })), ['a'])
})

test('visibleEntries：sharedWith 收窄共享范围，sharedWithContacts=false 不共享', () => {
  const items = [
    entry({ id: 'all', namespace: 'shared', scope: 'global', sharedWithContacts: true }),
    entry({ id: 'only-b', namespace: 'shared', scope: 'global', sharedWithContacts: true, sharedWith: ['wxid_b'] }),
    entry({ id: 'off', namespace: 'shared', scope: 'global', sharedWithContacts: false }),
  ]
  const ids = (list) => list.map((item) => item.id).sort()
  assert.deepEqual(ids(visibleEntries(items, { sessionId: 'wechat-a', principal: 'contact:wxid_a' })), ['all'])
  assert.deepEqual(ids(visibleEntries(items, { sessionId: 'wechat-b', principal: 'contact:wxid_b' })), ['all', 'only-b'])
  assert.deepEqual(ids(visibleEntries(items, { sessionId: 'wechat-room', principal: 'room:room@chatroom' })), ['all'])
})

async function setupTools({ contacts = null } = {}) {
  const dir = await mkdtemp(join(tmpdir(), 'dsh-memory-namespace-'))
  const file = join(dir, 'memories.json')
  const store = openStore({ path: file })
  const candidates = createCandidateStore(join(dir, 'candidates.json'))
  const options = resolveConfig({ path: file })
  let context = { sessionId: '', workspace: '' }
  const tools = buildTools({
    defineTool, store, candidates, options,
    context: () => context,
    contacts: contacts ?? undefined,
  })
  return { dir, file, store, candidates, tools, setContext: (next) => { context = next } }
}

function registry(entries) {
  const map = new Map(entries.map((item) => [item.sessionId, item]))
  return {
    get: (id) => map.get(id) ?? null,
    list: () => [...map.values()],
    upsert: (id, patch) => {
      const next = { ...(map.get(id) ?? { sessionId: id }), ...patch }
      map.set(id, next)
      return next
    },
  }
}

test('tools：联系人写入强制 session，namespace 写自己；owner 写 owner/shared', async () => {
  const contacts = registry([
    { sessionId: 'wechat-a', wxid: 'wxid_a', kind: 'contact', name: '甲' },
    { sessionId: 'wechat-room', wxid: 'room@chatroom', kind: 'room', name: '群' },
  ])
  const { tools, store, setContext } = await setupTools({ contacts })

  setContext({ sessionId: 'wechat-a', workspace: '' })
  const own = await tools.write.execute({ text: '甲说喜欢雨天', scope: 'global' })
  const ownItem = store.get(own.id)
  assert.equal(ownItem.scope, 'session')
  assert.equal(ownItem.sessionId, 'wechat-a')
  assert.equal(ownItem.namespace, 'contact:wxid_a')

  setContext({ sessionId: 'owner-s', workspace: 'S:\\ws' })
  const owner = await tools.write.execute({ text: '主人自己的偏好' })
  assert.equal(store.get(owner.id).namespace, 'owner')
  const shared = await tools.write.execute({ text: '可以共享给联系人的事实', sharedWithContacts: true })
  assert.equal(store.get(shared.id).namespace, 'shared')

  setContext({ sessionId: 'wechat-room', workspace: '' })
  const room = await tools.write.execute({ text: '群里周五聚餐' })
  const roomItem = store.get(room.id)
  assert.equal(roomItem.scope, 'session')
  assert.equal(roomItem.namespace, 'room:room@chatroom')
})

test('tools：联系人候选写自己 namespace，owner keep 后保留', async () => {
  const contacts = registry([{ sessionId: 'wechat-a', wxid: 'wxid_a', kind: 'contact', name: '甲' }])
  const { tools, store, candidates, setContext } = await setupTools({ contacts })

  setContext({ sessionId: 'wechat-a', workspace: '' })
  const proposed = await tools.propose.execute({ text: '甲养了一只叫团子的猫' })
  assert.equal(candidates.get(proposed.id).namespace, 'contact:wxid_a')

  setContext({ sessionId: 'owner-s', workspace: '' })
  const kept = await tools.review.execute({ action: 'keep', ids: proposed.id })
  assert.equal(kept.kept, 1)
  const items = store.list().filter((item) => item.text.includes('团子'))
  assert.equal(items.length, 1)
  assert.equal(items[0].namespace, 'contact:wxid_a')
})

test('tools：owner 改联系人记忆正文不改 namespace；显式改 global 才归 owner', async () => {
  const contacts = registry([{ sessionId: 'wechat-a', wxid: 'wxid_a', kind: 'contact', name: '甲' }])
  const { tools, store, setContext } = await setupTools({ contacts })

  setContext({ sessionId: 'wechat-a', workspace: '' })
  const written = await tools.write.execute({ text: '这条属于甲' })

  setContext({ sessionId: 'owner-s', workspace: '' })
  const updated = await tools.update.execute({ id: written.id, summary: '甲的私密事实' })
  assert.equal(updated.updated, true)
  assert.equal(store.get(written.id).namespace, 'contact:wxid_a')

  await tools.update.execute({ id: written.id, scope: 'global' })
  assert.equal(store.get(written.id).namespace, 'owner')
})

test('store 去重：不同 namespace 的同一句话不互相命中', async () => {
  const { store } = await setupTools()
  const first = store.add({ text: '都说喜欢猫', scope: 'global', namespace: 'owner' })
  const shared = store.add({ text: '都说喜欢猫', scope: 'global', namespace: 'shared', sharedWithContacts: true })
  assert.equal(first.deduped, false)
  assert.equal(shared.deduped, false)
  assert.notEqual(first.item.id, shared.item.id)
  // 同 namespace 仍按旧规则去重。
  const again = store.add({ text: '都说喜欢猫', scope: 'global', namespace: 'owner' })
  assert.equal(again.deduped, true)
  assert.equal(again.item.id, first.item.id)
})

async function setupApi({ contacts = null, ownerContext = null } = {}) {
  const dir = await mkdtemp(join(tmpdir(), 'dsh-memory-namespace-api-'))
  const file = join(dir, 'memories.json')
  const store = openStore({ path: file })
  const candidates = createCandidateStore(join(dir, 'candidates.json'))
  const settings = createSettingsStore(join(dir, 'settings.json'))
  const options = resolveConfig({ path: file })
  const api = createApi({
    store, candidates, settings, options, contacts,
    ...(ownerContext ? { ownerContext } : {}),
  })
  async function call(body) {
    const response = await api(new Request('http://localhost/api', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify(body),
    }))
    return { status: response.status, body: await response.json() }
  }
  return { store, call }
}

test('api：write/list/view 带 namespace，shared 与 owner 分开', async () => {
  const contacts = registry([{ sessionId: 'wechat-a', wxid: 'wxid_a', kind: 'contact', name: '甲' }])
  const { store, call } = await setupApi({ contacts })

  const written = await call({ action: 'write', text: '页面写入的普通事实' })
  assert.equal(written.body.item.namespace, 'owner')

  const shared = await call({ action: 'write', text: '页面勾选共享的事实', sharedWithContacts: true })
  assert.equal(shared.body.item.namespace, 'shared')

  const list = await call({ action: 'list' })
  const byId = new Map(list.body.items.map((item) => [item.id, item]))
  assert.equal(byId.get(written.body.item.id).namespace, 'owner')
  assert.equal(byId.get(shared.body.item.id).namespace, 'shared')

  // 会话范围指向联系人会话时，namespace 跟联系人走。
  store.add({
    text: '联系人会话里的条目', scope: 'session', sessionId: 'wechat-a', namespace: 'contact:wxid_a',
  })
  const update = await call({ action: 'update', id: shared.body.item.id, scope: 'session', sessionId: 'wechat-a' })
  assert.equal(update.body.item.namespace, 'contact:wxid_a')
})

test('api：批量改范围时同步 namespace', async () => {
  const { call } = await setupApi()
  const a = await call({ action: 'write', text: '批量一' })
  const b = await call({ action: 'write', text: '批量二' })
  const res = await call({
    action: 'batch',
    ids: [a.body.item.id, b.body.item.id],
    scope: 'global',
    sharedWithContacts: true,
  })
  assert.equal(res.body.updated, 2)
  const list = await call({ action: 'list' })
  for (const item of list.body.items) {
    if (item.id === a.body.item.id || item.id === b.body.item.id) assert.equal(item.namespace, 'shared')
  }
})

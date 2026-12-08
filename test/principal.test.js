import test from 'node:test'
import assert from 'node:assert/strict'
import { mkdtemp } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'

import { openStore } from '../src/store/index.js'
import { createCandidateStore } from '../src/candidates.js'
import { resolveConfig } from '../src/config.js'
import { buildTools } from '../src/tools.js'
import { canMutateItem } from '../src/contact.js'
import { normalizeEntry, visibleEntries } from '../src/store/entry.js'
import {
  isContactPrincipal,
  isOwnerPrincipal,
  principalKind,
  principalLabel,
  principalOf,
  principalSubject,
} from '../src/principal.js'

const defineTool = (definition) => definition

function fakeContacts(entries = []) {
  const map = new Map(entries.map((entry) => [entry.sessionId, entry]))
  return {
    get: (sessionId) => map.get(String(sessionId ?? '')) ?? null,
    list: () => [...map.values()],
  }
}

test('principalOf：空会话与普通会话是 owner，前缀与注册表都算联系人', () => {
  assert.equal(principalOf(''), 'owner')
  assert.equal(principalOf('session-1'), 'owner')
  assert.equal(principalOf(null), 'owner')

  // 前缀兜底：没有注册表也能识别。
  assert.equal(principalOf('wechat-abc'), 'contact:wechat-abc')

  // 注册表优先：拿到 wxid 就用 wxid 做主体，会话改名不会换主体。
  const contacts = fakeContacts([
    { sessionId: 'wechat-abc', wxid: 'wxid_a', name: '张三', kind: 'contact' },
  ])
  assert.equal(principalOf('wechat-abc', { contacts }), 'contact:wxid_a')

  // 没有 wechat- 前缀、但注册表命中，也算联系人（bridge 改 id 规则不漏隔离）。
  const legacy = fakeContacts([
    { sessionId: 'legacy-1', wxid: 'wxid_b', name: '李四', kind: 'contact' },
  ])
  assert.equal(principalOf('legacy-1', { contacts: legacy }), 'contact:wxid_b')

  // 群聊单独成主体。
  const rooms = fakeContacts([
    { sessionId: 'wechat-room', wxid: '123@chatroom', name: '项目群', kind: 'room' },
  ])
  assert.equal(principalOf('wechat-room', { contacts: rooms }), 'room:123@chatroom')
})

test('principalOf：filehelper 是 owner 渠道，不算普通联系人', () => {
  const contacts = fakeContacts([
    { sessionId: 'wechat-fh', wxid: 'filehelper', name: '文件传输助手', kind: 'contact' },
  ])
  assert.equal(principalOf('wechat-fh', { contacts }), 'owner')
})

test('principalKind / 标签：owner、联系人、群聊可区分', () => {
  assert.equal(principalKind('owner'), 'owner')
  assert.equal(principalKind('contact:wxid_a'), 'contact')
  assert.equal(principalKind('room:123@chatroom'), 'room')
  assert.equal(principalKind('乱写'), 'owner')

  assert.equal(isOwnerPrincipal('owner'), true)
  assert.equal(isOwnerPrincipal('contact:wxid_a'), false)
  assert.equal(isContactPrincipal('contact:wxid_a'), true)
  assert.equal(principalSubject('contact:wxid_a'), 'wxid_a')
  assert.equal(principalSubject('owner'), '')

  const contacts = fakeContacts([{ sessionId: 'wechat-a', wxid: 'wxid_a', name: '张三' }])
  assert.equal(principalLabel('contact:wxid_a', contacts), '联系人：张三')
  assert.equal(principalLabel('contact:unknown'), '联系人：unknown')
  assert.equal(principalLabel('owner', contacts), '主人')
})

test('visibleEntries：owner 默认不含联系人会话，显式查询才含；联系人只见自己', () => {
  const items = [
    normalizeEntry({ text: '主人自己的', scope: 'session', sessionId: 'session-1' }),
    normalizeEntry({ text: 'A 的私密', scope: 'session', sessionId: 'wechat-a' }),
    normalizeEntry({ text: 'B 的私密', scope: 'session', sessionId: 'wechat-b' }),
    normalizeEntry({ text: '共享全局', scope: 'global', sharedWithContacts: true }),
    normalizeEntry({ text: '私有全局', scope: 'global' }),
  ]

  const ownerDefault = visibleEntries(items, { sessionId: 'session-1', principal: 'owner' })
  assert.deepEqual(ownerDefault.map((item) => item.text).sort(), ['主人自己的', '共享全局', '私有全局'].sort())

  const ownerCross = visibleEntries(items, {
    sessionId: 'session-1',
    principal: 'owner',
    includeContactSessions: true,
    isContactSession: (id) => id.startsWith('wechat-'),
  })
  assert.equal(ownerCross.length, 5)

  const contactView = visibleEntries(items, { sessionId: 'wechat-a', principal: 'contact:wxid_a' })
  assert.deepEqual(contactView.map((item) => item.text).sort(), ['A 的私密', '共享全局'].sort())

  // 旧调用方式（contact 布尔）保持兼容。
  assert.equal(visibleEntries(items, { sessionId: 'wechat-a', contact: true }).length, 2)
})

test('canMutateItem：owner 可改任意，联系人只能改自己的 session 记忆', () => {
  const own = { scope: 'session', sessionId: 'wechat-a' }
  const other = { scope: 'session', sessionId: 'wechat-b' }
  const shared = { scope: 'global', sharedWithContacts: true }

  assert.equal(canMutateItem(other, { principal: 'owner', sessionId: 'session-1' }), true)
  assert.equal(canMutateItem(own, { principal: 'contact:wxid_a', sessionId: 'wechat-a' }), true)
  assert.equal(canMutateItem(other, { principal: 'contact:wxid_a', sessionId: 'wechat-a' }), false)
  assert.equal(canMutateItem(shared, { principal: 'contact:wxid_a', sessionId: 'wechat-a' }), false)
  assert.equal(canMutateItem(shared, { contact: true, sessionId: 'wechat-a' }), false)
})

async function setup({ sessionId = 'session-1', workspace = 'S:\\ws', contacts } = {}) {
  const dir = await mkdtemp(join(tmpdir(), 'dsh-memory-principal-'))
  const file = join(dir, 'memories.json')
  const store = openStore({ path: file })
  const candidates = createCandidateStore(join(dirname(file), 'candidates.json'))
  const options = resolveConfig({ path: file })
  let context = { sessionId, workspace }
  const tools = buildTools({
    defineTool, store, candidates, options,
    consolidator: { runOnce: async () => ({ ok: true }) },
    contacts,
    context: () => context,
  })
  return { store, tools, setContext: (next) => { context = next } }
}

test('owner 跨会话检索：默认看不到联系人，includeContacts 才返回并标来源', async () => {
  const contacts = fakeContacts([
    { sessionId: 'wechat-a', wxid: 'wxid_a', name: '张三', kind: 'contact' },
  ])
  const { store, tools, setContext } = await setup({ contacts })

  setContext({ sessionId: 'wechat-a', workspace: '' })
  await tools.write.execute({ text: '张三说他最近在换工作' })

  setContext({ sessionId: 'session-1', workspace: 'S:\\ws' })
  const normal = await tools.search.execute({ query: '换工作' })
  assert.equal(normal.count, 0)

  const cross = await tools.search.execute({ query: '换工作', includeContacts: true })
  assert.equal(cross.count, 1)
  assert.equal(cross.includeContacts, true)
  assert.equal(cross.rows[0].origin, '联系人：张三')
  assert.match(cross.rendered, /来源：联系人：张三（私密）/)

  // 按 id 读得到，并且标注归属。
  const memoryId = cross.rows[0].id
  const read = await tools.read.execute({ id: memoryId })
  assert.equal(read.found, true)
  assert.equal(read.origin, '联系人：张三')
  assert.match(read.rendered, /归属：联系人：张三（私密，仅主人可见）/)

  // 但默认注入/普通视图里仍然没有这条。
  assert.equal(store.get(memoryId).scope, 'session')
})

test('owner 跨会话检索不会顺带打开别的 owner 会话', async () => {
  const { tools, setContext } = await setup()
  const written = await tools.write.execute({ text: '只属于 session-1', scope: 'session' })

  setContext({ sessionId: 'session-2', workspace: 'S:\\ws' })
  const cross = await tools.search.execute({ query: 'session-1', includeContacts: true })
  assert.equal(cross.count, 0)
  assert.equal((await tools.read.execute({ id: written.id })).found, false)
})

test('联系人即使传 includeContacts 也看不到别的联系人', async () => {
  const contacts = fakeContacts([
    { sessionId: 'wechat-a', wxid: 'wxid_a', name: '张三', kind: 'contact' },
    { sessionId: 'wechat-b', wxid: 'wxid_b', name: '李四', kind: 'contact' },
  ])
  const { tools, setContext } = await setup({ contacts })

  setContext({ sessionId: 'wechat-a', workspace: '' })
  await tools.write.execute({ text: 'A 的秘密暗号' })
  setContext({ sessionId: 'wechat-b', workspace: '' })
  await tools.write.execute({ text: 'B 的秘密暗号' })

  const result = await tools.search.execute({ query: '秘密暗号', includeContacts: true })
  assert.equal(result.includeContacts, false)
  assert.equal(result.count, 1)
  assert.equal(result.rows[0].origin, undefined)
})

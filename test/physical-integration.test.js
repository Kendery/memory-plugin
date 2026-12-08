import test from 'node:test'
import assert from 'node:assert/strict'
import { mkdtemp } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

import { openStore } from '../src/store/index.js'
import { createCandidateStore } from '../src/candidates.js'
import { createBackupService } from '../src/backup.js'
import { buildTools } from '../src/tools.js'
import { visibleEntries } from '../src/store/entry.js'
import { principalOf } from '../src/principal.js'
import { resolveConfig } from '../src/config.js'

const defineTool = (definition) => definition

async function setup() {
  const dir = await mkdtemp(join(tmpdir(), 'dsh-memory-physical-int-'))
  const path = join(dir, 'memories.json')
  const entries = new Map([
    ['wechat-a', { sessionId: 'wechat-a', wxid: 'wxid_a', name: '甲', kind: 'contact' }],
    ['wechat-b', { sessionId: 'wechat-b', wxid: 'wxid_b', name: '乙', kind: 'contact' }],
    ['wechat-r', { sessionId: 'wechat-r', wxid: 'room@chatroom', name: '群', kind: 'room' }],
  ])
  const contacts = {
    get: (id) => entries.get(id) ?? null,
    list: () => [...entries.values()],
    upsert: (id, patch) => {
      const next = { ...(entries.get(id) ?? { sessionId: id }), ...patch }
      entries.set(id, next)
      return next
    },
  }
  const principalFor = (id) => principalOf(id, { contacts })
  const store = openStore({
    path,
    layout: 'physical',
    inferNamespace: (input) => (input?.scope === 'session' && input.sessionId ? principalFor(input.sessionId) : ''),
  })
  const candidates = createCandidateStore(join(dir, 'candidates.json'))
  const options = resolveConfig({ path })
  let context = { sessionId: '', workspace: '' }
  const tools = buildTools({
    defineTool, store, candidates, options, contacts,
    context: () => context,
  })
  return { dir, path, store, candidates, contacts, tools, setContext: (next) => { context = next } }
}

test('physical 端到端：owner/联系人/群/shared 写到各自文件，注入隔离', async () => {
  const { dir, path, store, tools, setContext } = await setup()

  setContext({ sessionId: 'owner-s', workspace: 'S:\\ws' })
  const ownerItem = await tools.write.execute({ text: '主人私有事实' })
  const sharedItem = await tools.write.execute({ text: '可以共享给子助手的事实', sharedWithContacts: true })

  setContext({ sessionId: 'wechat-a', workspace: '' })
  const aItem = await tools.write.execute({ text: '甲说喜欢雨天' })

  setContext({ sessionId: 'wechat-b', workspace: '' })
  const bItem = await tools.write.execute({ text: '乙说喜欢晴天' })

  setContext({ sessionId: 'wechat-r', workspace: '' })
  const roomItem = await tools.write.execute({ text: '群里周五聚餐' })

  assert.equal(store.get(ownerItem.id).namespace, 'owner')
  assert.equal(store.get(sharedItem.id).namespace, 'shared')
  assert.equal(store.get(aItem.id).namespace, 'contact:wxid_a')
  assert.equal(store.get(bItem.id).namespace, 'contact:wxid_b')
  assert.equal(store.get(roomItem.id).namespace, 'room:room@chatroom')

  const all = store.list()
  const ids = (list) => list.map((item) => item.id).sort()
  assert.deepEqual(ids(visibleEntries(all, {
    sessionId: 'wechat-a', principal: 'contact:wxid_a',
  })), [aItem.id, sharedItem.id].sort())
  assert.deepEqual(ids(visibleEntries(all, {
    sessionId: 'wechat-r', principal: 'room:room@chatroom',
  })), [roomItem.id, sharedItem.id].sort())
  assert.deepEqual(ids(visibleEntries(all, {
    sessionId: 'owner-s', principal: 'owner',
  })), [ownerItem.id, sharedItem.id].sort())

  // 文件落点
  const { existsSync } = await import('node:fs')
  const { sessionIdForWxid } = await import('../src/store/paths.js')
  assert.ok(existsSync(join(dir, 'owner', 'memories.json')))
  assert.ok(existsSync(join(dir, 'shared', 'core.json')))
  assert.ok(existsSync(join(dir, 'contacts', sessionIdForWxid('wxid_a'), 'memories.json')))
  assert.ok(existsSync(join(dir, 'rooms', sessionIdForWxid('room@chatroom'), 'memories.json')))

  // 备份/恢复演练能读物理目录
  const backups = createBackupService(dir, { now: () => 1_900_000_000_000 })
  const backup = backups.create({ reason: 'physical-int' })
  assert.equal(backup.manifest.counts.memories, 5)
  const drill = backups.drill({ id: backup.id })
  assert.equal(drill.ok, true, JSON.stringify(drill))
  assert.equal(drill.expected.count, 5)
})

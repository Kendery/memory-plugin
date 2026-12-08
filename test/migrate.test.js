import test from 'node:test'
import assert from 'node:assert/strict'
import { existsSync, readFileSync, readdirSync } from 'node:fs'
import { mkdtemp, mkdir, writeFile, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

import { migratePhysical, contactsFromRegistry } from '../src/store/migrate.js'
import { createPhysicalStore } from '../src/store/physical.js'

function item(patch) {
  return {
    id: patch.id,
    text: patch.text ?? patch.id,
    summary: patch.summary ?? patch.id,
    scope: patch.scope ?? 'global',
    namespace: patch.namespace ?? '',
    sessionId: patch.sessionId ?? '',
    sharedWithContacts: patch.sharedWithContacts === true,
    tags: [],
    aliases: [],
    ...patch,
  }
}

async function setup() {
  const root = await mkdtemp(join(tmpdir(), 'dsh-memory-migrate-'))
  const legacy = join(root, 'memories.json')
  await writeFile(legacy, `${JSON.stringify({
    version: 1,
    items: [
      item({ id: 'm_owner', text: '主人全局' }),
      item({ id: 'm_shared', text: '共享事实', sharedWithContacts: true }),
      item({ id: 'm_contact_a', text: '阿甲的私密', scope: 'session', sessionId: 'wechat-a' }),
      item({ id: 'm_room', text: '群里的约定', scope: 'session', sessionId: 'wechat-r' }),
      item({ id: 'm_unknown', text: '没有注册表的会话', scope: 'session', sessionId: 'wechat-x' }),
      item({ id: 'm_owner_session', text: 'owner 会话', scope: 'session', sessionId: 'owner-s' }),
      item({ id: 'm_contact_b', text: '乙的私密', namespace: 'contact:wxid_b' }),
    ],
  }, null, 2)}\n`, 'utf8')
  const contacts = [
    { sessionId: 'wechat-a', wxid: 'wxid_a', kind: 'contact' },
    { sessionId: 'wechat-r', wxid: 'room@chatroom', kind: 'room' },
  ]
  return { root, legacy, contacts }
}

test('contactsFromRegistry：从 key 补 sessionId，条目字段保留', () => {
  const list = contactsFromRegistry({
    contacts: {
      'wechat-a': { wxid: 'wxid_a', name: '甲' },
      'wechat-r': { wxid: 'room@chatroom', kind: 'room' },
    },
  })
  assert.deepEqual(list, [
    { sessionId: 'wechat-a', wxid: 'wxid_a', name: '甲' },
    { sessionId: 'wechat-r', wxid: 'room@chatroom', kind: 'room' },
  ])
})

test('migration dry-run：只出计划，不写目录', async () => {
  const { root, legacy, contacts } = await setup()
  const plan = migratePhysical({ root, legacyPath: legacy, contacts })
  assert.equal(plan.ok, true)
  assert.equal(plan.dryRun, true)
  assert.equal(plan.total, 7)
  assert.equal(plan.counts.owner, 3)
  assert.equal(plan.counts.shared, 1)
  assert.equal(plan.counts['contact:wxid_a'], 1)
  assert.equal(plan.counts['contact:wxid_b'], 1)
  assert.equal(plan.counts['room:room@chatroom'], 1)
  assert.equal(plan.legacyTagged, 1)
  assert.equal(existsSync(join(root, 'owner')), false)
  assert.equal(existsSync(legacy), true)
})

test('migration write：落目录、改名旧文件、校验条数/正文、可重复拒绝', async () => {
  const { root, legacy, contacts } = await setup()
  const result = migratePhysical({ root, legacyPath: legacy, contacts, write: true })
  assert.equal(result.ok, true, JSON.stringify(result))
  assert.equal(result.physicalCount, 7)
  assert.equal(result.expected, 7)
  assert.equal(existsSync(legacy), false)
  assert.ok(result.legacyArchive && existsSync(result.legacyArchive))
  assert.ok(result.manifestPath && existsSync(result.manifestPath))
  assert.ok(result.backup && existsSync(result.backup))
  assert.ok(existsSync(join(root, 'owner', 'memories.json')))
  assert.ok(existsSync(join(root, 'shared', 'core.json')))
  assert.ok(existsSync(join(root, 'contacts')))
  assert.ok(existsSync(join(root, 'rooms')))
  assert.equal(readdirSync(join(root, 'contacts')).length, 2)

  const store = createPhysicalStore({ root, legacyPath: legacy, includeLegacy: false })
  assert.equal(store.count(), 7)
  const byId = new Map(store.list().map((entry) => [entry.id, entry]))
  assert.equal(byId.get('m_contact_a').namespace, 'contact:wxid_a')
  assert.equal(byId.get('m_room').namespace, 'room:room@chatroom')
  assert.equal(byId.get('m_shared').namespace, 'shared')
  assert.equal(byId.get('m_unknown').namespace, 'owner')
  assert.ok(byId.get('m_unknown').tags.includes('legacy'))
  assert.equal(byId.get('m_owner_session').namespace, 'owner')
  assert.equal(byId.get('m_contact_b').namespace, 'contact:wxid_b')

  // id / text 与旧文件完全一致（legacy 标签只加元数据，不改正文）。
  const old = JSON.parse(readFileSync(result.legacyArchive, 'utf8')).items
  const oldTexts = new Map(old.map((row) => [row.id, row.text]))
  for (const entry of store.list()) assert.equal(entry.text, oldTexts.get(entry.id))

  const again = migratePhysical({ root, legacyPath: legacy, contacts, write: true })
  assert.equal(again.ok, false)
  assert.equal(again.reason, 'already-migrated')
})

test('migration：没有旧文件 / 目标已存在时安全拒绝', async () => {
  const root = await mkdtemp(join(tmpdir(), 'dsh-memory-migrate-empty-'))
  const none = migratePhysical({ root, legacyPath: join(root, 'memories.json') })
  assert.equal(none.ok, false)
  assert.equal(none.reason, 'no-legacy')

  const { root: root2, legacy, contacts } = await setup()
  await mkdir(join(root2, 'owner'), { recursive: true })
  const blocked = migratePhysical({ root: root2, legacyPath: legacy, contacts, write: true })
  assert.equal(blocked.ok, false)
  assert.equal(blocked.reason, 'already-migrated')
  await rm(join(root2, 'owner'), { recursive: true, force: true })
})

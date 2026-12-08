import test from 'node:test'
import assert from 'node:assert/strict'
import { mkdtemp, mkdir, writeFile } from 'node:fs/promises'
import { existsSync, readFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, dirname } from 'node:path'

import { createPhysicalStore } from '../src/store/physical.js'
import { openStore } from '../src/store/index.js'
import { namespaceFilePath, sessionIdForWxid } from '../src/store/paths.js'

async function put(root, rel, payload) {
  const file = join(root, rel)
  await mkdir(dirname(file), { recursive: true })
  await writeFile(file, `${JSON.stringify(payload, null, 2)}\n`, 'utf8')
  return file
}

function item(patch) {
  return {
    id: patch.id,
    text: patch.text ?? patch.id,
    summary: patch.summary ?? patch.id,
    scope: patch.scope ?? 'global',
    namespace: patch.namespace ?? '',
    sessionId: patch.sessionId ?? '',
    tags: [],
    aliases: [],
    ...patch,
  }
}

async function setup() {
  const root = await mkdtemp(join(tmpdir(), 'dsh-memory-physical-'))
  await put(root, 'owner/memories.json', {
    version: 1,
    items: [
      item({ id: 'm_owner1', text: '主人私有', namespace: 'owner' }),
      item({ id: 'm_dup', text: '物理目录版本', namespace: 'owner' }),
    ],
  })
  await put(root, 'shared/core.json', {
    version: 1,
    items: [item({ id: 'm_shared', text: '可共享事实', namespace: 'shared' })],
  })
  const contactDir = sessionIdForWxid('wxid_a')
  await put(root, `contacts/${contactDir}/memories.json`, {
    version: 1,
    items: [item({ id: 'm_contact', text: '阿甲的私密记忆', namespace: 'contact:wxid_a', scope: 'session', sessionId: 'wechat-a' })],
  })
  const roomDir = sessionIdForWxid('room@chatroom')
  await put(root, `rooms/${roomDir}/memories.json`, {
    version: 1,
    items: [item({ id: 'm_room', text: '群聊记忆', namespace: 'room:room@chatroom', scope: 'session', sessionId: 'wechat-r' })],
  })
  const legacy = await put(root, 'memories.json', {
    version: 1,
    items: [
      item({ id: 'm_dup', text: '旧文件版本', namespace: 'owner' }),
      item({ id: 'm_legacy', text: '只在旧文件里的条目', namespace: '', sessionId: 'wechat-a', scope: 'session' }),
    ],
  })
  return { root, legacy }
}

test('physical 只读双读：目录 + 旧文件合并，重复 id 物理目录优先', async () => {
  const { root, legacy } = await setup()
  const store = createPhysicalStore({
    root,
    legacyPath: legacy,
    inferNamespace: (row) => (row.sessionId === 'wechat-a' ? 'contact:wxid_a' : ''),
  })
  const all = store.list()
  assert.equal(all.length, 6)
  const status = store.status()
  assert.equal(status.physicalCount, 5)
  assert.equal(status.legacyCount, 1)
  assert.equal(status.files.length, 4)
  assert.ok(status.warnings.some((line) => line.includes('m_dup')))
  assert.equal(store.get('m_dup').text, '物理目录版本')
  assert.equal(store.get('m_legacy').namespace, 'contact:wxid_a')
  assert.equal(store.count(), 6)
  assert.equal(store.layout, 'physical-readonly')
  assert.equal(store.readOnly, true)
})

test('physical 只读双读：search 走合并列表', async () => {
  const { root, legacy } = await setup()
  const store = createPhysicalStore({ root, legacyPath: legacy })
  const hits = store.search('阿甲的私密', { limit: 5 })
  assert.equal(hits.length, 1)
  assert.equal(hits[0].item.id, 'm_contact')
})

test('physical 只读：写入方法明确拒绝', async () => {
  const { root, legacy } = await setup()
  const store = createPhysicalStore({ root, legacyPath: legacy })
  for (const name of ['add', 'update', 'remove', 'importItems']) {
    assert.throws(() => store[name]({}), (error) => error.code === 'read-only', name)
  }
  assert.equal(store.touch(['m_owner1']), 0)
})

test('physical 只读：坏文件只记警告，不阻塞其他文件', async () => {
  const { root, legacy } = await setup()
  await writeFile(join(root, 'shared/core.json'), '{ broken json', 'utf8')
  const store = createPhysicalStore({ root, legacyPath: legacy })
  assert.equal(store.list().length, 5)
  assert.ok(store.status().warnings.some((line) => line.includes('shared')))
})

test('physical 可写：add/list/update/remove/touch 按 namespace 路由', async () => {
  const root = await mkdtemp(join(tmpdir(), 'dsh-memory-physical-write-'))
  const store = createPhysicalStore({ root, legacyPath: join(root, 'memories.json'), readOnly: false })
  const owner = store.add({ text: 'owner 私有', summary: 'o', namespace: 'owner' }).item
  const contact = store.add({ text: '联系人私密', summary: 'c', namespace: 'contact:wxid_a', scope: 'session', sessionId: 'wechat-a' }).item
  const shared = store.add({ text: '共享核心', summary: 's', namespace: 'shared', scope: 'global', sharedWithContacts: true }).item
  assert.ok(existsSync(namespaceFilePath(root, 'owner')))
  assert.ok(existsSync(namespaceFilePath(root, 'contact:wxid_a')))
  assert.ok(existsSync(namespaceFilePath(root, 'shared')))
  assert.equal(store.count(), 3)
  assert.equal(store.get(owner.id).namespace, 'owner')

  const updated = store.update(owner.id, { text: 'owner 私有（改）' })
  assert.equal(updated.text, 'owner 私有（改）')

  // 跨 namespace 搬移：owner → contact；时间戳不能被重置成「刚创建」。
  const createdBefore = owner.createdAt
  const moved = store.update(owner.id, {
    namespace: 'contact:wxid_b', scope: 'session', sessionId: 'wechat-b',
  })
  assert.equal(moved.namespace, 'contact:wxid_b')
  assert.equal(moved.createdAt, createdBefore)
  const ownerFile = JSON.parse(readFileSync(namespaceFilePath(root, 'owner'), 'utf8'))
  assert.equal(ownerFile.items.some((item) => item.id === owner.id), false)
  const bFile = JSON.parse(readFileSync(namespaceFilePath(root, 'contact:wxid_b'), 'utf8'))
  assert.equal(bFile.items.some((item) => item.id === owner.id), true)

  assert.equal(store.touch([contact.id], Date.now(), 'read') >= 0, true)
  assert.equal(store.remove(shared.id), true)
  assert.equal(store.get(shared.id), null)
  assert.equal(store.remove('missing'), false)
})

test('physical 可写：没有 namespace 的 session 写入必须显式拒绝', async () => {
  const root = await mkdtemp(join(tmpdir(), 'dsh-memory-physical-nons-'))
  const store = createPhysicalStore({ root, legacyPath: join(root, 'memories.json'), readOnly: false })
  assert.throws(
    () => store.add({ text: '不知道属于谁', scope: 'session', sessionId: 'wechat-a' }),
    (error) => error.code === 'namespace-required',
  )
  // 有 inferNamespace 回调时可以推断。
  const inferred = createPhysicalStore({
    root,
    legacyPath: join(root, 'memories.json'),
    readOnly: false,
    inferNamespace: (input) => (input.sessionId === 'wechat-a' ? 'contact:wxid_a' : ''),
  })
  const item = inferred.add({ text: '推断归属', scope: 'session', sessionId: 'wechat-a' }).item
  assert.equal(item.namespace, 'contact:wxid_a')
})

test('physical 可写：importItems 逐条路由并保留 id', async () => {
  const root = await mkdtemp(join(tmpdir(), 'dsh-memory-physical-import-'))
  const store = createPhysicalStore({ root, legacyPath: join(root, 'memories.json'), readOnly: false })
  const result = store.importItems([
    { id: 'imp_owner', text: '导入 owner', namespace: 'owner' },
    { id: 'imp_contact', text: '导入 contact', namespace: 'contact:wxid_a', scope: 'session', sessionId: 'wechat-a' },
    { id: 'imp_unknown', text: '不知道归属', scope: 'session', sessionId: 'wechat-x' },
  ])
  assert.equal(result.total, 3)
  assert.equal(result.imported, 2)
  assert.equal(result.skipped, 1)
  assert.ok(result.errors.some((error) => error.reason === 'namespace-required'))
  assert.equal(store.get('imp_owner').namespace, 'owner')
  assert.equal(store.get('imp_contact').namespace, 'contact:wxid_a')
  // 重复导入按 id 跳过。
  const again = store.importItems([{ id: 'imp_owner', text: '导入 owner', namespace: 'owner' }])
  assert.equal(again.imported, 0)
  assert.equal(again.skipped, 1)
})

test('physical 可写：旧单文件只读合并，新写入不落到旧文件', async () => {
  const root = await mkdtemp(join(tmpdir(), 'dsh-memory-physical-legacy-write-'))
  const legacy = join(root, 'memories.json')
  await writeFile(legacy, JSON.stringify({
    version: 1,
    items: [{ id: 'm_old', text: '旧文件条目', namespace: 'owner' }],
  }), 'utf8')
  const before = readFileSync(legacy, 'utf8')
  const store = createPhysicalStore({ root, legacyPath: legacy, readOnly: false })
  assert.equal(store.count(), 1)
  store.add({ text: '新物理条目', namespace: 'owner' })
  assert.equal(store.count(), 2)
  assert.equal(readFileSync(legacy, 'utf8'), before, '旧文件不应被写入')
  // 旧文件条目是只读兜底：update/remove 必须明确拒绝，不能悄悄改写旧文件。
  assert.throws(() => store.update('m_old', { text: '改名' }), /只读/)
  assert.throws(() => store.remove('m_old'), /只读/)
  assert.equal(readFileSync(legacy, 'utf8'), before, '旧文件在 update/remove 后仍不应变化')
  const ownerFile = JSON.parse(readFileSync(namespaceFilePath(root, 'owner'), 'utf8'))
  assert.equal(ownerFile.items.length, 1)
  assert.equal(ownerFile.items[0].text, '新物理条目')
})

test('openStore：layout=physical 返回可写物理存储；默认仍是 single', async () => {
  const root = await mkdtemp(join(tmpdir(), 'dsh-memory-physical-open-'))
  const path = join(root, 'memories.json')
  const store = openStore({ path, layout: 'physical' })
  assert.equal(store.layout, 'physical')
  assert.equal(store.readOnly, false)
  assert.equal(store.path, path)
  const added = store.add({ text: '通过 openStore 写入', namespace: 'owner' })
  assert.equal(store.get(added.item.id).text, '通过 openStore 写入')
  const reopened = openStore({ path, layout: 'physical' })
  assert.equal(reopened.get(added.item.id).text, '通过 openStore 写入')

  const single = openStore({ path: join(root, 'single.json') })
  assert.equal(single.adapter, 'json')
  assert.equal(single.layout, undefined)
})

test('physical 只读：没有目录/旧文件时返回空，不报错', async () => {
  const root = await mkdtemp(join(tmpdir(), 'dsh-memory-physical-empty-'))
  const store = createPhysicalStore({ root, legacyPath: join(root, 'memories.json') })
  assert.deepEqual(store.list(), [])
  assert.equal(store.count(), 0)
  assert.equal(store.get('nope'), null)
  assert.deepEqual(store.status().files, [])
})

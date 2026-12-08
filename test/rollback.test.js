import test from 'node:test'
import assert from 'node:assert/strict'
import { existsSync } from 'node:fs'
import { mkdir, mkdtemp, readFile, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

import { findLegacyFile, rollbackPhysical } from '../src/store/rollback.js'
import { createPersonaDirectoryStore } from '../src/persona-directory.js'

const LEGACY = {
  version: 1,
  items: [
    { id: 'm1', text: '旧记忆一', summary: '一' },
    { id: 'm2', text: '旧记忆二', summary: '二' },
  ],
}

async function setup() {
  const root = await mkdtemp(join(tmpdir(), 'dsh-memory-rollback-'))
  await mkdir(join(root, 'owner'), { recursive: true })
  await writeFile(join(root, 'owner', 'memories.json'), '{"version":1,"items":[]}', 'utf8')
  await mkdir(join(root, 'contacts', 'wechat-a'), { recursive: true })
  await writeFile(join(root, 'contacts', 'wechat-a', 'memories.json'), '{"version":1,"items":[]}', 'utf8')
  await writeFile(join(root, 'memories.json.legacy-2026-11-12T05-02-30-018Z'), JSON.stringify(LEGACY), 'utf8')
  return root
}

test('dry-run：只出计划，不动目录', async () => {
  const root = await setup()
  const legacy = findLegacyFile(root)
  assert.ok(legacy.endsWith('memories.json.legacy-2026-11-12T05-02-30-018Z'))
  const result = rollbackPhysical({ root })
  assert.equal(result.ok, true)
  assert.equal(result.dryRun, true)
  assert.deepEqual(result.present.sort(), ['contacts', 'owner'])
  assert.ok(existsSync(join(root, 'owner', 'memories.json')))
  assert.equal(existsSync(join(root, 'memories.json')), false)
})

test('confirm：搬走物理目录、恢复 memories.json、写 manifest', async () => {
  const root = await setup()
  const result = rollbackPhysical({ root, confirm: true })
  assert.equal(result.ok, true, JSON.stringify(result))
  assert.equal(result.dryRun, false)
  assert.deepEqual(result.moved.sort(), ['contacts', 'owner'])
  assert.equal(existsSync(join(root, 'owner')), false)
  assert.equal(existsSync(join(root, 'contacts')), false)
  assert.ok(existsSync(join(result.backupDir, 'owner', 'memories.json')))
  const restored = JSON.parse(await readFile(join(root, 'memories.json'), 'utf8'))
  assert.equal(restored.items.length, 2)
  const manifest = JSON.parse(await readFile(join(root, 'rollback-manifest.json'), 'utf8'))
  assert.equal(manifest.format, 'dsh-memory-physical-rollback')
  assert.equal(manifest.restoredItems, 2)
})

test('没有 legacy / 目标已存在 / 旧文件坏掉时拒绝', async () => {
  const empty = await mkdtemp(join(tmpdir(), 'dsh-memory-rollback-empty-'))
  assert.equal(rollbackPhysical({ root: empty }).reason, 'no-legacy')

  const root = await setup()
  await writeFile(join(root, 'memories.json'), '{"version":1,"items":[]}', 'utf8')
  assert.equal(rollbackPhysical({ root, confirm: true }).reason, 'target-exists')

  const bad = await mkdtemp(join(tmpdir(), 'dsh-memory-rollback-bad-'))
  await writeFile(join(bad, 'memories.json.legacy-2026-01-01'), 'not json', 'utf8')
  assert.equal(rollbackPhysical({ root: bad }).reason, 'legacy-unreadable')
})

test('confirm：把 physical 人格合并回 personas.json，回滚后人设不消失', async () => {
  const root = await setup()
  const personas = createPersonaDirectoryStore(root, { legacyPath: join(root, 'personas.json') })
  const owner = personas.add({ name: '旧角色', text: '角色正文' })
  personas.add({ name: '联系人角色', text: '联系人正文', principal: 'contact:wxid_a' })
  assert.ok(existsSync(join(root, 'owner', 'role.json')))
  assert.ok(!existsSync(join(root, 'personas.json')))

  const result = rollbackPhysical({ root, confirm: true })
  assert.equal(result.ok, true, JSON.stringify(result))
  assert.equal(result.personas, 2)
  assert.ok(existsSync(join(root, 'personas.json')))
  const file = JSON.parse(await readFile(join(root, 'personas.json'), 'utf8'))
  assert.equal(file.version, 2)
  assert.equal(file.active, owner.id)
  assert.equal(file.items.length, 2)
  const contact = file.items.find((item) => item.principal === 'contact:wxid_a')
  assert.equal(contact.name, '联系人角色')
  const manifest = JSON.parse(await readFile(join(root, 'rollback-manifest.json'), 'utf8'))
  assert.equal(manifest.personas, 2)
})

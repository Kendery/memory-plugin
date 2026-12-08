import assert from 'node:assert/strict'
import { mkdtempSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { existsSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import test from 'node:test'

import { createBackupService } from '../src/backup.js'
import { createCandidateStore } from '../src/candidates.js'
import { createPersonaDirectoryStore } from '../src/persona-directory.js'
import { openStore } from '../src/store/index.js'

function tempDir() {
  const dir = mkdtempSync(join(tmpdir(), 'dsh-backup-'))
  return { dir, cleanup: () => rmSync(dir, { recursive: true, force: true }) }
}

function seed(dir) {
  const store = openStore({ path: join(dir, 'memories.json') })
  store.add({ text: '备份测试一：npm test 失败 3 次', summary: '一', source: 'manual' })
  store.add({ text: '备份测试二', summary: '二', source: 'manual' })
  store.add({ text: '备份测试三', summary: '三', source: 'auto' })
  const candidates = createCandidateStore(join(dir, 'candidates.json'))
  candidates.add({ text: '候选一', source: 'auto' })
  writeFileSync(join(dir, 'settings.json'), JSON.stringify({ version: 1, wechat: { enabled: false } }), 'utf8')
  return store
}

test('backup：独占创建、manifest、list、恢复演练通过', () => {
  const { dir, cleanup } = tempDir()
  try {
    seed(dir)
    const backups = createBackupService(dir, { now: () => 1_800_000_000_000 })
    const result = backups.create({ reason: 'test' })
    assert.ok(result.id)
    assert.equal(result.manifest.format, 'dsh-memory-backup')
    assert.equal(result.manifest.counts.memories, 3)
    assert.equal(result.manifest.counts.candidates, 1)
    assert.ok(result.manifest.files.some((file) => file.path === 'memories.json'))
    assert.ok(result.manifest.files.some((file) => file.path === 'candidates.json'))
    assert.ok(result.manifest.hash.length >= 32)

    const list = backups.list()
    assert.equal(list.length, 1)
    assert.equal(list[0].id, result.id)
    assert.equal(list[0].counts.memories, 3)

    const drill = backups.drill()
    assert.equal(drill.ok, true)
    assert.equal(drill.actual.count, 3)
    assert.equal(drill.candidates.actual, 1)
  } finally {
    cleanup()
  }
})

test('backup：篡改记忆文件后演练失败，不覆盖线上库', () => {
  const { dir, cleanup } = tempDir()
  try {
    seed(dir)
    const backups = createBackupService(dir, { now: () => 1_800_000_000_000 })
    const result = backups.create()
    const backupMemories = join(result.dir, 'memories.json')
    const parsed = JSON.parse(readFileSync(backupMemories, 'utf8'))
    const items = Array.isArray(parsed) ? parsed : parsed.items
    items[0].text = '被篡改'
    writeFileSync(backupMemories, JSON.stringify(Array.isArray(parsed) ? items : { ...parsed, items }, null, 2), 'utf8')
    const drill = backups.drill({ id: result.id })
    assert.equal(drill.ok, false)
    assert.equal(drill.reason, 'fingerprint-mismatch')
    // 线上库不受影响
    const live = openStore({ path: join(dir, 'memories.json') })
    assert.equal(live.count(), 3)
  } finally {
    cleanup()
  }
})

test('backup：包含滚动摘要/群状态；非记忆文件损坏时演练失败', () => {
  const { dir, cleanup } = tempDir()
  try {
    seed(dir)
    mkdirSync(join(dir, 'wechat'), { recursive: true })
    writeFileSync(join(dir, 'wechat', 'summaries.json'), JSON.stringify({ version: 1, items: [{ sessionId: 's1', summary: '最近聊过' }] }), 'utf8')
    writeFileSync(join(dir, 'wechat', 'group-state.json'), JSON.stringify({ version: 1, items: [] }), 'utf8')
    writeFileSync(join(dir, 'memories.json.broken-20261112'), '{"version":1,"items":[]}', 'utf8')
    const backups = createBackupService(dir, { now: () => 1_800_000_000_000 })
    const result = backups.create({ reason: 'complete' })
    assert.ok(result.manifest.files.some((file) => file.path === 'wechat/summaries.json'))
    assert.ok(result.manifest.files.some((file) => file.path === 'wechat/group-state.json'))
    assert.ok(result.manifest.files.some((file) => file.path === 'broken/memories.json.broken-20261112'))
    assert.equal(result.manifest.counts.broken, 1)
    assert.equal(backups.drill({ id: result.id }).ok, true)

    // 只改 settings（记忆/候选/人格指纹都不受影响）过去会被旧 drill 放过。
    writeFileSync(join(result.dir, 'settings.json'), '{ broken', 'utf8')
    const bad = backups.drill({ id: result.id })
    assert.equal(bad.ok, false)
    assert.equal(bad.reason, 'file-mismatch')
    assert.ok(bad.files.some((file) => file.path === 'settings.json'))
  } finally {
    cleanup()
  }
})

test('backup：物理分目录（owner/contacts）也会备份并可演练', () => {
  const { dir, cleanup } = tempDir()
  try {
    const sid = 'wechat-a54523912a6c8c43'
    mkdirSync(join(dir, 'owner'), { recursive: true })
    mkdirSync(join(dir, 'contacts', sid), { recursive: true })
    writeFileSync(join(dir, 'owner', 'memories.json'), JSON.stringify({
      version: 1,
      items: [{ id: 'm_owner', text: 'owner 的私有记忆', summary: 'owner', namespace: 'owner' }],
    }), 'utf8')
    writeFileSync(join(dir, 'contacts', sid, 'memories.json'), JSON.stringify({
      version: 1,
      items: [{ id: 'm_contact', text: '联系人的私密记忆', summary: 'contact', namespace: 'contact:wxid_a', scope: 'session', sessionId: 'wechat-a' }],
    }), 'utf8')
    const backups = createBackupService(dir, { now: () => 1_800_000_000_000 })
    const result = backups.create({ reason: 'physical' })
    assert.equal(result.manifest.counts.memories, 2)
    assert.ok(result.manifest.files.some((file) => file.path === 'owner/memories.json'))
    assert.ok(result.manifest.files.some((file) => file.path === `contacts/${sid}/memories.json`))
    const drill = backups.drill({ id: result.id })
    assert.equal(drill.ok, true, JSON.stringify(drill))
    assert.equal(drill.expected.count, 2)
  } finally {
    cleanup()
  }
})

test('backup：manifest 带人格/状态指纹，演练能发现人格文件被篡改', () => {
  const { dir, cleanup } = tempDir()
  try {
    seed(dir)
    const personas = createPersonaDirectoryStore(dir, { legacyPath: join(dir, 'personas.json') })
    const item = personas.add({ name: '备份角色', text: '角色正文' })
    personas.addTraits(item.id, [{ text: '慢热', section: 'state' }])

    const backups = createBackupService(dir, { now: () => 1_800_000_000_000 })
    const result = backups.create({ reason: 'persona' })
    assert.equal(result.manifest.version, 3)
    assert.equal(result.manifest.counts.personas, 1)
    assert.ok(result.manifest.fingerprint.personas.hash)
    assert.ok(result.manifest.files.some((file) => file.path === 'owner/state.json'))

    const drill = backups.drill({ id: result.id })
    assert.equal(drill.ok, true, JSON.stringify(drill))
    assert.equal(drill.personas.actual.count, 1)

    // 篡改备份里的状态标签：只改记忆/候选的旧演练会放过，现在应失败。
    const statePath = join(result.dir, 'owner', 'state.json')
    assert.ok(existsSync(statePath))
    const state = JSON.parse(readFileSync(statePath, 'utf8'))
    state.items[0].traits[0].text = '被篡改'
    writeFileSync(statePath, JSON.stringify(state, null, 2), 'utf8')
    const bad = backups.drill({ id: result.id })
    assert.equal(bad.ok, false)
    assert.equal(bad.reason, 'fingerprint-mismatch')
  } finally {
    cleanup()
  }
})

test('backup：schema 1 旧备份没有 personas 指纹时跳过校验', () => {
  const { dir, cleanup } = tempDir()
  try {
    seed(dir)
    const backups = createBackupService(dir, { now: () => 1_800_000_000_000 })
    const result = backups.create()
    const manifestPath = join(result.dir, 'manifest.json')
    const manifest = JSON.parse(readFileSync(manifestPath, 'utf8'))
    manifest.version = 1
    delete manifest.counts.personas
    delete manifest.fingerprint.personas
    writeFileSync(manifestPath, JSON.stringify(manifest, null, 2), 'utf8')
    const drill = backups.drill({ id: result.id })
    assert.equal(drill.ok, true)
    assert.equal(drill.personas.skipped, true)
  } finally {
    cleanup()
  }
})

test('backup：keep 只保留最近 N 份，manifest 不完整的不算', () => {
  const { dir, cleanup } = tempDir()
  try {
    seed(dir)
    let clock = 1_800_000_000_000
    const backups = createBackupService(dir, { now: () => (clock += 1000), keep: 2 })
    const first = backups.create({ reason: 'first' })
    const second = backups.create({ reason: 'second' })
    const third = backups.create({ reason: 'third' })
    const list = backups.list()
    assert.equal(list.length, 2)
    assert.deepEqual(list.map((row) => row.id).sort(), [second.id, third.id].sort())
    assert.ok(!list.some((row) => row.id === first.id))
    // 手工删掉 manifest：不应出现在 list，也不影响 drill 选最新。
    rmSync(join(third.dir, 'manifest.json'))
    assert.equal(backups.list().length, 1)
    assert.equal(backups.drill().id, second.id)
  } finally {
    cleanup()
  }
})

test('backup：异盘复制逐文件校验，拒绝数据目录内目标', () => {
  const { dir, cleanup } = tempDir()
  const offsiteDir = mkdtempSync(join(tmpdir(), 'dsh-backup-offsite-'))
  try {
    seed(dir)
    const backups = createBackupService(dir)
    const created = backups.create({ reason: 'offsite-test' })
    assert.ok(created.id)

    const inside = backups.offsite({ targetDir: join(dir, 'inside') })
    assert.equal(inside.ok, false)
    assert.equal(inside.reason, 'target-inside-data')

    const copied = backups.offsite({ targetDir: offsiteDir })
    assert.equal(copied.ok, true, copied.reason || '')
    assert.ok(existsSync(join(copied.target, 'manifest.json')))
    const state = backups.drillState()
    assert.ok(state.lastOffsiteAt > 0)
    assert.equal(state.lastOffsiteOk, true)

    // 再复制一次同 id：目标已存在也要原子替换，不能留下半份。
    const again = backups.offsite({ targetDir: offsiteDir })
    assert.equal(again.ok, true)
    assert.ok(existsSync(join(again.target, 'manifest.json')))
  } finally {
    cleanup()
    rmSync(offsiteDir, { recursive: true, force: true })
  }
})

test('backup：recordDrill 落 state，供设置页展示', () => {
  const { dir, cleanup } = tempDir()
  try {
    seed(dir)
    const backups = createBackupService(dir)
    backups.create({ reason: 'drill-state' })
    const result = backups.drill()
    assert.equal(result.ok, true)
    const state = backups.recordDrill(result)
    assert.equal(state.lastDrillOk, true)
    assert.ok(state.lastDrillAt > 0)
    assert.equal(backups.drillState().lastDrillId, result.id)
  } finally {
    cleanup()
  }
})

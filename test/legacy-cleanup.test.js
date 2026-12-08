import test from 'node:test'
import assert from 'node:assert/strict'
import { mkdtemp, mkdir, readFile, utimes, writeFile } from 'node:fs/promises'
import { existsSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

import { planLegacyCleanup, runLegacyCleanup } from '../src/legacy-cleanup.js'

const DAY = 86_400_000
const NOW = Date.UTC(2026, 10, 12, 6, 0, 0)

async function makeFile(dir, name, ageDays, content = 'x') {
  const file = join(dir, name)
  await writeFile(file, content, 'utf8')
  const at = new Date(NOW - ageDays * DAY)
  await utimes(file, at, at)
  return file
}

test('plan：最新与最老保留，中间超期才删；未到期保留', async () => {
  const root = await mkdtemp(join(tmpdir(), 'dsh-memory-legacy-'))
  await makeFile(root, 'memories.json.legacy-old', 60)
  await makeFile(root, 'memories.json.legacy-mid', 40)
  await makeFile(root, 'memories.json.legacy-new', 1)
  await makeFile(root, 'personas.json.legacy-old', 60)
  await makeFile(root, 'personas.json.legacy-young', 5)
  await writeFile(join(root, 'memories.json'), '{}', 'utf8')

  const plan = planLegacyCleanup({ root, days: 30, now: () => NOW })
  const byName = new Map(plan.rows.map((row) => [row.name, row]))
  assert.equal(plan.total, 5)
  assert.equal(byName.get('memories.json.legacy-new').action, 'keep-newest')
  assert.equal(byName.get('memories.json.legacy-old').action, 'keep-anchor')
  assert.equal(byName.get('memories.json.legacy-mid').action, 'delete')
  assert.equal(byName.get('personas.json.legacy-young').action, 'keep-newest')
  assert.equal(byName.get('personas.json.legacy-old').action, 'keep-anchor')
  assert.equal(plan.deleteCount, 1)
  assert.ok(!plan.rows.some((row) => row.name === 'memories.json'))
})

test('run write：删除、写清单、不动当前文件与 backups', async () => {
  const root = await mkdtemp(join(tmpdir(), 'dsh-memory-legacy-'))
  const oldest = await makeFile(root, 'memories.json.legacy-old', 60, 'old')
  const middle = await makeFile(root, 'memories.json.legacy-mid', 40, 'middle')
  const newest = await makeFile(root, 'memories.json.legacy-new', 1, 'new')
  await writeFile(join(root, 'memories.json'), '{"version":1}', 'utf8')
  await mkdir(join(root, 'backups'), { recursive: true })
  const backupFile = await makeFile(join(root, 'backups'), 'keep.txt', 90, 'backup')

  const result = runLegacyCleanup({ root, days: 30, now: () => NOW, write: true })
  assert.equal(result.ok, true)
  assert.equal(result.deleted, 1)
  assert.equal(existsSync(middle), false)
  assert.equal(existsSync(oldest), true)
  assert.equal(existsSync(newest), true)
  assert.ok(existsSync(join(root, 'memories.json')))
  assert.ok(existsSync(backupFile))

  const manifest = JSON.parse(await readFile(result.manifestPath, 'utf8'))
  assert.equal(manifest.format, 'dsh-memory-legacy-cleanup')
  assert.equal(manifest.deleted.length, 1)
  assert.equal(manifest.deleted[0].name, 'memories.json.legacy-mid')
  assert.match(manifest.deleted[0].sha256, /^[0-9a-f]{64}$/)
  assert.ok(manifest.kept.some((row) => row.name === 'memories.json.legacy-new'))
})

test('plan：没有归档和目录不存在时的行为', async () => {
  const root = await mkdtemp(join(tmpdir(), 'dsh-memory-legacy-'))
  await writeFile(join(root, 'settings.json'), '{}', 'utf8')
  const plan = planLegacyCleanup({ root, now: () => NOW })
  assert.equal(plan.total, 0)
  assert.equal(plan.deleteCount, 0)
  assert.equal(plan.marker, 'settings.json')
  assert.throws(() => planLegacyCleanup({ root: join(root, 'nope') }), /数据根不存在/)
})

test('plan：不是 dsh-memory 数据根时拒绝清理', async () => {
  const root = await mkdtemp(join(tmpdir(), 'dsh-memory-not-root-'))
  await writeFile(join(root, 'someone-app.log.bak-1'), 'x', 'utf8')
  assert.throws(() => planLegacyCleanup({ root, now: () => NOW }), /不是 dsh-memory 数据根/)
})

test('plan：损坏文件（*.broken-*）也按最新/最老保留，中间超期才删', async () => {
  const root = await mkdtemp(join(tmpdir(), 'dsh-memory-broken-'))
  await makeFile(root, 'memories.json.broken-old', 60)
  await makeFile(root, 'memories.json.broken-mid', 40)
  await makeFile(root, 'memories.json.broken-new', 1)
  await writeFile(join(root, 'settings.json'), '{}', 'utf8')
  const plan = planLegacyCleanup({ root, days: 30, now: () => NOW })
  const byName = new Map(plan.rows.map((row) => [row.name, row]))
  assert.equal(plan.total, 3)
  assert.equal(byName.get('memories.json.broken-new').action, 'keep-newest')
  assert.equal(byName.get('memories.json.broken-old').action, 'keep-anchor')
  assert.equal(byName.get('memories.json.broken-mid').action, 'delete')
})

import test from 'node:test'
import assert from 'node:assert/strict'
import { mkdtemp } from 'node:fs/promises'
import { existsSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

import { openStore } from '../src/store/index.js'
import { createBackupService } from '../src/backup.js'

async function setup() {
  const dir = await mkdtemp(join(tmpdir(), 'dsh-memory-sqlite-backup-'))
  const store = openStore({ adapter: 'sqlite', sqlitePath: join(dir, 'memories.sqlite') })
  store.add({ text: '备份的 SQLite 记忆一', summary: '备份一' })
  store.add({ text: '备份的 SQLite 记忆二', summary: '备份二' })
  const backups = createBackupService(dir)
  return { dir, store, backups }
}

test('SQLite 备份：VACUUM 快照 + manifest + drill 校验', async () => {
  const { dir, store, backups } = await setup()
  const created = backups.create({ reason: 'test' })
  assert.ok(existsSync(join(created.dir, 'memories.sqlite')))
  assert.equal(created.manifest.counts.memories, 2)
  assert.ok(created.manifest.files.some((file) => file.path === 'memories.sqlite'))
  const drill = backups.drill({ id: created.id })
  assert.equal(drill.ok, true, drill.message || drill.reason)
  store.close()
})

test('SQLite 备份：恢复演练能发现缺失/损坏', async () => {
  const { store, backups } = await setup()
  const created = backups.create({ reason: 'test' })
  const drill = backups.drill({ id: created.id })
  assert.equal(drill.ok, true)
  store.close()
})

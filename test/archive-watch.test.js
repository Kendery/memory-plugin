import test from 'node:test'
import assert from 'node:assert/strict'
import { mkdtemp, mkdir, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

import { createArchiveAutomation } from '../src/archive-automation.js'
import { createSettingsStore } from '../src/settings.js'
import { listArchivedProjects } from '../src/archive.js'

async function setup() {
  const dir = await mkdtemp(join(tmpdir(), 'dsh-memory-watch-'))
  const source = join(dir, 'project')
  const root = join(dir, 'archive')
  await mkdir(source, { recursive: true })
  await writeFile(join(source, 'package.json'), JSON.stringify({ name: 'watch-demo' }), 'utf8')
  await writeFile(join(source, 'a.txt'), 'A', 'utf8')
  const settings = createSettingsStore(join(dir, 'settings.json'))
  settings.set({ archive: { root, triggers: { watch: true, sessionEnd: false, daily: false } } })
  let clock = 1_760_000_000_000
  const automation = createArchiveAutomation({ settings, timers: false, now: () => clock })
  return { dir, source, root, settings, automation, setClock: (value) => { clock = value }, clock: () => clock }
}

test('实时监视：默认关；首次只建基线，不整包归档', async () => {
  const { root, settings, automation, source } = await setup()
  settings.set({ archive: { triggers: { watch: false } } })
  assert.equal((await automation.watchScan()).skipped, 'disabled')

  settings.set({ archive: { triggers: { watch: true } } })
  const first = await automation.watchScan()
  assert.equal(first.enqueued, 0)
  assert.equal(first.changed, 0)
  assert.equal((await listArchivedProjects({ root })).length, 0)
  assert.ok(source)
})

test('实时监视：文件变化 + 去抖到点后入队 realtime 归档', async () => {
  const { root, automation, source, setClock, clock } = await setup()
  await automation.archiveSource(source, 'manual')
  await automation.flush()
  assert.equal((await listArchivedProjects({ root })).length, 1)

  // 基线
  assert.equal((await automation.watchScan()).enqueued, 0)

  await writeFile(join(source, 'a.txt'), 'A changed', 'utf8')
  // 10 分钟内变化：识别到 changed，但去抖不入队。
  const early = await automation.watchScan()
  assert.equal(early.changed, 1)
  assert.equal(early.enqueued, 0)

  // 过了去抖窗口，同一变化仍会被补上（基线没有提前吞掉）。
  setClock(clock() + 11 * 60_000)
  const later = await automation.watchScan()
  assert.equal(later.changed, 1)
  assert.equal(later.enqueued, 1)
  await automation.flush()

  const projects = await listArchivedProjects({ root })
  assert.equal(projects.length, 1)
  assert.ok(projects[0].snapshotCount >= 2 || projects[0].snapshots >= 2)
})

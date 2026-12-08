import test from 'node:test'
import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import { existsSync } from 'node:fs'
import { mkdir, mkdtemp, readFile, readdir, rm, stat, utimes, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { basename, join } from 'node:path'

import {
  archiveDocuments, archiveProject, archiveStatus, listArchivedProjects, pruneArchive, readArchiveHistory,
  projectIdFor, resolveArchivePath, resolveProjectName, restoreArchive,
} from '../src/archive.js'
import { createArchiveAutomation, isProgramProject, resolveProjectSources } from '../src/archive-automation.js'

const NOW = Date.UTC(2026, 10, 12, 9, 30, 0)
const sha256 = (text) => createHash('sha256').update(text).digest('hex')

async function temp(prefix) {
  return mkdtemp(join(tmpdir(), prefix))
}

async function seedProject() {
  const source = await temp('dsh-archive-src-')
  await writeFile(join(source, 'a.txt'), 'A', 'utf8')
  await mkdir(join(source, 'sub'), { recursive: true })
  await writeFile(join(source, 'sub', 'b.md'), 'B', 'utf8')
  await mkdir(join(source, 'node_modules'), { recursive: true })
  await writeFile(join(source, 'node_modules', 'x.js'), 'X', 'utf8')
  await writeFile(join(source, 'debug.log'), 'log', 'utf8')
  return source
}

test('档案：完整快照、排除规则、逐文件 hash、history/index', async () => {
  const source = await seedProject()
  const root = await temp('dsh-archive-root-')
  const result = await archiveProject({ source, root, now: () => NOW })
  assert.equal(result.ok, true)
  assert.equal(result.unchanged, false)
  assert.equal(result.counts.files, 2)
  assert.equal(await readFile(join(source, 'a.txt'), 'utf8'), 'A')

  const projectFile = join(root, 'projects', result.projectId, 'project.json')
  assert.ok(existsSync(projectFile))
  const project = JSON.parse(await readFile(projectFile, 'utf8'))
  assert.equal(project.source, source)
  assert.equal(project.snapshotCount, 1)

  const manifestPath = join(result.dir, 'manifest.json')
  const manifest = JSON.parse(await readFile(manifestPath, 'utf8'))
  const paths = manifest.files.map((file) => file.path).sort()
  assert.deepEqual(paths, ['a.txt', 'sub/b.md'])
  assert.equal(manifest.files.find((file) => file.path === 'a.txt').sha256, sha256('A'))
  assert.equal(manifest.files.find((file) => file.path === 'a.txt').reused, false)
  assert.equal(manifest.counts.files, 2)
  assert.match(manifest.fingerprint, /^[0-9a-f]{40}$/)

  const history = await readArchiveHistory({ root, projectId: result.projectId })
  assert.equal(history.length, 1)
  assert.equal(history[0].snapshot, result.snapshot)
  assert.equal(history[0].unchanged, false)

  const projects = await listArchivedProjects({ root })
  assert.equal(projects.length, 1)
  assert.equal(projects[0].id, result.projectId)
  assert.equal(projects[0].snapshots, 1)

  const status = await archiveStatus({ root })
  assert.equal(status.projects, 1)
  assert.ok(status.bytes > 0)
})

test('档案：内容没变时不新建快照，只记 unchanged', async () => {
  const source = await seedProject()
  const root = await temp('dsh-archive-root-')
  const first = await archiveProject({ source, root, now: () => NOW })
  const second = await archiveProject({ source, root, now: () => NOW + 1000 })
  assert.equal(second.ok, true)
  assert.equal(second.unchanged, true)
  assert.equal(second.snapshot, first.snapshot)

  const snapshots = await readdir(join(root, 'projects', first.projectId, 'snapshots'))
  assert.equal(snapshots.length, 1)
  const history = await readArchiveHistory({ root, projectId: first.projectId })
  assert.equal(history.length, 2)
  assert.equal(history[0].unchanged, true)
})

test('档案：修改/新增/删除记入 changes，未变文件硬链接复用', async () => {
  const source = await seedProject()
  const root = await temp('dsh-archive-root-')
  const first = await archiveProject({ source, root, now: () => NOW })

  await writeFile(join(source, 'a.txt'), 'A2', 'utf8')
  await writeFile(join(source, 'c.txt'), 'C', 'utf8')
  await rm(join(source, 'sub', 'b.md'))
  const second = await archiveProject({ source, root, now: () => NOW + 1000 })
  assert.equal(second.ok, true)
  assert.equal(second.unchanged, false)
  assert.notEqual(second.snapshot, first.snapshot)
  assert.equal(second.changes.modified, 1)
  assert.equal(second.changes.added, 1)
  assert.equal(second.changes.deleted, 1)

  const manifest = JSON.parse(await readFile(join(second.dir, 'manifest.json'), 'utf8'))
  assert.equal(manifest.files.find((file) => file.path === 'a.txt').sha256, sha256('A2'))
  assert.equal(manifest.files.find((file) => file.path === 'c.txt').sha256, sha256('C'))
  assert.equal(manifest.files.some((file) => file.path === 'sub/b.md'), false)
})

test('档案：同一内容文件优先硬链接复用', async () => {
  const source = await temp('dsh-archive-src-')
  await writeFile(join(source, 'keep.txt'), 'same', 'utf8')
  const root = await temp('dsh-archive-root-')
  const first = await archiveProject({ source, root, now: () => NOW })
  await writeFile(join(source, 'new.txt'), 'new', 'utf8')
  const second = await archiveProject({ source, root, now: () => NOW + 1000 })
  const manifest = JSON.parse(await readFile(join(second.dir, 'manifest.json'), 'utf8'))
  const kept = manifest.files.find((file) => file.path === 'keep.txt')
  assert.equal(kept.reused, true)
  const oldStat = await stat(join(first.dir, 'files', 'keep.txt'))
  const newStat = await stat(join(second.dir, 'files', 'keep.txt'))
  assert.equal(newStat.ino, oldStat.ino)
})

test('档案：拒绝整盘根目录、归档根放进源目录、源在归档根内', async () => {
  const source = await temp('dsh-archive-src-')
  const root = await temp('dsh-archive-root-')
  await assert.rejects(() => archiveProject({ source: 'C:\\', root }), /整盘根目录|drive-root/)
  await assert.rejects(() => archiveProject({ source, root: join(source, 'archive') }), /归档根不能放在源项目目录里/)
  const innerSource = join(root, 'proj')
  await mkdir(innerSource, { recursive: true })
  await assert.rejects(() => archiveProject({ source: innerSource, root }), /源项目不能位于归档根内/)
})

test('档案：保留策略 dry-run 不删，执行后只留最近 N 份，history 保留', async () => {
  const source = await temp('dsh-archive-src-')
  const root = await temp('dsh-archive-root-')
  let first = null
  for (let index = 0; index < 5; index += 1) {
    await writeFile(join(source, 'v.txt'), `v${index}`, 'utf8')
    const result = await archiveProject({ source, root, now: () => NOW + index * 1000 })
    if (!first) first = result
  }
  const projectDir = join(root, 'projects', first.projectId)
  assert.equal((await readdir(join(projectDir, 'snapshots'))).length, 5)

  const preview = await pruneArchive({
    root, projectId: first.projectId, retention: { recent: 2, dailyDays: 1, weeklyDays: 7 }, dryRun: true,
    now: () => NOW + 5000,
  })
  assert.equal(preview.dryRun, true)
  assert.equal(preview.deleted, 3)
  assert.equal((await readdir(join(projectDir, 'snapshots'))).length, 5)

  const applied = await pruneArchive({
    root, projectId: first.projectId, retention: { recent: 2, dailyDays: 1, weeklyDays: 7 }, dryRun: false,
    now: () => NOW + 5000,
  })
  assert.equal(applied.deleted, 3)
  assert.equal((await readdir(join(projectDir, 'snapshots'))).length, 2)
  // history 不随快照删除。
  assert.equal((await readArchiveHistory({ root, projectId: first.projectId })).length, 5)
})

test('档案：打开路径只允许 projects/<id> 与合法快照', async () => {
  const source = await temp('dsh-archive-src-')
  await writeFile(join(source, 'a.txt'), 'A', 'utf8')
  const root = await temp('dsh-archive-root-')
  const result = await archiveProject({ source, root, now: () => NOW })
  const projectPath = await resolveArchivePath({ root, projectId: result.projectId })
  assert.ok(projectPath.endsWith(result.projectId))
  const snapshotPath = await resolveArchivePath({ root, projectId: result.projectId, snapshot: result.snapshot })
  assert.ok(snapshotPath.endsWith(result.snapshot))
  await assert.rejects(() => resolveArchivePath({ root, projectId: '../etc' }), /项目 id 非法/)
  await assert.rejects(() => resolveArchivePath({ root, projectId: result.projectId, snapshot: '..' }), /快照 id 非法/)
})

test('档案：文档产物按 sha256 去重进 documents/<date>/', async () => {
  const source = await temp('dsh-archive-docs-')
  await writeFile(join(source, 'report.md'), '# 报告', 'utf8')
  await writeFile(join(source, 'data.csv'), 'a,b\n1,2', 'utf8')
  await writeFile(join(source, 'note.txt'), '不是文档', 'utf8')
  const root = await temp('dsh-archive-root-')
  const first = await archiveDocuments({ source, root, now: () => NOW })
  assert.equal(first.ok, true)
  assert.equal(first.copied, 2)
  const projectDir = join(root, 'projects', first.projectId)
  const manifest = JSON.parse(await readFile(join(projectDir, 'documents', 'manifest.json'), 'utf8'))
  assert.equal(manifest.items.length, 2)
  assert.ok(manifest.items.every((item) => item.stored.startsWith('documents/')))
  assert.equal(manifest.items.some((item) => item.source === 'note.txt'), false)
  for (const item of manifest.items) assert.ok(existsSync(join(projectDir, item.stored)))

  const second = await archiveDocuments({ source, root, now: () => NOW + 1000 })
  assert.equal(second.copied, 0)
  assert.equal(second.skipped, 2)
})

test('档案：恢复到新目录并逐文件校验，目标存在时默认拒绝', async () => {
  const source = await temp('dsh-archive-src-')
  await writeFile(join(source, 'a.txt'), 'A', 'utf8')
  await mkdir(join(source, 'sub'), { recursive: true })
  await writeFile(join(source, 'sub', 'b.md'), 'B', 'utf8')
  const root = await temp('dsh-archive-root-')
  const archived = await archiveProject({ source, root, now: () => NOW })
  const target = join(await temp('dsh-archive-restore-'), 'out')

  const restored = await restoreArchive({ root, projectId: archived.projectId, target, now: () => NOW + 1000 })
  assert.equal(restored.ok, true)
  assert.equal(restored.files, 2)
  assert.equal(restored.verified, true)
  assert.equal(await readFile(join(target, 'a.txt'), 'utf8'), 'A')
  assert.equal(await readFile(join(target, 'sub', 'b.md'), 'utf8'), 'B')

  const again = await restoreArchive({ root, projectId: archived.projectId, target, now: () => NOW + 2000 })
  assert.equal(again.ok, false)
  assert.equal(again.code, 'target-exists')
})

test('档案：restore 拒绝 manifest 里的路径穿越', async () => {
  const source = await temp('dsh-archive-src-')
  await writeFile(join(source, 'a.txt'), 'A', 'utf8')
  const root = await temp('dsh-archive-root-')
  const archived = await archiveProject({ source, root, now: () => NOW })
  const snapshotDir = await resolveArchivePath({ root, projectId: archived.projectId, snapshot: archived.snapshot })
  const manifestPath = join(snapshotDir, 'manifest.json')
  const manifest = JSON.parse(await readFile(manifestPath, 'utf8'))
  manifest.files[0].path = '../escape.txt'
  await writeFile(manifestPath, JSON.stringify(manifest, null, 2), 'utf8')
  const target = join(await temp('dsh-archive-restore-'), 'out')
  await assert.rejects(
    () => restoreArchive({ root, projectId: archived.projectId, target, now: () => NOW + 1000 }),
    /非法路径/,
  )
  assert.equal(existsSync(join(target, '..', 'escape.txt')), false)
})

test('档案：restore 拒绝越界的符号链接目标', async () => {
  const source = await temp('dsh-archive-src-')
  await writeFile(join(source, 'a.txt'), 'A', 'utf8')
  const root = await temp('dsh-archive-root-')
  const archived = await archiveProject({ source, root, now: () => NOW })
  const snapshotDir = await resolveArchivePath({ root, projectId: archived.projectId, snapshot: archived.snapshot })
  const manifestPath = join(snapshotDir, 'manifest.json')
  const manifest = JSON.parse(await readFile(manifestPath, 'utf8'))
  manifest.files.push({
    path: 'link', type: 'symlink', target: '../../outside', size: 0, mtime: 0, sha256: '', status: 'ok',
  })
  await writeFile(manifestPath, JSON.stringify(manifest, null, 2), 'utf8')
  const target = join(await temp('dsh-archive-restore-'), 'out')
  await assert.rejects(
    () => restoreArchive({ root, projectId: archived.projectId, target, now: () => NOW + 1000 }),
    /符号链接目标越界/,
  )
  assert.equal(existsSync(target), false)
})

test('档案：旧快照文件被改动时，新快照不复用坏硬链接', async () => {
  const source = await temp('dsh-archive-src-')
  await writeFile(join(source, 'a.txt'), 'A', 'utf8')
  const root = await temp('dsh-archive-root-')
  const first = await archiveProject({ source, root, now: () => NOW })
  const firstDir = await resolveArchivePath({ root, projectId: first.projectId, snapshot: first.snapshot })
  // 快照之间是硬链接：改旧副本等于同时改掉旧快照记录的内容。
  await writeFile(join(firstDir, 'files', 'a.txt'), 'X', 'utf8')
  // 再加一个文件，让 fingerprint 变化，确保真的会新建快照。
  await writeFile(join(source, 'b.txt'), 'B', 'utf8')

  const second = await archiveProject({ source, root, now: () => NOW + 1000 })
  assert.equal(second.ok, true)
  const secondDir = await resolveArchivePath({ root, projectId: second.projectId, snapshot: second.snapshot })
  assert.equal(await readFile(join(secondDir, 'files', 'a.txt'), 'utf8'), 'A')
  const manifest = JSON.parse(await readFile(join(secondDir, 'manifest.json'), 'utf8'))
  assert.equal(manifest.files.find((file) => file.path === 'a.txt').reused, false)
})

test('档案：restore dryRun 只出计划，不创建目标目录', async () => {
  const source = await temp('dsh-archive-src-')
  await writeFile(join(source, 'a.txt'), 'A', 'utf8')
  await mkdir(join(source, 'sub'), { recursive: true })
  await writeFile(join(source, 'sub', 'b.md'), 'B', 'utf8')
  const root = await temp('dsh-archive-root-')
  const archived = await archiveProject({ source, root, now: () => NOW })
  const target = join(await temp('dsh-archive-restore-'), 'out')

  const preview = await restoreArchive({
    root, projectId: archived.projectId, target, dryRun: true, now: () => NOW + 1000,
  })
  assert.equal(preview.ok, true)
  assert.equal(preview.dryRun, true)
  assert.equal(preview.files, 2)
  assert.equal(preview.bytes, 2)
  assert.equal(preview.target, target)
  assert.equal(preview.targetExists, false)
  assert.equal(preview.verified, false)
  assert.equal(existsSync(target), false)
})

test('档案：overwrite 恢复先备份旧目标，校验失败不写目标', async () => {
  const source = await temp('dsh-archive-src-')
  await writeFile(join(source, 'a.txt'), 'A', 'utf8')
  const root = await temp('dsh-archive-root-')
  const archived = await archiveProject({ source, root, now: () => NOW })
  const target = join(await temp('dsh-archive-restore-'), 'out')
  await mkdir(target, { recursive: true })
  await writeFile(join(target, 'old.txt'), 'old', 'utf8')

  const restored = await restoreArchive({
    root, projectId: archived.projectId, target, overwrite: true, now: () => NOW + 1000,
  })
  assert.equal(restored.ok, true)
  assert.ok(restored.backup)
  assert.equal(await readFile(join(restored.backup, 'old.txt'), 'utf8'), 'old')
  assert.equal(await readFile(join(target, 'a.txt'), 'utf8'), 'A')

  // 篡改快照文件后恢复应失败，且不产生/覆盖目标。
  const snapshotFile = join(root, 'projects', archived.projectId, 'snapshots', archived.snapshot, 'files', 'a.txt')
  await writeFile(snapshotFile, 'tampered', 'utf8')
  const badTarget = join(await temp('dsh-archive-restore-'), 'bad')
  await assert.rejects(
    () => restoreArchive({ root, projectId: archived.projectId, target: badTarget, now: () => NOW + 3000 }),
    /恢复校验不一致/,
  )
  assert.equal(existsSync(badTarget), false)
})

test('自动化：程序项目归档为快照，非程序目录只备份文档', async () => {
  const root = await temp('dsh-archive-root-')
  const settings = {
    get: () => ({ archive: { root, maxBytes: 2 * 1024 * 1024 * 1024, maxFiles: 50_000, triggers: { sessionEnd: true, daily: true } } }),
  }
  const automation = createArchiveAutomation({ settings, timers: false })

  const program = await temp('dsh-archive-prog-')
  await writeFile(join(program, 'package.json'), '{}', 'utf8')
  await writeFile(join(program, 'index.js'), 'x', 'utf8')
  assert.equal(isProgramProject(program), true)
  const snap = await automation.archiveSource(program, 'manual')
  assert.equal(snap.ok, true)
  assert.ok(existsSync(join(root, 'projects', snap.projectId, 'snapshots', snap.snapshot, 'manifest.json')))

  const docsOnly = await temp('dsh-archive-doconly-')
  await writeFile(join(docsOnly, 'memo.md'), '# memo', 'utf8')
  assert.equal(isProgramProject(docsOnly), false)
  const docs = await automation.archiveSource(docsOnly, 'manual')
  assert.equal(docs.ok, true)
  assert.equal(docs.copied, 1)
})

test('自动化：每日扫描只重扫已归档项目，且 24 小时内不重复', async () => {
  const root = await temp('dsh-archive-root-')
  const source = await temp('dsh-archive-prog-')
  await writeFile(join(source, 'package.json'), '{}', 'utf8')
  await writeFile(join(source, 'a.txt'), 'A', 'utf8')
  await archiveProject({ source, root })
  let clock = Date.now() + 11 * 60_000
  const settings = {
    get: () => ({ archive: { root, triggers: { daily: true, sessionEnd: true } } }),
  }
  const automation = createArchiveAutomation({ settings, timers: false, now: () => clock })
  const first = await automation.dailyScan()
  assert.equal(first.enqueued, 1)
  await automation.flush()
  assert.ok(existsSync(join(root, 'state.json')))
  const second = await automation.dailyScan()
  assert.equal(second.skipped, 'not-due')
  clock += 25 * 60 * 60_000
  assert.equal((await automation.dailyScan()).enqueued, 1)
})


test('档案：大项目没有 confirm 时返回 confirm-required，且不建快照', async () => {
  const source = await temp('dsh-archive-src-')
  await writeFile(join(source, 'a.txt'), 'A', 'utf8')
  await writeFile(join(source, 'b.txt'), 'B', 'utf8')
  const root = await temp('dsh-archive-root-')
  const blocked = await archiveProject({ source, root, maxFiles: 1, now: () => NOW })
  assert.equal(blocked.ok, false)
  assert.equal(blocked.code, 'confirm-required')
  assert.equal(existsSync(join(root, 'projects')), false)

  const confirmed = await archiveProject({ source, root, maxFiles: 1, confirm: true, now: () => NOW })
  assert.equal(confirmed.ok, true)
  assert.equal(confirmed.counts.files, 2)
})

test('自动化：会话工作目录解析成具体项目，跳过没动过的子目录和临时目录', async () => {
  const container = await temp('dsh-archive-ws-')
  const prog = join(container, 'prog')
  await mkdir(prog, { recursive: true })
  await writeFile(join(prog, 'package.json'), '{}', 'utf8')
  await writeFile(join(prog, 'index.js'), 'x', 'utf8')

  const docs = join(container, 'docs')
  await mkdir(docs, { recursive: true })
  await writeFile(join(docs, 'memo.md'), '# memo', 'utf8')

  const idle = join(container, 'idle')
  await mkdir(idle, { recursive: true })
  await writeFile(join(idle, 'old.md'), '# old', 'utf8')
  const past = new Date(Date.now() - 3 * 60 * 60_000)
  await utimes(join(idle, 'old.md'), past, past)

  const junk = join(container, 'pip-cache')
  await mkdir(junk, { recursive: true })
  await writeFile(join(junk, 'x.md'), '# x', 'utf8')

  const targets = await resolveProjectSources({ cwd: container, since: Date.now() - 60_000 })
  assert.deepEqual(targets.map((row) => basename(row.source)).sort(), ['docs', 'prog'])
  assert.equal(targets.find((row) => basename(row.source) === 'prog').kind, 'program')
  assert.equal(targets.find((row) => basename(row.source) === 'docs').kind, 'documents')
})

test('自动化：空闲触发按项目目录归档，不把容器根当成一个项目', async () => {
  const root = await temp('dsh-archive-root-')
  const container = await temp('dsh-archive-ws-')
  const docs = join(container, 'docs')
  await mkdir(docs, { recursive: true })
  await writeFile(join(docs, 'memo.md'), '# memo', 'utf8')
  const settings = {
    get: () => ({ archive: { root, triggers: { sessionEnd: true, source: 'projects' } } }),
  }
  const automation = createArchiveAutomation({ settings, timers: false })
  const result = await automation.archiveSessionEnd({ cwd: container, since: Date.now() - 60_000 })
  assert.equal(result.mode, 'projects')
  assert.deepEqual(result.targets, [docs])
  const projects = await listArchivedProjects({ root })
  assert.equal(projects.length, 1)
  assert.equal(projects[0].source, docs)
})

test('自动化：triggers.source=cwd 时退回整目录归档', async () => {
  const root = await temp('dsh-archive-root-')
  const container = await temp('dsh-archive-ws-')
  await writeFile(join(container, 'memo.md'), '# memo', 'utf8')
  const settings = {
    get: () => ({ archive: { root, triggers: { sessionEnd: true, source: 'cwd' } } }),
  }
  const automation = createArchiveAutomation({ settings, timers: false })
  const result = await automation.archiveSessionEnd({ cwd: container, since: Date.now() - 60_000 })
  assert.equal(result.mode, 'cwd')
  const projects = await listArchivedProjects({ root })
  assert.equal(projects.length, 1)
  assert.equal(projects[0].source, container)
})

test('命名：按项目内容命名归档目录，改名后沿用原 id', async () => {
  const source = await temp('dsh-archive-named-')
  await writeFile(join(source, 'package.json'), JSON.stringify({ name: '@acme/demo-app' }), 'utf8')
  await writeFile(join(source, 'index.js'), 'x', 'utf8')
  assert.equal(await resolveProjectName(source), 'demo-app')
  assert.ok(projectIdFor(source, 'demo-app').startsWith('demo-app-'))

  const root = await temp('dsh-archive-root-')
  const first = await archiveProject({ source, root })
  assert.ok(first.projectId.startsWith('demo-app-'))
  assert.ok(existsSync(join(root, 'projects', first.projectId, 'snapshots')))

  await writeFile(join(source, 'package.json'), JSON.stringify({ name: '@acme/renamed-app' }), 'utf8')
  const second = await archiveProject({ source, root })
  assert.equal(second.projectId, first.projectId)
  const stored = JSON.parse(await readFile(join(root, 'projects', first.projectId, 'project.json'), 'utf8'))
  assert.equal(stored.title, 'demo-app')
})

test('命名：没有清单时用 README 标题，再退回目录名', async () => {
  const readmeDir = await temp('dsh-archive-readme-')
  await writeFile(join(readmeDir, 'README.md'), '# 华电申请书\n\n正文', 'utf8')
  assert.equal(await resolveProjectName(readmeDir), '华电申请书')

  const plain = await temp('dsh-archive-plain-')
  await writeFile(join(plain, 'a.txt'), 'A', 'utf8')
  assert.equal(await resolveProjectName(plain), basename(plain))
})

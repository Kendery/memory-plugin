/**
 * 0.28：按主体（联系人/群）备份、恢复、删除。
 *
 * 备份目录：<root>/backups/subjects/<sessionId>-<stamp>/
 * 恢复顺序：staging → 旧目录改名 pre-restore → staging 替换 → 校验 hash；
 * 校验失败自动回滚，不覆盖线上目录。
 */

import { createHash, randomBytes } from 'node:crypto'
import { copyFileSync, existsSync, mkdirSync, readFileSync, readdirSync, renameSync, rmSync, statSync, writeFileSync } from 'node:fs'
import { dirname, join, relative, resolve, sep } from 'node:path'

import { parseJsonText, renameWithRetry } from './jsonx.js'
import { namespaceFilePath, safeSegment } from './store/paths.js'

const FORMAT = 'dsh-memory-subject-backup'
const SCHEMA = 1

function stamp() {
  return new Date().toISOString().replace(/[:.]/g, '-')
}

function principalFor(entry) {
  if (!entry) throw new Error('缺少主体')
  const subject = String(entry.wxid || entry.sessionId || '').trim()
  if (!subject) throw new Error('主体缺少 wxid/sessionId')
  return entry.kind === 'room' ? `room:${subject}` : `contact:${subject}`
}

export function subjectDirFor(root, entry) {
  const principal = principalFor(entry)
  const file = namespaceFilePath(root, principal)
  return { principal, dir: dirname(file) }
}

function sha(file) {
  try { return createHash('sha256').update(readFileSync(file)).digest('hex') } catch { return '' }
}

function listFiles(dir, base = dir) {
  const out = []
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    if (entry.isSymbolicLink()) continue
    const full = join(dir, entry.name)
    if (entry.isDirectory()) {
      out.push(...listFiles(full, base))
      continue
    }
    if (!entry.isFile()) continue
    out.push({
      path: relative(base, full).replace(/\\/g, '/'),
      bytes: statSync(full).size,
      sha256: sha(full),
    })
  }
  return out.sort((a, b) => a.path.localeCompare(b.path))
}

function countMemories(dir) {
  try {
    const parsed = parseJsonText(readFileSync(join(dir, 'memories.json'), 'utf8'))
    return Array.isArray(parsed?.items) ? parsed.items.length : 0
  } catch {
    return 0
  }
}

/** 0.29：主体目录里的角色文件（联系人是 role.json，群是 persona.json）。 */
function countPersonas(dir) {
  for (const name of ['role.json', 'persona.json']) {
    try {
      const parsed = parseJsonText(readFileSync(join(dir, name), 'utf8'))
      if (Array.isArray(parsed?.items)) return parsed.items.length
    } catch { /* 没有就试下一个 */ }
  }
  return 0
}

function writeJsonAtomic(file, value) {
  mkdirSync(dirname(file), { recursive: true })
  const tmp = `${file}.tmp-${process.pid}-${randomBytes(3).toString('hex')}`
  writeFileSync(tmp, `${JSON.stringify(value, null, 2)}\n`, { encoding: 'utf8', mode: 0o600 })
  renameWithRetry(tmp, file)
}

function uniqueId(baseDir, wanted) {
  let id = wanted
  for (let i = 0; i < 5; i += 1) {
    if (!existsSync(join(baseDir, id))) return id
    id = `${wanted}-${randomBytes(2).toString('hex')}`
  }
  throw new Error('无法分配备份 id')
}

function backupDirFor(root, id) {
  const safe = safeSegment(id, { label: '备份 id' })
  const base = join(resolve(root), 'backups', 'subjects')
  const dir = join(base, safe)
  if (!resolve(dir).startsWith(`${resolve(base)}${sep}`)) throw new Error('备份路径越界')
  return dir
}

/**
 * 备份一个主体目录；没有物理目录时返回 no-subject-dir。
 */
export function backupSubject({ root, entry, memories = null, now = () => Date.now() } = {}) {
  if (!root) throw new Error('backupSubject: 缺少 root')
  const { principal, dir } = subjectDirFor(root, entry)
  // SQLite 布局没有主体物理 memories.json；调用方传入该主体的记忆，导出成 JSON 快照。
  if (!existsSync(dir) && !Array.isArray(memories)) return { ok: false, reason: 'no-subject-dir', principal, dir }
  const base = join(resolve(root), 'backups', 'subjects')
  mkdirSync(base, { recursive: true })
  const id = uniqueId(base, `${safeSegment(String(entry.sessionId || entry.wxid))}-${stamp()}`)
  const target = join(base, id)
  mkdirSync(target, { recursive: false })
  if (existsSync(dir)) {
    for (const file of readdirSync(dir, { withFileTypes: true })) {
      if (!file.isFile() || file.isSymbolicLink()) continue
      copyFileSync(join(dir, file.name), join(target, file.name))
    }
  }
  if (Array.isArray(memories)) {
    writeJsonAtomic(join(target, 'memories.json'), {
      version: 1,
      items: memories,
    })
  }
  const files = listFiles(target)
  const memoryCount = countMemories(target)
  const personas = countPersonas(target)
  const manifest = {
    format: FORMAT,
    version: SCHEMA,
    id,
    principal,
    sessionId: entry.sessionId ?? '',
    wxid: entry.wxid ?? '',
    name: entry.name ?? '',
    kind: entry.kind ?? 'contact',
    createdAt: Number(now()) || Date.now(),
    counts: { memories: memoryCount, personas },
    files,
  }
  writeJsonAtomic(join(target, 'manifest.json'), manifest)
  return { ok: true, id, dir: target, manifest }
}

/** 列出备份；给 principal 时只返回该主体。 */
export function listSubjectBackups({ root, principal = '' } = {}) {
  const base = join(resolve(String(root)), 'backups', 'subjects')
  let names = []
  try { names = readdirSync(base, { withFileTypes: true }).filter((e) => e.isDirectory()).map((e) => e.name) } catch { return [] }
  const rows = []
  for (const name of names) {
    try {
      const manifest = JSON.parse(readFileSync(join(base, name, 'manifest.json'), 'utf8'))
      if (manifest?.format !== FORMAT) continue
      if (principal && manifest.principal !== principal) continue
      rows.push({
        id: manifest.id || name,
        principal: manifest.principal ?? '',
        sessionId: manifest.sessionId ?? '',
        wxid: manifest.wxid ?? '',
        name: manifest.name ?? '',
        kind: manifest.kind ?? 'contact',
        createdAt: Number(manifest.createdAt) || 0,
        counts: manifest.counts ?? {},
        files: Array.isArray(manifest.files) ? manifest.files.length : 0,
        path: join(base, name),
      })
    } catch { /* 半成品跳过 */ }
  }
  return rows.sort((a, b) => b.createdAt - a.createdAt)
}

/**
 * 恢复备份。目标已存在时必须 replace=true；恢复前旧目录改名 pre-restore，
 * 校验失败会回滚。
 */
export function restoreSubject({ root, id, entry, replace = false, now = () => Date.now() } = {}) {
  if (!root || !id) throw new Error('restoreSubject: 缺少 root/id')
  const source = backupDirFor(root, String(id))
  const manifestPath = join(source, 'manifest.json')
  if (!existsSync(manifestPath)) return { ok: false, reason: 'backup-not-found' }
  const manifest = JSON.parse(readFileSync(manifestPath, 'utf8'))
  if (manifest?.format !== FORMAT) return { ok: false, reason: 'bad-backup' }
  const { principal, dir: target } = subjectDirFor(root, entry)
  if (manifest.principal !== principal) return { ok: false, reason: 'principal-mismatch', expected: principal, actual: manifest.principal }
  if (existsSync(target) && !replace) return { ok: false, reason: 'target-exists', target }

  const parent = dirname(target)
  mkdirSync(parent, { recursive: true })
  const stage = join(parent, `.restore-${safeSegment(String(id))}-${Date.now()}`)
  mkdirSync(stage, { recursive: false })
  try {
    for (const file of readdirSync(source, { withFileTypes: true })) {
      if (!file.isFile() || file.isSymbolicLink() || file.name === 'manifest.json') continue
      copyFileSync(join(source, file.name), join(stage, file.name))
    }
    let previous = ''
    if (existsSync(target)) {
      previous = `${target}.pre-restore-${stamp()}`
      renameSync(target, previous)
    }
    try {
      renameSync(stage, target)
    } catch (error) {
      if (previous) {
        try { renameSync(previous, target) } catch { /* 保留现场 */ }
      }
      throw error
    }
    const actualFiles = listFiles(target)
    const expected = new Map((manifest.files ?? []).map((file) => [file.path, file.sha256]))
    const actual = new Map(actualFiles.map((file) => [file.path, file.sha256]))
    const mismatch = []
    for (const [path, hash] of expected) {
      if (actual.get(path) !== hash) mismatch.push(path)
    }
    if (mismatch.length) {
      // 回滚：移走失败的恢复目录，恢复旧目录。
      const failed = `${target}.failed-${stamp()}`
      try { renameSync(target, failed) } catch { /* ignore */ }
      if (previous) {
        try { renameSync(previous, target) } catch { /* 保留现场 */ }
      }
      return { ok: false, reason: 'verify-failed', mismatch, failed, previous }
    }
    return {
      ok: true,
      principal,
      target,
      previous,
      memories: countMemories(target),
      personas: countPersonas(target),
      files: actualFiles.length,
      restoredAt: Number(now()) || Date.now(),
    }
  } catch (error) {
    try { rmSync(stage, { recursive: true, force: true }) } catch { /* ignore */ }
    return { ok: false, reason: 'error', error: String(error?.message ?? error) }
  }
}

/** 删除一个备份目录；只能删 backups/subjects 下的。 */
export function deleteSubjectBackup({ root, id } = {}) {
  const dir = backupDirFor(root, String(id ?? ''))
  if (!existsSync(dir)) return false
  rmSync(dir, { recursive: true, force: true })
  return !existsSync(dir)
}

const MAX_EXPORT_BYTES = 5 * 1024 * 1024

/**
 * 导出单个备份为可下载的 JSON（文件内容按 UTF-8 文本带回）。
 * 只读；不写线上目录，也不改备份。
 */
export function exportSubjectBackup({ root, id, entry = null } = {}) {
  const dir = backupDirFor(root, String(id ?? ''))
  if (!existsSync(dir)) return { ok: false, reason: 'backup-not-found' }
  let manifest
  try {
    manifest = JSON.parse(readFileSync(join(dir, 'manifest.json'), 'utf8'))
  } catch {
    return { ok: false, reason: 'manifest-missing' }
  }
  if (manifest?.format !== FORMAT) return { ok: false, reason: 'bad-backup' }
  if (entry) {
    const principal = principalFor(entry)
    if (manifest.principal !== principal) {
      return { ok: false, reason: 'principal-mismatch', expected: principal, actual: manifest.principal }
    }
  }
  const files = []
  let total = 0
  for (const file of readdirSync(dir, { withFileTypes: true })) {
    if (!file.isFile() || file.isSymbolicLink() || file.name === 'manifest.json') continue
    const full = join(dir, file.name)
    const size = statSync(full).size
    total += size
    if (total > MAX_EXPORT_BYTES) return { ok: false, reason: 'too-large', limit: MAX_EXPORT_BYTES }
    files.push({ path: file.name, bytes: size, text: readFileSync(full, 'utf8') })
  }
  files.sort((a, b) => a.path.localeCompare(b.path))
  return {
    ok: true,
    id: manifest.id || String(id),
    principal: manifest.principal ?? '',
    sessionId: manifest.sessionId ?? '',
    name: manifest.name ?? '',
    kind: manifest.kind ?? 'contact',
    createdAt: Number(manifest.createdAt) || 0,
    bytes: total,
    files,
  }
}

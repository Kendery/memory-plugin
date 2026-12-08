/**
 * 备份与恢复演练（S1/T3）。
 *
 * 原则：
 *   - 独占创建：每次备份一个新目录，manifest 最后写；没有 manifest 的半成品不算备份；
 *   - 只读演练：恢复演练复制到临时目录再用 store 打开，绝不覆盖线上库；
 *   - 版本化：manifest 带 format/version/createdAt/counts/hash；
 *   - 保留最近 N 份，默认 14 天滚动；
 *   - 可选加密（0.36.0-dev.20）：`backup.encrypt=true` 时数据文件封进
 *     `payload.dmenc`（AES-256-GCM），manifest 只留元数据；旧明文备份仍可读/演练。
 */

import { createHash, randomBytes } from 'node:crypto'
import { copyFileSync, existsSync, mkdirSync, readFileSync, readdirSync, renameSync, rmSync, statSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join, relative, resolve } from 'node:path'

import { openStore } from './store/index.js'
import { snapshotSqliteFile } from './store/sqlite.js'
import { createPhysicalStore } from './store/physical.js'
import { createPersonaDirectoryStore } from './persona-directory.js'
import { parseJsonText, renameWithRetry } from './jsonx.js'
import { decryptPayload, readEncryptedFile, writeEncryptedFile } from './crypto-box.js'

const FORMAT = 'dsh-memory-backup'
const SCHEMA = 3
const ARCHIVE_FORMAT = 'dsh-memory-backup-archive'
const DEFAULT_KEEP = 14

/** 备份范围：记忆、候选、设置、人格、联系人、日记、情绪、主动、用量、记日、审计。 */
const BACKUP_FILES = [
  'memories.json',
  'storage-meta.json',
  'candidates.json',
  'settings.json',
  'personas.json',
  'persona-migration-manifest.json',
  'persona-evolution.json',
  'sessions.json',
  'wechat-contacts.json',
  'mood.json',
  'proactive-candidates.json',
  'proactive-state.json',
  'wechat-usage.json',
  'owner-activity.json',
  'audit.jsonl',
  'wechat/diary.json',
  'wechat/summaries.json',
  'wechat/group-state.json',
  'jiri/items.json',
  'jiri/reminder.json',
  'jiri/settings.json',
  'weekly.json',
]

/** 0.28 物理分目录：存在就整棵备份，不存在就跳过。 */
const BACKUP_DIRS = ['owner', 'shared', 'contacts', 'rooms']

function stampOf(ts) {
  return new Date(ts).toISOString().replace(/[:.]/g, '-')
}

function hashText(text) {
  return createHash('sha256').update(String(text ?? '')).digest('hex')
}

/** 备份 manifest 里的相对路径：拒绝绝对路径、盘符、反斜杠、空段与 ..。 */
function safeRelativePath(value) {
  const rel = String(value ?? '')
  if (!rel || rel.includes('\\') || rel.startsWith('/') || /^[A-Za-z]:/.test(rel)) return ''
  if (rel.split('/').some((part) => !part || part === '.' || part === '..')) return ''
  return rel
}

/**
 * 把备份解出的文件与 manifest 逐项核对；返回问题清单（空数组=通过）。
 * 明文备份也需要全量核对，不能只验记忆/候选/人格三块。
 */
function stagedFileProblems(base, manifest) {
  const problems = []
  for (const file of Array.isArray(manifest?.files) ? manifest.files : []) {
    const rel = safeRelativePath(file?.path)
    if (!rel) {
      problems.push({ path: String(file?.path ?? ''), reason: 'bad-path' })
      continue
    }
    const full = join(base, ...rel.split('/'))
    let stat
    try {
      stat = statSync(full)
    } catch {
      problems.push({ path: rel, reason: 'missing' })
      continue
    }
    if (!stat.isFile()) {
      problems.push({ path: rel, reason: 'not-file' })
      continue
    }
    if (Number(file.bytes) > 0 && stat.size !== Number(file.bytes)) {
      problems.push({ path: rel, reason: 'size-mismatch' })
      continue
    }
    if (file.sha256 && fileSha(full) !== String(file.sha256)) {
      problems.push({ path: rel, reason: 'sha256-mismatch' })
    }
  }
  return problems
}

function arrayOf(raw) {
  if (Array.isArray(raw)) return raw
  return Array.isArray(raw?.items) ? raw.items : []
}

function memoriesFingerprint(items) {
  const rows = (Array.isArray(items) ? items : [])
    .map((item) => `${item?.id ?? ''}\u0000${item?.text ?? ''}`)
    .sort()
  return { count: rows.length, hash: hashText(rows.join('\n')) }
}

/** 人格指纹含角色正文、非状态/状态 traits 与更新时间；state.json 变化也会被发现。 */
function personasFingerprint(items) {
  const rows = (Array.isArray(items) ? items : [])
    .map((item) => {
      const traits = (Array.isArray(item?.traits) ? item.traits : [])
        .map((trait) => `${trait?.id ?? ''}:${trait?.section ?? ''}:${trait?.text ?? ''}:${trait?.status ?? ''}`)
        .sort()
        .join('|')
      return `${item?.id ?? ''}\u0000${item?.principal ?? ''}\u0000${item?.name ?? ''}\u0000${item?.text ?? ''}\u0000${traits}\u0000${item?.updatedAt ?? 0}`
    })
    .sort()
  return { count: rows.length, hash: hashText(rows.join('\n')) }
}

function readPersonas(root) {
  try {
    return createPersonaDirectoryStore(root, { legacyPath: join(root, 'personas.json') }).list()
  } catch {
    return []
  }
}

function readJson(file) {
  try { return parseJsonText(readFileSync(file, 'utf8')) } catch { return null }
}

function fileSha(file) {
  try { return createHash('sha256').update(readFileSync(file)).digest('hex') } catch { return '' }
}

/** 递归复制目录（跳过符号链接），返回相对路径清单。 */
function copyTree(root, source, destination, files) {
  if (!existsSync(source)) return
  for (const entry of readdirSync(source, { withFileTypes: true })) {
    if (entry.isSymbolicLink()) continue
    const from = join(source, entry.name)
    const to = join(destination, entry.name)
    if (entry.isDirectory()) {
      mkdirSync(to, { recursive: true })
      copyTree(root, from, to, files)
      continue
    }
    if (!entry.isFile()) continue
    mkdirSync(dirname(to), { recursive: true })
    copyFileSync(from, to)
    const size = statSync(to).size
    const path = relative(root, from).replace(/\\/g, '/')
    files.push({ path, bytes: size, sha256: fileSha(to) })
  }
}

/** 物理目录优先，旧单文件兜底；两者都有时由 physical store 按 id 去重。 */
function readMemories(root) {
  const sqlite = join(root, 'memories.sqlite')
  if (existsSync(sqlite)) {
    try {
      const store = openStore({ adapter: 'sqlite', sqlitePath: sqlite })
      const items = store.list()
      try { store.close?.() } catch { /* ignore */ }
      return items
    } catch { /* 坏库时回落到 JSON 指纹，至少不阻断备份 */ }
  }
  try {
    return createPhysicalStore({ root, includeLegacy: true }).list()
  } catch {
    return arrayOf(readJson(join(root, 'memories.json')))
  }
}

function writeJsonAtomic(file, value) {
  mkdirSync(dirname(file), { recursive: true })
  const tmp = `${file}.tmp-${process.pid}-${randomBytes(3).toString('hex')}`
  writeFileSync(tmp, `${JSON.stringify(value, null, 2)}\n`, { encoding: 'utf8', mode: 0o600 })
  renameWithRetry(tmp, file)
}

/** 把备份目录里的数据文件封成一个加密载荷（文件内容全 base64，避免编码歧义）。 */
export function buildBackupArchive(sourceDir, manifest) {
  const files = (Array.isArray(manifest?.files) ? manifest.files : []).map((file) => ({
    path: file.path,
    bytes: Number(file.bytes) || 0,
    sha256: file.sha256,
    encoding: 'base64',
    data: readFileSync(join(sourceDir, file.path)).toString('base64'),
  }))
  return {
    format: ARCHIVE_FORMAT,
    version: 1,
    createdAt: Number(manifest?.createdAt) || Date.now(),
    files,
  }
}

/** 解出备份载荷到目标目录；校验每个文件的 sha256。 */
export function unpackBackupArchive(archive, targetDir) {
  if (!archive || archive.format !== ARCHIVE_FORMAT || !Array.isArray(archive.files)) {
    const error = new Error('备份载荷格式不对')
    error.code = 'bad-archive'
    throw error
  }
  for (const file of archive.files) {
    const relativePath = String(file?.path ?? '')
    if (!relativePath || relativePath.includes('..') || /^[\\/]/.test(relativePath)) {
      const error = new Error(`备份载荷里有非法路径：${relativePath}`)
      error.code = 'bad-archive-path'
      throw error
    }
    const buffer = Buffer.from(String(file.data ?? ''), 'base64')
    if (file.sha256 && createHash('sha256').update(buffer).digest('hex') !== file.sha256) {
      const error = new Error(`备份载荷校验失败：${relativePath}`)
      error.code = 'archive-mismatch'
      throw error
    }
    const destination = join(targetDir, ...relativePath.split('/'))
    mkdirSync(dirname(destination), { recursive: true })
    writeFileSync(destination, buffer, { mode: 0o600 })
  }
  return archive.files.length
}

/**
 * @param {string} dir 数据根目录（memories.json 所在目录）
 * @param {{ now?: Function, keep?: number, encryption?: Function|object }} options
 *   encryption：返回 `{ enabled, passphrase }` 的函数（每份备份现场解析，支持热开关）。
 */
export function createBackupService(dir, { now = () => Date.now(), keep = DEFAULT_KEEP, encryption = null } = {}) {
  const root = resolve(dir)
  const backupRoot = join(root, 'backups')

  function encryptionState() {
    try {
      const value = typeof encryption === 'function' ? encryption() : encryption
      if (!value || value.enabled !== true) return { enabled: false, passphrase: '' }
      return { enabled: true, passphrase: String(value.passphrase ?? '') }
    } catch {
      return { enabled: false, passphrase: '' }
    }
  }

  function list({ limit = 20 } = {}) {
    let names = []
    try { names = readdirSync(backupRoot, { withFileTypes: true }).filter((entry) => entry.isDirectory()).map((entry) => entry.name) } catch { return [] }
    const rows = []
    for (const name of names) {
      const manifest = readJson(join(backupRoot, name, 'manifest.json'))
      if (!manifest || manifest.format !== FORMAT || !Number(manifest.createdAt)) continue
      rows.push({
        id: name,
        createdAt: Number(manifest.createdAt),
        reason: manifest.reason ?? '',
        files: Array.isArray(manifest.files) ? manifest.files.length : 0,
        bytes: Number(manifest.bytes) || 0,
        counts: manifest.counts ?? {},
        fingerprint: manifest.fingerprint ?? null,
        encrypted: manifest.encrypted === true,
      })
    }
    rows.sort((a, b) => b.createdAt - a.createdAt)
    return rows.slice(0, Math.max(1, Number(limit) || 20))
  }

  function prune() {
    const rows = list({ limit: 10_000 })
    const limit = Math.max(1, Number(keep) || DEFAULT_KEEP)
    for (const row of rows.slice(limit)) {
      try { rmSync(join(backupRoot, row.id), { recursive: true, force: true }) } catch { /* 删不掉下次再试 */ }
    }
  }

  function copyPayload(target) {
    const files = []
    let bytes = 0
    for (const relativePath of BACKUP_FILES) {
      const source = join(root, relativePath)
      if (!existsSync(source)) continue
      const destination = join(target, relativePath)
      mkdirSync(dirname(destination), { recursive: true })
      copyFileSync(source, destination)
      const size = statSync(destination).size
      bytes += size
      files.push({ path: relativePath, bytes: size, sha256: fileSha(destination) })
    }
    // SQLite 用 VACUUM INTO 做一致性快照，不能直接复制正在写的库。
    const sqliteSource = join(root, 'memories.sqlite')
    if (existsSync(sqliteSource)) {
      const destination = join(target, 'memories.sqlite')
      try {
        snapshotSqliteFile(sqliteSource, destination)
        const size = statSync(destination).size
        bytes += size
        files.push({ path: 'memories.sqlite', bytes: size, sha256: fileSha(destination) })
      } catch { /* 快照失败不让整份备份失败；drill 会按 manifest 发现缺文件 */ }
    }
    for (const backupDir of BACKUP_DIRS) {
      const before = files.length
      copyTree(root, join(root, backupDir), join(target, backupDir), files)
      for (const file of files.slice(before)) bytes += file.bytes
    }
    // 损坏文件（*.broken-*）也是证据：备份到 broken/，恢复时保留现场。
    try {
      for (const name of readdirSync(root)) {
        if (!/\.broken[-.]/i.test(name)) continue
        const source = join(root, name)
        let stat
        try { stat = statSync(source) } catch { continue }
        if (!stat.isFile()) continue
        const targetFile = join(target, 'broken', name)
        mkdirSync(dirname(targetFile), { recursive: true })
        copyFileSync(source, targetFile)
        const size = statSync(targetFile).size
        bytes += size
        files.push({ path: `broken/${name}`, bytes: size, sha256: fileSha(targetFile) })
      }
    } catch { /* 损坏文件不影响备份主体 */ }
    return { files, bytes }
  }

  function create({ reason = 'manual' } = {}) {
    const at = now()
    mkdirSync(backupRoot, { recursive: true })
    let id = `${stampOf(at)}-${randomBytes(2).toString('hex')}`
    let target = join(backupRoot, id)
    const state = encryptionState()
    // 加密时先写 staging，成功后再落到最终目录；明文沿用原来的独占目录。
    const workDir = state.enabled ? join(backupRoot, `${id}.staging-${randomBytes(3).toString('hex')}`) : target
    for (let attempt = 0; attempt < 5; attempt += 1) {
      try {
        mkdirSync(workDir)
        break
      } catch (error) {
        if (error?.code !== 'EEXIST') throw error
        id = `${stampOf(at)}-${randomBytes(3).toString('hex')}`
        target = join(backupRoot, id)
        if (attempt === 4) throw new Error('备份目录已存在，无法独占创建')
      }
    }
    const { files, bytes } = copyPayload(workDir)
    const memories = readMemories(root)
    const candidatesRaw = readJson(join(root, 'candidates.json'))
    const personas = readPersonas(root)
    let encrypted = false
    let archiveInfo = null
    if (state.enabled) {
      try {
        const archive = buildBackupArchive(workDir, { files, createdAt: at })
        mkdirSync(target, { recursive: false })
        const archiveBytes = Buffer.from(JSON.stringify(archive), 'utf8').length
        const written = writeEncryptedFile(join(target, 'payload.dmenc'), archive, state.passphrase)
        encrypted = true
        archiveInfo = {
          file: 'payload.dmenc',
          bytes: archiveBytes,
          files: archive.files.length,
          sha256: fileSha(join(target, 'payload.dmenc')),
          kdf: written.envelope.kdf,
        }
        rmSync(workDir, { recursive: true, force: true })
      } catch (error) {
        try { rmSync(workDir, { recursive: true, force: true }) } catch { /* ignore */ }
        try { rmSync(target, { recursive: true, force: true }) } catch { /* ignore */ }
        throw error
      }
    }
    const manifest = {
      format: FORMAT,
      version: SCHEMA,
      id,
      createdAt: at,
      reason: String(reason || 'manual').slice(0, 80),
      files,
      bytes,
      encrypted,
      ...(archiveInfo ? { archive: archiveInfo } : {}),
      counts: {
        memories: memories.length,
        candidates: arrayOf(candidatesRaw).length,
        personas: personas.length,
        broken: files.filter((file) => file.path.startsWith('broken/')).length,
      },
      fingerprint: {
        memories: memoriesFingerprint(memories),
        personas: personasFingerprint(personas),
      },
      hash: hashText(files.map((file) => `${file.path}:${file.sha256}`).join('\n')),
    }
    writeJsonAtomic(join(target, 'manifest.json'), manifest)
    prune()
    return { id, dir: target, manifest, encrypted }
  }

  /** 把备份里的数据文件准备到临时目录（加密的先解载荷），供 drill 用。 */
  function stagePayload(source, manifest, temp) {
    if (manifest.encrypted !== true) {
      // 明文备份按 manifest 全量复制，drill 才能发现 settings/contacts/jiri 等损坏。
      let copied = 0
      for (const file of Array.isArray(manifest.files) ? manifest.files : []) {
        const rel = safeRelativePath(file?.path)
        if (!rel) continue
        const from = join(source, ...rel.split('/'))
        if (!existsSync(from)) continue
        const to = join(temp, ...rel.split('/'))
        mkdirSync(dirname(to), { recursive: true })
        copyFileSync(from, to)
        copied += 1
      }
      return { files: copied }
    }
    const state = encryptionState()
    if (!state.enabled || !state.passphrase) {
      const error = new Error('这是加密备份，需要 DSH_MEMORY_BACKUP_PASSPHRASE 或 backup-key')
      error.code = 'encrypted-needs-passphrase'
      throw error
    }
    let archive
    try {
      const text = readEncryptedFile(join(source, 'payload.dmenc'), state.passphrase)
      archive = JSON.parse(text)
    } catch (error) {
      const wrapped = new Error(error?.code === 'decrypt-failed' ? '加密备份解密失败：口令不对或文件被篡改' : String(error?.message ?? error))
      wrapped.code = error?.code || 'decrypt-failed'
      throw wrapped
    }
    const count = unpackBackupArchive(archive, temp)
    return { files: count }
  }

  /**
   * 恢复演练：把备份解到临时目录，用真实 store 打开并比对条数/指纹；不写线上库。
   */
  function drill({ id = '' } = {}) {
    const rows = list({ limit: 1000 })
    const row = id ? rows.find((item) => item.id === id) : rows[0]
    if (!row) return { ok: false, reason: 'no-backup' }
    const source = join(backupRoot, row.id)
    const manifest = readJson(join(source, 'manifest.json'))
    if (!manifest) return { ok: false, reason: 'manifest-missing' }
    const temp = join(tmpdir(), `dsh-memory-drill-${Date.now()}-${randomBytes(3).toString('hex')}`)
    mkdirSync(temp, { recursive: true })
    try {
      try {
        stagePayload(source, manifest, temp)
      } catch (error) {
        return { ok: false, id: row.id, encrypted: manifest.encrypted === true, reason: error?.code || 'decrypt-failed', message: String(error?.message ?? error) }
      }
      // 必须在打开 SQLite 之前核对文件 hash：打开库会 checkpoint/改文件。
      const fileProblems = stagedFileProblems(temp, manifest)
      const store = existsSync(join(temp, 'memories.sqlite'))
        ? openStore({ adapter: 'sqlite', sqlitePath: join(temp, 'memories.sqlite') })
        : (existsSync(join(temp, 'memories.json')) && !BACKUP_DIRS.some((dir) => existsSync(join(temp, dir)))
          ? openStore({ path: join(temp, 'memories.json') })
          : createPhysicalStore({ root: temp, includeLegacy: true, legacyPath: join(temp, 'memories.json') }))
      const actual = memoriesFingerprint(store.list())
      const expected = manifest.fingerprint?.memories ?? { count: 0, hash: hashText('') }
      const candidateBackup = join(temp, 'candidates.json')
      const candidateCount = existsSync(candidateBackup)
        ? arrayOf(readJson(candidateBackup)).length
        : 0
      const personaStore = createPersonaDirectoryStore(temp, { legacyPath: join(temp, 'personas.json') })
      const actualPersonas = personasFingerprint(personaStore.list())
      // 旧备份（schema 1）没有 personas 指纹：只校验有指纹的新备份，保持向后兼容。
      const expectedPersonas = manifest.fingerprint?.personas ?? null
      const personasOk = !expectedPersonas
        || (actualPersonas.count === Number(expectedPersonas.count) && actualPersonas.hash === String(expectedPersonas.hash))
      const ok = actual.count === Number(expected.count)
        && actual.hash === String(expected.hash)
        && candidateCount === Number(manifest.counts?.candidates ?? candidateCount)
        && personasOk
      // 记忆/候选/人格指纹都对，不代表 settings/contacts/jiri 等文件没坏：
      // 明文备份以前只抽查三块，这里改为按 manifest 全量核对。
      if (ok && fileProblems.length) {
        return {
          ok: false,
          id: row.id,
          createdAt: row.createdAt,
          encrypted: manifest.encrypted === true,
          expected,
          actual,
          candidates: { expected: Number(manifest.counts?.candidates ?? 0), actual: candidateCount },
          personas: { expected: expectedPersonas, actual: actualPersonas, skipped: !expectedPersonas },
          reason: 'file-mismatch',
          files: fileProblems.slice(0, 20),
        }
      }
      return {
        ok,
        id: row.id,
        createdAt: row.createdAt,
        encrypted: manifest.encrypted === true,
        expected,
        actual,
        candidates: { expected: Number(manifest.counts?.candidates ?? 0), actual: candidateCount },
        personas: { expected: expectedPersonas, actual: actualPersonas, skipped: !expectedPersonas },
        reason: ok ? '' : 'fingerprint-mismatch',
      }
    } finally {
      try { rmSync(temp, { recursive: true, force: true }) } catch { /* 临时目录清理失败不影响演练结论 */ }
    }
  }

  /** 恢复演练结果落盘：定时演练与手动演练共用一份 state，页面只读展示。 */
  function drillState() {
    const raw = readJson(join(root, 'backup-state.json'))
    return {
      lastDrillAt: Number(raw?.lastDrillAt) || 0,
      lastDrillOk: raw?.lastDrillOk === true,
      lastDrillId: String(raw?.lastDrillId ?? ''),
      lastDrillReason: String(raw?.lastDrillReason ?? ''),
      lastOffsiteAt: Number(raw?.lastOffsiteAt) || 0,
      lastOffsiteOk: raw?.lastOffsiteOk === true,
      lastOffsiteTarget: String(raw?.lastOffsiteTarget ?? ''),
      lastOffsiteReason: String(raw?.lastOffsiteReason ?? ''),
    }
  }

  function recordDrill(result = {}) {
    const state = drillState()
    state.lastDrillAt = now()
    state.lastDrillOk = result.ok === true
    state.lastDrillId = String(result.id ?? '')
    state.lastDrillReason = String(result.reason ?? '')
    writeJsonAtomic(join(root, 'backup-state.json'), state)
    return state
  }

  function recordOffsite(result = {}) {
    const state = drillState()
    state.lastOffsiteAt = now()
    state.lastOffsiteOk = result.ok === true
    state.lastOffsiteTarget = String(result.target ?? '')
    state.lastOffsiteReason = String(result.reason ?? '')
    writeJsonAtomic(join(root, 'backup-state.json'), state)
    return state
  }

  /**
   * 异盘备份：把最新（或指定）备份整目录复制到另一个盘，逐文件按 manifest sha256 校验。
   * 不做自动删除、不碰源备份；目标不能是数据目录自身或子目录。
   */
  function offsite({ targetDir = '', id = '' } = {}) {
    const wanted = String(targetDir ?? '').trim()
    if (!wanted) return { ok: false, reason: 'no-target' }
    const target = resolve(wanted)
    const dataRoot = resolve(root)
    if (target === dataRoot || target.startsWith(`${dataRoot}\\`) || target.startsWith(`${dataRoot}/`)) {
      return { ok: false, reason: 'target-inside-data' }
    }
    const rows = list({ limit: 1000 })
    const row = id ? rows.find((item) => item.id === id) : rows[0]
    if (!row) return { ok: false, reason: 'no-backup' }
    const source = join(backupRoot, row.id)
    const manifest = readJson(join(source, 'manifest.json'))
    if (!manifest) return { ok: false, reason: 'manifest-missing' }
    mkdirSync(target, { recursive: true })
    const destination = join(target, `dsh-memory-${row.id}`)
    const staging = `${destination}.tmp-${process.pid}-${randomBytes(3).toString('hex')}`
    try {
      const files = []
      copyTree(source, source, staging, files)
      // 校验：明文备份逐文件比 sha256；加密备份比 payload.dmenc 的 sha256。
      const expected = Array.isArray(manifest.files) ? manifest.files : []
      if (manifest.encrypted === true) {
        const archive = manifest.archive ?? {}
        const actual = fileSha(join(staging, 'payload.dmenc'))
        if (archive.sha256 && actual !== archive.sha256) {
          throw new Error('异盘副本校验失败：payload.dmenc sha256 不一致')
        }
      } else {
        for (const item of expected) {
          const relativePath = String(item?.path ?? '').replace(/\//g, '\\')
          if (!relativePath || relativePath.includes('..')) continue
          const actual = fileSha(join(staging, relativePath))
          if (item.sha256 && actual !== item.sha256) {
            throw new Error(`异盘副本校验失败：${item.path}`)
          }
        }
      }
      // 目标已存在同 id 副本时先挪走，替换失败要能还原，不能把上一份好副本弄丢。
      const previous = `${destination}.old-${randomBytes(3).toString('hex')}`
      let moved = false
      if (existsSync(destination)) {
        renameWithRetry(destination, previous)
        moved = true
      }
      try {
        renameWithRetry(staging, destination)
      } catch (error) {
        if (moved) {
          try { renameWithRetry(previous, destination) } catch { /* 还原失败保留 .old 目录 */ }
        }
        throw error
      }
      if (moved) {
        try { rmSync(previous, { recursive: true, force: true }) } catch { /* 下次再清 */ }
      }
      const bytes = files.reduce((sum, file) => sum + (Number(file.bytes) || 0), 0)
      const result = { ok: true, id: row.id, target: destination, files: files.length, bytes }
      recordOffsite(result)
      return result
    } catch (error) {
      try { rmSync(staging, { recursive: true, force: true }) } catch { /* ignore */ }
      const result = { ok: false, id: row.id, reason: String(error?.message ?? error).slice(0, 200) }
      recordOffsite(result)
      return result
    }
  }

  return { root, backupRoot, list, create, drill, prune, drillState, recordDrill, offsite, files: [...BACKUP_FILES] }
}

export { ARCHIVE_FORMAT, FORMAT as BACKUP_FORMAT, SCHEMA as BACKUP_SCHEMA }
export { decryptPayload }

/**
 * 0.35 项目归档（MVP）：源盘项目 → S 盘只读快照。
 *
 * 约定：
 *   - 只复制，不移动/不删除/不改源目录；
 *   - 每个源路径一个项目目录：projects/<slug>-<hash8>/；
 *   - 每次归档写 snapshots/<stamp>/manifest.json（逐文件 sha256）与 history.jsonl；
 *   - 与上一份快照指纹相同则只记 unchanged，不再复制；
 *   - 未变文件优先硬链接复用；硬链接失败退回复制；
 *   - 符号链接不跟随，只记目标；
 *   - 排除 node_modules/.git/dist/build 等默认目录与 *.log/*.tmp 等。
 */

import { createHash } from 'node:crypto'
import { createReadStream } from 'node:fs'
import {
  access, appendFile, copyFile, link, mkdir, readFile, readdir, readlink, rename, rm, stat, statfs, symlink, writeFile,
} from 'node:fs/promises'
import { basename, dirname, join, parse, relative, resolve, sep } from 'node:path'

import { renameWithRetry } from './jsonx.js'

export const ARCHIVE_PROJECT_FORMAT = 'dsh-memory-archive-project'
export const ARCHIVE_SNAPSHOT_FORMAT = 'dsh-memory-archive-snapshot'
export const ARCHIVE_INDEX_FORMAT = 'dsh-memory-archive-index'
export const ARCHIVE_SCHEMA = 1
export const DEFAULT_ARCHIVE_ROOT = '<ARCHIVE_ROOT>'

/** 默认排除：目录名或文件名 glob（含 / 时按相对路径匹配）。 */
export const DEFAULT_EXCLUDES = Object.freeze([
  'node_modules',
  '.git',
  'dist',
  'build',
  'target',
  '.venv',
  'venv',
  '__pycache__',
  '.next',
  '.cache',
  '*.log',
  '*.tmp',
  '*.pyc',
  '.DS_Store',
  'Thumbs.db',
])

const SYSTEM_PATHS = [
  'c:\\windows',
  'c:\\program files',
  'c:\\program files (x86)',
  'c:\\programdata',
  'c:\\$recycle.bin',
  'c:\\system volume information',
]

function fail(code, message, extra = {}) {
  const error = new Error(message)
  error.code = code
  Object.assign(error, extra)
  return error
}

function sha1(text) {
  return createHash('sha1').update(String(text)).digest('hex')
}

function canonical(value) {
  const resolved = resolve(String(value ?? ''))
  return resolved.length > 1 ? resolved.replace(/[\\/]+$/, '') : resolved
}

function lowered(value) {
  return process.platform === 'win32' ? String(value).toLowerCase() : String(value)
}

function samePath(left, right) {
  return lowered(canonical(left)) === lowered(canonical(right))
}

function inside(parent, child) {
  const base = lowered(canonical(parent))
  const target = lowered(canonical(child))
  if (!base) return false
  if (target === base) return true
  return target.startsWith(base.endsWith(sep) ? base : `${base}${sep}`)
}

function assertSafeSource(source) {
  // Windows 盘根在 macOS/Linux 上会被当成相对路径（C:），但语义仍是「整盘」，
  // 必须在 stat 之前拒绝，不能让它走到「源项目不存在」。
  const raw = String(source ?? '').trim()
  if (/^[A-Za-z]:[\\/]?$/.test(raw) || raw === '/' ) {
    throw fail('drive-root', `不能归档整盘根目录：${raw}`)
  }
  const value = canonical(source)
  const root = parse(value).root
  if (!root || samePath(value, root)) throw fail('drive-root', `不能归档整盘根目录：${value}`)
  const lower = lowered(value)
  if (SYSTEM_PATHS.some((blocked) => lower === blocked || lower.startsWith(`${blocked}${sep}`))) {
    throw fail('system-path', `不能归档系统目录：${value}`)
  }
}

function assertLayout(source, root) {
  if (inside(source, root)) throw fail('archive-inside-source', '归档根不能放在源项目目录里')
  if (inside(root, source)) throw fail('source-inside-archive', '源项目不能位于归档根内')
}

const WINDOWS_RESERVED = /^(?:con|prn|aux|nul|com[1-9]|lpt[1-9])$/i

function slugOfName(name) {
  const raw = String(name ?? '').trim()
  const slug = raw
    .replace(/[^\p{L}\p{N}._-]+/gu, '-')
    .replace(/-+/g, '-')
    .replace(/^[-._]+|[-._]+$/g, '')
    .slice(0, 48)
    .replace(/[-.]+$/g, '')
  if (!slug) return 'project'
  return WINDOWS_RESERVED.test(slug) ? `_${slug}` : slug
}

/**
 * 从项目内容里取一个可读名字：
 * package.json 的 name（去 scope）→ pyproject / Cargo 的 name → go.mod module 末段 →
 * README 第一个标题 → 目录名。
 */
export async function resolveProjectName(source) {
  const sourcePath = canonical(source)
  const read = async (file) => {
    try {
      return await readFile(join(sourcePath, file), 'utf8')
    } catch {
      return ''
    }
  }

  const pkg = await read('package.json')
  if (pkg) {
    try {
      const name = String(JSON.parse(pkg)?.name ?? '').replace(/^@[^/]+\//, '').trim()
      if (name && !/^(?:project|app|demo|test)$/i.test(name)) return name
    } catch { /* 坏 package.json 继续往下找 */ }
  }

  for (const file of ['pyproject.toml', 'Cargo.toml']) {
    const text = await read(file)
    const hit = text.match(/^\s*name\s*=\s*["']([^"']+)["']/m)
    if (hit?.[1]?.trim()) return hit[1].trim()
  }

  const goMod = await read('go.mod')
  const module = goMod.match(/^\s*module\s+(\S+)/m)
  if (module?.[1]) {
    const tail = module[1].split('/').filter(Boolean).pop()
    if (tail) return tail
  }

  for (const file of ['README.md', 'readme.md', 'README.zh.md', 'README.rst', 'README']) {
    const text = await read(file)
    const heading = text.match(/^\s*#\s+(.+)$/m)
    if (heading?.[1]?.trim()) return heading[1].trim()
  }

  return basename(sourcePath)
}

/** 同一个源目录之前归档过就沿用自己的项目 id，避免改名后生成重复项目。 */
async function findProjectBySource(root, sourcePath) {
  const index = await readJson(join(root, 'index.json'))
  const key = lowered(sourcePath)
  const hit = (Array.isArray(index?.projects) ? index.projects : [])
    .find((row) => lowered(String(row?.source ?? '')) === key)
  return hit?.id ? String(hit.id) : ''
}

/** 项目 id：内容名 slug + 源绝对路径 sha1 前 8 位，避免同名项目冲突。 */
export function projectIdFor(source, name = '') {
  const sourcePath = canonical(source)
  return `${slugOfName(name || basename(sourcePath))}-${sha1(lowered(sourcePath)).slice(0, 8)}`
}

function globToRegExp(pattern) {
  const text = String(pattern).replace(/\\/g, '/')
  let out = '^'
  for (const char of text) {
    if (char === '*') out += '.*'
    else if (char === '?') out += '.'
    else out += char.replace(/[.+^${}()|[\]\\]/g, '\\$&')
  }
  return new RegExp(`${out}$`, process.platform === 'win32' ? 'i' : '')
}

function compileExcludes(extra = []) {
  const rules = [...DEFAULT_EXCLUDES, ...(Array.isArray(extra) ? extra : [])]
    .map((rule) => String(rule ?? '').trim().replace(/\\/g, '/').replace(/^\/+|\/+$/g, ''))
    .filter(Boolean)
  const matchers = rules.map((rule) => ({ pathMode: rule.includes('/'), rule, regex: globToRegExp(rule) }))
  return function excluded(relativePath, name, isDir) {
    const target = String(relativePath).replace(/\\/g, '/')
    for (const matcher of matchers) {
      if (matcher.pathMode) {
        if (matcher.regex.test(target)) return true
      } else if (matcher.regex.test(name)) {
        return true
      }
      // 目录规则也允许匹配路径末段，例如 docs/node_modules。
      if (isDir && !matcher.pathMode && matcher.regex.test(target)) return true
    }
    return false
  }
}

function hashFile(file) {
  return new Promise((resolvePromise, reject) => {
    const hash = createHash('sha256')
    const stream = createReadStream(file)
    stream.on('data', (chunk) => hash.update(chunk))
    stream.on('error', reject)
    stream.on('end', () => resolvePromise(hash.digest('hex')))
  })
}

async function withRetry(fn, attempts = 3) {
  let last = null
  for (let index = 0; index < attempts; index += 1) {
    try {
      return await fn()
    } catch (error) {
      last = error
      if (!['EBUSY', 'EPERM', 'EACCES', 'ENOENT'].includes(error?.code)) throw error
      if (index < attempts - 1) await new Promise((done) => setTimeout(done, 40 * (index + 1)))
    }
  }
  throw last
}

async function readJson(file) {
  try {
    return JSON.parse(await readFile(file, 'utf8'))
  } catch {
    return null
  }
}

async function writeJsonAtomic(file, value) {
  await mkdir(dirname(file), { recursive: true })
  const tmp = `${file}.tmp-${process.pid}-${Date.now().toString(36)}`
  await writeFile(tmp, `${JSON.stringify(value, null, 2)}\n`, { encoding: 'utf8', mode: 0o600 })
  await renameWithRetry(tmp, file)
}

function stampOf(ms) {
  const value = new Date(ms)
  const pad = (number) => String(number).padStart(2, '0')
  return `${value.getFullYear()}${pad(value.getMonth() + 1)}${pad(value.getDate())}-`
    + `${pad(value.getHours())}${pad(value.getMinutes())}${pad(value.getSeconds())}`
}

function countsOf(files) {
  let bytes = 0
  let skipped = 0
  let symlinks = 0
  for (const file of files) {
    bytes += Number(file.size) || 0
    if (file.status === 'skipped:locked') skipped += 1
    if (file.type === 'symlink') symlinks += 1
  }
  return { files: files.filter((file) => file.type !== 'symlink').length, bytes, skipped, symlinks }
}

function fingerprintOf(files, excludes) {
  const rows = files
    .map((file) => `${file.path}\u0000${file.type}\u0000${file.sha256 || ''}\u0000${file.status || ''}`)
    .sort()
  return sha1(`${rows.join('\n')}\n--excludes--\n${JSON.stringify(excludes)}`)
}

async function scanTree(source, { excludes = [], maxBytes = Infinity, maxFiles = Infinity, confirm = false } = {}) {
  const excluded = compileExcludes(excludes)
  const files = []
  let bytes = 0

  async function walk(dir, relativePath) {
    let entries
    try {
      entries = await readdir(dir, { withFileTypes: true })
    } catch (error) {
      throw fail('scan-failed', `读取目录失败：${relativePath || '.'}（${error?.message ?? error}）`)
    }
    entries.sort((left, right) => left.name.localeCompare(right.name))
    for (const entry of entries) {
      const absolute = join(dir, entry.name)
      const rel = relativePath ? `${relativePath}/${entry.name}` : entry.name
      const isDir = entry.isDirectory()
      if (excluded(rel, entry.name, isDir)) continue
      if (entry.isSymbolicLink()) {
        let target = ''
        try { target = await readlink(absolute) } catch { target = '' }
        files.push({ path: rel, type: 'symlink', target, size: 0, mtime: 0, sha256: '', status: 'ok' })
        continue
      }
      if (isDir) {
        await walk(absolute, rel)
        continue
      }
      if (!entry.isFile()) continue
      let info
      try { info = await stat(absolute) } catch { continue }
      let digest = ''
      let status = 'ok'
      try {
        digest = await withRetry(() => hashFile(absolute))
      } catch (error) {
        if (!['EBUSY', 'EPERM', 'EACCES'].includes(error?.code)) throw error
        status = 'skipped:locked'
      }
      files.push({
        path: rel,
        type: 'file',
        size: info.size,
        mtime: Math.round(info.mtimeMs),
        sha256: digest,
        status,
      })
      bytes += info.size
      if (!confirm && files.length > maxFiles) {
        throw fail('confirm-required', `文件数超过 ${maxFiles}，需要确认后再归档`, {
          counts: { files: files.length, bytes },
        })
      }
      if (!confirm && bytes > maxBytes) {
        throw fail('confirm-required', `项目超过 ${maxBytes} 字节，需要确认后再归档`, {
          counts: { files: files.length, bytes },
        })
      }
    }
  }

  await walk(source, '')
  return { files, counts: countsOf(files) }
}

export const DOCUMENT_EXTENSION = /\.(docx|xlsx|pptx|pdf|md|csv)$/i
const DOC_EXTENSION = DOCUMENT_EXTENSION

/**
 * 文档产物备份：把源目录里指定时间之后修改的 docx/xlsx/pptx/pdf/md/csv 复制到
 * projects/<id>/documents/<date>/，按 sha256 去重；manifest 只追加不覆盖外部文件。
 */
export async function archiveDocuments({
  source,
  root = DEFAULT_ARCHIVE_ROOT,
  projectId = '',
  since = 0,
  excludes = [],
  now = () => Date.now(),
} = {}) {
  if (!source) throw fail('no-source', '缺少 source（文档所在目录）')
  const sourcePath = canonical(source)
  const rootPath = canonical(root)
  let info
  try { info = await stat(sourcePath) } catch { throw fail('source-missing', `目录不存在：${sourcePath}`) }
  if (!info.isDirectory()) throw fail('source-not-directory', `不是目录：${sourcePath}`)
  assertSafeSource(sourcePath)
  assertLayout(sourcePath, rootPath)
  const at = Number(now()) || Date.now()
  const knownId = await findProjectBySource(rootPath, sourcePath)
  const knownProject = knownId
    ? (await readJson(join(rootPath, 'projects', knownId, 'project.json'))) || {}
    : {}
  const title = String(knownProject.title || '').trim() || await resolveProjectName(sourcePath)
  const id = String(projectId || '').trim() || knownId || projectIdFor(sourcePath, title)
  const projectDir = join(rootPath, 'projects', id)
  const date = new Date(at)
  const dateKey = `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, '0')}-${String(date.getDate()).padStart(2, '0')}`
  const destinationDir = join(projectDir, 'documents', dateKey)
  const manifestFile = join(projectDir, 'documents', 'manifest.json')
  const previous = await readJson(manifestFile)
  const items = Array.isArray(previous?.items) ? previous.items.slice() : []
  const known = new Set(items.map((item) => String(item.sha256 || '')))
  const excluded = compileExcludes(excludes)
  const found = []

  async function walk(dir, rel) {
    let entries
    try { entries = await readdir(dir, { withFileTypes: true }) } catch { return }
    entries.sort((left, right) => left.name.localeCompare(right.name))
    for (const entry of entries) {
      const absolute = join(dir, entry.name)
      const path = rel ? `${rel}/${entry.name}` : entry.name
      if (excluded(path, entry.name, entry.isDirectory())) continue
      if (entry.isSymbolicLink()) continue
      if (entry.isDirectory()) { await walk(absolute, path); continue }
      if (!entry.isFile() || !DOC_EXTENSION.test(entry.name)) continue
      let fileInfo
      try { fileInfo = await stat(absolute) } catch { continue }
      if (since > 0 && fileInfo.mtimeMs < since) continue
      let digest = ''
      try { digest = await withRetry(() => hashFile(absolute)) } catch { continue }
      found.push({ path, absolute, size: fileInfo.size, mtime: Math.round(fileInfo.mtimeMs), sha256: digest })
    }
  }
  await walk(sourcePath, '')

  let copied = 0
  let skipped = 0
  let bytes = 0
  for (const doc of found) {
    if (known.has(doc.sha256)) { skipped += 1; continue }
    await mkdir(destinationDir, { recursive: true })
    const storedName = `${doc.sha256.slice(0, 8)}-${basename(doc.path)}`
    const destination = join(destinationDir, storedName)
    await copyFile(doc.absolute, destination)
    items.push({
      sha256: doc.sha256,
      source: doc.path,
      stored: relative(projectDir, destination).replace(/\\/g, '/'),
      bytes: doc.size,
      mtime: doc.mtime,
      archivedAt: at,
    })
    known.add(doc.sha256)
    copied += 1
    bytes += doc.size
  }
  if (copied > 0) {
    await writeJsonAtomic(manifestFile, {
      format: 'dsh-memory-archive-documents',
      version: 1,
      projectId: id,
      source: sourcePath,
      updatedAt: at,
      items,
    })
    const projectFile = join(projectDir, 'project.json')
    if (!(await readJson(projectFile))) {
      await writeJsonAtomic(projectFile, {
        format: ARCHIVE_PROJECT_FORMAT,
        version: ARCHIVE_SCHEMA,
        id,
        title,
        slug: slugOfName(title),
        source: sourcePath,
        sourceKey: lowered(sourcePath),
        aliases: [],
        createdAt: at,
        updatedAt: at,
        lastArchivedAt: at,
        excludes: [...excludes],
        snapshotCount: 0,
        lastSnapshot: '',
        lastFingerprint: '',
        kind: 'documents',
      })
      await updateIndex(rootPath, {
        id,
        title,
        slug: slugOfName(title),
        source: sourcePath,
        aliases: [],
        createdAt: at,
        lastArchivedAt: at,
        snapshotCount: 0,
        lastSnapshot: '',
      }, { files: copied, bytes })
    }
  }
  return {
    ok: true,
    projectId: id,
    dir: destinationDir,
    copied,
    skipped,
    bytes,
    total: found.length,
  }
}

async function latestSnapshot(projectDir) {  const dir = join(projectDir, 'snapshots')
  let names = []
  try {
    names = (await readdir(dir, { withFileTypes: true }))
      .filter((entry) => entry.isDirectory())
      .map((entry) => entry.name)
      .sort()
  } catch {
    return null
  }
  for (let index = names.length - 1; index >= 0; index -= 1) {
    const manifest = await readJson(join(dir, names[index], 'manifest.json'))
    if (manifest?.format === ARCHIVE_SNAPSHOT_FORMAT) return { id: names[index], manifest }
  }
  return null
}

async function uniqueSnapshotId(projectDir, stamp) {
  let candidate = stamp
  for (let index = 1; index < 100; index += 1) {
    try {
      await access(join(projectDir, 'snapshots', candidate))
      candidate = `${stamp}-${index}`
    } catch {
      return candidate
    }
  }
  return `${stamp}-${Date.now().toString(36)}`
}

async function updateIndex(root, project, extra = {}) {
  const file = join(root, 'index.json')
  const current = await readJson(file)
  const projects = Array.isArray(current?.projects) ? current.projects.slice() : []
  const row = {
    id: project.id,
    title: project.title || '',
    slug: project.slug,
    source: project.source,
    aliases: Array.isArray(project.aliases) ? project.aliases : [],
    lastArchivedAt: project.lastArchivedAt,
    createdAt: project.createdAt,
    snapshots: Number(project.snapshotCount) || 0,
    lastSnapshot: project.lastSnapshot || '',
    files: Number(extra.files) || 0,
    bytes: Number(extra.bytes) || 0,
  }
  const index = projects.findIndex((item) => item.id === row.id)
  if (index >= 0) projects[index] = { ...projects[index], ...row }
  else projects.push(row)
  projects.sort((left, right) => (Number(right.lastArchivedAt) || 0) - (Number(left.lastArchivedAt) || 0))
  await writeJsonAtomic(file, {
    format: ARCHIVE_INDEX_FORMAT,
    version: ARCHIVE_SCHEMA,
    root,
    updatedAt: Date.now(),
    projects,
  })
}

async function appendHistory(projectDir, entry) {
  await mkdir(projectDir, { recursive: true })
  await appendFile(join(projectDir, 'history.jsonl'), `${JSON.stringify(entry)}\n`, { encoding: 'utf8', mode: 0o600 })
}

function diffOf(previousFiles, currentFiles) {
  const before = new Map((previousFiles ?? []).map((file) => [file.path, file]))
  const after = new Map((currentFiles ?? []).map((file) => [file.path, file]))
  const added = []
  const modified = []
  const deleted = []
  for (const [path, file] of after) {
    const old = before.get(path)
    if (!old) added.push(path)
    else if (old.sha256 !== file.sha256 || old.status !== file.status) modified.push(path)
  }
  for (const path of before.keys()) if (!after.has(path)) deleted.push(path)
  return {
    added: added.length,
    modified: modified.length,
    deleted: deleted.length,
    sample: [...added.slice(0, 10), ...modified.slice(0, 10), ...deleted.slice(0, 10)],
  }
}

/**
 * 归档一个源项目。返回 { ok, unchanged, projectId, snapshot, counts, changes, warnings }。
 * 大项目（> maxBytes / maxFiles）在没有 confirm 时返回 { ok:false, code:'confirm-required', counts }。
 */
export async function archiveProject({
  source,
  root = DEFAULT_ARCHIVE_ROOT,
  excludes = [],
  maxBytes = 2 * 1024 * 1024 * 1024,
  maxFiles = 50_000,
  confirm = false,
  reason = 'manual',
  now = () => Date.now(),
} = {}) {
  if (!source) throw fail('no-source', '缺少 source（源项目绝对路径）')
  if (!root) throw fail('no-root', '缺少归档根 archive.root')
  // 盘根判断必须在 stat 之前：macOS/Linux 上 "C:\" 会被解析成相对目录 C:。
  assertSafeSource(source)
  const sourcePath = canonical(source)
  const rootPath = canonical(root)
  let info
  try { info = await stat(sourcePath) } catch { throw fail('source-missing', `源项目不存在：${sourcePath}`) }
  if (!info.isDirectory()) throw fail('source-not-directory', `源路径不是目录：${sourcePath}`)
  assertSafeSource(sourcePath)
  assertLayout(sourcePath, rootPath)
  await mkdir(rootPath, { recursive: true })

  const at = Number(now()) || Date.now()
  const knownId = await findProjectBySource(rootPath, sourcePath)
  const knownProject = knownId
    ? (await readJson(join(rootPath, 'projects', knownId, 'project.json'))) || {}
    : {}
  const title = String(knownProject.title || '').trim() || await resolveProjectName(sourcePath)
  const projectId = knownId || projectIdFor(sourcePath, title)
  const projectDir = join(rootPath, 'projects', projectId)
  const projectFile = join(projectDir, 'project.json')
  const previousProject = knownProject
  const warnings = []

  let scan
  try {
    scan = await scanTree(sourcePath, { excludes, maxBytes, maxFiles, confirm })
  } catch (error) {
    if (error?.code === 'confirm-required') {
      return {
        ok: false,
        code: 'confirm-required',
        message: error.message,
        counts: error.counts ?? { files: 0, bytes: 0 },
        source: sourcePath,
        root: rootPath,
      }
    }
    throw error
  }

  const fingerprint = fingerprintOf(scan.files, excludes)
  const previous = await latestSnapshot(projectDir)
  const baseProject = {
    format: ARCHIVE_PROJECT_FORMAT,
    version: ARCHIVE_SCHEMA,
    id: projectId,
    title,
    slug: slugOfName(title),
    source: sourcePath,
    sourceKey: lowered(sourcePath),
    aliases: Array.isArray(previousProject.aliases) ? previousProject.aliases : [],
    createdAt: Number(previousProject.createdAt) || at,
    updatedAt: at,
    lastArchivedAt: at,
    excludes: [...excludes],
    snapshotCount: Number(previousProject.snapshotCount) || 0,
    lastSnapshot: previousProject.lastSnapshot || '',
    lastFingerprint: previousProject.lastFingerprint || '',
  }

  if (previous && previous.manifest.fingerprint === fingerprint) {
    const counts = previous.manifest.counts ?? scan.counts
    const project = {
      ...baseProject,
      lastArchivedAt: at,
      lastSnapshot: previous.id,
      lastFingerprint: fingerprint,
    }
    await writeJsonAtomic(projectFile, project)
    await updateIndex(rootPath, project, { files: counts.files, bytes: counts.bytes })
    await appendHistory(projectDir, {
      at,
      reason: String(reason || 'manual').slice(0, 80),
      snapshot: previous.id,
      unchanged: true,
      counts,
      changes: { added: 0, modified: 0, deleted: 0, sample: [] },
      warnings,
    })
    return {
      ok: true,
      unchanged: true,
      projectId,
      snapshot: previous.id,
      dir: join(projectDir, 'snapshots', previous.id),
      counts,
      changes: { added: 0, modified: 0, deleted: 0, sample: [] },
      warnings,
    }
  }

  const snapshotId = await uniqueSnapshotId(projectDir, stampOf(at))
  const snapshotDir = join(projectDir, 'snapshots', snapshotId)
  const filesDir = join(snapshotDir, 'files')
  await mkdir(filesDir, { recursive: true })
  const previousFiles = new Map((previous?.manifest?.files ?? []).map((file) => [file.path, file]))
  const manifestFiles = []
  let copiedBytes = 0

  for (const file of scan.files) {
    if (file.type === 'symlink') {
      const destination = join(filesDir, file.path)
      try {
        await mkdir(dirname(destination), { recursive: true })
        await symlink(file.target, destination)
        manifestFiles.push({ ...file })
      } catch (error) {
        warnings.push(`符号链接未重建：${file.path}（${error?.message ?? error}）`)
        manifestFiles.push({ ...file, status: 'skipped:symlink' })
      }
      continue
    }
    if (file.status === 'skipped:locked') {
      warnings.push(`文件被占用，已跳过：${file.path}`)
      manifestFiles.push({ ...file })
      continue
    }
    const destination = join(filesDir, file.path)
    await mkdir(dirname(destination), { recursive: true })
    const old = previousFiles.get(file.path)
    let reused = false
    if (previous && old && old.sha256 === file.sha256 && old.status !== 'skipped:locked') {
      const oldPath = join(projectDir, 'snapshots', previous.id, 'files', file.path)
      try {
        // 硬链接复用不能只信旧 manifest：快照文件被原地改过时 sha256 会失配。
        const previousDigest = await hashFile(oldPath)
        if (previousDigest === file.sha256) {
          await link(oldPath, destination)
          reused = true
        }
      } catch {
        reused = false
      }
    }
    if (!reused) {
      try {
        await copyFile(join(sourcePath, file.path), destination)
      } catch (error) {
        if (['EBUSY', 'EPERM', 'EACCES'].includes(error?.code)) {
          warnings.push(`复制失败（占用），已跳过：${file.path}`)
          manifestFiles.push({ ...file, status: 'skipped:locked' })
          continue
        }
        throw fail('copy-failed', `复制失败：${file.path}（${error?.message ?? error}）`)
      }
      const digest = await hashFile(destination)
      if (digest !== file.sha256) {
        throw fail('copy-mismatch', `复制后校验不一致：${file.path}`)
      }
    }
    const copied = await stat(destination)
    copiedBytes += copied.size
    manifestFiles.push({ ...file, reused, bytes: copied.size })
  }

  const changes = diffOf(previous?.manifest?.files ?? [], manifestFiles)
  const counts = {
    files: manifestFiles.filter((file) => file.type === 'symlink' ? false : true).length,
    bytes: copiedBytes,
    skipped: manifestFiles.filter((file) => String(file.status || '').startsWith('skipped:')).length,
    symlinks: manifestFiles.filter((file) => file.type === 'symlink').length,
  }
  const manifest = {
    format: ARCHIVE_SNAPSHOT_FORMAT,
    version: ARCHIVE_SCHEMA,
    projectId,
    source: sourcePath,
    createdAt: at,
    reason: String(reason || 'manual').slice(0, 80),
    fingerprint,
    excludes: [...excludes],
    counts,
    changes,
    files: manifestFiles,
  }
  await writeJsonAtomic(join(snapshotDir, 'manifest.json'), manifest)

  const project = {
    ...baseProject,
    lastSnapshot: snapshotId,
    snapshotCount: (Number(previousProject.snapshotCount) || 0) + 1,
    lastFingerprint: fingerprint,
  }
  await writeJsonAtomic(projectFile, project)
  await updateIndex(rootPath, project, { files: counts.files, bytes: counts.bytes })
  await appendHistory(projectDir, {
    at,
    reason: String(reason || 'manual').slice(0, 80),
    snapshot: snapshotId,
    unchanged: false,
    counts,
    changes,
    warnings,
  })

  return {
    ok: true,
    unchanged: false,
    projectId,
    snapshot: snapshotId,
    dir: snapshotDir,
    counts,
    changes,
    warnings,
  }
}

function safeRoot(root) {
  return canonical(root || DEFAULT_ARCHIVE_ROOT)
}

/** 归档 manifest 里的相对路径；restore 绝不能靠它写到 staging 之外。 */
function safeManifestPath(value) {
  const rel = String(value ?? '').replace(/\\/g, '/')
  if (!rel || rel.startsWith('/') || /^[A-Za-z]:/.test(rel)) return ''
  if (rel.split('/').some((part) => !part || part === '.' || part === '..')) return ''
  return rel
}

/**
 * 符号链接目标同样要关在恢复目录内（0.37 P2-13）：
 * 绝对路径、盘符、以及解析后跑出 staging 的 `..` 一律拒绝，
 * 否则一个被篡改的 manifest 就能在恢复时种下指向任意位置的外链。
 */
function safeSymlinkTarget(rel, target) {
  const raw = String(target ?? '').replace(/\\/g, '/')
  if (!raw || raw.startsWith('/') || /^[A-Za-z]:/.test(raw)) return ''
  const stack = dirname(rel).split('/').filter((part) => part && part !== '.')
  for (const part of raw.split('/')) {
    if (!part || part === '.') continue
    if (part === '..') {
      if (!stack.length) return ''
      stack.pop()
      continue
    }
    stack.push(part)
  }
  return stack.length ? stack.join('/') : ''
}

/** 归档根状态：项目数、总字节、磁盘占用。 */
export async function archiveStatus({ root = DEFAULT_ARCHIVE_ROOT, diskWarnPercent = 90 } = {}) {
  const rootPath = safeRoot(root)
  let exists = false
  try { exists = (await stat(rootPath)).isDirectory() } catch { exists = false }
  const index = await readJson(join(rootPath, 'index.json'))
  const projects = Array.isArray(index?.projects) ? index.projects : []
  let disk = null
  try {
    const info = await statfs(rootPath)
    const total = Number(info.blocks) * Number(info.bsize)
    const free = Number(info.bavail) * Number(info.bsize)
    disk = {
      total,
      free,
      usedPercent: total > 0 ? Math.round(((total - free) / total) * 1000) / 10 : 0,
    }
  } catch { disk = null }
  const warning = disk && Number(disk.usedPercent) >= Math.max(1, Number(diskWarnPercent) || 90)
    ? { level: 'warning', message: `归档盘已用 ${disk.usedPercent}%，自动归档应暂停` }
    : null
  return {
    root: rootPath,
    exists,
    projects: projects.length,
    bytes: projects.reduce((sum, row) => sum + (Number(row.bytes) || 0), 0),
    disk,
    warning,
  }
}

/** 项目列表（index.json 的最新快照为准）。 */
export async function listArchivedProjects({ root = DEFAULT_ARCHIVE_ROOT } = {}) {
  const rootPath = safeRoot(root)
  const index = await readJson(join(rootPath, 'index.json'))
  const projects = Array.isArray(index?.projects) ? index.projects : []
  return projects
    .slice()
    .sort((left, right) => (Number(right.lastArchivedAt) || 0) - (Number(left.lastArchivedAt) || 0))
    .map((row) => ({ ...row }))
}

/** 某项目的历史（最新在前）。projectId 可传 id，也可传源路径。 */
export async function readArchiveHistory({ root = DEFAULT_ARCHIVE_ROOT, projectId = '', limit = 50 } = {}) {
  const rootPath = safeRoot(root)
  let id = String(projectId ?? '').trim()
  if (id && !/^[^\\/]+-[0-9a-f]{8}$/i.test(id)) {
    try { id = projectIdFor(id) } catch { /* 保持原值 */ }
  }
  const file = join(rootPath, 'projects', id, 'history.jsonl')
  let text = ''
  try { text = await readFile(file, 'utf8') } catch { return [] }
  const rows = []
  for (const line of text.split(/\r?\n/)) {
    if (!line.trim()) continue
    try { rows.push(JSON.parse(line)) } catch { /* 坏行跳过 */ }
  }
  const max = Math.max(1, Math.min(500, Number(limit) || 50))
  return rows.slice(-max).reverse()
}

const DAY_MS = 86_400_000

function dayKeyOf(ms) {
  const value = new Date(ms)
  const pad = (number) => String(number).padStart(2, '0')
  return `${value.getFullYear()}-${pad(value.getMonth() + 1)}-${pad(value.getDate())}`
}

function weekKeyOf(ms) {
  const value = new Date(ms)
  const date = new Date(Date.UTC(value.getFullYear(), value.getMonth(), value.getDate()))
  const day = date.getUTCDay() || 7
  date.setUTCDate(date.getUTCDate() + 4 - day)
  const year = date.getUTCFullYear()
  const yearStart = new Date(Date.UTC(year, 0, 1))
  const week = Math.ceil((((date - yearStart) / DAY_MS) + 1) / 7)
  return `${year}-W${String(week).padStart(2, '0')}`
}

async function snapshotEntries(projectDir) {
  const dir = join(projectDir, 'snapshots')
  let names = []
  try {
    names = (await readdir(dir, { withFileTypes: true }))
      .filter((entry) => entry.isDirectory())
      .map((entry) => entry.name)
  } catch {
    return []
  }
  const rows = []
  for (const name of names) {
    const manifest = await readJson(join(dir, name, 'manifest.json'))
    if (!manifest || manifest.format !== ARCHIVE_SNAPSHOT_FORMAT) continue
    rows.push({
      id: name,
      createdAt: Number(manifest.createdAt) || 0,
      bytes: Number(manifest.counts?.bytes) || 0,
      files: Number(manifest.counts?.files) || 0,
    })
  }
  rows.sort((left, right) => (right.createdAt - left.createdAt) || right.id.localeCompare(left.id))
  return rows
}

/**
 * 保留策略：最近 N 份 + 最近 dailyDays 天每天最新一份 + 最近 weeklyDays 天每周最新一份。
 * 默认 dryRun=true；只删 snapshots/<id> 目录，history.jsonl 保留。
 */
export async function pruneArchive({
  root = DEFAULT_ARCHIVE_ROOT,
  projectId = '',
  retention = {},
  dryRun = true,
  reason = '',
  now = () => Date.now(),
} = {}) {
  const rootPath = safeRoot(root)
  const at = Number(now()) || Date.now()
  const why = String(reason ?? '').trim().slice(0, 200)
  const recent = Math.max(1, Math.min(200, Number(retention.recent) || 20))
  const dailyDays = Math.max(1, Math.min(3650, Number(retention.dailyDays) || 30))
  const weeklyDays = Math.max(7, Math.min(3650, Number(retention.weeklyDays) || 365))
  let ids = []
  try {
    ids = (await readdir(join(rootPath, 'projects'), { withFileTypes: true }))
      .filter((entry) => entry.isDirectory())
      .map((entry) => entry.name)
  } catch {
    return { ok: true, dryRun, projects: [], deleted: 0, bytes: 0, reason: why }
  }
  const wanted = String(projectId ?? '').trim()
  if (wanted) ids = ids.filter((id) => id === wanted)

  const projects = []
  let deletedCount = 0
  let deletedBytes = 0
  for (const id of ids) {
    const projectDir = join(rootPath, 'projects', id)
    const snapshots = await snapshotEntries(projectDir)
    if (!snapshots.length) continue
    const keep = new Set()
    for (const row of snapshots.slice(0, recent)) keep.add(row.id)
    const daily = new Set()
    for (const row of snapshots) {
      if (at - row.createdAt > dailyDays * DAY_MS) continue
      const key = dayKeyOf(row.createdAt)
      if (daily.has(key)) continue
      daily.add(key)
      keep.add(row.id)
    }
    const weekly = new Set()
    for (const row of snapshots) {
      if (at - row.createdAt > weeklyDays * DAY_MS) continue
      const key = weekKeyOf(row.createdAt)
      if (weekly.has(key)) continue
      weekly.add(key)
      keep.add(row.id)
    }
    const remove = snapshots.filter((row) => !keep.has(row.id))
    const bytes = remove.reduce((sum, row) => sum + row.bytes, 0)
    if (!dryRun) {
      for (const row of remove) {
        try {
          await rm(join(projectDir, 'snapshots', row.id), { recursive: true, force: true })
        } catch { /* 删不掉的快照下次再试 */ }
      }
    }
    deletedCount += remove.length
    deletedBytes += bytes
    projects.push({
      projectId: id,
      total: snapshots.length,
      kept: snapshots.filter((row) => keep.has(row.id)).map((row) => row.id),
      deleted: remove.map((row) => row.id),
      bytes,
    })
  }
  return { ok: true, dryRun, projects, deleted: deletedCount, bytes: deletedBytes, reason: why }
}

/** 校验并返回归档内路径（打开目录用）；只允许 projects/<id> 或其快照目录。 */
export async function resolveArchivePath({ root = DEFAULT_ARCHIVE_ROOT, projectId = '', snapshot = '' } = {}) {
  const rootPath = safeRoot(root)
  const id = String(projectId ?? '').trim()
  if (!id || /[\\/]/.test(id) || id.includes('..')) throw fail('invalid-project', '项目 id 非法')
  const projectDir = join(rootPath, 'projects', id)
  try {
    const info = await stat(projectDir)
    if (!info.isDirectory()) throw new Error('not dir')
  } catch {
    throw fail('project-not-found', `归档项目不存在：${id}`)
  }
  if (!snapshot) return projectDir
  const name = String(snapshot).trim()
  if (!name || /[\\/]/.test(name) || name.includes('..')) throw fail('invalid-snapshot', '快照 id 非法')
  const snapshotDir = join(projectDir, 'snapshots', name)
  try {
    const info = await stat(snapshotDir)
    if (!info.isDirectory()) throw new Error('not dir')
  } catch {
    throw fail('snapshot-not-found', `快照不存在：${name}`)
  }
  return snapshotDir
}

async function pathExists(path) {
  try { await access(path); return true } catch { return false }
}

/**
 * 恢复快照：默认恢复到源的兄弟目录 `<source>.restore-<stamp>`，逐文件 sha256 校验；
 * 目标已存在时默认拒绝，overwrite=true 才把目标改名为 `.before-restore-<stamp>` 再恢复。
 * 绝不覆盖源目录本身；恢复过程先写 staging，成功后才改名到目标。
 */
export async function restoreArchive({
  root = DEFAULT_ARCHIVE_ROOT,
  projectId = '',
  snapshot = '',
  target = '',
  overwrite = false,
  dryRun = false,
  now = () => Date.now(),
} = {}) {
  const rootPath = safeRoot(root)
  const id = String(projectId ?? '').trim()
  const projectDir = await resolveArchivePath({ root: rootPath, projectId: id })
  const project = await readJson(join(projectDir, 'project.json'))
  let snapshotId = String(snapshot ?? '').trim()
  let snapshotDir = ''
  if (snapshotId) {
    snapshotDir = await resolveArchivePath({ root: rootPath, projectId: id, snapshot: snapshotId })
  } else {
    const latest = await latestSnapshot(projectDir)
    if (!latest) throw fail('no-snapshot', '这个项目还没有快照')
    snapshotId = latest.id
    snapshotDir = join(projectDir, 'snapshots', snapshotId)
  }
  const manifest = await readJson(join(snapshotDir, 'manifest.json'))
  if (!manifest || manifest.format !== ARCHIVE_SNAPSHOT_FORMAT) {
    throw fail('manifest-missing', '快照 manifest 缺失或格式不对')
  }
  const at = Number(now()) || Date.now()
  const stamp = stampOf(at)
  const source = canonical(manifest.source || project?.source || '')
  if (!source) throw fail('source-unknown', '快照里没有源路径，无法确定默认恢复位置')
  const targetPath = canonical(target || `${source}.restore-${stamp}`)
  if (samePath(targetPath, source)) throw fail('target-is-source', '恢复目标不能是源目录')
  if (inside(rootPath, targetPath)) throw fail('target-inside-archive', '恢复目标不能放进归档根')
  if (inside(source, targetPath)) throw fail('target-inside-source', '恢复目标不能放进源目录')

  const exists = await pathExists(targetPath)
  const staging = `${targetPath}.staging-${stamp}-${Math.random().toString(36).slice(2, 8)}`
  const backup = exists ? `${targetPath}.before-restore-${stamp}` : ''
  // M-02：只看计划，不写目标目录；页面据此展示文件数与是否会覆盖。
  if (dryRun) {
    const planned = Array.isArray(manifest.files) ? manifest.files : []
    const skipped = planned.filter((file) => String(file.status || '').startsWith('skipped:')).length
    const bytes = planned.reduce((sum, file) => (
      String(file.status || '').startsWith('skipped:') ? sum : sum + (Number(file.size) || 0)
    ), 0)
    return {
      ok: true,
      dryRun: true,
      projectId: id,
      snapshot: snapshotId,
      target: targetPath,
      targetExists: exists,
      backup,
      files: planned.length - skipped,
      bytes,
      skipped,
      needsOverwrite: exists && !overwrite,
      verified: false,
    }
  }
  // 预览（dryRun）必须先返回 targetExists/needsOverwrite，页面才能二次确认；
  // 真正的目标已存在检查放到这里。
  if (exists && !overwrite) {
    return { ok: false, code: 'target-exists', message: `目标已存在：${targetPath}（需要 overwrite=true）` }
  }
  let files = 0
  let bytes = 0
  let skipped = 0
  try {
    if (exists) {
      if (await pathExists(backup)) throw fail('backup-exists', `备份目标已存在：${backup}`)
      await rename(targetPath, backup)
    }
    await mkdir(staging, { recursive: true })
    for (const file of Array.isArray(manifest.files) ? manifest.files : []) {
      const rel = safeManifestPath(file?.path)
      if (!rel) throw fail('bad-manifest-path', `快照里有非法路径：${file?.path ?? '(空)'}`)
      if (file.type === 'symlink') {
        const linkTarget = safeSymlinkTarget(rel, file.target)
        if (!linkTarget) throw fail('bad-manifest-path', `符号链接目标越界：${file?.path ?? '(空)'}`)
        const destination = join(staging, ...rel.split('/'))
        await mkdir(dirname(destination), { recursive: true })
        await symlink(String(file.target || ''), destination)
        files += 1
        continue
      }
      if (String(file.status || '').startsWith('skipped:')) { skipped += 1; continue }
      const origin = join(snapshotDir, 'files', ...rel.split('/'))
      const destination = join(staging, ...rel.split('/'))
      await mkdir(dirname(destination), { recursive: true })
      await copyFile(origin, destination)
      const digest = await hashFile(destination)
      if (digest !== String(file.sha256 || '')) {
        throw fail('restore-mismatch', `恢复校验不一致：${file.path}`)
      }
      files += 1
      bytes += Number(file.size) || 0
    }
    await rename(staging, targetPath)
    return {
      ok: true,
      projectId: id,
      snapshot: snapshotId,
      target: targetPath,
      backup,
      files,
      bytes,
      skipped,
      verified: true,
    }
  } catch (error) {
    try { await rm(staging, { recursive: true, force: true }) } catch { /* 清理失败保留现场 */ }
    if (backup && await pathExists(backup) && !(await pathExists(targetPath))) {
      try { await rename(backup, targetPath) } catch { /* 恢复失败保留备份 */ }
    }
    throw error
  }
}

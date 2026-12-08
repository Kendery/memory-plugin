/**
 * 加密/明文备份的手工恢复（0.36.0-dev.22）。
 *
 * 只做「备份目录 → 新目录」的只读解包，不碰线上库：
 *   - 先解到目标旁的 staging 目录，全部文件 sha256 通过后才改名成目标目录；
 *   - 目标已存在时默认拒绝，--force 会先把旧目录改名为 `<target>.before-restore-<时间>`；
 *   - 失败时回滚 staging，并把改名的旧目录改回去；
 *   - 加密备份用 payload.dmenc + 口令（环境变量或数据根 backup-key）；明文备份逐文件比对 manifest.sha256。
 */

import { createHash, randomBytes } from 'node:crypto'
import { copyFileSync, existsSync, mkdirSync, readFileSync, renameSync, rmSync, statSync } from 'node:fs'
import { basename, dirname, isAbsolute, join, relative, resolve, sep } from 'node:path'

import { readEncryptedFile } from './crypto-box.js'
import { BACKUP_FORMAT, unpackBackupArchive } from './backup.js'

function fail(code, message) {
  const error = new Error(message)
  error.code = code
  throw error
}

function stampOf(at) {
  return new Date(at).toISOString().replace(/[:.]/g, '-')
}

function sha256(buffer) {
  return createHash('sha256').update(buffer).digest('hex')
}

/** 备份载荷里的路径只允许相对路径；拒绝 ..、绝对路径、盘符、ADS、设备名、反斜杠与空段。 */
export function safeBackupPath(value) {
  const path = String(value ?? '')
  const reserved = /^(con|prn|aux|nul|com[1-9]|lpt[1-9])(\..*)?$/i
  if (!path
    || path.includes('\\')
    || path.includes(':')
    || path.startsWith('/')
    || /^[A-Za-z]:/.test(path)
    || path.split('/').some((part) => !part || part === '.' || part === '..' || reserved.test(part))) {
    fail('bad-manifest-path', `备份里有非法路径：${path || '(空)'}`)
  }
  return path
}

export function readBackupManifest(backupDir) {
  let manifest
  try {
    manifest = JSON.parse(readFileSync(join(backupDir, 'manifest.json'), 'utf8'))
  } catch (error) {
    if (error?.code === 'ENOENT') fail('manifest-missing', `备份目录没有 manifest.json：${backupDir}`)
    fail('bad-manifest', `manifest.json 读取失败：${error?.message ?? error}`)
  }
  if (!manifest || manifest.format !== BACKUP_FORMAT || !Array.isArray(manifest.files)) {
    fail('bad-manifest', 'manifest.json 不是 dsh-memory 备份格式')
  }
  return manifest
}

/** manifest 里的文件清单先全部校验路径，避免解到一半才发现非法路径。 */
function manifestRows(manifest) {
  return manifest.files.map((file) => ({
    path: safeBackupPath(file?.path),
    bytes: Number(file?.bytes) || 0,
    sha256: String(file?.sha256 ?? ''),
  }))
}

/** 加密载荷和 manifest 必须互相印证：同一批路径、同一 sha256、同一大小。 */
function verifyArchiveAgainstManifest(archive, rows) {
  if (!archive || archive.format !== 'dsh-memory-backup-archive' || !Array.isArray(archive.files)) {
    fail('bad-archive', '备份载荷格式不对')
  }
  if (archive.files.length !== rows.length) {
    fail('manifest-mismatch', `备份载荷有 ${archive.files.length} 个文件，manifest 记的是 ${rows.length} 个`)
  }
  const byPath = new Map()
  for (const file of archive.files) {
    const path = safeBackupPath(file?.path)
    if (byPath.has(path)) fail('manifest-mismatch', `备份载荷里路径重复：${path}`)
    byPath.set(path, file)
  }
  for (const row of rows) {
    const file = byPath.get(row.path)
    if (!file) fail('manifest-mismatch', `备份载荷缺少 manifest 里的文件：${row.path}`)
    if (row.sha256 && file.sha256 && row.sha256 !== file.sha256) {
      fail('manifest-mismatch', `备份载荷与 manifest 的 sha256 不一致：${row.path}`)
    }
    if (row.bytes && Number(file.bytes) && row.bytes !== Number(file.bytes)) {
      fail('manifest-mismatch', `备份载荷与 manifest 的大小不一致：${row.path}`)
    }
  }
}

function restorePlain(backupDir, staging, rows) {
  let bytes = 0
  for (const row of rows) {
    const source = join(backupDir, ...row.path.split('/'))
    let buffer
    try {
      buffer = readFileSync(source)
    } catch (error) {
      if (error?.code === 'ENOENT') fail('plain-file-missing', `明文备份缺少文件：${row.path}`)
      fail('plain-read-failed', `读取明文备份失败：${row.path}（${error?.message ?? error}）`)
    }
    if (row.sha256 && sha256(buffer) !== row.sha256) {
      fail('plain-mismatch', `明文备份校验失败：${row.path}`)
    }
    const destination = join(staging, ...row.path.split('/'))
    mkdirSync(dirname(destination), { recursive: true })
    copyFileSync(source, destination)
    bytes += buffer.length
  }
  return bytes
}

/**
 * 把一份备份还原到目标目录。成功后目标目录里的文件均通过 sha256 校验。
 * @param {{ backupDir: string, targetDir: string, passphrase?: string, force?: boolean, now?: Function }} options
 */
export function restoreBackup({ backupDir, targetDir, passphrase = '', force = false, now = () => Date.now() }) {
  const source = resolve(backupDir)
  const target = resolve(targetDir)
  if (!existsSync(source)) fail('backup-not-found', `备份目录不存在：${source}`)
  const insideBackup = relative(source, target)
  const isInside = !insideBackup || (insideBackup !== '..' && !insideBackup.startsWith(`..${sep}`) && !isAbsolute(insideBackup))
  if (isInside) fail('target-inside-backup', '目标目录不能是备份目录或放在备份目录里面')
  const manifest = readBackupManifest(source)
  const rows = manifestRows(manifest)
  const encrypted = manifest.encrypted === true

  let movedAside = ''
  if (existsSync(target)) {
    if (!force) {
      fail('target-exists', `输出目录已存在：${target}（加 --force 会先改名为 ${target}.before-restore-<时间>）`)
    }
    let stat
    try { stat = statSync(target) } catch { stat = null }
    if (stat && !stat.isDirectory()) fail('target-not-directory', `输出路径不是目录：${target}`)
    const aside = `${target}.before-restore-${stampOf(now())}`
    try {
      renameSync(target, aside)
      movedAside = aside
    } catch (error) {
      fail('target-move-failed', `旧目录改名失败：${error?.message ?? error}`)
    }
  }

  mkdirSync(dirname(target), { recursive: true })
  const staging = join(dirname(target), `.${basename(target)}.restore-staging-${process.pid}-${randomBytes(3).toString('hex')}`)
  let bytes = 0
  try {
    mkdirSync(staging)
    if (encrypted) {
      if (!String(passphrase ?? '').trim()) {
        fail('passphrase-required', '这是加密备份，需要 DSH_MEMORY_BACKUP_PASSPHRASE 或数据根下的 backup-key')
      }
      let archive
      try {
        archive = JSON.parse(readEncryptedFile(join(source, 'payload.dmenc'), passphrase))
      } catch (error) {
        if (error?.code === 'decrypt-failed') fail('decrypt-failed', '加密备份解密失败：口令不对或文件被篡改')
        if (error?.code === 'passphrase-required') fail('passphrase-required', '这是加密备份，缺少解密口令')
        fail(error?.code || 'decrypt-failed', String(error?.message ?? error))
      }
      verifyArchiveAgainstManifest(archive, rows)
      unpackBackupArchive(archive, staging)
      for (const row of rows) {
        try { bytes += statSync(join(staging, ...row.path.split('/'))).size } catch { /* 上面已校验 */ }
      }
    } else {
      bytes = restorePlain(source, staging, rows)
    }
    renameSync(staging, target)
  } catch (error) {
    try { rmSync(staging, { recursive: true, force: true }) } catch { /* ignore */ }
    if (movedAside) {
      try { renameSync(movedAside, target) } catch { /* 回滚失败时保留 .before-restore 目录 */ }
    }
    throw error
  }
  return {
    ok: true,
    target,
    encrypted,
    files: rows.length,
    bytes,
    movedAside,
  }
}

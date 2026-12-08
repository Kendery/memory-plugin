#!/usr/bin/env node
/**
 * 加密备份手工恢复（0.36.0-dev.22）。
 *
 * 用法：
 *   node scripts/decrypt-backup.mjs --id <backupId> --out <dir> [--root <dataDir>] [--force]
 *   node scripts/decrypt-backup.mjs --out <dir>            # 省略 --id 时取最新一份
 *
 * 口令来源：DSH_MEMORY_BACKUP_PASSPHRASE，其次数据根下已存在的 backup-key。
 * 默认不覆盖已存在的输出目录；--force 会先改名为 `<out>.before-restore-<时间>`。
 * 只读备份目录，不改线上库；加密备份解密后逐文件校验 sha256。
 */

import { existsSync, readdirSync } from 'node:fs'
import { dirname, join, resolve } from 'node:path'

import { KEY_FILE, passphraseInfo } from '../src/crypto-box.js'
import { readBackupManifest, restoreBackup } from '../src/backup-restore.js'
import { defaultStorePath } from '../src/store/index.js'

function usage() {
  return [
    '用法：node scripts/decrypt-backup.mjs --id <backupId> --out <dir> [--root <dataDir>] [--force]',
    '',
    '  --id      备份 id（backups/ 下的目录名）；省略时取最新一份',
    '  --out     恢复目标目录（必须为空/不存在；--force 时先改名旧目录）',
    '  --root    数据根目录；默认 <DSH_HOME>/storages/dsh-memory',
    '  --force   覆盖已存在的输出目录（先改名为 <out>.before-restore-<时间>）',
    '',
    '口令：DSH_MEMORY_BACKUP_PASSPHRASE，或数据根下已有的 backup-key。',
  ].join('\n')
}

function fail(message) {
  const error = new Error(message)
  error.expected = true
  throw error
}

function parseArgs(argv) {
  const args = { force: false, help: false }
  for (let i = 0; i < argv.length; i += 1) {
    const item = argv[i]
    if (item === '--force') { args.force = true; continue }
    if (item === '--help' || item === '-h') { args.help = true; continue }
    const match = /^--(id|out|root)(?:=(.*))?$/.exec(item)
    if (!match) fail(`未知参数：${item}`)
    const value = match[2] !== undefined ? match[2] : argv[++i]
    if (!value || String(value).startsWith('--')) fail(`参数 --${match[1]} 缺少值`)
    args[match[1]] = value
  }
  return args
}

function latestBackup(dataRoot) {
  const root = join(dataRoot, 'backups')
  let names = []
  try {
    names = readdirSync(root, { withFileTypes: true })
      .filter((entry) => entry.isDirectory())
      .map((entry) => entry.name)
  } catch {
    fail(`没有备份目录：${root}`)
  }
  const rows = []
  for (const name of names) {
    try {
      const manifest = readBackupManifest(join(root, name))
      rows.push({ id: name, createdAt: Number(manifest.createdAt) || 0 })
    } catch { /* 半成品/无 manifest 的目录不算备份 */ }
  }
  if (!rows.length) fail(`备份目录里没有完整备份：${root}`)
  rows.sort((a, b) => b.createdAt - a.createdAt)
  return rows[0].id
}

function formatBytes(bytes) {
  const value = Number(bytes) || 0
  if (value < 1024) return `${value} B`
  if (value < 1024 * 1024) return `${(value / 1024).toFixed(1)} KB`
  return `${(value / 1024 / 1024).toFixed(2)} MB`
}

function main() {
  const args = parseArgs(process.argv.slice(2))
  if (args.help) {
    process.stdout.write(`${usage()}\n`)
    return
  }
  const dataRoot = resolve(args.root || dirname(defaultStorePath()))
  const id = args.id || latestBackup(dataRoot)
  const backupDir = join(dataRoot, 'backups', id)
  if (!existsSync(backupDir)) fail(`备份不存在：${backupDir}`)
  const manifest = readBackupManifest(backupDir)
  const encrypted = manifest.encrypted === true
  if (!args.out) fail('缺少 --out（恢复目标目录）')
  const target = resolve(args.out)

  let passphrase = ''
  if (encrypted) {
    const info = passphraseInfo({ root: dataRoot })
    passphrase = info.passphrase
    if (!passphrase) {
      fail(`这是加密备份，但没有口令：请设置 DSH_MEMORY_BACKUP_PASSPHRASE，或确认 ${join(dataRoot, KEY_FILE)} 存在`)
    }
  }

  const result = restoreBackup({
    backupDir,
    targetDir: target,
    passphrase,
    force: args.force === true,
  })
  process.stdout.write([
    `备份：${id}（${encrypted ? '加密' : '明文'}）`,
    `输出：${result.target}`,
    `文件：${result.files} 个 / ${formatBytes(result.bytes)}`,
    `校验：${encrypted ? '解密后' : ''}逐文件 sha256 通过`,
    result.movedAside ? `旧目录已改名为：${result.movedAside}` : '',
    '',
  ].filter((line) => line !== '').join('\n'))
}

try {
  main()
} catch (error) {
  process.stderr.write(`错误：${error?.message ?? error}\n`)
  if (error?.expected) process.stderr.write(`${usage()}\n`)
  process.exitCode = 1
}

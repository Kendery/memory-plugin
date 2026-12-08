#!/usr/bin/env node
/**
 * 0.28 物理分目录迁移入口。
 *
 * 默认 dry-run（只打印计划，不写盘）：
 *   node scripts/migrate-physical.mjs
 *
 * 真正迁移（先停掉桌面端/桥，避免并发写）：
 *   node scripts/migrate-physical.mjs --write
 *
 * 可选：
 *   --root <dir>    数据根目录，默认 $DSH_HOME/storages/dsh-memory
 *   --legacy <file> 旧单文件，默认 <root>/memories.json
 *   --help
 */

import { existsSync, readFileSync } from 'node:fs'
import { homedir } from 'node:os'
import { join } from 'node:path'

import { migratePhysical, contactsFromRegistry } from '../src/store/migrate.js'

function arg(name) {
  const index = process.argv.indexOf(name)
  return index === -1 ? '' : String(process.argv[index + 1] ?? '').trim()
}

if (process.argv.includes('--help') || process.argv.includes('-h')) {
  console.log(`用法：
  node scripts/migrate-physical.mjs [--root <数据根>] [--legacy <旧文件>] [--write]

默认 dry-run；--write 才落盘。写入前会：
  1) 检查 owner/shared/contacts/rooms 目标目录不存在；
  2) 写 staging 并逐条校验 id/正文 hash；
  3) 备份旧文件、改名旧文件、写 migration-manifest.json。`)
  process.exit(0)
}

const root = arg('--root') || join(process.env.DSH_HOME || join(homedir(), '.dsh'), 'storages', 'dsh-memory')
const legacyPath = arg('--legacy') || join(root, 'memories.json')
const write = process.argv.includes('--write')

let contacts = []
const contactsFile = join(root, 'wechat-contacts.json')
if (existsSync(contactsFile)) {
  try {
    const parsed = JSON.parse(readFileSync(contactsFile, 'utf8'))
    // 注册表以 sessionId 为 key，条目本身不一定带 sessionId；迁移推断需要它。
    contacts = contactsFromRegistry(parsed)
  } catch (error) {
    console.error(`[migrate] 读取联系人注册表失败：${error?.message ?? error}`)
    process.exit(2)
  }
}

const result = migratePhysical({ root, legacyPath, contacts, write })
console.log(JSON.stringify(result, null, 2))
if (!write && result.ok) {
  console.error('\n[migrate] 这是 dry-run；确认无误后加 --write 执行。执行前请停掉桌面端和桥。')
}
if (!result.ok) process.exitCode = 1

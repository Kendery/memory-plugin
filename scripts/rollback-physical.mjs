#!/usr/bin/env node
/**
 * 0.28 物理布局回滚（physical → 单文件）。
 *
 * 默认 dry-run：
 *   node scripts\rollback-physical.mjs
 *
 * 真正回滚（先彻底退出桌面端/停写入）：
 *   node scripts\rollback-physical.mjs --confirm
 *
 * 可选：
 *   --root <dir>     数据根目录，默认 $DSH_HOME/storages/dsh-memory
 *   --legacy <file>  指定旧单文件，默认取根目录最新的 memories.json.legacy-*
 *   --help
 */

import { homedir } from 'node:os'
import { join } from 'node:path'

import { rollbackPhysical } from '../src/store/rollback.js'

function arg(name) {
  const index = process.argv.indexOf(name)
  return index === -1 ? '' : String(process.argv[index + 1] ?? '').trim()
}

if (process.argv.includes('--help') || process.argv.includes('-h')) {
  console.log(`用法：
  node scripts/rollback-physical.mjs [--root <数据根>] [--legacy <旧文件>] [--confirm]

默认 dry-run，只打印计划；--confirm 才执行。执行前请彻底退出桌面端/禁用插件。
步骤：备份并搬走 owner/shared/contacts/rooms → 复制 legacy 回 memories.json → 写 rollback-manifest.json。`)
  process.exit(0)
}

const root = arg('--root') || join(process.env.DSH_HOME || join(homedir(), '.dsh'), 'storages', 'dsh-memory')
const legacyPath = arg('--legacy')
const confirm = process.argv.includes('--confirm')

const result = rollbackPhysical({ root, legacyPath, confirm })
console.log(JSON.stringify(result, null, 2))
if (!result.ok) process.exitCode = 1
if (result.dryRun) console.error('\n[rollback] 这是 dry-run；先停写入，再加 --confirm 执行。')

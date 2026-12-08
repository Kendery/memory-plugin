#!/usr/bin/env node
/**
 * legacy 归档清理（命令行入口；核心逻辑在 src/legacy-cleanup.js）。
 *
 * 默认 dry-run：
 *   node scripts\cleanup-legacy.mjs
 *
 * 真正删除：
 *   node scripts\cleanup-legacy.mjs --write
 *
 * 策略：同一基文件最新/最老各留一份，其余超过 --days（默认 30 天）才删；
 * 只扫数据根目录的 legacy/bak 文件，不碰 backups/、exports/ 与当前数据。
 */

import { homedir } from 'node:os'
import { join, resolve } from 'node:path'

import { planLegacyCleanup, runLegacyCleanup } from '../src/legacy-cleanup.js'

function arg(name) {
  const index = process.argv.indexOf(name)
  return index === -1 ? '' : String(process.argv[index + 1] ?? '').trim()
}

function flag(name) {
  return process.argv.includes(name)
}

if (flag('--help') || flag('-h')) {
  console.log(`用法：
  node scripts/cleanup-legacy.mjs [--root <数据根>] [--days 30] [--write]

默认 dry-run；--write 才删除。策略：
  1) 同一基文件的最新一份与最老一份归档永远保留；
  2) 其余超过 --days 天的旧归档才删；
  3) backups/、exports/、当前数据文件不动。`)
  process.exit(0)
}

const root = resolve(arg('--root') || join(process.env.DSH_HOME || join(homedir(), '.dsh'), 'storages', 'dsh-memory'))
const days = Math.max(1, Number(arg('--days')) || 30)
const write = flag('--write')

const plan = planLegacyCleanup({ root, days })
console.log(`[cleanup] root: ${root}`)
console.log(`[cleanup] 保留 ${days} 天；同基文件最新/最老各一份永远保留；${write ? '执行删除' : 'dry-run（不删）'}`)
if (!plan.rows.length) {
  console.log('[cleanup] 没有 legacy / bak 归档。')
  process.exit(0)
}
for (const row of plan.rows) {
  console.log(`  ${row.action.padEnd(12)} ${row.name}  (${row.ageDays.toFixed(1)} 天, ${(row.bytes / 1024).toFixed(1)} KB)`)
}
console.log(`[cleanup] 计划删除 ${plan.deleteCount} 个，释放 ${(plan.deleteBytes / 1024 / 1024).toFixed(2)} MB；保留 ${plan.keepCount} 个。`)

if (!write) {
  if (plan.deleteCount) console.error('\n[cleanup] 这是 dry-run；确认后加 --write 执行。')
  process.exit(0)
}

const result = runLegacyCleanup({ root, days, write: true })
console.log(`[cleanup] 已删除 ${result.deleted} 个，失败 ${result.failed} 个；清单 ${result.manifestPath}`)
process.exit(result.failed ? 1 : 0)

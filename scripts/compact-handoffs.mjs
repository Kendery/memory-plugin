#!/usr/bin/env node
/**
 * 交接保留策略：每个项目只保留最近 N 条 active 交接，其余打 handoff-archived
 *（软指针 + 标签，不删除正文；仍可用 memory_search 查到）。
 *
 * 用法：
 *   node scripts/compact-handoffs.mjs --root <数据根> [--keep 20]
 *   node scripts/compact-handoffs.mjs --root <数据根> --keep 20 --write
 *
 * 默认 dry-run。
 */

import { homedir } from 'node:os'
import { join, resolve } from 'node:path'

import { detectStorageLayout } from '../src/store/layout.js'
import { openStore } from '../src/store/index.js'
import { readStorageMeta } from '../src/store/sqlite-migrate.js'

function arg(name) {
  const index = process.argv.indexOf(name)
  return index === -1 ? '' : String(process.argv[index + 1] ?? '').trim()
}

const root = resolve(arg('--root') || join(process.env.DSH_HOME || join(homedir(), '.dsh'), 'storages', 'dsh-memory'))
const keep = Math.max(1, Math.min(500, Number(arg('--keep')) || 10))
const write = process.argv.includes('--write')

/** 交接开头的 ASCII 项目名，例如 DemoApp / ExampleTool / SampleKit。 */
function projectTagOf(item) {
  const summary = String(item.summary ?? '').replace(/^最新交接[:：]\s*/, '')
  const match = summary.match(/^([A-Za-z][A-Za-z0-9_.-]{2,})/)
  return match ? `project:${match[1].toLowerCase()}` : ''
}

function workspaceOf(item) {
  // 新交接自带工作区标签，优先用它（同一工作区的后续快照归一组）。
  const wsTag = (item.tags ?? []).find((tag) => String(tag).startsWith('ws:'))
  if (wsTag) return wsTag
  // 摘要开头的英文项目名比“正文里随手提到的路径”更稳定。
  const project = projectTagOf(item)
  if (project) return project
  const text = `${item.summary ?? ''} ${item.text ?? ''}`
  // macOS 路径：/Users/<user>/(Documents|Desktop|Downloads)/<Project>
  const mac = text.match(/\/Users\/[^/\s]+\/(?:Documents|Desktop|Downloads)\/([^/\s，。；"')（(]+)/i)
  if (mac) return `mac:${mac[1].toLowerCase()}`
  const match = text.match(/[A-Za-z]:\\[^，。；,;\s"'）)]+/)
  if (!match) return 'default'
  // 取到项目根：去掉最后的文件名/子目录，保留最多 4 段。
  return match[0].replace(/[\\/][^\\/]*$/, '').toLowerCase()
}

const path = join(root, 'memories.json')
// 0.47 起默认是 sqlite 单库；只按 JSON 布局探测会把库当成空的，dry-run 报 0 条。
const meta = readStorageMeta(root)
const store = meta?.adapter === 'sqlite'
  ? openStore({ path, adapter: 'sqlite' })
  : openStore({ path, layout: detectStorageLayout({ path }).layout, includeLegacy: false })
const allHandoffs = store.list()
  .filter((item) => (item.tags ?? []).some((tag) => String(tag).toLowerCase() === 'handoff'))
  .sort((a, b) => (Number(b.updatedAt) || 0) - (Number(a.updatedAt) || 0))
// 已归档的交接不参与保留计数，脚本可重复执行。
const handoffs = allHandoffs.filter((item) => !(item.tags ?? []).includes('handoff-archived'))

const groups = new Map()
for (const item of handoffs) {
  const key = workspaceOf(item)
  if (!groups.has(key)) groups.set(key, [])
  groups.get(key).push(item)
}

const plan = []
for (const [workspace, rows] of groups) {
  const kept = rows.slice(0, keep)
  const old = rows.slice(keep)
  for (const item of old) {
    plan.push({
      id: item.id,
      summary: item.summary,
      workspace,
      by: kept[0]?.id ?? '',
    })
  }
}

if (!plan.length) {
  console.log(`没有需要归档的交接（活跃 ${handoffs.length} 条 / 全库 ${allHandoffs.length} 条，每项目保留 ${keep} 条）`)
  process.exit(0)
}

console.log(`活跃交接 ${handoffs.length} 条（全库 ${allHandoffs.length} 条），${groups.size} 个项目；计划归档 ${plan.length} 条（每项目保留 ${keep} 条）：`)
for (const row of plan.slice(0, 30)) {
  console.log(`- #${row.id} · ${row.workspace} · ${String(row.summary || '').slice(0, 60)}`)
}
if (plan.length > 30) console.log(`... 还有 ${plan.length - 30} 条`)

if (!write) {
  console.log('\n这是 dry-run；确认后加 --write（只打软指针/标签，不删正文）。')
  process.exit(0)
}

let changed = 0
for (const row of plan) {
  try {
    const result = store.markSuperseded(row.id, row.by, Date.now(), ['handoff-archived'])
    if (result) changed += 1
  } catch (error) {
    console.error(`标记失败 #${row.id}: ${error?.message ?? error}`)
  }
}
console.log(`已归档 ${changed} 条（handoff-archived，仍可搜索）`)

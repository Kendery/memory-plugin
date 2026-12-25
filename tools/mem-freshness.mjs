#!/usr/bin/env node
/**
 * 事实新鲜度 / 冲突候选审计（只读）。
 *
 * 用法：
 *   node tools/mem-freshness.mjs                 # 人类可读候选清单
 *   node tools/mem-freshness.mjs --json          # 机器可读（内含候选 id/摘要/原因）
 *   node tools/mem-freshness.mjs --min 0.4       # 提高主题重合度门槛（默认 0.35）
 *
 * 说明：只读 store.list()，不写 memories.sqlite、不自动改任何记忆。候选用人工
 * memory_resolve / memory_feedback（或管理页）确认后再落地。
 */
import { pathToFileURL } from 'node:url'
import { join } from 'node:path'
import { homedir } from 'node:os'

const args = process.argv.slice(2)
const arg = (name, fallback) => {
  const i = args.indexOf('--' + name)
  return i >= 0 && args[i + 1] ? args[i + 1] : fallback
}
const dshHome = process.env.DSH_HOME || join(homedir(), '.dsh')
// 无论 DSH_MEMORY_PKG 带不带末尾斜杠，都归一成目录 + '/'，避免拼出 srcstore/index.js。
const PKG = (process.env.DSH_MEMORY_PKG
  || join(dshHome, 'profiles', 'desktop', 'node_modules', '@sunr', 'dsh-memory', 'src'))
  .replace(/[\\/]+$/, '') + '/'
const load = (rel) => import(pathToFileURL(PKG + rel).href)

const { openStore } = await load('store/index.js')
const { scanFreshness, formatFreshnessReport } = await load('freshness.js')

const minTopicScore = Number(arg('min', '0.35'))
const store = openStore({ adapter: process.env.DSH_MEMORY_ADAPTER || 'auto' })
const report = scanFreshness(store.list(), {
  minTopicScore: Number.isFinite(minTopicScore) && minTopicScore > 0 ? minTopicScore : 0.35,
})
if (args.includes('--json')) console.log(JSON.stringify(report, null, 2))
else console.log(formatFreshnessReport(report))
store.close?.()

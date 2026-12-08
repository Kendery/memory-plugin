#!/usr/bin/env node
/**
 * 文档/代码一致性检查：工具数、主页签数、适用版本、README 管理页数量。
 * 发版前跑一次；漂移即非零退出。
 */

import { readFileSync, readdirSync } from 'node:fs'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..')
const read = (file) => readFileSync(join(ROOT, file), 'utf8')

function toolNames(file) {
  return [...read(file).matchAll(/^\s+name: '([a-z_]+)'/gm)].map((match) => match[1])
}

const memoryTools = toolNames('src/tools.js')
const jiriTools = toolNames('src/jiri/tools.js')
const tools = memoryTools.length + jiriTools.length

const client = read('src/client.js')
// Lite 版：总览 + 7 个功能区 = 8 个导航区。
const navStart = client.indexOf('const NAV_GROUPS = [')
const navBlock = navStart >= 0 ? client.slice(navStart, client.indexOf('const TAB_META')) : ''
const tabs = [...navBlock.matchAll(/\{ key: '([a-z]+)'/g)].map((match) => match[1])

const apiActions = new Set([...read('src/api.js').matchAll(/action === '([a-zA-Z0-9_.]+)'/g)]
  .map((match) => match[1])
  .filter((action) => action !== 'string'))
const packageJson = JSON.parse(read('package.json'))
const features = read('docs/FEATURES.md')
const readme = read('README.md')

const problems = []
if (tools !== 31) problems.push(`工具数：实际 ${tools}，文档期望 31`)
if (tabs.length !== 8) problems.push(`导航区数：实际 ${tabs.length}（${tabs.join('/')}），文档期望 8`)
if (!features.includes('**31 个工具**') || !features.includes('**8 个导航区（总览 + 7 个功能区）**')) {
  problems.push('FEATURES.md 开头的工具/导航区数字未同步')
}
if (!features.includes(`\`${packageJson.version}\``)) problems.push(`FEATURES.md 适用版本未写 ${packageJson.version}`)
if (!readme.includes('共 31 个')) problems.push('README.md 工具数量未同步（期望「共 31 个」）')
if (!readme.includes('七个功能区')) problems.push('README.md 管理页数量未同步（期望「七个功能区」）')
if (apiActions.size < 100) problems.push(`api.js action 数异常：${apiActions.size}`)

// 测试数字：文档只从 docs/test-counts.json 取数；文件数变了说明该重跑 update-test-counts.mjs。
let counts = null
try {
  counts = JSON.parse(read('docs/test-counts.json'))
} catch {
  problems.push('缺少 docs/test-counts.json（跑 scripts/update-test-counts.mjs 生成）')
}
if (counts) {
  const jsTestFiles = readdirSync(join(ROOT, 'test')).filter((name) => name.endsWith('.test.js')).length
  if (!readme.includes(`# ${counts.js} 项 JS 单元测试`)) {
    problems.push(`README 的 JS 测试数字与 test-counts.json 不一致（应为 ${counts.js}）`)
  }
  if (!features.includes(`${counts.js} 项 JS 单元测试`)) {
    problems.push(`FEATURES 的 JS 测试数字与 test-counts.json 不一致（应为 ${counts.js}）`)
  }
  if (counts.files?.js !== jsTestFiles) {
    problems.push(`JS 测试文件数变了：${counts.files?.js} -> ${jsTestFiles}；跑完测试后执行 scripts/update-test-counts.mjs --js <用例数>`)
  }
}

if (problems.length) {
  console.error('文档/代码不一致：')
  for (const problem of problems) console.error(`- ${problem}`)
  process.exitCode = 1
} else {
  console.log(`文档一致：${tools} 个工具、${tabs.length} 个主页签、${apiActions.size} 个 API action、版本 ${packageJson.version}`)
}

#!/usr/bin/env node
/**
 * 更新文档里的测试数字（README / FEATURES / HANDOFF）并写入 docs/test-counts.json。
 *
 * 用法：
 *   node scripts/update-test-counts.mjs --js 896 --bridge 138
 *
 * 只改数字，不动其他文字；改完跑 node scripts/verify-docs.mjs 复核。
 */

import { existsSync, readFileSync, readdirSync, writeFileSync } from 'node:fs'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..')
const read = (file) => readFileSync(join(ROOT, file), 'utf8')
const write = (file, text) => writeFileSync(join(ROOT, file), text, 'utf8')

function arg(name) {
  const index = process.argv.indexOf(`--${name}`)
  if (index < 0) return null
  const value = Number(process.argv[index + 1])
  return Number.isFinite(value) && value > 0 ? Math.round(value) : null
}

const js = arg('js')
const bridge = 0
if (!js) {
  console.error('用法：node scripts/update-test-counts.mjs --js <JS 用例数>')
  process.exit(1)
}

const jsFiles = readdirSync(join(ROOT, 'test')).filter((name) => name.endsWith('.test.js')).length
const bridgeFiles = 0

const changes = []
function replace(file, pattern, replacement, label) {
  if (!existsSync(join(ROOT, file))) return // 可选文档（如 HANDOFF）不在时跳过
  const before = read(file)
  const after = before.replace(pattern, replacement)
  if (after !== before) {
    write(file, after)
    changes.push(`${file}: ${label}`)
  }
}

replace('README.md', /# \d+ 项 JS 单元测试/, `# ${js} 项 JS 单元测试`, `JS ${js}`)
replace('docs/FEATURES.md', /# \d+ 项 JS 单元测试/, `# ${js} 项 JS 单元测试`, `JS ${js}`)

const payload = {
  js,
  bridge,
  files: { js: jsFiles, bridge: bridgeFiles },
  generatedAt: new Date().toISOString(),
}
write('docs/test-counts.json', `${JSON.stringify(payload, null, 2)}\n`)

console.log(changes.length ? `已更新：\n- ${changes.join('\n- ')}` : '数字没变，无需改动。')
console.log(`文件数：JS ${jsFiles}，桥 ${bridgeFiles}`)

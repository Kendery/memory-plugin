#!/usr/bin/env node
/**
 * 损坏记忆文件（*.broken-*）的只读检查与恢复。
 *
 * 用法：
 *   node scripts/recover-broken.mjs --root <数据根> [--list]
 *   node scripts/recover-broken.mjs --root <数据根> --from <*.broken-*> --out <新目录> [--force]
 *
 * 设计：只写新目录，绝不覆盖线上库；解析失败就明确报错，不猜内容。
 */

import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { homedir } from 'node:os'
import { basename, join, resolve } from 'node:path'

import { listBrokenFiles } from '../src/store/layout.js'
import { parseJsonText } from '../src/jsonx.js'

function arg(name) {
  const index = process.argv.indexOf(name)
  return index === -1 ? '' : String(process.argv[index + 1] ?? '').trim()
}

const root = resolve(arg('--root') || join(process.env.DSH_HOME || join(homedir(), '.dsh'), 'storages', 'dsh-memory'))
const from = arg('--from')
const out = arg('--out')
const force = process.argv.includes('--force')

if (process.argv.includes('--help') || process.argv.includes('-h')) {
  console.log(`用法：
  node scripts/recover-broken.mjs --root <数据根> [--list]
  node scripts/recover-broken.mjs --root <数据根> --from <*.broken-*> --out <新目录> [--force]

只写新目录，不覆盖线上库。解析失败会报错，不会猜内容。`)
  process.exit(0)
}

const broken = listBrokenFiles(root)
if (!from) {
  if (!broken.count) {
    console.log(`没有发现损坏文件（${root}）`)
    process.exit(0)
  }
  console.log(`发现 ${broken.count} 个损坏文件（${root}）：`)
  for (const file of broken.files) {
    let parseable = '不可解析'
    try {
      const parsed = parseJsonText(readFileSync(file.path, 'utf8'))
      parseable = Array.isArray(parsed?.items) ? `可解析，${parsed.items.length} 条` : '可解析，但缺少 items 数组'
    } catch { /* 保持不可解析 */ }
    console.log(`- ${file.name} · ${file.bytes} 字节 · ${new Date(file.mtime).toLocaleString()} · ${parseable}`)
  }
  console.log('\n恢复：加 --from <上面某个文件名> --out <新目录>（默认写 <新目录>/memories.json）')
  process.exit(0)
}

const source = existsSync(resolve(from)) ? resolve(from) : join(root, basename(from))
if (!existsSync(source)) {
  console.error(`找不到损坏文件：${source}`)
  process.exit(1)
}
if (!out) {
  console.error('恢复需要 --out <新目录>；不会写线上库。')
  process.exit(1)
}

let parsed
try {
  parsed = parseJsonText(readFileSync(source, 'utf8'))
} catch (error) {
  console.error(`解析失败：${error?.message ?? error}。请保留原文件，手工检查后再恢复。`)
  process.exit(1)
}
if (!Array.isArray(parsed?.items)) {
  console.error('文件不是 dsh-memory 记忆格式（缺少 items 数组）。')
  process.exit(1)
}

const targetDir = resolve(out)
const target = join(targetDir, 'memories.json')
if (existsSync(target) && !force) {
  console.error(`目标已存在：${target}；加 --force 才会覆盖。`)
  process.exit(1)
}
mkdirSync(targetDir, { recursive: true })
writeFileSync(target, `${JSON.stringify({ version: 1, items: parsed.items }, null, 2)}\n`, { encoding: 'utf8', mode: 0o600 })
console.log(`已恢复 ${parsed.items.length} 条到 ${target}（未改线上库）`)

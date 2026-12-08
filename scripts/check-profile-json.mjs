#!/usr/bin/env node
/**
 * 检查 DSH profile 的 package.json 是否带 UTF-8 BOM。
 *
 * 背景：dsh-app-boot 的 readProfileManifest() 直接 JSON.parse(readFileSync(...))，
 * 不剥 BOM。profile 的 package.json 一旦被写成「UTF-8 带 BOM」（常见于
 * PowerShell 5.1 的 Set-Content -Encoding UTF8、[Text.Encoding]::UTF8 等写法），
 * `dsh --profile sdk` 会在启动第一秒报
 *   SyntaxError: Unexpected token '\uFEFF'
 * 微信桥拉不起 SDK runtime 就退出，页面一直显示「已开 · 桥未运行」。
 *
 * 用法：
 *   node scripts/check-profile-json.mjs                    # 只检查，发现问题 exit 1
 *   node scripts/check-profile-json.mjs --fix              # 去掉 BOM（只删 3 字节，正文不动）
 *   node scripts/check-profile-json.mjs --home <DSH_HOME>
 */
import { existsSync, readdirSync, readFileSync, writeFileSync } from 'node:fs'
import { homedir } from 'node:os'
import { join } from 'node:path'

const BOM = [0xef, 0xbb, 0xbf]
const argv = process.argv.slice(2)
const fix = argv.includes('--fix')
const homeFlag = argv.indexOf('--home')
const home = homeFlag >= 0 && argv[homeFlag + 1]
  ? argv[homeFlag + 1]
  : (process.env.DSH_HOME || join(homedir(), '.dsh'))
const profilesDir = join(home, 'profiles')

function hasBom(buf) {
  return buf.length >= 3 && buf[0] === BOM[0] && buf[1] === BOM[1] && buf[2] === BOM[2]
}

if (!existsSync(profilesDir)) {
  console.log(`没有找到 profile 目录：${profilesDir}`)
  process.exit(0)
}

let checked = 0
let bomFound = 0
let broken = 0
let fixed = 0

for (const entry of readdirSync(profilesDir, { withFileTypes: true })) {
  if (!entry.isDirectory()) continue
  const file = join(profilesDir, entry.name, 'package.json')
  if (!existsSync(file)) continue
  checked += 1
  const raw = readFileSync(file)
  const withBom = hasBom(raw)
  if (withBom) bomFound += 1
  const text = withBom ? raw.slice(3).toString('utf8') : raw.toString('utf8')
  let ok = true
  try {
    const parsed = JSON.parse(text)
    ok = Boolean(parsed && typeof parsed === 'object')
  } catch (error) {
    ok = false
    console.log(`✗ ${entry.name}: JSON 也坏了（${error.message}）`)
    broken += 1
  }
  if (!withBom) {
    if (ok) console.log(`✓ ${entry.name}: 无 BOM`)
    continue
  }
  if (fix && ok) {
    // 只删 BOM 的三个字节，保留原文件的换行/缩进/末尾格式。
    writeFileSync(file, raw.slice(3))
    fixed += 1
    console.log(`~ ${entry.name}: 已去掉 BOM`)
  } else {
    console.log(`! ${entry.name}: 带 UTF-8 BOM，dsh 会 JSON.parse 失败${ok ? '' : '（且内容异常）'}`)
  }
}

console.log('')
console.log(`检查 ${checked} 个 profile，BOM ${bomFound} 个，修复 ${fixed} 个${broken ? `，坏 JSON ${broken} 个` : ''}。`)

if (bomFound > 0 && !fix) {
  console.log('用 --fix 去掉 BOM（只删 BOM 字节，不改内容），然后重启桌面端/桥。')
  process.exit(1)
}
process.exit(broken > 0 ? 1 : 0)

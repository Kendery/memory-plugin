/**
 * T5：生成内置资产 hash manifest。
 *
 * 只收录「运行时真正读取、且应当与安装包一致」的文件：
 *   - docs/persona-cards.json（默认角色卡）
 *   - bundles/cordis.patch.yml（插件接线）
 *
 * 用法：node scripts/gen-assets-manifest.mjs
 * 修改上述资产后必须重跑，否则 assets.status 会报 hash 不一致。
 */

import { createHash } from 'node:crypto'
import { readFileSync, readdirSync, writeFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'

const ROOT = dirname(dirname(fileURLToPath(import.meta.url)))
const FIXED = ['docs/persona-cards.json', 'bundles/cordis.patch.yml']
const WALK_DIRS = []
const MANIFEST = 'bundles/assets-manifest.json'

function walk(dir, out = []) {
  for (const entry of readdirSync(join(ROOT, dir), { withFileTypes: true })) {
    if (entry.name === '__pycache__' || entry.name.endsWith('.pyc')) continue
    const rel = `${dir}/${entry.name}`
    if (entry.isDirectory()) walk(rel, out)
    else if (entry.isFile()) out.push(rel)
  }
  return out
}

/** 与 src/builtin-assets.js 保持一致：manifest 按 LF 计算，Windows CRLF 不影响。 */
function normalizedBytes(buffer) {
  if (!buffer.includes(0x0d)) return buffer
  return Buffer.from(buffer.toString('utf8').replace(/\r\n/g, '\n'), 'utf8')
}

const files = [...FIXED, ...WALK_DIRS.flatMap((dir) => walk(dir))]
  .sort()
  .map((path) => {
    const buffer = normalizedBytes(readFileSync(join(ROOT, path)))
    return {
      path,
      bytes: buffer.length,
      sha256: createHash('sha256').update(buffer).digest('hex'),
    }
  })

const manifest = {
  format: 'dsh-memory-assets',
  version: 1,
  generatedAt: new Date().toISOString(),
  roots: ['docs/', 'bundles/'],
  total: files.length,
  files,
}

writeFileSync(join(ROOT, MANIFEST), `${JSON.stringify(manifest, null, 2)}\n`, 'utf8')
const bytes = files.reduce((sum, file) => sum + file.bytes, 0)
console.log(`wrote ${MANIFEST}: ${files.length} files / ${bytes} bytes`)
for (const file of files) console.log(`  ${file.sha256.slice(0, 12)}  ${file.path}`)

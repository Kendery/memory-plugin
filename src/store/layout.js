/**
 * 存储布局探测（P0-1）。
 *
 * 背景：`storageLayout` 默认是 single，真实库却已经切到 physical（数据在
 * `owner/`、`contacts/` 等目录）。如果配置被覆盖/漏写，single store 只会去读
 * 根目录的 `memories.json`——数据其实在，但页面看起来像空库，用户可能以为
 * 数据丢了并继续写新库。
 *
 * 这里在打开 store 之前做一次只读探测，优先级：
 *   1. 配置 physical → physical（即使只找到旧单文件，也按 physical 打开，旧文件只读兜底）；
 *   2. 目录里存在物理分目录 → physical（无论配置写的是 single 还是缺省）；
 *   3. 否则 single。
 *
 * 返回 warning 由调用方写进 options.warnings，doctor/页面能看到原因。
 */

import { existsSync, readdirSync, statSync } from 'node:fs'
import { dirname, join, resolve } from 'node:path'

function hasPhysicalLayout(dir) {
  return [
    join(dir, 'owner', 'memories.json'),
    join(dir, 'shared', 'core.json'),
    join(dir, 'contacts'),
    join(dir, 'rooms'),
  ].some((path) => existsSync(path))
}

/**
 * @param {{ path: string, requested?: 'single'|'physical', explicit?: boolean }} options
 * @returns {{ layout: 'single'|'physical', warning: string }}
 */
export function detectStorageLayout({ path, requested = 'single', explicit = false } = {}) {
  if (!path) throw new Error('detectStorageLayout: 缺少 path')
  const file = resolve(String(path))
  const dir = dirname(file)
  const single = existsSync(file)
  const physical = hasPhysicalLayout(dir)

  if (requested === 'physical') {
    return {
      layout: 'physical',
      warning: !physical && single
        ? '配置为 physical，但只找到旧单文件 memories.json；已按 physical 打开，旧文件只读兜底'
        : '',
    }
  }

  if (physical) {
    const both = single
    const warning = both
      ? '同时发现旧单文件 memories.json 与物理分目录，已按 physical 打开（旧单文件只读兜底）'
      : (explicit
        ? '配置为 single，但根目录没有 memories.json、发现了物理分目录数据；为避免看起来像空库，已按 physical 打开'
        : '未显式配置 storageLayout，检测到物理分目录数据；已按 physical 打开')
    return { layout: 'physical', warning }
  }

  return { layout: 'single', warning: '' }
}

/**
 * 列出数据根里被 store 改名留证的损坏文件（`*.broken-*`）。
 * 这些文件不能静默消失：doctor/状态卡要提示，备份要带上，legacy 清理按保留策略处理。
 */
export function listBrokenFiles(root) {
  const base = resolve(String(root))
  const rows = []
  let names = []
  try {
    names = readdirSync(base)
  } catch {
    return { root: base, count: 0, files: [] }
  }
  for (const name of names) {
    if (!/\.broken[-.]/i.test(name)) continue
    const file = join(base, name)
    let stat
    try { stat = statSync(file) } catch { continue }
    if (!stat.isFile()) continue
    rows.push({
      name,
      path: file,
      bytes: stat.size,
      mtime: stat.mtimeMs,
      base: name.slice(0, name.search(/\.broken[-.]/i)),
    })
  }
  rows.sort((a, b) => b.mtime - a.mtime)
  return { root: base, count: rows.length, files: rows }
}

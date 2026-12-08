/**
 * legacy 归档清理：`memories.json.legacy-*`、`personas.json.legacy-*`、`*.bak-*`。
 *
 * 策略：
 *   - 同一基文件的最新一份永远保留（最近回滚点）；
 *   - 同一基文件的最老一份也永远保留（迁移前原始回滚点）；
 *   - 其余超过 keepDays 天才删；
 *   - 只扫数据根目录的文件，不碰 backups/、exports/ 与当前数据文件。
 *
 * 默认只做 plan（dry-run）；`runLegacyCleanup({ write:true })` 才删，并写
 * `legacy-cleanup-<stamp>.json`（含 sha256）留痕。
 */

import { createHash } from 'node:crypto'
import { existsSync, readFileSync, readdirSync, rmSync, statSync, writeFileSync } from 'node:fs'
import { join, resolve } from 'node:path'

const DAY = 86_400_000
const ARCHIVE_PATTERN = /\.(legacy|bak|broken)[-.]/i
/** 数据根标记：防止 --root 指错目录时把别人的 *.bak 当归档清掉。 */
const ROOT_MARKERS = ['settings.json', 'memories.json', 'personas.json', 'owner', 'contacts']

function rootMarker(base) {
  return ROOT_MARKERS.find((name) => existsSync(join(base, name))) || ''
}

function assertDataRoot(base) {
  const marker = rootMarker(base)
  if (!marker) {
    throw new Error(`拒绝清理：不是 dsh-memory 数据根（缺少 settings.json / memories.json / owner 等标记）：${base}`)
  }
  return marker
}

function baseNameOf(name) {
  const legacy = name.search(/\.legacy[-.]/i)
  const bak = name.search(/\.bak[-.]/i)
  const broken = name.search(/\.broken[-.]/i)
  const cut = [legacy, bak, broken].filter((index) => index >= 0).sort((a, b) => a - b)[0]
  return cut === undefined ? '' : name.slice(0, cut)
}

function sha256(file) {
  try {
    return createHash('sha256').update(readFileSync(file)).digest('hex')
  } catch {
    return ''
  }
}

/**
 * @param {{ root: string, days?: number, now?: Function }} options
 * @returns {{ root: string, keepDays: number, total: number, deleteCount: number,
 *   deleteBytes: number, keepCount: number, rows: Array<object> }}
 */
export function planLegacyCleanup({ root, days = 30, now = () => Date.now() } = {}) {
  if (!root) throw new Error('planLegacyCleanup: 缺少 root')
  const base = resolve(String(root))
  if (!existsSync(base)) throw new Error(`数据根不存在：${base}`)
  const keepDays = Math.max(1, Number(days) || 30)
  const at = Number(now()) || Date.now()
  const archives = []
  for (const name of readdirSync(base)) {
    if (!ARCHIVE_PATTERN.test(name)) continue
    const key = baseNameOf(name)
    if (!key) continue
    const path = join(base, name)
    let stat
    try { stat = statSync(path) } catch { continue }
    if (!stat.isFile()) continue
    archives.push({
      name,
      base: key,
      path,
      bytes: stat.size,
      mtime: stat.mtimeMs,
      ageDays: (at - stat.mtimeMs) / DAY,
    })
  }

  archives.sort((left, right) => left.base.localeCompare(right.base) || right.mtime - left.mtime)
  // 没有归档时不用判定数据根（空目录也安全返回 0）；有东西要删时必须确认根目录。
  const marker = archives.length ? assertDataRoot(base) : rootMarker(base)

  const byBase = new Map()
  for (const row of archives) {
    if (!byBase.has(row.base)) byBase.set(row.base, [])
    byBase.get(row.base).push(row)
  }
  const rows = []
  for (const list of byBase.values()) {
    list.sort((a, b) => b.mtime - a.mtime)
    list.forEach((row, index) => {
      const newest = index === 0
      const anchor = list.length > 1 && index === list.length - 1
      const expired = row.ageDays > keepDays
      const action = newest ? 'keep-newest' : (anchor ? 'keep-anchor' : (expired ? 'delete' : 'keep-young'))
      rows.push({ ...row, newest, anchor, expired, action })
    })
  }
  rows.sort((a, b) => a.base.localeCompare(b.base) || b.mtime - a.mtime)
  const toDelete = rows.filter((row) => row.action === 'delete')
  return {
    root: base,
    marker,
    keepDays,
    total: rows.length,
    deleteCount: toDelete.length,
    deleteBytes: toDelete.reduce((sum, row) => sum + row.bytes, 0),
    keepCount: rows.length - toDelete.length,
    rows,
  }
}

/**
 * @param {{ root: string, days?: number, now?: Function, write?: boolean }} options
 */
export function runLegacyCleanup({ root, days = 30, now = () => Date.now(), write = false } = {}) {
  const plan = planLegacyCleanup({ root, days, now })
  if (!write) return { ok: true, dryRun: true, ...plan }
  const at = Number(now()) || Date.now()
  const stamp = new Date(at).toISOString().replace(/[:.]/g, '-')
  const manifest = {
    format: 'dsh-memory-legacy-cleanup',
    version: 1,
    at,
    root: plan.root,
    keepDays: plan.keepDays,
    deleted: [],
    kept: plan.rows.filter((row) => row.action !== 'delete')
      .map((row) => ({ name: row.name, action: row.action, ageDays: Number(row.ageDays.toFixed(2)) })),
  }
  let failed = 0
  for (const row of plan.rows) {
    if (row.action !== 'delete') continue
    const digest = sha256(row.path)
    try {
      rmSync(row.path, { force: true })
      manifest.deleted.push({ name: row.name, bytes: row.bytes, sha256: digest, mtime: row.mtime })
    } catch (error) {
      failed += 1
      manifest.errors = [...(manifest.errors ?? []), { name: row.name, error: String(error?.message ?? error) }]
    }
  }
  const manifestPath = join(plan.root, `legacy-cleanup-${stamp}.json`)
  try {
    writeFileSync(manifestPath, `${JSON.stringify(manifest, null, 2)}\n`, { encoding: 'utf8', mode: 0o600 })
  } catch { /* 清单写失败不影响删除结果返回 */ }
  return {
    ok: failed === 0,
    dryRun: false,
    root: plan.root,
    keepDays: plan.keepDays,
    deleted: manifest.deleted.length,
    failed,
    bytes: manifest.deleted.reduce((sum, row) => sum + row.bytes, 0),
    manifestPath,
  }
}

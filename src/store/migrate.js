/**
 * 0.28 物理分目录迁移（单文件 → owner/shared/contacts/rooms）。
 *
 * 设计原则：
 *   - 默认只做 dry-run；显式 write=true 才落盘；
 *   - 先写 staging，逐条校验（count/id/text hash）通过后再原子搬进正式目录；
 *   - 旧 memories.json 改名为 memories.legacy.json，保留回滚点；
 *   - 目标目录已存在时拒绝，避免覆盖线上数据。
 */

import { createHash } from 'node:crypto'
import { copyFileSync, existsSync, mkdirSync, readFileSync, rmSync, statSync, writeFileSync } from 'node:fs'
import { dirname, join, resolve } from 'node:path'

import { parseJsonText, renameWithRetry } from '../jsonx.js'
import { normalizeEntry, normalizeNamespace } from './entry.js'
import { namespaceFilePath } from './paths.js'
import { createPhysicalStore } from './physical.js'
import { withFileLock } from '../fslock.js'

const LAYOUT_DIRS = ['owner', 'shared', 'contacts', 'rooms']

function sha16(value) {
  return createHash('sha256').update(String(value ?? '')).digest('hex').slice(0, 16)
}

function stamp() {
  return new Date().toISOString().replace(/[:.]/g, '-')
}

function readLegacy(file) {
  const parsed = parseJsonText(readFileSync(file, 'utf8'))
  if (!Array.isArray(parsed?.items)) throw new Error(`旧记忆文件缺少 items 数组：${file}`)
  return parsed.items
}

function contactOf(sessionId, contacts) {
  if (!sessionId) return null
  return (contacts ?? []).find((entry) => entry?.sessionId === sessionId) ?? null
}

/**
 * 注册表以 sessionId 为 key，值里不一定带 sessionId；迁移推断统一从 key 补。
 * @param {object} parsed wechat-contacts.json 的解析结果
 * @returns {Array<{sessionId: string}>}
 */
export function contactsFromRegistry(parsed) {
  return Object.entries(parsed?.contacts ?? {}).map(([sessionId, entry]) => ({
    sessionId,
    ...(entry && typeof entry === 'object' ? entry : {}),
  }))
}

/**
 * 旧条目 → namespace。顺序：
 *   1) 已有合法 namespace；
 *   2) global 且 sharedWithContacts=true → shared；
 *   3) session + 注册表命中 → contact:<wxid> / room:<wxid>；
 *   4) 其余 → owner（无法判断的标 legacy 标签）。
 */
export function inferEntryNamespace(raw, contacts = []) {
  const item = normalizeEntry(raw)
  if (!item) return { namespace: '', legacy: false, item: null }
  const known = normalizeNamespace(item.namespace)
  if (known) return { namespace: known, legacy: false, item: { ...item, namespace: known } }
  if (item.scope === 'global' && item.sharedWithContacts === true) {
    return { namespace: 'shared', legacy: false, item: { ...item, namespace: 'shared' } }
  }
  if (item.scope === 'session' && item.sessionId) {
    const entry = contactOf(item.sessionId, contacts)
    if (entry?.kind === 'room') {
      const subject = String(entry.wxid || entry.sessionId || '').trim()
      const namespace = normalizeNamespace(`room:${subject}`)
      if (namespace) return { namespace, legacy: false, item: { ...item, namespace } }
    } else if (entry?.wxid) {
      const namespace = normalizeNamespace(`contact:${entry.wxid}`)
      if (namespace) return { namespace, legacy: false, item: { ...item, namespace } }
    }
  }
  // owner 自己的会话/全局/工作区是明确归属；只有认不出的 wechat-* 会话才标 legacy。
  const unassignedWechat = item.scope === 'session' && String(item.sessionId || '').startsWith('wechat-')
  return { namespace: 'owner', legacy: unassignedWechat, item: { ...item, namespace: 'owner' } }
}

function writeJson(file, payload) {
  mkdirSync(dirname(file), { recursive: true })
  const tmp = `${file}.tmp-${process.pid}-${Math.random().toString(36).slice(2, 8)}`
  writeFileSync(tmp, `${JSON.stringify(payload, null, 2)}\n`, { encoding: 'utf8', mode: 0o600 })
  renameWithRetry(tmp, file)
}

function checkTargets(root) {
  return LAYOUT_DIRS.filter((dir) => existsSync(join(root, dir)))
}

function backupLegacy(root, legacyPath) {
  const dir = join(root, 'backups', `pre-0.28-${stamp()}`)
  mkdirSync(dir, { recursive: true })
  const target = join(dir, 'memories.json')
  copyFileSync(legacyPath, target)
  return target
}

function verifyStaging(stagingRoot, expected) {
  const errors = []
  for (const [namespace, rows] of Object.entries(expected)) {
    const file = namespaceFilePath(stagingRoot, namespace)
    if (!existsSync(file)) {
      errors.push({ namespace, reason: 'missing-file', file })
      continue
    }
    const parsed = parseJsonText(readFileSync(file, 'utf8'))
    const items = Array.isArray(parsed?.items) ? parsed.items : []
    const want = new Map(rows.map((row) => [row.item.id, sha16(row.item.text)]))
    const got = new Map(items.map((row) => [row.id, sha16(row.text)]))
    if (want.size !== got.size) errors.push({ namespace, reason: 'count', want: want.size, got: got.size })
    for (const [id, hash] of want) {
      if (!got.has(id)) errors.push({ namespace, reason: 'missing-id', id })
      else if (got.get(id) !== hash) errors.push({ namespace, reason: 'text-hash', id })
    }
    for (const id of got.keys()) {
      if (!want.has(id)) errors.push({ namespace, reason: 'extra-id', id })
    }
  }
  return errors
}

/**
 * @param {object} options
 * @param {string} options.root 数据根目录
 * @param {string} [options.legacyPath] 旧单文件，默认 <root>/memories.json
 * @param {Array} [options.contacts] 注册表条目（sessionId/wxid/kind）
 * @param {boolean} [options.write=false] 默认 dry-run
 * @returns {object}
 */
export function migratePhysical({ root, legacyPath = '', contacts = [], write = false } = {}) {
  if (!root) throw new Error('migratePhysical: 缺少 root')
  const base = resolve(String(root))
  const legacy = resolve(legacyPath || join(base, 'memories.json'))
  if (!existsSync(legacy)) {
    const existing = checkTargets(base)
    if (existing.length) return { ok: false, reason: 'already-migrated', existing, legacyPath: legacy }
    return { ok: false, reason: 'no-legacy', legacyPath: legacy }
  }
  if (!statSync(legacy).isFile()) return { ok: false, reason: 'legacy-not-file', legacyPath: legacy }

  const rawItems = readLegacy(legacy)
  const groups = new Map()
  let legacyTagged = 0
  for (const raw of rawItems) {
    const inferred = inferEntryNamespace(raw, contacts)
    if (!inferred.item || !inferred.namespace) continue
    const item = inferred.legacy
      ? { ...inferred.item, tags: [...new Set([...(inferred.item.tags ?? []), 'legacy'])] }
      : inferred.item
    if (inferred.legacy) legacyTagged += 1
    if (!groups.has(inferred.namespace)) groups.set(inferred.namespace, [])
    groups.get(inferred.namespace).push({ item, source: inferred.legacy ? 'legacy-owner' : 'inferred' })
  }

  const counts = {}
  for (const [namespace, rows] of groups) counts[namespace] = rows.length
  const plan = {
    ok: true,
    dryRun: !write,
    legacyPath: legacy,
    root: base,
    total: rawItems.length,
    counts,
    legacyTagged,
    targets: Object.keys(counts),
  }
  if (!write) {
    const existing = checkTargets(base)
    if (existing.length) plan.warnings = [`目标目录已存在：${existing.join(', ')}`]
    return plan
  }

  // 迁移期间必须持有与 store 写入相同的 <memories.json>.lock：
  // 否则停写窗口外的 add 会落在被改名走的 legacy 文件里，活动库丢条目。
  return withFileLock(legacy, () => {
  const existing = checkTargets(base)
  if (existing.length) return { ok: false, reason: 'already-migrated', existing, legacyPath: legacy }

  const stageStamp = stamp()
  const staging = join(base, `.migrate-${stageStamp}`)
  let backup = ''
  try {
    mkdirSync(staging, { recursive: true })
    for (const [namespace, rows] of groups) {
      writeJson(namespaceFilePath(staging, namespace), {
        version: 1,
        items: rows.map((row) => row.item),
      })
    }
    const errors = verifyStaging(staging, groups)
    if (errors.length) {
      return { ok: false, reason: 'verify-failed', errors: errors.slice(0, 20), staging }
    }

    backup = backupLegacy(base, legacy)

    // 先确认所有目标都不存在，再逐个搬移；失败时把已搬的挪回 staging。
    const moved = []
    try {
      for (const dir of LAYOUT_DIRS) {
        const source = join(staging, dir)
        if (!existsSync(source)) continue
        renameWithRetry(source, join(base, dir))
        moved.push(dir)
      }
    } catch (error) {
      for (const dir of moved.reverse()) {
        try { renameWithRetry(join(base, dir), join(staging, dir)) } catch { /* 保留现场 */ }
      }
      throw error
    }

    const legacyArchive = `${legacy}.legacy-${stageStamp}`
    renameWithRetry(legacy, legacyArchive)

    const manifest = {
      format: 'dsh-memory-migration',
      version: 1,
      at: Date.now(),
      root: base,
      legacyPath: legacy,
      legacyArchive,
      backup,
      total: rawItems.length,
      legacyTagged,
      counts,
      hashes: Object.fromEntries([...groups].map(([namespace, rows]) => [
        namespace,
        rows.map((row) => ({ id: row.item.id, textHash: sha16(row.item.text) })).slice(0, 500),
      ])),
    }
    const manifestPath = join(base, 'migration-manifest.json')
    writeJson(manifestPath, manifest)
    rmSync(staging, { recursive: true, force: true })

    const check = createPhysicalStore({ root: base, legacyPath: legacy, includeLegacy: false })
    const physicalCount = check.count()
    return {
      ok: physicalCount === rawItems.length,
      reason: physicalCount === rawItems.length ? '' : 'post-count-mismatch',
      dryRun: false,
      manifestPath,
      legacyArchive,
      backup,
      expected: rawItems.length,
      physicalCount,
      counts,
      legacyTagged,
    }
  } catch (error) {
    return { ok: false, reason: 'error', error: String(error?.message ?? error), staging, backup }
  }
  })
}

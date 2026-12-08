/**
 * 0.29 人格迁移：personas.json（单文件）→ 每主体 role.json / persona.json。
 *
 * 原则与 0.28 记忆迁移一致：
 *   - 默认 dry-run，显式 write=true 才落盘；
 *   - 目标文件已存在就拒绝，不覆盖线上数据；
 *   - 先备份旧文件，逐条校验 id/正文 hash，最后才把旧文件改名留档；
 *   - 任何一步失败都不留下半套物理文件（已写的新文件会删掉，旧文件不动）。
 */

import { createHash } from 'node:crypto'
import { copyFileSync, existsSync, mkdirSync, readFileSync, rmSync, statSync, writeFileSync } from 'node:fs'
import { dirname, join, relative, resolve } from 'node:path'

import { parseJsonText, renameWithRetry } from './jsonx.js'
import { normalizePersona, PERSONA_SCHEMA } from './personas.js'
import { roleFilePath } from './store/paths.js'

const ROLE_SCHEMA = 1

function sha16(value) {
  return createHash('sha256').update(String(value ?? '')).digest('hex').slice(0, 16)
}

function stamp() {
  return new Date().toISOString().replace(/[:.]/g, '-')
}

function writeJson(file, payload) {
  mkdirSync(dirname(file), { recursive: true })
  const tmp = `${file}.tmp-${process.pid}-${Math.random().toString(36).slice(2, 8)}`
  writeFileSync(tmp, `${JSON.stringify(payload, null, 2)}\n`, { encoding: 'utf8', mode: 0o600 })
  renameWithRetry(tmp, file)
}

function groupByPrincipal(items) {
  const groups = new Map()
  for (const item of items) {
    const principal = String(item?.principal ?? '').trim() || 'owner'
    if (!groups.has(principal)) groups.set(principal, [])
    groups.get(principal).push(item)
  }
  return groups
}

/**
 * @param {{ root: string, legacyPath?: string, now?: Function }} options
 * @returns {{ ok: boolean, reason?: string, total?: number, counts?: object,
 *   targets?: Array<{ principal: string, file: string, items: number }> }}
 */
export function inspectPersonas({ root, legacyPath = '' } = {}) {
  if (!root) throw new Error('inspectPersonas: 缺少 root')
  const base = resolve(String(root))
  const legacy = resolve(legacyPath || join(base, 'personas.json'))
  const manifestPath = join(base, 'persona-migration-manifest.json')
  if (!existsSync(legacy)) {
    if (existsSync(manifestPath)) return { ok: false, reason: 'already-migrated', manifestPath, legacyPath: legacy }
    return { ok: false, reason: 'no-legacy', legacyPath: legacy }
  }
  const parsed = parseJsonText(readFileSync(legacy, 'utf8'))
  if (!Array.isArray(parsed?.items)) return { ok: false, reason: 'legacy-malformed', legacyPath: legacy }

  const items = parsed.items.map((raw) => normalizePersona(raw)).filter(Boolean)
  const groups = groupByPrincipal(items)
  const targets = []
  for (const [principal, rows] of groups) {
    let file
    try {
      file = roleFilePath(base, principal)
    } catch (error) {
      return { ok: false, reason: 'unsafe-principal', principal, error: String(error?.message ?? error) }
    }
    targets.push({ principal, file: relative(base, file).replace(/\\/g, '/'), filePath: file, items: rows })
  }
  const existing = targets.filter((target) => existsSync(target.filePath)).map((target) => target.file)
  if (existing.length) {
    return { ok: false, reason: 'target-exists', existing, legacyPath: legacy }
  }
  return {
    ok: true,
    legacyPath: legacy,
    root: base,
    total: items.length,
    skipped: parsed.items.length - items.length,
    active: typeof parsed.active === 'string' ? parsed.active : '',
    counts: Object.fromEntries(targets.map((target) => [target.principal, target.items.length])),
    targets: targets.map((target) => ({ principal: target.principal, file: target.file, items: target.items.length })),
    groups,
  }
}

function verify(groups, base) {
  const errors = []
  for (const [principal, rows] of groups) {
    const file = roleFilePath(base, principal)
    if (!existsSync(file)) {
      errors.push({ principal, reason: 'missing-file' })
      continue
    }
    const parsed = parseJsonText(readFileSync(file, 'utf8'))
    const items = Array.isArray(parsed?.items) ? parsed.items : []
    const want = new Map(rows.map((row) => [row.id, sha16(row.text)]))
    const got = new Map(items.map((row) => [row.id, sha16(row.text)]))
    if (want.size !== got.size) errors.push({ principal, reason: 'count', want: want.size, got: got.size })
    for (const [id, hash] of want) {
      if (!got.has(id)) errors.push({ principal, reason: 'missing-id', id })
      else if (got.get(id) !== hash) errors.push({ principal, reason: 'text-hash', id })
    }
    for (const id of got.keys()) {
      if (!want.has(id)) errors.push({ principal, reason: 'extra-id', id })
    }
  }
  return errors
}

/**
 * @param {{ root: string, legacyPath?: string, write?: boolean, now?: Function }} options
 */
export function migratePersonas({ root, legacyPath = '', write = false, now = () => Date.now() } = {}) {
  const plan = inspectPersonas({ root, legacyPath })
  if (!plan.ok) return plan
  const base = plan.root
  if (!write) {
    return {
      ok: true,
      dryRun: true,
      root: base,
      legacyPath: plan.legacyPath,
      total: plan.total,
      skipped: plan.skipped,
      counts: plan.counts,
      targets: plan.targets,
    }
  }

  const stageStamp = stamp()
  const backupDir = join(base, 'backups', `pre-0.29-${stageStamp}`)
  const backup = join(backupDir, 'personas.json')
  const written = []
  try {
    mkdirSync(backupDir, { recursive: true })
    copyFileSync(plan.legacyPath, backup)

    for (const [principal, rows] of plan.groups) {
      const file = roleFilePath(base, principal)
      const doc = { version: ROLE_SCHEMA, principal, items: rows, updatedAt: Number(now()) || Date.now() }
      if (principal === 'owner') doc.active = plan.active || ''
      writeJson(file, doc)
      written.push(file)
    }

    const errors = verify(plan.groups, base)
    if (errors.length) {
      for (const file of written) {
        try { rmSync(file, { force: true }) } catch { /* 回滚失败保留现场 */ }
      }
      return { ok: false, reason: 'verify-failed', errors: errors.slice(0, 20), backup, legacyPath: plan.legacyPath }
    }

    const legacyArchive = `${plan.legacyPath}.legacy-${stageStamp}`
    renameWithRetry(plan.legacyPath, legacyArchive)

    const manifest = {
      format: 'dsh-memory-persona-migration',
      version: 1,
      schema: PERSONA_SCHEMA,
      at: Number(now()) || Date.now(),
      root: base,
      legacyPath: plan.legacyPath,
      legacyArchive,
      backup,
      total: plan.total,
      skipped: plan.skipped,
      counts: plan.counts,
      files: plan.targets.map((target) => target.file),
      hashes: Object.fromEntries([...plan.groups].map(([principal, rows]) => [
        principal,
        rows.slice(0, 200).map((row) => ({ id: row.id, textHash: sha16(row.text) })),
      ])),
    }
    const manifestPath = join(base, 'persona-migration-manifest.json')
    writeJson(manifestPath, manifest)

    return {
      ok: true,
      dryRun: false,
      root: base,
      manifestPath,
      legacyArchive,
      backup,
      total: plan.total,
      counts: plan.counts,
      files: manifest.files,
    }
  } catch (error) {
    for (const file of written) {
      try { rmSync(file, { force: true }) } catch { /* 保留现场 */ }
    }
    return {
      ok: false,
      reason: 'error',
      error: String(error?.message ?? error),
      backup: existsSync(backup) ? backup : '',
      legacyPath: plan.legacyPath,
    }
  }
}

/** 只读：给 doctor/设置页用，不写盘。 */
export function personaStorageStatus(root) {
  const base = resolve(String(root))
  const manifestPath = join(base, 'persona-migration-manifest.json')
  if (!existsSync(manifestPath)) return { migrated: false }
  try {
    const manifest = parseJsonText(readFileSync(manifestPath, 'utf8'))
    return {
      migrated: true,
      at: Number(manifest?.at) || 0,
      total: Number(manifest?.total) || 0,
      files: Array.isArray(manifest?.files) ? manifest.files : [],
      legacyArchive: manifest?.legacyArchive ?? '',
      size: statSync(manifestPath).size,
    }
  } catch {
    return { migrated: false, broken: true }
  }
}

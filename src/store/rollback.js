/**
 * 0.28 物理布局回滚（P0-5）：physical → 单文件。
 *
 * 步骤（确认后）：
 *   1. 备份当前物理目录到 backups/rollback-<stamp>/（整目录搬移，不复制）；
 *   2. 把 memories.json.legacy-* 复制回根目录 memories.json；
 *   3. 写 rollback-manifest.json；
 *   4. 任何一步失败都把已搬的目录搬回原处。
 *
 * 默认 dry-run；调用方必须在停写入（退出桌面端/禁用插件）后执行。
 */

import { copyFileSync, existsSync, mkdirSync, readFileSync, readdirSync, renameSync, rmSync, statSync, writeFileSync } from 'node:fs'
import { dirname, join, resolve } from 'node:path'

import { createPersonaDirectoryStore } from '../persona-directory.js'
import { PERSONA_SCHEMA } from '../personas.js'
import { parseJsonText, renameWithRetry } from '../jsonx.js'

const LAYOUT_DIRS = ['owner', 'shared', 'contacts', 'rooms']

function stamp() {
  return new Date().toISOString().replace(/[:.]/g, '-')
}

function writeJson(file, value) {
  mkdirSync(dirname(file), { recursive: true })
  const tmp = `${file}.tmp-${process.pid}-${Math.random().toString(36).slice(2, 8)}`
  writeFileSync(tmp, `${JSON.stringify(value, null, 2)}\n`, { encoding: 'utf8', mode: 0o600 })
  renameWithRetry(tmp, file)
}

/** 找根目录下最新的 memories.json.legacy-*；没有就返回空串。 */
export function findLegacyFile(root) {
  const base = resolve(String(root))
  let names = []
  try { names = readdirSync(base) } catch { return '' }
  const candidates = names
    .filter((name) => name.startsWith('memories.json.legacy-'))
    .sort()
    .reverse()
  return candidates.length ? join(base, candidates[0]) : ''
}

/** 从 physical role/state 读出人格快照，回滚时合并成 single 的 personas.json。 */
function readPersonaSnapshot(base, legacyPath) {
  const store = createPersonaDirectoryStore(base, { legacyPath: legacyPath || join(base, 'personas.json') })
  return { items: store.list(), active: store.active()?.id || '' }
}

/**
 * @param {{ root: string, legacyPath?: string, confirm?: boolean, now?: Function }} options
 */
export function rollbackPhysical({ root, legacyPath = '', confirm = false, now = () => Date.now() } = {}) {
  if (!root) throw new Error('rollbackPhysical: 缺少 root')
  const base = resolve(String(root))
  if (!existsSync(base) || !statSync(base).isDirectory()) return { ok: false, reason: 'root-missing', root: base }

  const legacy = legacyPath ? resolve(legacyPath) : findLegacyFile(base)
  if (!legacy || !existsSync(legacy)) return { ok: false, reason: 'no-legacy', root: base, legacyPath: legacy }

  // 先确认旧文件可解析，避免回滚到坏文件。
  try {
    const parsed = parseJsonText(readFileSync(legacy, 'utf8'))
    if (!Array.isArray(parsed?.items)) return { ok: false, reason: 'legacy-malformed', legacyPath: legacy }
  } catch (error) {
    return { ok: false, reason: 'legacy-unreadable', legacyPath: legacy, error: String(error?.message ?? error) }
  }

  const target = join(base, 'memories.json')
  if (existsSync(target)) return { ok: false, reason: 'target-exists', target }

  const personaTarget = join(base, 'personas.json')
  let personaSnapshot
  try {
    personaSnapshot = readPersonaSnapshot(base, personaTarget)
  } catch (error) {
    return { ok: false, reason: 'persona-read-failed', error: String(error?.message ?? error) }
  }
  // 已有 personas.json 时不能覆盖；否则回滚会把单文件布局里的人格也一起冲掉。
  if (personaSnapshot.items.length && existsSync(personaTarget)) {
    return { ok: false, reason: 'persona-target-exists', target: personaTarget }
  }

  const present = LAYOUT_DIRS.filter((dir) => existsSync(join(base, dir)))
  const at = Number(now()) || Date.now()
  const backupDir = join(base, 'backups', `rollback-${stamp()}`)

  if (!confirm) {
    return {
      ok: true,
      dryRun: true,
      root: base,
      legacyPath: legacy,
      target,
      backupDir,
      present,
      personas: personaSnapshot.items.length,
      personaTarget: personaSnapshot.items.length ? personaTarget : '',
      note: '这是 dry-run；确认后（先停掉桌面端/插件写入）加 --confirm 执行。',
    }
  }

  const moved = []
  let personaWritten = false
  try {
    mkdirSync(backupDir, { recursive: true })
    for (const dir of present) {
      renameSync(join(base, dir), join(backupDir, dir))
      moved.push(dir)
    }
    copyFileSync(legacy, target)
    // 人格也回到 single 布局：把 role/state 合并成 personas.json，避免回滚后人设消失。
    if (personaSnapshot.items.length) {
      writeJson(personaTarget, {
        version: PERSONA_SCHEMA,
        active: personaSnapshot.active,
        items: personaSnapshot.items,
      })
      personaWritten = true
    }
    const manifest = {
      format: 'dsh-memory-physical-rollback',
      version: 1,
      at,
      root: base,
      legacyPath: legacy,
      target,
      backupDir,
      moved,
      restoredItems: parseJsonText(readFileSync(target, 'utf8')).items.length,
      personas: personaSnapshot.items.length,
      personaTarget: personaWritten ? personaTarget : '',
    }
    writeJson(join(base, 'rollback-manifest.json'), manifest)
    return { ok: true, dryRun: false, ...manifest }
  } catch (error) {
    // 回滚：把搬走的目录搬回去，删掉半成品目标文件。
    for (const dir of moved.reverse()) {
      try { renameSync(join(backupDir, dir), join(base, dir)) } catch { /* 保留现场 */ }
    }
    try { rmSync(target, { force: true }) } catch { /* 可能还没写 */ }
    if (personaWritten) {
      try { rmSync(personaTarget, { force: true }) } catch { /* 保留现场 */ }
    }
    return { ok: false, reason: 'error', error: String(error?.message ?? error), backupDir, moved }
  }
}

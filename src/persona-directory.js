/**
 * 0.29/0.30 人格物理分文件。
 *
 *   owner           → owner/role.json        （active 也存这里）
 *   contact:<wxid>  → contacts/<sid>/role.json
 *   room:<wxid>     → rooms/<sid>/persona.json
 *
 * 0.30 起 `state.json` 是**状态段的权威文件**（section=state 的 traits 与最近演化时间）：
 *   - role.json 只存角色卡、非状态标签、版本；不再重复存状态段；
 *   - 状态命中/休眠只改 state.json，角色文件字节不变；
 *   - 读路径合并两者；state.json 缺失/损坏时回退到 role.json 里的旧状态段，
 *     下一次真实写入会把旧状态段搬进 state.json；
 *   - 群没有一对一状态，stateFilePath 返回空，状态段仍留在 persona.json。
 *
 * 兼容：旧 personas.json 只读合并，第一次写入时把全部条目落到物理文件后改名
 * `personas.json.legacy-<stamp>`。
 */

import { randomBytes } from 'node:crypto'
import { existsSync, mkdirSync, readFileSync, readdirSync, renameSync, rmSync, statSync, writeFileSync } from 'node:fs'
import { dirname, join, relative, resolve } from 'node:path'

import { parseJsonText, renameWithRetry } from './jsonx.js'
import { withFileLock } from './fslock.js'
import {
  createPersonaApi,
  normalizePersona,
  normalizePersonaTrait,
  PERSONA_SCHEMA,
} from './personas.js'
import { roleFilePath, safeSegment, sessionIdForWxid, stateFilePath } from './store/paths.js'

const ROLE_SCHEMA = 1
const STATE_SCHEMA = 2
const MAX_WARNINGS = 50

function stamp() {
  return new Date().toISOString().replace(/[:.]/g, '-')
}

function listDirs(path) {
  try {
    return readdirSync(path, { withFileTypes: true })
      .filter((entry) => entry.isDirectory() && !entry.isSymbolicLink())
      .map((entry) => entry.name)
  } catch {
    return []
  }
}

function writeJsonAtomic(file, value) {
  return withFileLock(file, () => {
  mkdirSync(dirname(file), { recursive: true })
  const tmp = `${file}.tmp-${process.pid}-${randomBytes(3).toString('hex')}`
  const text = `${JSON.stringify(value, null, 2)}\n`
  try {
    if (readFileSync(file, 'utf8') === text) return false
  } catch { /* 文件不存在就写 */ }
  writeFileSync(tmp, text, { encoding: 'utf8', mode: 0o600 })
  renameWithRetry(tmp, file)
  return true
  })
}

function readParsed(file) {
  try { return parseJsonText(readFileSync(file, 'utf8')) } catch { return null }
}

/** 目录名与文件里的 principal 必须对得上，防止错放目录造成跨主体串读。 */
function expectedDirFor(principal) {
  const subject = String(principal).slice(String(principal).indexOf(':') + 1)
  if (!subject) return ''
  try { return safeSegment(sessionIdForWxid(subject)) } catch { return '' }
}

function principalOfItem(item) {
  const value = String(item?.principal ?? '').trim()
  return value || 'owner'
}

function listRoleFiles(root) {
  const out = []
  const ownerFile = roleFilePath(root, 'owner')
  if (existsSync(ownerFile)) out.push({ file: ownerFile, kind: 'owner' })
  for (const dir of listDirs(join(root, 'contacts'))) {
    let segment
    try { segment = safeSegment(dir, { label: '联系人目录' }) } catch { continue }
    if (segment !== dir) continue
    const file = join(root, 'contacts', dir, 'role.json')
    if (existsSync(file)) out.push({ file, kind: 'contact', dir })
  }
  for (const dir of listDirs(join(root, 'rooms'))) {
    let segment
    try { segment = safeSegment(dir, { label: '群目录' }) } catch { continue }
    if (segment !== dir) continue
    const file = join(root, 'rooms', dir, 'persona.json')
    if (existsSync(file)) out.push({ file, kind: 'room', dir })
  }
  return out
}

/** 把一个角色文件读成 { principal, active, items }；坏文件只告警，不阻塞其他主体。 */
function readDoc(parsed, { now, principal, warnings, source }) {
  if (!Array.isArray(parsed?.items)) {
    if (warnings.length < MAX_WARNINGS) warnings.push(`${source}: 缺少 items 数组`)
    return null
  }
  const items = []
  for (const raw of parsed.items) {
    // 归属以文件目录为准：文件被挪错目录也不能把条目读成别的联系人。
    const item = normalizePersona({ ...raw, principal }, { now })
    if (!item) continue
    const claimed = String(raw?.principal ?? '').trim()
    if (claimed && claimed !== principal && warnings.length < MAX_WARNINGS) {
      warnings.push(`${source}: 条目 ${item.id} principal=${claimed}，已按文件目录归到 ${principal}`)
    }
    items.push(item)
  }
  return { principal, items, active: typeof parsed.active === 'string' ? parsed.active : '' }
}

/**
 * 状态文件：{ version, principal, items: [{ roleId, traits, updatedAt, lastEvolvedAt, autoEvolvedAt }] }
 * 读不出来就返回 null（调用方回退到角色文件里的旧状态段）。
 */
function readStateDoc(file, principal, warnings, source, readCached = readParsed) {
  if (!file || !existsSync(file)) return null
  const parsed = readCached(file)
  if (!parsed) {
    if (warnings.length < MAX_WARNINGS) warnings.push(`${source}: 状态文件读取失败，回退到角色文件里的状态段`)
    return null
  }
  const claimed = String(parsed.principal ?? '').trim()
  if (claimed && claimed !== principal) {
    if (warnings.length < MAX_WARNINGS) warnings.push(`${source}: 状态文件 principal=${claimed} 与主体不符，已忽略`)
    return null
  }
  const entries = new Map()
  for (const raw of Array.isArray(parsed.items) ? parsed.items : []) {
    const roleId = String(raw?.roleId ?? '').trim()
    if (!roleId) continue
    const traits = (Array.isArray(raw?.traits) ? raw.traits : [])
      .map((trait) => normalizePersonaTrait(trait))
      .filter((trait) => trait && trait.section === 'state')
    entries.set(roleId, {
      roleId,
      traits,
      updatedAt: Number(raw?.updatedAt) > 0 ? Number(raw.updatedAt) : 0,
      lastEvolvedAt: Number(raw?.lastEvolvedAt) > 0 ? Number(raw.lastEvolvedAt) : 0,
      autoEvolvedAt: Number(raw?.autoEvolvedAt) > 0 ? Number(raw.autoEvolvedAt) : 0,
      file,
    })
  }
  return { principal, entries, items: entries.size, updatedAt: Number(parsed.updatedAt) || 0 }
}

function roleTraitsOf(item) {
  return (item?.traits ?? []).filter((trait) => trait.section !== 'state')
}

function stateTraitsOf(item) {
  return (item?.traits ?? []).filter((trait) => trait.section === 'state')
}

/** 只比较角色侧字段；状态段、updatedAt 这类易变字段不参与，避免状态写入带动角色文件重写。 */
function roleView(item) {
  return {
    id: item?.id ?? '',
    principal: item?.principal ?? '',
    name: item?.name ?? '',
    presetId: item?.presetId ?? '',
    presetHash: item?.presetHash ?? '',
    presetTextHash: item?.presetTextHash ?? '',
    text: item?.text ?? '',
    traits: roleTraitsOf(item),
    versions: item?.versions ?? [],
    lockedUntil: Number(item?.lockedUntil) || 0,
    createdAt: Number(item?.createdAt) || 0,
  }
}

function mergeStateEntry(item, entry, fallbackIds, { canSplit = true } = {}) {
  const roleTraits = roleTraitsOf(item)
  let stateTraits
  if (entry) {
    // 状态文件权威：角色文件里可能还有迁移前的旧副本，一律以状态文件为准。
    stateTraits = entry.traits
  } else {
    stateTraits = stateTraitsOf(item)
    // 群没有 state.json，状态段留在 persona.json 里，不算「待拆分」。
    if (stateTraits.length && canSplit) fallbackIds.add(item.id)
  }
  const stateIds = new Set(stateTraits.map((trait) => trait.id))
  const merged = {
    ...item,
    traits: [...roleTraits.filter((trait) => !stateIds.has(trait.id)), ...stateTraits],
  }
  if (entry) {
    merged.updatedAt = Math.max(Number(item.updatedAt) || 0, Number(entry.updatedAt) || 0)
    merged.lastEvolvedAt = Math.max(Number(item.lastEvolvedAt) || 0, Number(entry.lastEvolvedAt) || 0)
    merged.autoEvolvedAt = Math.max(Number(item.autoEvolvedAt) || 0, Number(entry.autoEvolvedAt) || 0)
  }
  return merged
}

/**
 * @param {string} root 数据根目录
 * @param {{ legacyPath?: string, now?: Function }} options
 */
export function createPersonaDirectoryStore(root, { legacyPath = '', now = () => Date.now() } = {}) {
  const base = resolve(String(root))
  const legacy = resolve(legacyPath || join(base, 'personas.json'))
  let last = null
  // P1-6：人格文件按 mtime+size 缓存解析结果，注入时不再每次全量读+parse。
  const parsedCache = new Map()
  const cacheStats = { hits: 0, misses: 0 }

  function readCached(file) {
    let stat
    try { stat = statSync(file) } catch { parsedCache.delete(file); return null }
    const key = `${stat.mtimeMs}:${stat.size}`
    const cached = parsedCache.get(file)
    if (cached && cached.key === key) {
      cacheStats.hits += 1
      return cached.parsed
    }
    cacheStats.misses += 1
    const parsed = readParsed(file)
    parsedCache.set(file, { key, parsed })
    return parsed
  }

  function read() {
    const warnings = []
    const items = []
    const seen = new Set()
    const files = new Map()
    const stateFiles = new Map()
    const fallbackIds = new Set()
    let active = ''
    for (const { file, kind, dir } of listRoleFiles(base)) {
      const source = relative(base, file).replace(/\\/g, '/')
      const parsed = readCached(file)
      if (!parsed) {
        if (warnings.length < MAX_WARNINGS) warnings.push(`${source}: 读取失败，已跳过`)
        continue
      }
      const claimed = String(parsed.principal ?? '').trim()
      const principal = kind === 'owner' ? 'owner' : claimed
      if (!principal || (kind !== 'owner' && !principal.startsWith(`${kind}:`))) {
        if (warnings.length < MAX_WARNINGS) warnings.push(`${source}: principal 缺失或类型不符，已跳过`)
        continue
      }
      if (kind !== 'owner' && expectedDirFor(principal) !== dir) {
        if (warnings.length < MAX_WARNINGS) warnings.push(`${source}: 目录与 principal 不匹配（${principal}），已跳过`)
        continue
      }
      const doc = readDoc(parsed, { now, principal, warnings, source })
      if (!doc) continue
      files.set(file, doc)

      const stateFile = stateFilePath(base, principal)
      const stateSource = stateFile ? relative(base, stateFile).replace(/\\/g, '/') : ''
      const stateDoc = readStateDoc(stateFile, principal, warnings, stateSource, readCached)
      if (stateDoc) stateFiles.set(file, stateDoc)

      for (const item of doc.items) {
        if (seen.has(item.id)) {
          if (warnings.length < MAX_WARNINGS) warnings.push(`${source}: 重复人格 id ${item.id}，保留先读到的`)
          continue
        }
        seen.add(item.id)
        items.push(mergeStateEntry(item, stateDoc?.entries.get(item.id) ?? null, fallbackIds, { canSplit: Boolean(stateFile) }))
      }
      if (kind === 'owner' && doc.active && doc.items.some((item) => item.id === doc.active && item.principal === 'owner')) {
        active = doc.active
      }
    }

    // 旧 personas.json 只读合并；id 已落物理文件时物理版本优先。
    let legacyCount = 0
    const legacyIds = new Set()
    if (existsSync(legacy)) {
      const parsed = readCached(legacy)
      if (!Array.isArray(parsed?.items)) {
        if (parsed && warnings.length < MAX_WARNINGS) warnings.push('personas.json: 缺少 items 数组')
      } else {
        for (const raw of parsed.items) {
          const item = normalizePersona(raw, { now })
          if (!item || seen.has(item.id)) continue
          seen.add(item.id)
          legacyIds.add(item.id)
          legacyCount += 1
          items.push(item)
        }
        const legacyActive = typeof parsed.active === 'string' ? parsed.active : ''
        if (!active && legacyActive && items.some((item) => item.id === legacyActive && item.principal === 'owner')) {
          active = legacyActive
        }
      }
    }

    // 联系人/群按产品约定只有一个子助手角色。升级窗口里旧进程可能再生成一份，
    // 这里按「物理文件优先」只留第一条，避免同一联系人在页面上出现两个角色。
    const seenPrincipal = new Set()
    const deduped = []
    for (const item of items) {
      if (item.principal !== 'owner') {
        if (seenPrincipal.has(item.principal)) {
          if (warnings.length < MAX_WARNINGS) warnings.push(`主体 ${item.principal} 有多条人格，保留先读到的 ${deduped.find((entry) => entry.principal === item.principal)?.id ?? ''}`)
          continue
        }
        seenPrincipal.add(item.principal)
      }
      deduped.push(item)
    }

    last = {
      version: PERSONA_SCHEMA,
      active,
      items: deduped,
      files,
      stateFiles,
      fallbackIds,
      legacyIds,
      legacyCount,
      warnings,
    }
    return last
  }

  /**
   * 全量落盘：角色文件只存非状态段，状态段写 state.json。
   * prev 用来复用未变化的角色文件、找出被删掉的主体。
   */
  function write(next, prev) {
    const prevDocs = prev?.files ?? new Map()
    const prevStateDocs = prev?.stateFiles ?? new Map()
    const prevMerged = new Map((prev?.items ?? []).map((item) => [item.id, item]))
    const prevFallback = prev?.fallbackIds ?? new Set()

    const groups = new Map()
    for (const item of next.items) {
      const principal = principalOfItem(item)
      if (!groups.has(principal)) groups.set(principal, [])
      groups.get(principal).push(item)
    }

    const writtenRole = new Set()
    for (const [principal, items] of groups) {
      const file = roleFilePath(base, principal)
      const prevDoc = prevDocs.get(file)
      const prevStored = new Map((prevDoc?.items ?? []).map((item) => [item.id, item]))
      const prevStateDoc = prevStateDocs.get(file)
      const storedItems = []
      const stateEntries = []

      for (const item of items) {
        const prevItem = prevMerged.get(item.id)
        const stored = prevStored.get(item.id)
        const prevState = prevStateDoc?.entries?.get(item.id) ?? null

        const roleChanged = !stored
          || prevFallback.has(item.id)
          || roleTraitsOf(stored).length !== (stored.traits ?? []).length
          || !prevItem
          || JSON.stringify(roleView(item)) !== JSON.stringify(roleView(stored))
        const storedItem = roleChanged
          ? { ...item, traits: roleTraitsOf(item) }
          : stored

        // 角色文件里没存过状态段时，不能凭 prevItem 判断「状态没变」——那只是回退读出来的。
        const previousStateTraits = stored && (stored.traits ?? []).some((trait) => trait.section === 'state')
          ? stateTraitsOf(prevItem)
          : (prevState?.traits ?? [])
        const nextStateTraits = stateTraitsOf(item)
        const stateChanged = JSON.stringify(nextStateTraits) !== JSON.stringify(previousStateTraits)
        let entry = prevState
        if (stateChanged || !entry) {
          entry = nextStateTraits.length
            ? {
              roleId: item.id,
              traits: nextStateTraits,
              updatedAt: Number(item.updatedAt) || 0,
              lastEvolvedAt: Number(item.lastEvolvedAt) || 0,
              autoEvolvedAt: Number(item.autoEvolvedAt) || 0,
            }
            : null
        }
        storedItems.push(storedItem)
        if (entry) stateEntries.push(entry)
      }

      const roleDoc = {
        version: ROLE_SCHEMA,
        principal,
        items: storedItems,
        updatedAt: storedItems.reduce((max, item) => Math.max(max, Number(item.updatedAt) || 0), 0),
      }
      if (principal === 'owner') roleDoc.active = next.active || ''
      writeJsonAtomic(file, roleDoc)
      writtenRole.add(file)

      const stateFile = stateFilePath(base, principal)
      if (stateFile) {
        if (!stateEntries.length) {
          rmSync(stateFile, { force: true })
        } else {
          writeJsonAtomic(stateFile, {
            version: STATE_SCHEMA,
            principal,
            items: stateEntries,
            updatedAt: stateEntries.reduce((max, entry) => Math.max(max, Number(entry.updatedAt) || 0), 0),
          })
        }
      }
    }

    for (const [file, doc] of prevDocs) {
      if (writtenRole.has(file)) continue
      // 人格被删/主体被清：只删自己的角色文件和状态文件，同目录 memories.json 不动。
      rmSync(file, { force: true })
      const stateFile = doc?.principal ? stateFilePath(base, doc.principal) : ''
      if (stateFile) rmSync(stateFile, { force: true })
    }

    // 旧条目已全部落物理文件，旧文件改名留痕，后续不再参与读取。
    if (prev?.legacyIds?.size) {
      try {
        renameSync(legacy, `${legacy}.legacy-${stamp()}`)
      } catch { /* 改名失败下次写入再试；物理版本已优先，不会串数据 */ }
    }
    last = read()
  }

  function status() {
    const snapshot = read()
    const files = [...snapshot.files].map(([file, doc]) => ({
      path: relative(base, file).replace(/\\/g, '/'),
      principal: doc.principal,
      items: doc.items.length,
    }))
    const states = [...snapshot.stateFiles].map(([, doc]) => {
      const file = stateFilePath(base, doc.principal)
      return {
        path: file ? relative(base, file).replace(/\\/g, '/') : '',
        principal: doc.principal,
        items: doc.entries.size,
        traits: [...doc.entries.values()].reduce((sum, entry) => sum + entry.traits.length, 0),
      }
    })
    return {
      layout: 'physical',
      root: base,
      path: base,
      legacyPath: legacy,
      legacy: existsSync(legacy),
      legacyCount: snapshot.legacyCount,
      subjects: files.length,
      files,
      states,
      stateFallback: snapshot.fallbackIds.size,
      cache: { hits: cacheStats.hits, misses: cacheStats.misses, files: parsedCache.size },
      warnings: snapshot.warnings,
    }
  }

  const api = createPersonaApi({ path: base, layout: 'physical', read, write }, { now })
  api.status = status
  return api
}

export { ROLE_SCHEMA, STATE_SCHEMA }

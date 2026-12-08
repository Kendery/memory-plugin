/**
 * 0.28 物理分目录存储。
 *
 * 两种模式：
 *   - readOnly=true：只读双读，用于迁移诊断/演练；写入方法明确抛 read-only。
 *   - readOnly=false：按 namespace 路由到独立 JSON 文件，写方法可用；旧单文件只读合并。
 *
 * 目录规则见 ./paths.js；旧文件默认 <root>/memories.json。
 */

import { existsSync, readFileSync, readdirSync, statSync } from 'node:fs'
import { join, resolve, sep } from 'node:path'

import { parseJsonText } from '../jsonx.js'
import { normalizeEntry, normalizeNamespace } from './entry.js'
import { namespaceFilePath, safeSegment } from './paths.js'
import { createJsonStore } from './json.js'
import { searchItems } from '../score.js'

const MAX_WARNINGS = 50

function isDirectory(path) {
  try {
    return statSync(path).isDirectory()
  } catch {
    return false
  }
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

function readItems(file, { now, expectedNamespace = '', source = '', warnings = [] } = {}) {
  if (!existsSync(file)) return []
  let parsed
  try {
    parsed = parseJsonText(readFileSync(file, 'utf8'))
  } catch (error) {
    if (warnings.length < MAX_WARNINGS) warnings.push(`${source || file}: 读取失败（${error?.message ?? error}）`)
    return []
  }
  if (!Array.isArray(parsed?.items)) {
    if (warnings.length < MAX_WARNINGS) warnings.push(`${source || file}: 缺少 items 数组`)
    return []
  }
  const out = []
  for (const raw of parsed.items) {
    const item = normalizeEntry(raw, { now })
    if (!item) continue
    const namespace = normalizeNamespace(item.namespace) || expectedNamespace
    out.push({ item: { ...item, namespace }, source, file })
  }
  return out
}

function assertInside(root, path) {
  const full = resolve(path)
  return full === root || full.startsWith(`${root}${sep}`)
}

export function createPhysicalStore({
  root,
  legacyPath = '',
  includeLegacy = true,
  inferNamespace = null,
  now = () => Date.now(),
  readOnly = true,
} = {}) {
  if (!root) throw new Error('createPhysicalStore: 缺少 root')
  const base = resolve(String(root))
  const legacy = resolve(legacyPath || join(base, 'memories.json'))
  const warnings = []
  const fileStores = new Map()

  function physicalFiles() {
    const files = []
    for (const [namespace, file] of [
      ['owner', namespaceFilePath(base, 'owner')],
      ['shared', namespaceFilePath(base, 'shared')],
    ]) {
      if (existsSync(file) && assertInside(base, file)) files.push({ file, expectedNamespace: namespace, source: namespace })
    }
    for (const dir of listDirs(join(base, 'contacts'))) {
      let segment
      try {
        segment = safeSegment(dir, { label: '联系人目录' })
      } catch (error) {
        if (warnings.length < MAX_WARNINGS) warnings.push(`跳过非法目录 contacts/${dir}：${error.message}`)
        continue
      }
      if (segment !== dir) continue
      const file = join(base, 'contacts', dir, 'memories.json')
      if (existsSync(file) && assertInside(base, file)) files.push({ file, expectedNamespace: '', source: `contact:${dir}` })
    }
    for (const dir of listDirs(join(base, 'rooms'))) {
      let segment
      try {
        segment = safeSegment(dir, { label: '群目录' })
      } catch (error) {
        if (warnings.length < MAX_WARNINGS) warnings.push(`跳过非法目录 rooms/${dir}：${error.message}`)
        continue
      }
      if (segment !== dir) continue
      const file = join(base, 'rooms', dir, 'memories.json')
      if (existsSync(file) && assertInside(base, file)) files.push({ file, expectedNamespace: '', source: `room:${dir}` })
    }
    return files
  }

  function readAll() {
    warnings.length = 0
    const physical = physicalFiles()
    const physicalIds = new Set()
    const rows = []
    for (const { file, expectedNamespace, source } of physical) {
      for (const row of readItems(file, { now, expectedNamespace, source, warnings })) {
        const namespace = normalizeNamespace(row.item.namespace)
          || normalizeNamespace(inferNamespace?.(row.item, row))
          || ''
        const item = namespace ? { ...row.item, namespace } : row.item
        if (physicalIds.has(item.id)) {
          if (warnings.length < MAX_WARNINGS) warnings.push(`重复 id ${item.id}（物理目录 ${source}），保留第一条`)
          continue
        }
        physicalIds.add(item.id)
        rows.push({ ...row, item })
      }
    }
    let legacyCount = 0
    if (includeLegacy && existsSync(legacy) && !physical.some((entry) => resolve(entry.file) === legacy)) {
      for (const row of readItems(legacy, { now, source: 'legacy', warnings })) {
        const namespace = normalizeNamespace(row.item.namespace)
          || normalizeNamespace(inferNamespace?.(row.item, row))
          || ''
        const item = namespace ? { ...row.item, namespace } : row.item
        if (physicalIds.has(item.id)) {
          if (warnings.length < MAX_WARNINGS) warnings.push(`旧文件与物理目录重复 id ${item.id}，保留物理目录版本`)
          continue
        }
        legacyCount += 1
        rows.push({ ...row, item })
      }
    }
    return { rows, physicalCount: rows.length - legacyCount, legacyCount, files: physical.map((entry) => entry.file), warnings: warnings.slice() }
  }

  function storeForFile(file) {
    let store = fileStores.get(file)
    if (!store) {
      store = createJsonStore(file, { now })
      fileStores.set(file, store)
    }
    return store
  }

  function storeForNamespace(namespace) {
    return storeForFile(namespaceFilePath(base, namespace))
  }

  function resolveNamespace(input, row = null) {
    const known = normalizeNamespace(input?.namespace)
    if (known) return known
    const inferred = normalizeNamespace(inferNamespace?.(input, row))
    if (inferred) return inferred
    if (input?.scope === 'global') return input.sharedWithContacts === true ? 'shared' : 'owner'
    if (input?.scope === 'workspace') return 'owner'
    return ''
  }

  function readOnlyError(name) {
    const error = new Error(`physical store 当前为只读阶段，${name} 尚未开放`)
    error.code = 'read-only'
    return error
  }

  const store = {
    adapter: 'physical',
    layout: readOnly ? 'physical-readonly' : 'physical',
    readOnly: Boolean(readOnly),
    // 与 JSON store 保持同一语义：path 是「旧单文件」路径，root 才是数据根目录。
    // 这样 dirname(store.path) 取到的仍是数据目录，兼容 exports/room-memory。
    path: legacy,
    root: base,
    legacyPath: legacy,

    list() {
      return readAll().rows.map((row) => row.item)
    },

    count() {
      return readAll().rows.length
    },

    get(id) {
      const wanted = String(id ?? '')
      return readAll().rows.find((row) => row.item.id === wanted)?.item ?? null
    },

    search(query, { limit = 8, aliasGroups } = {}) {
      return searchItems(this.list(), query, { limit, now: now(), aliasGroups })
    },

    status() {
      const result = readAll()
      const byFile = {}
      for (const row of result.rows) byFile[row.file] = (byFile[row.file] ?? 0) + 1
      return {
        layout: readOnly ? 'physical-readonly' : 'physical',
        path: base,
        legacyPath: legacy,
        physicalCount: result.physicalCount,
        legacyCount: result.legacyCount,
        files: result.files,
        counts: byFile,
        warnings: result.warnings,
      }
    },

    readAll,

    touch(ids, at = now(), kind = 'any') {
      if (readOnly) return 0
      const wanted = new Set((Array.isArray(ids) ? ids : [ids]).map((id) => String(id ?? '')).filter(Boolean))
      if (!wanted.size) return 0
      const byFile = new Map()
      for (const row of readAll().rows) {
        if (!wanted.has(row.item.id)) continue
        if (!byFile.has(row.file)) byFile.set(row.file, [])
        byFile.get(row.file).push(row.item.id)
      }
      let changed = 0
      for (const [file, fileIds] of byFile) changed += storeForFile(file).touch(fileIds, at, kind)
      return changed
    },

    add(input = {}) {
      if (readOnly) throw readOnlyError('add')
      const namespace = resolveNamespace(input)
      if (!namespace) {
        const error = new Error('无法判断这条记忆属于哪个主体；请先设置 namespace')
        error.code = 'namespace-required'
        throw error
      }
      return storeForNamespace(namespace).add({ ...input, namespace })
    },

    update(id, patch = {}) {
      if (readOnly) throw readOnlyError('update')
      const row = readAll().rows.find((entry) => entry.item.id === String(id ?? ''))
      if (!row) return null
      if (row.source === 'legacy') {
        const error = new Error('physical store 的旧单文件是只读兜底，不能就地修改；请先迁移')
        error.code = 'legacy-read-only'
        throw error
      }
      const merged = { ...row.item, ...patch }
      const target = resolveNamespace(merged, row)
      const current = normalizeNamespace(row.item.namespace) || ''
      if (target && target !== current) {
        // 跨 namespace 搬移不能用 add（会重置 createdAt/updatedAt），走保留时间戳的 import。
        const targetStore = storeForNamespace(target)
        const imported = targetStore.importItems(
          [{ ...merged, namespace: target }],
          { maxTextChars: Number(patch.maxTextChars) || 2000 },
        )
        if (imported.imported === 1) {
          storeForFile(row.file).remove(row.item.id)
          return imported.items[0]
        }
        // 目标已有同 id（或字段超限）：不删源，宁可保留重复也不静默丢数据。
        return targetStore.get(row.item.id) ?? row.item
      }
      return storeForFile(row.file).update(row.item.id, target ? { ...patch, namespace: target } : patch)
    },

    markSuperseded(id, by, at = now(), tags = []) {
      if (readOnly) throw readOnlyError('markSuperseded')
      const row = readAll().rows.find((entry) => entry.item.id === String(id ?? ''))
      if (!row) return null
      if (row.source === 'legacy') {
        const error = new Error('physical store 的旧单文件是只读兜底，不能标记；请先迁移')
        error.code = 'legacy-read-only'
        throw error
      }
      return storeForFile(row.file).markSuperseded(row.item.id, by, at, tags)
    },

    remove(id) {
      if (readOnly) throw readOnlyError('remove')
      const row = readAll().rows.find((entry) => entry.item.id === String(id ?? ''))
      if (!row) return false
      if (row.source === 'legacy') {
        const error = new Error('physical store 的旧单文件是只读兜底，不能删除；请先迁移')
        error.code = 'legacy-read-only'
        throw error
      }
      return storeForFile(row.file).remove(row.item.id)
    },

    importItems(rawItems, { maxTextChars = 2000, dedupeText = false } = {}) {
      if (readOnly) throw readOnlyError('importItems')
      if (!Array.isArray(rawItems)) throw new Error('导入内容必须是数组')
      const groups = new Map()
      const errors = []
      let total = 0
      for (const [index, raw] of rawItems.entries()) {
        total += 1
        const namespace = resolveNamespace(raw)
        if (!namespace) {
          errors.push({ index, id: raw?.id, reason: 'namespace-required' })
          continue
        }
        if (!groups.has(namespace)) groups.set(namespace, [])
        groups.get(namespace).push({ index, raw: { ...raw, namespace } })
      }
      let imported = 0
      let skipped = errors.length
      const items = []
      for (const [namespace, group] of groups) {
        const result = storeForNamespace(namespace).importItems(group.map((entry) => entry.raw), { maxTextChars, dedupeText })
        imported += result.imported
        skipped += result.skipped
        items.push(...(result.items ?? []))
        for (const error of result.errors ?? []) {
          const original = group[error.index]
          errors.push({ ...error, index: original?.index ?? error.index })
        }
      }
      return { total, imported, skipped, errors: errors.slice(0, 20), items }
    },
  }

  return store
}

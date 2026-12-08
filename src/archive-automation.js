/**
 * 0.35 归档自动化：会话空闲触发 + 每日扫描 + 文档产物扫描。
 *
 * 说明：DSH 的 session/event 没有稳定的「会话结束」事件，这里用「owner 会话最后一次
 * 活动后空闲 N 分钟」近似会话结束（默认 15 分钟，可在 settings.archive.triggers.idleMinutes 改）。
 * 所有归档任务串行排队（并发 1），同一项目 10 分钟内只跑一次。
 *
 * 0.36.0-dev.3：触发源从「会话工作目录」改为「具体项目目录」。
 * 会话 cwd 往往是一个装着很多工程的工作区根（本机就是 <WORKSPACE>），
 * 直接归档它会把整个工作区当项目扫一遍。新默认（triggers.source=projects）只收
 * 本次会话实际动过的子目录：程序项目做整包快照，含文档产物的目录做文档归档；
 * 容器根目录下直接改动的文档（类似桌面目录）仍按文档源处理。
 * 需要旧行为时把 triggers.source 设为 cwd。
 */

import { existsSync } from 'node:fs'
import { mkdir, readFile, readdir, stat, writeFile } from 'node:fs/promises'
import { dirname, join } from 'node:path'

import {
  DEFAULT_ARCHIVE_ROOT, DEFAULT_EXCLUDES, DOCUMENT_EXTENSION, archiveDocuments, archiveProject, listArchivedProjects, projectIdFor,
} from './archive.js'

const DEBOUNCE_MS = 10 * 60_000
const DAILY_MS = 24 * 60 * 60_000
/** 会话开始前一点点写下的文件也算本次活动（复制/另存常有几秒到几分钟的提前量）。 */
const ACTIVITY_GRACE_MS = 10 * 60_000
/** 单个子目录的扫描上限，防止把大工程整棵树下都 stat 一遍。 */
const MAX_SCAN_ENTRIES = 2000

/** 容器工作区里不该当作项目的目录：依赖、产物、隐藏目录、pip/npm 临时目录。 */
const SKIP_DIRECTORIES = new Set([
  'node_modules', 'dist', 'build', 'target', 'out', 'coverage', 'venv', '.venv',
  '__pycache__', '.git', '.svn', '.hg', '.idea', '.vscode', '.next', '.cache',
])
const JUNK_DIRECTORY = /^(?:\.|_|pip-|npm-|yarn-|pnpm-|tmp|temp)/i

export function isProgramProject(source) {
  const markers = ['package.json', 'pyproject.toml', 'Cargo.toml', 'go.mod', '.git', 'src', 'app', 'pom.xml', 'build.gradle']
  return markers.some((name) => existsSync(join(source, name)))
}

function isSystemDrive(source) {
  return /^s:[\\/]/i.test(String(source || ''))
}

function isSkippableDirectory(name) {
  return SKIP_DIRECTORIES.has(name) || JUNK_DIRECTORY.test(name)
}

/**
 * 扫一个目录：since 之后有没有文件改动、有没有文档产物。
 * 只用于「这个子目录这次会话动过没有」，扫到文档产物就立刻返回。
 */
async function scanRecent(dir, since, budget) {
  const result = { activity: false, documents: false }
  const stack = [dir]
  while (stack.length && budget.left > 0) {
    const current = stack.pop()
    let entries
    try {
      entries = await readdir(current, { withFileTypes: true })
    } catch {
      continue
    }
    for (const entry of entries) {
      if (budget.left <= 0) break
      if (entry.isSymbolicLink()) continue
      const absolute = join(current, entry.name)
      if (entry.isDirectory()) {
        if (isSkippableDirectory(entry.name)) continue
        stack.push(absolute)
        continue
      }
      if (!entry.isFile()) continue
      budget.left -= 1
      let info
      try {
        info = await stat(absolute)
      } catch {
        continue
      }
      if (info.mtimeMs < since) continue
      result.activity = true
      if (DOCUMENT_EXTENSION.test(entry.name)) {
        result.documents = true
        return result
      }
    }
  }
  return result
}

/**
 * 把会话工作目录解析成「具体项目目录」。
 *
 * - cwd 本身就是程序项目 → 原样返回，走整包快照；
 * - 否则当作容器：只看直接子目录，保留本次会话动过的（程序项目→快照，含文档产物→文档归档）；
 * - 容器根目录下直接改动的文档（桌面这类目录）单独作为文档源。
 * 都没动过就返回空数组——宁可这次不归档，也不把整个工作区收走。
 */
export async function resolveProjectSources({ cwd, since = 0 } = {}) {
  const rootPath = String(cwd || '').trim()
  if (!rootPath) return []
  let info
  try {
    info = await stat(rootPath)
  } catch {
    return []
  }
  if (!info.isDirectory()) return []
  if (isProgramProject(rootPath)) return [{ source: rootPath, kind: 'program' }]

  const base = since > 0 ? since : Date.now() - DAILY_MS
  const cut = Math.max(0, base - ACTIVITY_GRACE_MS)

  let entries
  try {
    entries = await readdir(rootPath, { withFileTypes: true })
  } catch {
    return []
  }
  entries.sort((left, right) => left.name.localeCompare(right.name))

  const targets = []
  // 容器根目录下直接放着的文档
  for (const entry of entries) {
    if (!entry.isFile() || !DOCUMENT_EXTENSION.test(entry.name)) continue
    let fileInfo
    try {
      fileInfo = await stat(join(rootPath, entry.name))
    } catch {
      continue
    }
    if (fileInfo.mtimeMs >= cut) {
      targets.push({ source: rootPath, kind: 'documents' })
      break
    }
  }

  for (const entry of entries) {
    if (!entry.isDirectory() || entry.isSymbolicLink() || isSkippableDirectory(entry.name)) continue
    const child = join(rootPath, entry.name)
    if (isProgramProject(child)) {
      const scan = await scanRecent(child, cut, { left: MAX_SCAN_ENTRIES })
      if (scan.activity) targets.push({ source: child, kind: 'program' })
      continue
    }
    const scan = await scanRecent(child, cut, { left: MAX_SCAN_ENTRIES })
    if (scan.documents) targets.push({ source: child, kind: 'documents' })
  }
  return targets
}

async function readState(root) {
  try {
    return JSON.parse(await readFile(join(root, 'state.json'), 'utf8'))
  } catch {
    return {}
  }
}

async function writeState(root, patch) {
  const file = join(root, 'state.json')
  await mkdir(dirname(file), { recursive: true })
  const current = await readState(root)
  await writeFile(file, `${JSON.stringify({ ...current, ...patch, updatedAt: Date.now() }, null, 2)}\n`, {
    encoding: 'utf8',
    mode: 0o600,
  })
}

/**
 * @param {{ settings: object, logger?: object, now?: Function, timers?: boolean }} deps
 */
export function createArchiveAutomation({ settings, logger = null, now = () => Date.now(), timers = true } = {}) {
  const lastRun = new Map()
  const idleTimers = new Map()
  /** 实时监视的基线指纹：source -> count:hash；重启后第一次只建基线，不立刻归档。 */
  const watchFingerprints = new Map()
  const firstActivity = new Map()
  let chain = Promise.resolve()
  let dailyTimer = null
  let watchTimer = null
  let started = false

  const config = () => settings.get().archive ?? {}
  const root = () => config().root || DEFAULT_ARCHIVE_ROOT
  const excludes = () => [...DEFAULT_EXCLUDES, ...(Array.isArray(config().excludes) ? config().excludes : [])]

  function enqueue(task) {
    const run = chain.then(task, task)
    chain = run.catch(() => {})
    return run
  }

  async function archiveSource(source, reason = 'auto', options = {}) {
    const value = String(source || '').trim()
    if (!value || isSystemDrive(value)) return { ok: false, skipped: 's-drive' }
    const since = Number(options.since) || 0
    const at = now()
    const last = lastRun.get(value) || 0
    if (reason !== 'manual' && at - last < DEBOUNCE_MS) return { ok: false, skipped: 'debounce' }
    const current = config()
    try {
      let result
      if (isProgramProject(value)) {
        result = await archiveProject({
          source: value,
          root: root(),
          excludes: excludes(),
          maxBytes: current.maxBytes,
          maxFiles: current.maxFiles,
          confirm: false,
          reason,
          now,
        })
        if (result.ok === false) {
          lastRun.set(value, at)
          return { ok: false, skipped: result.code || 'confirm-required', result }
        }
        await writeState(root(), { lastSessionAt: at, lastResult: { source: value, reason, snapshot: result.snapshot, unchanged: result.unchanged } })
      } else {
        result = await archiveDocuments({
          source: value,
          root: root(),
          // 会话触发时按「本次会话开始」为界；每日扫描沿用 24 小时窗口。
          since: since > 0 ? since : (last || (at - 24 * 60 * 60_000)),
          excludes: excludes(),
          now,
        })
        await writeState(root(), { lastSessionAt: at, lastResult: { source: value, reason, documents: result.copied } })
      }
      lastRun.set(value, at)
      return result
    } catch (error) {
      logger?.warn?.(`[dsh-memory] 自动归档失败（${value}）：${error?.message ?? error}`)
      return { ok: false, error: String(error?.message ?? error) }
    }
  }

  /** 每日扫描：只重扫已经归档过的项目（index.json 里的 source），10 分钟去抖。 */
  async function dailyScan() {
    if (config().triggers?.daily === false) return { ok: true, skipped: 'disabled', scanned: 0, enqueued: 0 }
    const at = now()
    const state = await readState(root())
    const last = Number(state.lastDailyAt) || 0
    if (at - last < DAILY_MS && last > 0) return { ok: true, skipped: 'not-due', scanned: 0, enqueued: 0 }
    let projects = []
    try {
      projects = await listArchivedProjects({ root: root() })
    } catch {
      projects = []
    }
    let enqueued = 0
    for (const project of projects) {
      if (!project.source || isSystemDrive(project.source)) continue
      if (at - (Number(project.lastArchivedAt) || 0) < DEBOUNCE_MS) continue
      enqueue(() => archiveSource(project.source, 'daily'))
      enqueued += 1
    }
    await writeState(root(), { lastDailyAt: at })
    return { ok: true, scanned: projects.length, enqueued }
  }

  /**
   * 空闲到点后的归档：默认把 cwd 解析成具体项目目录再收。
   * triggers.source=cwd 时退回旧行为（整个 cwd 一个项目）。
   */
  async function archiveSessionEnd({ cwd, since = 0, reason = 'session-end' } = {}) {
    const mode = String(config().triggers?.source || 'projects')
    if (mode !== 'projects') {
      const result = await archiveSource(cwd, reason, { since })
      return { ok: true, mode: 'cwd', targets: cwd ? [String(cwd)] : [], results: [result] }
    }
    const targets = await resolveProjectSources({ cwd, since })
    if (!targets.length) return { ok: true, mode: 'projects', targets: [], results: [] }
    const results = []
    for (const target of targets) {
      results.push(await archiveSource(target.source, reason, { since: target.kind === 'documents' ? since : 0 }))
    }
    return { ok: true, mode: 'projects', targets: targets.map((target) => target.source), results }
  }

  /** owner 会话活动：重置该会话的空闲计时器；空闲到点后按项目目录归档。 */
  function noteOwnerActivity({ sessionId = '', cwd = '' } = {}) {
    if (config().triggers?.sessionEnd === false) return
    const source = String(cwd || '').trim()
    if (!source || isSystemDrive(source)) return
    const key = sessionId || source
    if (!firstActivity.has(key)) firstActivity.set(key, now())
    const minutes = Math.max(1, Math.min(180, Number(config().triggers?.idleMinutes) || 15))
    if (idleTimers.has(key)) clearTimeout(idleTimers.get(key))
    const timer = setTimeout(() => {
      idleTimers.delete(key)
      const since = Number(firstActivity.get(key)) || 0
      firstActivity.delete(key)
      enqueue(() => archiveSessionEnd({ cwd: source, since }))
    }, minutes * 60_000)
    timer.unref?.()
    idleTimers.set(key, timer)
  }

  /**
   * 实时监视用的轻量指纹：相对路径 + mtime + size，不读文件内容。
   * 只用于判断「自上次轮询以来有没有变」，不是归档 manifest。
   */
  async function treeFingerprint(source) {
    const stack = [source]
    const entries = []
    let left = MAX_SCAN_ENTRIES
    while (stack.length && left > 0) {
      const current = stack.pop()
      let children
      try {
        children = await readdir(current, { withFileTypes: true })
      } catch {
        continue
      }
      children.sort((a, b) => a.name.localeCompare(b.name))
      for (const entry of children) {
        if (left <= 0) break
        if (entry.isSymbolicLink()) continue
        const absolute = join(current, entry.name)
        if (entry.isDirectory()) {
          if (isSkippableDirectory(entry.name)) continue
          stack.push(absolute)
          continue
        }
        if (!entry.isFile()) continue
        left -= 1
        let info
        try {
          info = await stat(absolute)
        } catch {
          continue
        }
        entries.push(`${absolute.slice(source.length)}:${Math.round(info.mtimeMs)}:${info.size}`)
      }
    }
    entries.sort()
    let hash = 0
    for (const entry of entries) {
      for (let index = 0; index < entry.length; index += 1) {
        hash = ((hash * 31) + entry.charCodeAt(index)) >>> 0
      }
    }
    return { signature: `${entries.length}:${hash}:${left <= 0 ? 'truncated' : 'full'}`, count: entries.length }
  }

  /**
   * 实时监视一轮：只看已归档项目的 source，指纹变了且过了 10 分钟去抖才入队。
   * 默认关（archive.triggers.watch），30 秒一轮由 start() 挂的定时器调用。
   */
  async function watchScan() {
    if (config().triggers?.watch !== true) return { ok: true, skipped: 'disabled', scanned: 0, changed: 0, enqueued: 0 }
    const at = now()
    let projects = []
    try {
      projects = await listArchivedProjects({ root: root() })
    } catch {
      projects = []
    }
    let changed = 0
    let enqueued = 0
    for (const project of projects) {
      const source = String(project.source || '').trim()
      if (!source || isSystemDrive(source)) continue
      const fingerprint = await treeFingerprint(source)
      const previous = watchFingerprints.get(source)
      if (!previous) {
        watchFingerprints.set(source, fingerprint.signature)
        continue // 第一次只建基线，避免刚打开就整包归档
      }
      if (previous === fingerprint.signature) continue
      changed += 1
      const last = Math.max(Number(lastRun.get(source) || 0), Number(project.lastArchivedAt) || 0)
      if (at - last < DEBOUNCE_MS) continue
      watchFingerprints.set(source, fingerprint.signature)
      enqueue(() => archiveSource(source, 'realtime'))
      enqueued += 1
    }
    await writeState(root(), {
      lastWatchAt: at,
      lastWatchResult: { scanned: projects.length, changed, enqueued },
    })
    return { ok: true, scanned: projects.length, changed, enqueued }
  }

  function start() {
    if (started || !timers) return
    started = true
    dailyTimer = setInterval(() => {
      dailyScan().catch((error) => logger?.warn?.(`[dsh-memory] 每日归档扫描失败：${error?.message ?? error}`))
    }, 30 * 60_000)
    dailyTimer.unref?.()
    watchTimer = setInterval(() => {
      watchScan().catch((error) => logger?.warn?.(`[dsh-memory] 实时监视失败：${error?.message ?? error}`))
    }, 30_000)
    watchTimer.unref?.()
  }

  function stop() {
    started = false
    if (dailyTimer) clearInterval(dailyTimer)
    if (watchTimer) clearInterval(watchTimer)
    dailyTimer = null
    watchTimer = null
    for (const timer of idleTimers.values()) clearTimeout(timer)
    idleTimers.clear()
    firstActivity.clear()
    watchFingerprints.clear()
  }

  return {
    start,
    stop,
    dailyScan,
    watchScan,
    archiveSource,
    archiveSessionEnd,
    noteOwnerActivity,
    queueLength: () => idleTimers.size,
    flush: () => chain,
    projectIdFor,
  }
}

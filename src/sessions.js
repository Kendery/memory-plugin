/**
 * 会话绑定：哪个会话用人格模式。
 *
 * 只存「与默认不同的选择」；没绑定过的会话按 settings.persona.defaultMode 处理，
 * 所以旧会话不会被突然改写行为。
 */

import { parseJsonText, renameWithRetry } from './jsonx.js'
import { withFileLock } from './fslock.js'
import { randomBytes } from 'node:crypto'
import { mkdirSync, readFileSync, renameSync, statSync, writeFileSync } from 'node:fs'
import { dirname, resolve } from 'node:path'

const SCHEMA = 1
const MODES = ['persona', 'normal']

export function createSessionStore(file) {
  const path = resolve(file)
  mkdirSync(dirname(path), { recursive: true })

  function emptyState() {
    return { version: SCHEMA, sessions: {} }
  }

  let state = emptyState()
  try {
    const parsed = parseJsonText(readFileSync(path, 'utf8'))
    if (parsed && typeof parsed.sessions === 'object' && parsed.sessions) {
      const sessions = {}
      for (const [id, binding] of Object.entries(parsed.sessions)) {
        if (binding && MODES.includes(binding.mode)) {
          sessions[id] = {
            mode: binding.mode,
            personaId: typeof binding.personaId === 'string' ? binding.personaId : '',
            since: Number(binding.since) || 0,
          }
        }
      }
      state = { version: SCHEMA, sessions }
    }
  } catch (error) {
    if (error.code !== 'ENOENT') {
      try { renameSync(path, `${path}.broken-${Date.now()}`) } catch { /* 坏文件不阻塞 */ }
    }
  }
  let stamp = fileStamp(path)

  function refresh() {
    const next = fileStamp(path)
    if (next === stamp) return
    stamp = next
    // 外部改了文件：整份重读（实现简单，会话数量级很小）
    try {
      const parsed = parseJsonText(readFileSync(path, 'utf8'))
      if (parsed && typeof parsed.sessions === 'object') state = { version: SCHEMA, sessions: parsed.sessions }
    } catch { /* 保持内存状态 */ }
  }

  function write(next) {
    return withFileLock(path, () => {
    const tmp = `${path}.tmp-${process.pid}-${randomBytes(3).toString('hex')}`
    writeFileSync(tmp, `${JSON.stringify(next, null, 2)}\n`, { encoding: 'utf8', mode: 0o600 })
    renameWithRetry(tmp, path)
    state = next
    stamp = fileStamp(path)
    })
  }

  return {
    path,
    get(sessionId) {
      refresh()
      return state.sessions[sessionId] ?? null
    },
    set(sessionId, mode, personaId = '') {
      if (!sessionId) throw new Error('缺 sessionId')
      if (!MODES.includes(mode)) throw new Error(`mode 只能是 ${MODES.join(' / ')}`)
      refresh()
      const sessions = { ...state.sessions, [sessionId]: { mode, personaId, since: Date.now() } }
      write({ version: SCHEMA, sessions })
      return sessions[sessionId]
    },
    remove(sessionId) {
      refresh()
      if (!state.sessions[sessionId]) return false
      const sessions = { ...state.sessions }
      delete sessions[sessionId]
      write({ version: SCHEMA, sessions })
      return true
    },
    all() {
      refresh()
      return { ...state.sessions }
    },
  }
}

function fileStamp(file) {
  try {
    const stat = statSync(file)
    return `${stat.mtimeMs}:${stat.size}`
  } catch {
    return ''
  }
}

/** 从 pre-step 的 assembly 里取会话 id（兼容几种宿主形状）。 */
export function sessionIdOf(assembly) {
  return assembly?.agent?.session?.id
    ?? assembly?.agent?.sessionId
    ?? assembly?.sessionId
    ?? null
}

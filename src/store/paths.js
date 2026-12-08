/**
 * 0.28 物理分目录的路径规则（T5）。
 *
 * 所有来自 namespace / sessionId / wxid / roomId 的目录名都必须先过这里：
 *   - 拒绝 `..`、分隔符、盘符、UNC、控制字符、Windows 保留设备名；
 *   - 超长 id 用 sha1 兜底，保证仍可稳定映射；
 *   - 主体 → 目录的映射集中在一处，迁移脚本/存储适配器共用。
 */

import { createHash } from 'node:crypto'
import { join } from 'node:path'

import { normalizeNamespace } from './entry.js'

const UNSAFE_CHARS = /[\\/:*?"<>|\u0000-\u001f]/
const RESERVED_NAMES = /^(con|prn|aux|nul|com[1-9]|lpt[1-9])(\..*)?$/i

function unsafe(label, value) {
  const error = new Error(`${label} 不是安全路径名：${JSON.stringify(String(value ?? ''))}`)
  error.code = 'unsafe-path'
  return error
}

/** 稳定 sessionId：与 bridge.py 的 wechat_session_id() 同构。 */
export function sessionIdForWxid(wxid) {
  const value = String(wxid ?? '').trim()
  if (!value) return ''
  return `wechat-${createHash('sha1').update(value, 'utf8').digest('hex').slice(0, 16)}`
}

/** 单个目录名白名单；超长时返回稳定哈希名。 */
export function safeSegment(value, { max = 80, label = '路径名' } = {}) {
  const text = String(value ?? '').trim()
  if (!text) throw unsafe(label, text)
  if (text === '.' || text === '..') throw unsafe(label, text)
  if (UNSAFE_CHARS.test(text)) throw unsafe(label, text)
  if (/^[A-Za-z]:/.test(text) || text.startsWith('\\\\')) throw unsafe(label, text)
  if (RESERVED_NAMES.test(text)) throw unsafe(label, text)
  if (text.length > max) {
    return `h-${createHash('sha1').update(text, 'utf8').digest('hex').slice(0, 32)}`
  }
  return text
}

/**
 * namespace（= 主体 principal）→ 目录段。
 * @returns {string[]} 相对数据根的目录段；非法 namespace 抛 unsafe-path。
 */
export function principalSegments(namespace) {
  const value = normalizeNamespace(namespace)
  if (!value) throw unsafe('namespace', namespace)
  if (value === 'owner') return ['owner']
  if (value === 'shared') return ['shared']
  const index = value.indexOf(':')
  const kind = value.slice(0, index)
  const subject = value.slice(index + 1)
  // namespace 的 subject 不直接当路径，但仍拒绝明显注入，避免把脏值带进后续索引。
  if (!subject || subject === '.' || subject === '..' || subject.includes('..') || UNSAFE_CHARS.test(subject)) {
    throw unsafe(`${kind} subject`, subject)
  }
  const sessionId = safeSegment(sessionIdForWxid(subject), { label: `${kind} sessionId` })
  return [kind === 'room' ? 'rooms' : 'contacts', sessionId]
}

export const namespaceSegments = principalSegments

/**
 * 0.29 人格文件：每个主体一个角色文件。
 *   owner            → owner/role.json
 *   contact:<wxid>   → contacts/<sessionId>/role.json
 *   room:<wxid>      → rooms/<sessionId>/persona.json
 * shared 没有独立人格；传进来直接拒绝，避免误写到共享核心。
 */
export function roleFilePath(root, principal) {
  const segments = principalSegments(principal)
  if (segments[0] === 'shared') throw unsafe('principal', principal)
  return join(String(root), ...segments, segments[0] === 'rooms' ? 'persona.json' : 'role.json')
}

/** 0.29 状态投影文件；群不展示一对一状态，返回空串。 */
export function stateFilePath(root, principal) {
  const segments = principalSegments(principal)
  if (segments[0] === 'shared' || segments[0] === 'rooms') return ''
  return join(String(root), ...segments, 'state.json')
}

/** namespace → 记忆文件的绝对路径。 */
export function namespaceFilePath(root, namespace) {
  const segments = namespaceSegments(namespace)
  const file = segments[0] === 'shared' ? 'core.json' : 'memories.json'
  return join(String(root), ...segments, file)
}

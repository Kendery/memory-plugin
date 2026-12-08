/**
 * 联系人模式：哪些会话算「微信联系人」，以及它们能干什么。
 *
 * 判定按会话 id 前缀（默认 `wechat-`）。Phase 2 会接联系人注册表，
 * 到时候把 isContact 换成「注册表命中 or 前缀命中」即可，其余代码不用动。
 *
 * 三条硬边界，全部在这里集中声明：
 *   1. 联系人只能看见 scope=session 且 sessionId 是自己的记忆；
 *   2. global 记忆只有 owner 显式 sharedWithContacts 才对联系人可见；
 *   3. 联系人会话默认只能用记忆工具；0.39 起按联系人 `capabilities.webSearch`
 *      额外放行 `web_search`（guard 里限流），其余工具一律拒绝。
 */

import { isOwnerPrincipal } from './principal.js'

export const DEFAULT_CONTACT_PREFIXES = ['wechat-']

/** 联系人会话可用的工具白名单。guard 是默认拒绝，所以这份清单必须完整。 */
export const CONTACT_ALLOWED_TOOLS = Object.freeze([
  'memory_search',
  'memory_read',
  'memory_list',
  'memory_write',
  'memory_propose',
  'memory_update',
  'memory_forget',
  'memory_feedback',
])

/** 联系人会话里不可用的记忆工具（需要 owner 视角的操作）。 */
export const CONTACT_BLOCKED_MEMORY_TOOLS = Object.freeze([
  'memory_handoff',
  'memory_distill',
  'memory_resolve',
  'memory_review',
])

/** 把配置里的前缀表归一：去空白、去空项、去重。非法值回落默认。 */
export function normalizeContactPrefixes(value) {
  if (!Array.isArray(value)) return [...DEFAULT_CONTACT_PREFIXES]
  const list = value
    .map((item) => (typeof item === 'string' ? item.trim() : ''))
    .filter(Boolean)
  return list.length ? [...new Set(list)] : [...DEFAULT_CONTACT_PREFIXES]
}

/** 这个会话是不是联系人会话。 */
export function isContactSession(sessionId, prefixes = DEFAULT_CONTACT_PREFIXES) {
  const id = typeof sessionId === 'string' ? sessionId : ''
  if (!id) return false
  return prefixes.some((prefix) => id.startsWith(prefix))
}

/** 记录在条目上的来源渠道，供管理页筛选与审计。 */
export function channelOf(sessionId, prefixes = DEFAULT_CONTACT_PREFIXES) {
  return isContactSession(sessionId, prefixes) ? 'wechat' : ''
}

/** 联系人会话里允许调用的工具名（含非记忆工具的白名单判定）。 */
export function contactAllowsTool(name) {
  return CONTACT_ALLOWED_TOOLS.includes(String(name ?? ''))
}

/**
 * 当前上下文能不能修改这条记忆。
 *
 * 可见性不等于可写：owner 可以把 global 记忆共享给联系人看，但共享是只读的。
 * 联系人只能改/删/反馈自己主体、session 范围、且在任一分段里的条目。
 */
export function canMutateItem(item, { contact = false, sessionId = '', sessionIds = [], principal = '' } = {}) {
  // principal 优先于 contact：注册表命中的联系人会话即使没有 wechat- 前缀，也按联系人算。
  const restricted = principal ? !isOwnerPrincipal(principal) : contact === true
  if (!restricted) return true
  if (!item || item.scope !== 'session') return false
  // 有命名空间时必须与当前主体一致；同主体的旧分段也算自己。
  if (item.namespace && principal && item.namespace !== principal) return false
  if (item.namespace && principal && item.namespace === principal) return true
  const ids = new Set([...(Array.isArray(sessionIds) ? sessionIds : []), ...(sessionId ? [sessionId] : [])])
  return Boolean(item.sessionId) && ids.has(item.sessionId)
}

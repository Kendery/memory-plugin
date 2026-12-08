/**
 * 主体（principal）：一次对话属于谁。
 *
 * 0.21 起把「owner / 联系人 / 群聊」收口成一个显式概念，权限、注入、演化都按它走，
 * 不再各自猜 session 前缀。
 *
 *   owner           主人自己的会话
 *   contact:<wxid>  某个联系人的微信会话（注册表优先，前缀兜底）
 *   room:<roomId>   某个群聊会话
 *
 * 判定顺序：注册表 > 会话前缀 > owner。注册表命中但没前缀的历史会话也算联系人，
 * 这样 bridge 改过 id 规则也不会漏隔离。
 */

const DEFAULT_CONTACT_PREFIXES = ['wechat-']

export const OWNER_PRINCIPAL = 'owner'

function asId(value) {
  return typeof value === 'string' ? value.trim() : ''
}

export function principalOf(sessionId, { contacts, isContact } = {}) {
  const id = asId(sessionId)
  if (!id) return OWNER_PRINCIPAL

  let entry = null
  try {
    entry = contacts?.get?.(id) ?? null
  } catch {
    entry = null
  }
  if (entry) {
    // 文件传输助手 = 主人自己的渠道，不按普通联系人隔离。
    if (asId(entry.wxid) === 'filehelper') return OWNER_PRINCIPAL
    // 群聊按 room 单独成主体；wxid 缺失时退回 sessionId，保证仍有稳定标识。
    if (entry.kind === 'room') return `room:${asId(entry.wxid) || id}`
    if (asId(entry.wxid)) return `contact:${asId(entry.wxid)}`
  }

  const predicate = typeof isContact === 'function'
    ? isContact
    : (candidate) => DEFAULT_CONTACT_PREFIXES.some((prefix) => candidate.startsWith(prefix))
  return predicate(id) ? `contact:${id}` : OWNER_PRINCIPAL
}

export function principalKind(principal) {
  const value = String(principal ?? '')
  if (value.startsWith('room:')) return 'room'
  if (value.startsWith('contact:')) return 'contact'
  return 'owner'
}

export function isOwnerPrincipal(principal) {
  return principalKind(principal) === 'owner'
}

export function isContactPrincipal(principal) {
  return !isOwnerPrincipal(principal)
}

/** 去掉 `contact:` / `room:` 前缀后的主体 id（owner 为空串）。 */
export function principalSubject(principal) {
  const value = String(principal ?? '')
  const index = value.indexOf(':')
  return index === -1 ? '' : value.slice(index + 1)
}

/** 给工具输出和页面用的短标签；联系人名优先从注册表取。 */
export function principalLabel(principal, contacts) {
  const kind = principalKind(principal)
  if (kind === 'owner') return '主人'
  const subject = principalSubject(principal)
  let name = ''
  try {
    const list = contacts?.list?.() ?? []
    name = list.find((entry) => asId(entry?.wxid) === subject)?.name ?? ''
  } catch {
    name = ''
  }
  if (name) return kind === 'room' ? `群聊：${name}` : `联系人：${name}`
  const short = subject.length > 16 ? `${subject.slice(0, 16)}…` : subject
  return kind === 'room' ? `群聊：${short}` : `联系人：${short}`
}

/**
 * 群助手「群角色」：按群取/建一份 principal=room:<wxid> 的固定角色。
 *
 * 与私聊子助手的边界：
 *   - 群角色不读、不复制任何私聊角色卡（包括 owner 的）；
 *   - 默认轻角色 + 群聊变体，不写一对一关系；
 *   - 不自动演化；owner 可以改字/关掉，但不会被演化器追加标签。
 */

import { defaultLightCard, presetMeta, roomPersonaText } from './persona-presets.js'

export function roomPersonaName(entry) {
  const who = String(entry?.name || entry?.wxid || '群聊').trim()
  return `${who} · 群角色`
}

export function roomPrincipalOf(entry) {
  const wxid = String(entry?.wxid || entry?.sessionId || '').trim()
  return wxid ? `room:${wxid}` : ''
}

export function ensureRoomPersona({ personas, contacts, entry, now = () => Date.now() }) {
  if (!entry || entry.kind !== 'room') return null
  const principal = roomPrincipalOf(entry)
  if (!principal) return null

  const bound = entry.personaId ? personas.get(entry.personaId) : null
  if (bound && bound.principal === principal) return bound

  // 绑定丢失但档案还在：按 principal 找回并重绑，避免每个群生成多份。
  if (!bound) {
    const existing = (personas.list?.() ?? []).find((item) => item.principal === principal)
    if (existing) {
      try { contacts.upsert(entry.sessionId, { personaId: existing.id }) } catch { /* 重绑失败仍返回档案 */ }
      return existing
    }
  }

  // 群角色从默认卡生成，绝不继承 owner / 联系人的私聊底稿。
  const card = defaultLightCard()
  const text = roomPersonaText(entry, card)
  const persona = personas.add({
    name: roomPersonaName(entry),
    text,
    principal,
    ...presetMeta(card, text),
  })
  try { contacts.upsert(entry.sessionId, { personaId: persona.id }) } catch { /* 绑定失败仍返回档案 */ }
  return persona
}

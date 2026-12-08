/**
 * 子助手「关系档案」：按联系人取/建一份 principal=contact:<wxid> 的人格。
 *
 * 关键边界：
 *   - 绝不把规则写进 owner 的人格；联系人借用 owner 人格时先复制一份底稿；
 *   - 默认给每个联系人一张轻角色，不是空白；owner 可改字/换卡/关闭；
 *   - 只复制 owner 的底稿，绝不复制另一个联系人的档案（跨主体泄漏）。
 */

import { defaultLightCard, lightPersonaText, presetMeta } from './persona-presets.js'

export function contactPersonaName(entry) {
  const who = String(entry?.name || entry?.wxid || '联系人').trim()
  return `${who} · 相处方式`
}

/** 0.21–0.26 自动生成的兜底底稿；只迁移这一种，不碰 owner 手写内容。 */
function legacyGenericText(entry) {
  return `你是「${entry?.name || '对方'}」的聊天助手：语气自然、尊重对方，只聊你们之间的事。`
}

function upgradeLegacyPersona(persona, entry, { personas, settings }) {
  if (!persona || persona.presetId) return persona
  const config = settings?.get?.()?.persona ?? {}
  if (config.contacts?.defaultLight === false) return persona
  if (String(persona.text || '').trim() !== legacyGenericText(entry)) return persona
  const card = defaultLightCard()
  const text = lightPersonaText(entry, card)
  const updated = personas.update(persona.id, {
    text,
    ...presetMeta(card, text),
  })
  return updated ?? persona
}

export function ensureContactPersona({ personas, contacts, settings, entry, now = () => Date.now() }) {
  if (!entry || entry.kind === 'room') return null
  const wxid = String(entry.wxid || '').trim()
  if (!wxid) return null
  // 文件传输助手是主人自己的渠道，不是子助手。
  if (wxid === 'filehelper') return null
  const principal = `contact:${wxid}`
  const bound = entry.personaId ? personas.get(entry.personaId) : null
  if (bound && bound.principal === principal) {
    return upgradeLegacyPersona(bound, entry, { personas, settings })
  }

  // 绑定可能丢失（contacts.upsert 超时/被清空），但关系档案还在：先按 principal
  // 找回来并重新绑定，避免每轮自动演化都新建一份重复档案。
  if (!bound) {
    const existing = (personas.list?.() ?? []).find((item) => item.principal === principal)
    if (existing) {
      try { contacts.upsert(entry.sessionId, { personaId: existing.id }) } catch { /* 重绑失败仍返回档案 */ }
      return upgradeLegacyPersona(existing, entry, { personas, settings })
    }
  }

  // 只允许借用 owner 的底稿；绑定到别的联系人的档案一律忽略（隐私隔离）。
  let base = ''
  let presetId = ''
  let meta = null
  if (bound && bound.principal === 'owner') {
    base = String(bound.text || '').trim()
    presetId = String(bound.presetId || '').trim()
  }
  if (!base) {
    const config = settings?.get?.()?.persona ?? {}
    if (config.contacts?.defaultLight === false) {
      base = `你是「${entry.name || '对方'}」的聊天助手：语气自然、尊重对方，只聊你们之间的事。`
    } else {
      const card = defaultLightCard()
      base = lightPersonaText(entry, card)
      presetId = 'preset_default_light'
      meta = presetMeta(card, base)
    }
  }

  const persona = personas.add({
    name: contactPersonaName(entry),
    text: base,
    principal,
    presetId,
    ...(meta || {}),
  })
  try { contacts.upsert(entry.sessionId, { personaId: persona.id }) } catch { /* 绑定失败仍返回档案 */ }
  return persona
}

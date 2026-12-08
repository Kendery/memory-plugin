/**
 * 注入决策：这个人格该不该出现在这个会话里，以及分几段注入。
 *
 * 规则（按优先级）：
 *   1. settings.persona.enabled 关着 → 不注入；
 *   2. 联系人/群注册表里有 `personaEnabled=false` → 该主体不注入；
 *   3. 联系人：默认轻角色（没有档案就按预置卡生成）；
 *   4. 群：默认群角色（不继承 owner/联系人私聊卡，不注入状态段）；
 *   5. owner：只有显式会话绑定 / defaultMode=persona 才注入，默认通用助手。
 *
 * 0.21 起人格分两段：稳定段（底稿 + 表达/特质）在前，状态段（state）单独放后面，
 * 这样状态每天变化不会把记忆块的前缀缓存一起打掉。
 */

import { composePersonaText } from './personas.js'
import { sessionIdOf } from './sessions.js'
import { decayOf, renderLine } from './mood.js'
import { ensureContactPersona } from './contact-persona.js'
import { ensureRoomPersona } from './room-persona.js'

export { sessionIdOf }

function contactPersonaOf(persona) {
  // 联系人可以借用 owner 的「身份内核」底稿，但不能继承 owner 的表达/特质/状态：
  // 那些是主人自己的风格，不是共享身份。联系人专属档案（principal=contact:*）原样注入。
  if (persona && persona.principal === 'owner') {
    return { ...persona, traits: [], versions: [] }
  }
  return persona
}

function personaOf(sessionId, { settings, personas, sessions, contacts, isContact = () => false }) {
  if (!sessionId) return null
  const config = settings.get().persona
  if (!config.enabled) return null

  const entry = contacts?.get?.(sessionId) ?? null
  if (entry) {
    if (entry.personaEnabled === false) return null
    if (entry.kind === 'room') {
      if (config.rooms?.enabled === false) return null
      try {
        return ensureRoomPersona({ personas, contacts, entry })
      } catch {
        return null
      }
    }
    if (isContact(sessionId)) {
      if (config.contacts?.enabled === false) return null
      const bound = entry.personaId ? personas.get(entry.personaId) : null
      const expected = `contact:${entry.wxid || entry.sessionId}`
      if (bound && bound.principal === expected) return contactPersonaOf(bound)
      // 0.27 默认轻角色：没有档案就生成，不再要求 owner 先手动建。
      try {
        return contactPersonaOf(ensureContactPersona({ personas, contacts, settings, entry }))
      } catch {
        return null
      }
    }
  }

  // 没有注册表的联系人会话（旧数据/桥异常）：只认显式会话绑定，不自动建档案。
  if (isContact(sessionId)) {
    const binding = sessions.get(sessionId)
    if (!binding || binding.mode !== 'persona' || !binding.personaId) return null
    return contactPersonaOf(personas.get(binding.personaId))
  }

  const binding = sessions.get(sessionId)
  const mode = binding?.mode ?? config.defaultMode
  if (mode !== 'persona') return null

  const wanted = binding?.personaId || config.activeId
  // activeId 可能指向已删除的人格（例如测试/回滚后残留）：显式绑定优先，
  // 没有有效绑定时回落到 personas.active()，避免整段人格静默消失。
  const persona = (binding?.personaId ? personas.get(binding.personaId) : null)
    || (wanted ? personas.get(wanted) : null)
    || personas.active()
  // 联系人的「关系档案」不能被当成 owner 的默认人格。
  return persona && persona.principal === 'owner' ? persona : null
}

/** 人格的稳定段（底稿 + 表达/特质）与状态段（state）分开返回。 */
export function personaPartsFor(sessionId, deps) {
  const persona = personaOf(sessionId, deps)
  if (!persona) return { text: '', state: '' }
  const maxChars = Number(deps.settings.get().persona?.injectMaxChars) || 1200
  // 群只有固定角色，没有一对一状态：状态段永远为空。
  const room = String(persona.principal || '').startsWith('room:')
  return {
    text: composePersonaText(persona, { maxChars, sections: ['style', 'traits'] }),
    state: room ? '' : composePersonaText(persona, { maxChars: Math.min(400, maxChars), sections: ['state'] }),
  }
}

export function personaFor(sessionId, deps) {
  return personaPartsFor(sessionId, deps).text
}

/**
 * 情绪段：只在对应 principal 打开时给一行；纯基线/群聊/关闭时为空。
 * 单独抽出来是为了能脱离 index.js 单测。
 */
export function moodTextFor(sessionId, { settings, moodStore, principalFor, now = () => Date.now() } = {}) {
  try {
    if (!sessionId || !settings || !moodStore || typeof principalFor !== 'function') return ''
    const cfg = settings.get().mood
    if (!cfg || cfg.enabled !== true || cfg.inject === false) return ''
    const principal = principalFor(sessionId)
    if (String(principal).startsWith('room:')) return ''
    if (principal === 'owner' ? cfg.owner?.enabled !== true : cfg.contacts?.enabled !== true) return ''
    return renderLine(decayOf(moodStore.get(principal), cfg, now()), cfg)
  } catch {
    return ''
  }
}

/**
 * T5：内置角色卡的「只覆盖未修改的默认值」。
 *
 * 由预设卡生成的人格会带三个字段：presetId / presetHash / presetTextHash。
 * 插件升级后默认卡可能变了：
 *   - 人格正文仍等于 presetTextHash（用户没改过）→ 可以刷新成新卡文本；
 *   - 用户改过正文（hash 不符）→ 不动，只在列表里标「已自定义」；
 *   - 老人格没有基线 → 不猜，标记「无基线」，等人手处理。
 *
 * 只做检查与显式刷新，不在启动时自动改人格。
 */

import { sha256Text } from './hash.js'
import { presetCards, cardDigest, presetMeta, lightPersonaText, roomPersonaText } from './persona-presets.js'

function principalKind(principal) {
  const text = String(principal ?? '')
  if (text.startsWith('contact:')) return 'contact'
  if (text.startsWith('room:')) return 'room'
  return ''
}

function principalId(principal) {
  return String(principal ?? '').split(':').slice(1).join(':')
}

function entryForPrincipal(principal, entries) {
  const kind = principalKind(principal)
  const id = principalId(principal)
  if (!kind || !id) return null
  if (kind === 'contact') {
    return entries.find((entry) => entry?.kind !== 'room' && String(entry?.wxid ?? '') === id) ?? null
  }
  return entries.find((entry) => entry?.kind === 'room'
    && String(entry?.wxid || entry?.sessionId || '') === id) ?? null
}

function expectedTextFor(principal, entry, card) {
  const kind = principalKind(principal)
  if (kind === 'contact') return lightPersonaText(entry, card)
  if (kind === 'room') return roomPersonaText(entry, card)
  return ''
}

/**
 * 检查所有「基于预设卡」的人格。
 * @returns {{total:number, canRefresh:number, edited:number, noBaseline:number, unknown:number, items:Array}}
 */
export function inspectPresetPersonas({ personas, contacts, cards = presetCards() } = {}) {
  const byId = new Map(cards.map((card) => [card?.id, card]))
  const entries = contacts?.list?.() ?? []
  const list = personas?.list?.() ?? []
  const items = []
  for (const persona of list) {
    const presetId = String(persona?.presetId ?? '').trim()
    if (!presetId) continue
    const card = byId.get(presetId)
    const base = {
      id: persona.id,
      name: persona.name,
      principal: persona.principal,
      presetId,
      hasBaseline: Boolean(persona.presetHash && persona.presetTextHash),
    }
    if (!card) {
      items.push({ ...base, status: 'unknown-preset', cardChanged: false, edited: false, canRefresh: false })
      continue
    }
    const entry = entryForPrincipal(persona.principal, entries)
    if (!entry) {
      items.push({ ...base, status: 'no-entry', cardChanged: false, edited: false, canRefresh: false })
      continue
    }
    const cardChanged = Boolean(persona.presetHash) && persona.presetHash !== cardDigest(card)
    const edited = Boolean(persona.presetTextHash) && sha256Text(persona.text) !== persona.presetTextHash
    const expected = expectedTextFor(persona.principal, entry, card)
    const canRefresh = Boolean(expected) && cardChanged && !edited && base.hasBaseline
      && expected.trim() !== String(persona.text ?? '').trim()
    let status = 'unchanged'
    if (!base.hasBaseline) status = 'no-baseline'
    else if (edited) status = 'edited'
    else if (canRefresh) status = 'can-refresh'
    else if (cardChanged) status = 'same-text'
    items.push({
      ...base,
      status,
      cardChanged,
      edited,
      canRefresh,
      nextPreview: canRefresh ? expected.slice(0, 120) : '',
    })
  }
  return {
    total: items.length,
    canRefresh: items.filter((item) => item.canRefresh).length,
    edited: items.filter((item) => item.status === 'edited').length,
    noBaseline: items.filter((item) => item.status === 'no-baseline').length,
    unknown: items.filter((item) => item.status === 'unknown-preset').length,
    items,
  }
}

/**
 * 显式刷新。调用方负责 owner 校验、dry-run/confirm/reason；这里只写没有被改过的人格。
 * @returns {{updated:number, skipped:number, ids:string[]}}
 */
export function refreshPresetPersonas({ personas, contacts, cards = presetCards() } = {}) {
  const byId = new Map(cards.map((card) => [card?.id, card]))
  const entries = contacts?.list?.() ?? []
  let updated = 0
  let skipped = 0
  const ids = []
  for (const persona of personas?.list?.() ?? []) {
    const presetId = String(persona?.presetId ?? '').trim()
    if (!presetId) continue
    const card = byId.get(presetId)
    if (!card) { skipped += 1; continue }
    const entry = entryForPrincipal(persona.principal, entries)
    if (!entry) { skipped += 1; continue }
    if (!persona.presetHash || !persona.presetTextHash) { skipped += 1; continue }
    if (persona.presetHash === cardDigest(card)) { skipped += 1; continue }
    if (sha256Text(persona.text) !== persona.presetTextHash) { skipped += 1; continue }
    const text = expectedTextFor(persona.principal, entry, card)
    if (!text || text.trim() === String(persona.text ?? '').trim()) { skipped += 1; continue }
    const result = personas.update(persona.id, { text, ...presetMeta(card, text) })
    if (result) {
      updated += 1
      ids.push(persona.id)
    } else {
      skipped += 1
    }
  }
  return { updated, skipped, ids }
}

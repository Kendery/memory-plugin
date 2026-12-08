/**
 * 初始角色卡：轻角色 / 群默认角色。
 *
 * 卡片源数据在 docs/persona-cards.json（随 npm 包一起发布），这里负责把它
 * 拼成逐字注入的稳定文本。运行时不依赖模型：没有模型、没有演化，也要能
 * 给每个联系人/群一张短角色卡。
 *
 * 边界：
 *   - 轻角色只写「身份一句话 + 语气 + 长度 + 边界 + 1 条示例」，不写长人格；
 *   - 群角色不读私聊资料、不做一对一关系、不主动；
 *   - 这里只产出文本，不写盘、不改记忆。
 */

import { readFileSync } from 'node:fs'

import { readBuiltinAsset } from './builtin-assets.js'
import { sha256Text } from './hash.js'

/** docs/persona-cards.json 读不到时的兜底：保证插件仍能给默认轻角色。 */
const FALLBACK_LIGHT = Object.freeze({
  id: 'preset_default_light',
  name: '默认轻角色',
  persona: '友好、简洁的日常搭子；先接话，再补一句有用的。',
  speech: '1–2 句；不列点、不总结、不客服腔；不确定就说不确定。',
  initiative: '低；只在明确需要时开口。',
  boundaries: ['不假装人类', '不替你做决定', '不情感施压'],
  examples: [{ user: '今天有点累。', reply: '那就先歇会儿。需要我帮你把明天的事理一下吗？' }],
  groupVariant: '只回 @/点名，话更短，不主动。',
})

let cachedCards = null

/**
 * 读默认角色卡：优先走内置资产 manifest（hash 校验）；manifest 缺失/未登记时
 * 退化为读包内固定路径，hash 不符则不采用（避免被篡改的卡片悄悄生效）。
 */
function readCardsText() {
  try {
    return readBuiltinAsset('docs/persona-cards.json').text
  } catch (error) {
    if (error?.code !== 'asset-manifest-missing' && error?.code !== 'asset-not-listed') return ''
    try {
      return readFileSync(new URL('../docs/persona-cards.json', import.meta.url), 'utf8')
    } catch {
      return ''
    }
  }
}

/** 全部预设卡；读文件失败就返回空数组（调用方回落到 FALLBACK_LIGHT）。 */
export function presetCards() {
  if (cachedCards) return cachedCards
  try {
    const parsed = JSON.parse(readCardsText())
    cachedCards = Array.isArray(parsed?.cards) ? parsed.cards : []
  } catch {
    cachedCards = []
  }
  return cachedCards
}

/** 卡片内容指纹：用于判断「升级后默认卡有没有变」。 */
export function cardDigest(card) {
  return sha256Text(JSON.stringify(card ?? null))
}

/**
 * 由预设卡生成人格时的基线：卡片 hash + 生成文本 hash。
 * 之后刷新只覆盖「文本仍等于基线」的人格，用户改过的不动。
 */
export function presetMeta(card, text) {
  return {
    presetId: String(card?.id ?? '').trim().slice(0, 80),
    presetHash: cardDigest(card),
    presetTextHash: sha256Text(String(text ?? '')),
  }
}

export function defaultLightCard() {
  return presetCards().find((card) => card?.id === 'preset_default_light') ?? FALLBACK_LIGHT
}

/** 只保留能直接注入的短字段，防止整张卡被原样塞进提示词。 */
function short(value, max = 160) {
  return String(value ?? '').replace(/\s+/g, ' ').trim().slice(0, max)
}

function list(value, max = 4, itemMax = 60) {
  return (Array.isArray(value) ? value : [])
    .map((item) => short(item && typeof item === 'object' ? item.text : item, itemMax))
    .filter(Boolean)
    .slice(0, max)
}

function exampleBlock(card) {
  const first = Array.isArray(card?.examples) ? card.examples[0] : null
  if (!first || typeof first !== 'object') return ''
  const ask = short(first.user, 80)
  const reply = short(first.reply, 120)
  return ask && reply ? `示例——\n对方：${ask}\n你：${reply}` : ''
}

/**
 * 联系人默认轻角色正文。
 * 名字只用显示名，不用 wxid；资料卡（职业/偏好等）不在这里，避免把 owner 的
 * 备注或别的联系人信息混进子助手人格。
 */
export function lightPersonaText(entry, card = defaultLightCard()) {
  const who = short(entry?.name || entry?.nickname || entry?.profile?.nickname, 40) || '对方'
  const lines = [
    `你是「${who}」的微信聊天搭子，朋友式助手。`,
    `人设：${short(card.persona) || FALLBACK_LIGHT.persona}`,
    `说话：${short(card.speech) || FALLBACK_LIGHT.speech}`,
    `主动：${short(card.initiative) || FALLBACK_LIGHT.initiative}`,
  ]
  const boundaries = list(card.boundaries, 3, 40)
  if (boundaries.length) lines.push(`边界：${boundaries.join('；')}`)
  const example = exampleBlock(card)
  if (example) lines.push(example)
  return lines.join('\n')
}

/**
 * 群默认角色正文。
 * 不写「对某个成员的关系」，不写私聊资料/状态，也不鼓励主动发言。
 */
export function roomPersonaText(entry, card = defaultLightCard()) {
  const who = short(entry?.name || entry?.nickname, 40) || '这个群'
  const variant = short(card.groupVariant, 160) || FALLBACK_LIGHT.groupVariant
  const boundaries = list(card.boundaries, 3, 40)
  return [
    `你是「${who}」的微信群助手。`,
    `群聊：${variant}`,
    '语气：友好、克制、可靠；不站队、不煽动，不把私聊的一对一关系带进群。',
    boundaries.length ? `边界：${boundaries.join('；')}；不传播群友隐私` : '边界：不假装人类；不替群友做决定；不传播隐私；不情感施压',
  ].join('\n')
}

/**
 * 把一张预设卡渲染成联系人/群角色正文。UI 切换卡片时也走这里，
 * 保证「卡里有 13 张」和「实际注入什么」是同一套逻辑。
 */
export function cardPersonaText(card, { entry, group = false } = {}) {
  const source = card && typeof card === 'object' ? card : defaultLightCard()
  if (group) return roomPersonaText(entry, source)
  return lightPersonaText(entry, source)
}

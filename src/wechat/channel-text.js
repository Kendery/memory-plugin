/**
 * 微信桥注入的「通道说明」前缀。
 *
 * bridge.py 的 ask() 会在每个会话第一次说话时，把一段通道说明拼在联系人原话前面
 * 作为同一条 user 消息发进 DSH。那是给模型的运行时指令，不是联系人说的话：
 * 人格演化、日记、群记忆都不能把它当原话证据，否则会提炼出「只使用当前会话记忆」
 * 这类内部规则。
 */

export const CHANNEL_PREAMBLE = '（微信通道说明：'

/** 去掉桥的通道说明，只留联系人真正说的正文；不是桥消息就原样返回。 */
export function stripChannelPreamble(value) {
  const text = String(value ?? '')
  if (!text.startsWith(CHANNEL_PREAMBLE)) return text
  const end = text.indexOf('\n\n')
  // 只有前缀没有正文：整条都是桥生成的，不算用户消息。
  if (end === -1) return ''
  return text.slice(end + 2)
}

/**
 * 0.33 M-21：从最近联系人的记忆标签里滚动生成「近期话题」。
 *
 * 只做确定性统计，不调用模型：近 N 天内的记忆，按标签出现次数 + 新鲜度打分，
 * 过滤掉交接/系统类标签，返回前 limit 个。owner 在联系人资料页可一键填入，
 * 保存后才写进 profile.recentTopics（不自动覆盖手写内容）。
 */

const DAY_MS = 86_400_000

const STOP_TAGS = new Set([
  'handoff', '交接', '快照', '压缩', '记忆', '对话', '微信', '联系人', 'auto', '状态',
])

function normalizeTag(value) {
  return String(value ?? '').replace(/\s+/g, ' ').trim()
}

/**
 * @param {{ items?: Array<object>, now?: number, days?: number, limit?: number }} options
 * @returns {Array<{text:string,score:number,count:number}>}
 */
export function deriveRecentTopics({ items = [], now = Date.now(), days = 30, limit = 6 } = {}) {
  const windowDays = Math.max(1, Math.min(365, Number(days) || 30))
  const max = Math.max(1, Math.min(20, Number(limit) || 6))
  const cutoff = now - windowDays * DAY_MS
  const scores = new Map()
  for (const item of Array.isArray(items) ? items : []) {
    if (!item || item.invalidAt) continue
    const at = Number(item.updatedAt) || Number(item.createdAt) || 0
    if (!at || at < cutoff) continue
    const age = Math.max(0, 1 - (now - at) / (windowDays * DAY_MS))
    for (const raw of Array.isArray(item.tags) ? item.tags : []) {
      const tag = normalizeTag(raw)
      if (!tag || tag.length < 2 || tag.length > 16) continue
      if (STOP_TAGS.has(tag.toLowerCase())) continue
      const current = scores.get(tag) || { count: 0, score: 0 }
      current.count += 1
      current.score += 1 + age * 0.8
      scores.set(tag, current)
    }
  }
  return [...scores.entries()]
    .map(([text, value]) => ({ text, count: value.count, score: Math.round(value.score * 100) / 100 }))
    .sort((left, right) => (right.score - left.score) || (right.count - left.count) || left.text.localeCompare(right.text))
    .slice(0, max)
}

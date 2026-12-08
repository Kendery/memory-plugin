/**
 * 压缩快照：会话被 compact 时，把摘要留成一条 session 范围记忆。
 *
 * 压缩后旧消息会从模型上下文里消失；快照的作用是「以后还能找回来」。
 * 它被标成已失效（invalidAt=压缩时间），所以不会进入每轮注入，只在
 * memory_search / memory_read / 管理页里可见——不跟压缩后的窗口抢 token。
 */

import { looksLikeSecret } from './secret.js'
import { normalizeText } from './store/entry.js'
import { formatLocalDateTime } from './time.js'

const MAX_SNAPSHOT_CHARS = 8000

function stamp(ts) {
  return formatLocalDateTime(ts)
}

/** compaction/summary 的 summary 是 text block 数组；兼容字符串和旧形状。 */
function summaryText(value) {
  if (typeof value === 'string') return value
  if (Array.isArray(value)) {
    return value.map((block) => {
      if (typeof block === 'string') return block
      return block && typeof block.text === 'string' ? block.text : ''
    }).filter(Boolean).join('\n')
  }
  if (value && typeof value.text === 'string') return value.text
  return ''
}

export function createCompactionSnapshots({ store, settings, options = {}, logger, now = () => Date.now(), namespaceFor = null } = {}) {
  function enabled() {
    try {
      return settings?.get?.().snapshot?.enabled !== false
    } catch {
      return false
    }
  }

  function handle(session, event) {
    if (!enabled()) return null
    if (!event || event.type !== 'compaction/summary') return null
    const sessionId = typeof session?.id === 'string'
      ? session.id
      : (typeof session === 'string' ? session : '')
    if (!sessionId) return null
    const raw = normalizeText(summaryText(event.data?.summary))
    if (!raw) return null
    if (looksLikeSecret(raw)) return null
    const text = raw.length > MAX_SNAPSHOT_CHARS
      ? `${raw.slice(0, MAX_SNAPSHOT_CHARS)}…（快照截断）`
      : raw

    const at = Number(event.time) || now()
    let namespace = ''
    try {
      namespace = typeof namespaceFor === 'function' ? String(namespaceFor(sessionId) || '') : ''
    } catch { namespace = '' }
    try {
      const { item, deduped } = store.add({
        text,
        summary: `会话压缩快照 ${stamp(at)}`,
        kind: 'episodic',
        scope: 'session',
        namespace,
        sessionId,
        originSessionId: sessionId,
        tags: 'compaction,snapshot',
        source: 'auto',
        invalidAt: at,
        maxTextChars: Math.max(Number(options.maxTextChars) || 2000, text.length),
      })
      return { item, deduped }
    } catch (error) {
      try {
        logger?.warn?.(`[dsh-memory] 压缩快照写入失败：${error?.message ?? error}`)
      } catch { /* 日志失败不影响会话 */ }
      return null
    }
  }

  return { handle }
}

/**
 * 会话元数据：标题与「会话还在不在」。
 *
 * 不直接读 session 日志文件：宿主已经有一个 sessionQuery 服务，负责在
 * 实时会话优先、持久化日志兜底之间做选择，并把 `session/title` 折成标题。
 * 拿不到这个服务（或读标题失败）时一律降级为空，页面再用 id 前 8 位回退。
 */

const TITLE_TTL_MS = 30_000

function cleanId(value) {
  return typeof value === 'string' ? value.trim() : ''
}

/** 标题快照可能是字符串，也可能是 `{ title }`；两种都接受，方便宿主版本演进。 */
function titleOfSnapshot(snapshot) {
  if (typeof snapshot === 'string') return snapshot.trim()
  if (snapshot && typeof snapshot === 'object' && typeof snapshot.title === 'string') {
    return snapshot.title.trim()
  }
  return ''
}

export function createSessionMeta({ getQuery, hasPersistence, now = () => Date.now(), ttlMs = TITLE_TTL_MS } = {}) {
  const titleCache = new Map()

  function query() {
    try {
      return getQuery?.() ?? null
    } catch {
      return null
    }
  }

  function persistenceReady() {
    if (typeof hasPersistence !== 'function') return true
    try {
      return hasPersistence() === true
    } catch {
      return false
    }
  }

  async function titlesFor(ids) {
    const wanted = [...new Set((Array.isArray(ids) ? ids : []).map(cleanId).filter(Boolean))]
    const titles = new Map()
    if (!wanted.length) return titles

    const at = now()
    const missing = []
    for (const id of wanted) {
      const hit = titleCache.get(id)
      if (hit && hit.expiresAt > at) {
        if (hit.title) titles.set(id, hit.title)
      } else {
        missing.push(id)
      }
    }
    if (!missing.length) return titles

    const service = query()
    if (!service || typeof service.readTitleSnapshots !== 'function') return titles

    let results
    try {
      results = await service.readTitleSnapshots(missing)
    } catch {
      return titles
    }

    for (const result of Array.isArray(results) ? results : []) {
      const id = cleanId(result?.sessionId)
      if (!id) continue
      const title = result?.status === 'fulfilled'
        ? titleOfSnapshot(result.value?.title)
        : ''
      titleCache.set(id, { title, expiresAt: at + ttlMs })
      if (title) titles.set(id, title)
    }
    return titles
  }

  async function titleOf(id) {
    const sessionId = cleanId(id)
    if (!sessionId) return ''
    const titles = await titlesFor([sessionId])
    return titles.get(sessionId) ?? ''
  }

  /**
   * 返回当前所有「活着」的会话 id（实时 + 已持久化）。
   * @returns {Promise<Set<string>|null>} 服务不可用或列表失败时返回 null——调用方应跳过判断，别误报。
   */
  async function existingSessionIds() {
    if (!persistenceReady()) return null
    const service = query()
    if (!service || typeof service.listSessions !== 'function') return null
    try {
      const rows = await service.listSessions()
      const ids = new Set()
      for (const row of Array.isArray(rows) ? rows : []) {
        const id = cleanId(row?.header?.id)
        if (id) ids.add(id)
      }
      return ids
    } catch {
      return null
    }
  }

  function clear() {
    titleCache.clear()
  }

  return { titlesFor, titleOf, existingSessionIds, clear }
}

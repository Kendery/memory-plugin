/**
 * 反馈与裁决：API 和管理页、工具共用同一套写入逻辑，避免两条路径语义漂移。
 *
 * 约定：
 * - 只有 clear 会清 feedback；stale 才改 invalidAt，且 clear 恢复反馈前的值；
 * - 每次动作都写 feedbackHistory（含 sessionId / note / at），最多 20 条；
 * - 裁决/合并只把「输家」标为失效并互链，不删除原文。
 */

function withHistory(item, entry) {
  return [...(item.feedbackHistory ?? []), entry].slice(-20)
}

export function applyFeedback({
  store, id, kind, note = '', sessionId = '', at = Date.now(),
} = {}) {
  const current = store.get(id)
  if (!current) return null
  const historyEntry = { kind, at, note, sessionId }

  if (kind === 'clear') {
    const feedback = current.feedback
    // 没有反馈时保持原样：不能顺手把 invalidAt 清掉（压缩快照就是这么复活的）。
    if (!feedback) return { item: current, cleared: false }
    const patch = {
      feedback: null,
      feedbackHistory: withHistory(current, { ...historyEntry, kind: 'clear', note: '' }),
    }
    patch.strength = feedback.previousStrength ?? 1
    if (feedback.kind === 'stale') {
      if (feedback.previousInvalidAt !== undefined) patch.invalidAt = feedback.previousInvalidAt
      else if (!current.tags.includes('snapshot')) patch.invalidAt = null
      // 旧数据没有 previousInvalidAt 且是快照：保留当前 invalidAt，绝不复活。
    }
    return { item: store.update(id, patch), cleared: true }
  }

  if (!['wrong', 'stale', 'confirm'].includes(kind)) {
    throw new Error('kind 只能是 wrong / stale / confirm / clear')
  }

  const patch = { feedbackHistory: withHistory(current, historyEntry) }
  const previousStrength = current.feedback?.previousStrength ?? current.strength
  if (kind === 'wrong') {
    patch.feedback = { kind: 'wrong', at, note, previousStrength }
    patch.strength = 0
  } else if (kind === 'stale') {
    patch.feedback = {
      kind: 'stale',
      at,
      note,
      previousInvalidAt: current.feedback?.kind === 'stale'
        ? current.feedback.previousInvalidAt
        : current.invalidAt,
      previousStrength,
    }
    patch.invalidAt = at
  } else {
    // 正反馈只记录信任信号；如果之前标过不对，顺手恢复强度。
    patch.feedback = { kind: 'confirm', at, note, previousStrength }
    // 确认即「已审核」：auto 条目不再被封顶在「需谨慎」；owner/联系人
    // 的显式确认都算一次人工复核，来源记在 confirmedBy。
    patch.reviewedAt = at
    patch.confirmedBy = sessionId || current.confirmedBy || 'owner'
    if (current.feedback?.kind === 'wrong') patch.strength = previousStrength
    // 已标过时后又确认有用：恢复反馈前的失效时间，不能永远留在失效态。
    if (current.feedback?.kind === 'stale') {
      patch.invalidAt = current.feedback.previousInvalidAt !== undefined
        ? current.feedback.previousInvalidAt
        : (current.tags.includes('snapshot') ? current.invalidAt : null)
    }
  }
  return { item: store.update(id, patch), cleared: false }
}

export function resolveConflict({
  store, winnerId, loserId, at = Date.now(), note = '', sessionId = '',
} = {}) {
  const winner = store.get(winnerId)
  const loser = store.get(loserId)
  if (!winner || !loser || winner.id === loser.id) return null
  const updated = store.update(loserId, {
    invalidAt: at,
    links: [...new Set([...(loser.links ?? []), winnerId])],
    feedbackHistory: withHistory(loser, {
      kind: 'superseded',
      at,
      note: note || `以 #${winnerId} 为准`,
      sessionId,
    }),
  })
  // 互链：winner 也记录 loser，图/体检才能双向看到关系。
  const winnerUpdated = store.update(winnerId, {
    links: [...new Set([...(winner.links ?? []), loserId])],
  })
  return { winner: winnerUpdated ?? winner, loser: updated }
}

/** 合并预演：只算 winner/losers，不写盘；与 mergeMemories 用同一套排序规则。 */
export function planMergeMemories({ store, ids = [] } = {}) {
  const wanted = [...new Set(ids.map((id) => String(id ?? '').trim()).filter(Boolean))]
  const items = wanted.map((id) => store.get(id)).filter(Boolean)
  if (items.length < 2) return null
  const winner = items.slice().sort((a, b) => (b.updatedAt || 0) - (a.updatedAt || 0))[0]
  return {
    winnerId: winner.id,
    winnerSummary: winner.summary,
    winnerText: String(winner.text ?? '').slice(0, 200),
    ids: items.map((item) => item.id),
    losers: items
      .filter((item) => item.id !== winner.id)
      .map((item) => ({
        id: item.id,
        summary: item.summary,
        updatedAt: item.updatedAt,
        invalidAt: item.invalidAt ?? null,
      })),
  }
}

export function mergeMemories({
  store, ids = [], at = Date.now(), sessionId = '', reason = '',
} = {}) {
  const wanted = [...new Set(ids.map((id) => String(id ?? '').trim()).filter(Boolean))]
  const items = wanted.map((id) => store.get(id)).filter(Boolean)
  if (items.length < 2) return null
  const winner = items.slice().sort((a, b) => (b.updatedAt || 0) - (a.updatedAt || 0))[0]
  const why = String(reason ?? '').trim().slice(0, 200)
  let merged = 0
  for (const item of items) {
    if (item.id === winner.id) continue
    const updated = store.update(item.id, {
      invalidAt: at,
      links: [...new Set([...(item.links ?? []), winner.id])],
      feedbackHistory: withHistory(item, {
        kind: 'merged',
        at,
        note: why ? `合并到 #${winner.id}（${why}）` : `合并到 #${winner.id}`,
        sessionId,
      }),
    })
    if (updated) merged += 1
  }
  const loserIds = items.filter((item) => item.id !== winner.id).map((item) => item.id)
  const winnerUpdated = loserIds.length
    ? store.update(winner.id, { links: [...new Set([...(winner.links ?? []), ...loserIds])] })
    : winner
  return { winner: winnerUpdated ?? winner, merged }
}

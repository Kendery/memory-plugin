/**
 * 候选确认：工具（memory_review）和页面 API 共用同一套语义。
 *
 * 确认不是简单地“把候选正文抄进记忆库”：
 * - 保留候选的 aliases / evidence / originSessionId / originChannel；
 * - 写 reviewedAt + confirmedBy，供分级判断“人工确认过的自动提炼”；
 * - 同范围已有同文时，至少给已有条目补一次确认。
 */

import { findDuplicateForKeep } from './similar.js'

export function keepCandidate({
  store,
  candidate,
  at = Date.now(),
  maxTextChars = 2000,
  confirmedBy = 'owner',
} = {}) {
  if (!store || !candidate) throw new Error('keepCandidate: 缺少 store 或 candidate')
  // 候选转正前先查一道近重复：批量确认时不再把同一句换说法复制进库。
  // 候选若带冲突结论（supersedes），说明它要更新旧记忆，不能按重复丢掉。
  if (!candidate.supersedes) {
    const duplicate = findDuplicateForKeep(store.list(), {
      summary: candidate.summary,
      text: candidate.text,
      namespace: candidate.namespace || '',
      scope: candidate.scope || 'global',
    })
    if (duplicate) {
      let item = duplicate.item
      if (item.source === 'auto' && !item.reviewedAt) {
        try {
          item = store.update(item.id, { reviewedAt: at, confirmedBy }) ?? item
        } catch { /* 补确认失败不影响去重结果 */ }
      }
      return {
        item,
        deduped: true,
        reviewed: Boolean(item.reviewedAt),
        near: Math.round(duplicate.score * 100) / 100,
      }
    }
  }
  const result = store.add({
    text: candidate.text,
    summary: candidate.summary,
    kind: candidate.kind,
    scope: candidate.scope,
    namespace: candidate.namespace || '',
    workspace: candidate.workspace || '',
    sessionId: candidate.sessionId || '',
    originSessionId: candidate.originSessionId || candidate.sessionId || '',
    originChannel: candidate.originChannel || '',
    tags: candidate.tags,
    aliases: candidate.aliases,
    factKey: candidate.factKey,
    evidence: candidate.evidence,
    // 自动提炼保留 auto 来源；人工提议算作用户确认过的聊天来源。
    source: candidate.source === 'auto' ? 'auto' : 'chat',
    reviewedAt: at,
    confirmedBy,
    maxTextChars,
  })
  // 候选在提炼阶段被冲突检测判过「可能取代旧记忆」：用户确认后，才把软指针
  // 落到旧条目上。候选未确认/被丢弃时，旧记忆保持原样，不会被永久挤出注入。
  if (result?.item && candidate.supersedes) {
    try {
      const old = store.get(candidate.supersedes)
      if (old && old.id !== result.item.id && !old.invalidAt) {
        store.update(old.id, {
          possibleSupersededBy: result.item.id,
          possibleSupersededAt: at,
          links: [...new Set([...(old.links ?? []), result.item.id])],
          feedbackHistory: [...(old.feedbackHistory ?? []), {
            kind: 'superseded',
            at,
            note: `候选确认后取代：被 #${result.item.id}`,
            sessionId: '',
          }].slice(-20),
        })
      }
    } catch { /* 软指针失败不影响候选转正 */ }
  }
  if (result.deduped && result.item.source === 'auto' && !result.item.reviewedAt) {
    const updated = store.update(result.item.id, { reviewedAt: at, confirmedBy })
    return { item: updated ?? result.item, deduped: true, reviewed: true }
  }
  return { ...result, reviewed: Boolean(result.item.reviewedAt) }
}

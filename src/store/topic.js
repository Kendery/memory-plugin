/**
 * 派生记忆的幂等写入（P1-4）：同 topicKey + 同 namespace + 同 scope 视为同一条，
 * 再次生成时覆盖正文/摘要/证据，不新增一条。
 *
 * 放在 store 外面而不是改适配器：JSON 与 physical 两种布局都能用，
 * 写入频率低（每天一条），list + update 的成本可以忽略。
 */

export function findByTopicKey(store, topicKey, { namespace = 'owner', scope = 'global' } = {}) {
  const key = String(topicKey ?? '').trim()
  if (!key) return null
  return store.list().find((item) => item.topicKey === key
    && String(item.namespace ?? '') === namespace
    && String(item.scope ?? 'global') === scope) ?? null
}

/**
 * @returns {{item: object|null, created: boolean, updated: boolean}}
 */
export function upsertTopic(store, input = {}, { now = () => Date.now() } = {}) {
  const topicKey = String(input.topicKey ?? '').trim()
  if (!topicKey) throw new Error('upsertTopic 需要 topicKey')
  const namespace = String(input.namespace ?? 'owner')
  const scope = String(input.scope ?? 'global')
  const existing = findByTopicKey(store, topicKey, { namespace, scope })
  if (existing) {
    const patch = { ...input }
    // id/createdAt 是身份，不随重新生成改变；updatedAt 由 store.update 写。
    delete patch.id
    delete patch.createdAt
    delete patch.useCount
    delete patch.usedAt
    delete patch.lastUsedAt
    delete patch.exposeCount
    delete patch.readCount
    const item = store.update(existing.id, patch)
    return { item: item ?? existing, created: false, updated: Boolean(item) }
  }
  const result = store.add({ ...input, namespace, scope, preserveCreatedAt: true })
  return { item: result.item ?? null, created: !result.deduped, updated: false, deduped: result.deduped === true }
}

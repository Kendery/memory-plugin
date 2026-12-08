/**
 * M-02 / S6：破坏性操作的统一契约。
 *
 * 约定（管理页与 API 共用）：
 *   - `dryRun` 默认 true：不传就是「只看计划」，返回 preview / requires；
 *   - 执行必须 `dryRun:false` + `confirm:true`，否则明确拒绝；
 *   - 每次执行都带一条 `reason`（缺省用操作名 + by owner），写进审计/历史。
 *
 * 这样「检查」和「执行」是两个请求，页面可以先展示计数再让用户确认。
 */

export const MAX_REASON_CHARS = 200

/** 把请求体解析成统一的破坏性操作参数；不改变任何数据。 */
export function destructiveGate(body = {}, { operation = '', defaultReason = '' } = {}) {
  const value = String(body?.reason ?? '').trim().slice(0, MAX_REASON_CHARS)
  return {
    operation,
    dryRun: body?.dryRun !== false,
    confirm: body?.confirm === true,
    explicitReason: Boolean(value),
    reason: value || defaultReason || `${operation} by owner`,
  }
}

/** dry-run 响应：默认契约里执行还需要 confirm（以及页面自己的二次确认）。 */
export function destructivePreview(gate, preview) {
  return {
    ok: true,
    dryRun: true,
    operation: gate.operation,
    reason: gate.reason,
    requires: { confirm: true },
    // 预览字段同时放在顶层（兼容既有页面）和 preview 下（新调用方按契约读）。
    ...(preview && typeof preview === 'object' ? preview : {}),
    preview,
  }
}

/** 执行完成响应：把实际使用的 reason / operation 一起回传，方便页面/日志对齐。 */
export function destructiveResult(gate, payload = {}) {
  return {
    ok: true,
    dryRun: false,
    operation: gate.operation,
    reason: gate.reason,
    ...payload,
  }
}

/**
 * 插件自带路由的统一 Origin 守卫（0.37 P2-14）。
 *
 * 三条本地接口（/api/memory, /api/wechat, /api/jiri）原先只有管理接口做了同源校验；
 * 这里收成一处，所有路由入口先过它，避免宿主策略变化时裸奔。
 *
 * 约定：
 *   - 带 Origin 且与请求 URL 不同源 → 403 cross-origin；
 *   - Origin 解析不了 / 是 "null" → 403 bad-origin；
 *   - 没有 Origin（本地进程、CLI、桥）→ 放行，交给宿主的 signed cookie / isTrustedApiRequest。
 */
export function crossOriginResponse(request) {
  const origin = request?.headers?.get?.('origin') || ''
  if (!origin) return null
  const deny = (code, message) => Response.json(
    { ok: false, error: { code, message } },
    { status: 403, headers: { 'cache-control': 'no-store' } },
  )
  try {
    const requestOrigin = new URL(String(request?.url ?? '')).origin
    if (!requestOrigin || requestOrigin === 'null') return deny('bad-origin', 'Origin 不合法')
    if (new URL(origin).origin !== requestOrigin) {
      return deny('cross-origin', '不允许跨域调用管理接口')
    }
  } catch {
    return deny('bad-origin', 'Origin 不合法')
  }
  return null
}

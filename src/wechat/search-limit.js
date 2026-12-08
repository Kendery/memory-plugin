/**
 * 联系人 web_search 限流：滑动窗口（默认 60 秒 2 次）+ 每日上限（默认 20 次）。
 *
 * 为什么不用 usage 账本：usage 记的是 token，搜索的辅助调用没有 token 明细；
 * 而且这里要的是「允许/拒绝」的同步判定，必须在 guard 里直接返回。
 *
 * 窗口在内存里（单进程），每日计数落盘（desktop / sdk 两个进程共享同一份），
 * 文件：<storages>/dsh-memory/wechat-search.json。写失败时**放行**还是拒绝？
 * 这里选择拒绝（fail closed）：限流文件坏了也不能把联系人变成无限搜索。
 */

import { randomBytes } from 'node:crypto'
import { mkdirSync, readFileSync, renameSync, statSync, writeFileSync } from 'node:fs'
import { dirname, resolve } from 'node:path'

import { parseJsonText, renameWithRetry } from '../jsonx.js'
import { withFileLock } from '../fslock.js'
import { localDayKey } from './usage.js'

const SCHEMA = 1
const DAY_MS = 86_400_000

export const SEARCH_LIMIT_DEFAULTS = Object.freeze({
  windowMs: 60_000,
  perWindow: 2,
  perDay: 20,
  retainDays: 30,
})

function cleanPrincipal(value) {
  const text = typeof value === 'string' ? value.trim().slice(0, 200) : ''
  // 只给联系人/群限流；owner 不该走到这里，传进来也按未知主体处理。
  if (text.startsWith('contact:') || text.startsWith('room:')) return text
  return ''
}

function cleanCount(value) {
  const number = Number(value)
  return Number.isFinite(number) && number > 0 ? Math.floor(number) : 0
}

function normalizeState(raw, now = Date.now()) {
  const cutoff = localDayKey(now - SEARCH_LIMIT_DEFAULTS.retainDays * DAY_MS)
  const principals = {}
  for (const [principal, value] of Object.entries(raw?.principals ?? {})) {
    const key = cleanPrincipal(principal)
    if (!key) continue
    const days = {}
    for (const [day, count] of Object.entries(value?.days ?? {})) {
      if (!/^\d{4}-\d{2}-\d{2}$/.test(day) || day < cutoff) continue
      const n = cleanCount(count)
      if (n > 0) days[day] = n
    }
    principals[key] = { days }
  }
  return { version: SCHEMA, principals }
}

function fileStamp(file) {
  try {
    const stat = statSync(file)
    return `${stat.mtimeMs}:${stat.size}`
  } catch {
    return ''
  }
}

/**
 * @param {string} file wechat-search.json
 * @param {{ now?: Function, windowMs?: number, perWindow?: number, perDay?: number }} options
 */
export function createSearchLimit(file, {
  now = () => Date.now(),
  windowMs = SEARCH_LIMIT_DEFAULTS.windowMs,
  perWindow = SEARCH_LIMIT_DEFAULTS.perWindow,
  perDay = SEARCH_LIMIT_DEFAULTS.perDay,
} = {}) {
  const path = resolve(file)
  mkdirSync(dirname(path), { recursive: true })
  const windowMsValue = Math.max(1_000, Math.trunc(Number(windowMs) || SEARCH_LIMIT_DEFAULTS.windowMs))
  const perWindowValue = Math.max(1, Math.trunc(Number(perWindow) || SEARCH_LIMIT_DEFAULTS.perWindow))
  const perDayValue = Math.max(1, Math.trunc(Number(perDay) || SEARCH_LIMIT_DEFAULTS.perDay))

  let state = { version: SCHEMA, principals: {} }
  try {
    state = normalizeState(parseJsonText(readFileSync(path, 'utf8')), now())
  } catch (error) {
    if (error?.code !== 'ENOENT') {
      try { renameSync(path, `${path}.broken-${Date.now()}`) } catch { /* 坏文件不阻塞 */ }
    }
  }
  let stamp = fileStamp(path)
  /** principal -> 最近窗口内的毫秒时间戳 */
  const windows = new Map()

  function refresh() {
    const next = fileStamp(path)
    if (next === stamp) return
    stamp = next
    try {
      state = normalizeState(parseJsonText(readFileSync(path, 'utf8')), now())
    } catch { /* 保持内存快照 */ }
  }

  function write(next) {
    const tmp = `${path}.tmp-${process.pid}-${randomBytes(3).toString('hex')}`
    writeFileSync(tmp, `${JSON.stringify(next, null, 2)}\n`, { encoding: 'utf8', mode: 0o600 })
    renameWithRetry(tmp, path)
    state = next
    stamp = fileStamp(path)
  }

  function dayCount(principal, day) {
    return cleanCount(state.principals?.[principal]?.days?.[day])
  }

  /**
   * 判断并占位：允许时立即把本次计入窗口与当日计数（防止并发连续放行）。
   * @returns {{ok: boolean, reason?: string, windowCount: number, dayCount: number, remainingWindow: number, remainingDay: number}}
   */
  function allow(principal, { at = now() } = {}) {
    const key = cleanPrincipal(principal)
    const ts = Number(at) || now()
    if (!key) {
      return { ok: false, reason: 'unknown-principal', windowCount: 0, dayCount: 0, remainingWindow: 0, remainingDay: 0 }
    }
    const recent = (windows.get(key) ?? []).filter((value) => ts - value < windowMsValue)
    windows.set(key, recent)
    if (recent.length >= perWindowValue) {
      return {
        ok: false, reason: 'window',
        windowCount: recent.length, dayCount: dayCount(key, localDayKey(ts)),
        remainingWindow: 0, remainingDay: Math.max(0, perDayValue - dayCount(key, localDayKey(ts))),
      }
    }
    try {
      return withFileLock(path, () => {
        refresh()
        const day = localDayKey(ts)
        const used = dayCount(key, day)
        if (used >= perDayValue) {
          return { ok: false, reason: 'daily', windowCount: recent.length, dayCount: used, remainingWindow: 0, remainingDay: 0 }
        }
        const next = {
          version: SCHEMA,
          principals: {
            ...state.principals,
            [key]: { days: { ...(state.principals?.[key]?.days ?? {}), [day]: used + 1 } },
          },
        }
        write(next)
        recent.push(ts)
        windows.set(key, recent)
        return {
          ok: true,
          windowCount: recent.length, dayCount: used + 1,
          remainingWindow: Math.max(0, perWindowValue - recent.length),
          remainingDay: Math.max(0, perDayValue - (used + 1)),
        }
      })
    } catch {
      // 锁超时/文件坏：fail closed，宁可拒绝一次搜索。
      return { ok: false, reason: 'storage', windowCount: recent.length, dayCount: 0, remainingWindow: 0, remainingDay: 0 }
    }
  }

  /** 新的一轮用户消息到达：只清窗口，不动当日计数。 */
  function resetWindow(principal) {
    const key = cleanPrincipal(principal)
    if (key) windows.delete(key)
  }

  function status(principal, { at = now() } = {}) {    const key = cleanPrincipal(principal)
    const ts = Number(at) || now()
    if (!key) return { principal: '', windowCount: 0, dayCount: 0, remainingWindow: 0, remainingDay: 0 }
    const recent = (windows.get(key) ?? []).filter((value) => ts - value < windowMsValue)
    const day = dayCount(key, localDayKey(ts))
    return {
      principal: key,
      windowCount: recent.length,
      dayCount: day,
      remainingWindow: Math.max(0, perWindowValue - recent.length),
      remainingDay: Math.max(0, perDayValue - day),
      windowMs: windowMsValue,
      perWindow: perWindowValue,
      perDay: perDayValue,
    }
  }

  return { path, allow, status, resetWindow, perWindow: perWindowValue, perDay: perDayValue, windowMs: windowMsValue }
}

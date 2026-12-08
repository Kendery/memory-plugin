/**
 * 跨进程文件锁：给 JSON 存储的「读-改-写」加一个短临界区。
 *
 * 场景：desktop 进程和 bridge 拉起的 SDK 进程共用 memories.json；只靠原子 rename
 * 只能防止文件损坏，挡不住 A 读 → B 读 → A 写 → B 写 的丢更新。这里用同目录
 * `.lock` 文件做同步锁，进程崩溃留下的锁超过 staleMs 会被清理。
 *
 * 注意：这是同步锁，调用方都是同步文件操作；不要在锁内 await。
 */

import { randomBytes } from 'node:crypto'
import { closeSync, mkdirSync, openSync, readFileSync, statSync, unlinkSync, writeSync } from 'node:fs'
import { dirname } from 'node:path'

const RETRY_CODES = new Set(['EEXIST'])

function sleepSync(ms) {
  try {
    Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, ms)
  } catch { /* 环境不支持就空转重试 */ }
}

/** 锁文件里写的是 `<pid>:<token>`；旧版本只有 pid。 */
function lockOwner(content) {
  const text = String(content ?? '').trim()
  const [pidText] = text.split(':')
  const pid = Number(pidText)
  return { pid: Number.isInteger(pid) && pid > 0 ? pid : 0, token: text }
}

function pidAlive(pid) {
  if (!pid) return false
  try {
    process.kill(pid, 0)
    return true
  } catch (error) {
    // EPERM = 进程存在但无权限；ESRCH = 已退出。其他错误按「可能存活」处理，宁可不抢锁。
    return error?.code !== 'ESRCH'
  }
}

export function withFileLock(file, task, { timeoutMs = 3000, staleMs = 10_000, retryMs = 10 } = {}) {
  // 锁文件与数据文件同目录；新主体第一次写入时目录可能还没建。
  mkdirSync(dirname(file), { recursive: true })
  const lock = `${file}.lock`
  const started = Date.now()
  const token = `${process.pid}:${randomBytes(8).toString('hex')}`
  let fd = null
  while (fd === null) {
    try {
      fd = openSync(lock, 'wx')
      try { writeSync(fd, token) } catch { /* 写 token 失败不影响锁 */ }
    } catch (error) {
      if (!RETRY_CODES.has(error?.code)) throw error
      try {
        const stat = statSync(lock)
        const owner = lockOwner(readFileSync(lock, 'utf8'))
        // 持有者仍存活时绝不按 mtime 抢锁；只有对方已退出才清理陈旧锁。
        if (Date.now() - stat.mtimeMs > staleMs && !pidAlive(owner.pid)) {
          try { unlinkSync(lock) } catch { /* 别人先清掉了 */ }
          continue
        }
      } catch { /* 锁刚被释放 */ }
      if (Date.now() - started > timeoutMs) {
        throw new Error(`文件被占用，等待锁超时：${file}`)
      }
      sleepSync(retryMs)
    }
  }
  try {
    return task()
  } finally {
    try { closeSync(fd) } catch { /* ignore */ }
    // 只释放自己的锁：如果锁曾被别人清理/重建，不能误删别人的锁。
    try {
      if (lockOwner(readFileSync(lock, 'utf8')).token === token) unlinkSync(lock)
    } catch { /* ignore */ }
  }
}

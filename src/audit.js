/**
 * 审计日志：只记「谁在什么时候对谁做了什么」，不抄正文。
 *
 * 用途：owner 跨会话读联系人记忆、应用联系人人格、改共享范围、清空联系人。
 * 文件：<storage>/audit.jsonl；超过 512 KB 轮转一份 .1，避免无限长。
 * 列表会同时读当前文件和 .1，轮转后旧记录仍可查。
 */

import { appendFileSync, existsSync, mkdirSync, readFileSync, renameSync, statSync, unlinkSync } from 'node:fs'
import { dirname, resolve } from 'node:path'

const MAX_BYTES = 512 * 1024
const MAX_LIMIT = 500
const MAX_GENERATIONS = 2

/** 读文件尾部；审计文件不大（轮转上限 512 KB），整读比按块扫描简单可靠。 */
function readLines(file) {
  try {
    return readFileSync(file, 'utf8').split(/\r?\n/).filter(Boolean)
  } catch {
    return []
  }
}

export function createAuditLog(file, { now = () => Date.now() } = {}) {
  const path = resolve(file)
  mkdirSync(dirname(path), { recursive: true })

  function rotateIfNeeded() {
    try {
      if (statSync(path).size <= MAX_BYTES) return
      // 保留 .1/.2 两代：先淘汰最老的 .2，再 .1 → .2，当前 → .1。
      const oldest = `${path}.${MAX_GENERATIONS}`
      if (existsSync(oldest)) {
        try { unlinkSync(oldest) } catch { /* 删不掉就让 rename 覆盖 */ }
      }
      for (let generation = MAX_GENERATIONS - 1; generation >= 1; generation -= 1) {
        const from = `${path}.${generation}`
        if (!existsSync(from)) continue
        const to = `${path}.${generation + 1}`
        try { unlinkSync(to) } catch { /* 不存在 */ }
        renameSync(from, to)
      }
      renameSync(path, `${path}.1`)
    } catch { /* 文件不存在或轮转失败都不影响写入 */ }
  }

  return {
    path,
    append(entry = {}) {
      const line = {
        at: now(),
        actor: 'owner',
        action: '',
        target: '',
        detail: null,
        ...entry,
      }
      try {
        rotateIfNeeded()
        appendFileSync(path, `${JSON.stringify(line)}\n`, { encoding: 'utf8', mode: 0o600 })
      } catch { /* 审计失败不能影响业务 */ }
      return line
    },
    /** 最近的在前；坏行跳过。轮转后的 .1 也算在最近记录里。 */
    list({ limit = 50 } = {}) {
      const size = Math.max(1, Math.min(MAX_LIMIT, Number(limit) || 50))
      const older = []
      for (let generation = MAX_GENERATIONS; generation >= 1; generation -= 1) {
        older.push(...readLines(`${path}.${generation}`))
      }
      const lines = [...older, ...readLines(path)].slice(-size)
      return lines
        .map((line) => { try { return JSON.parse(line) } catch { return null } })
        .filter(Boolean)
        .reverse()
    },
  }
}

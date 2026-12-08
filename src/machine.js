/**
 * 机器标识：每日记忆按机器分键用的稳定名字。
 *
 * 为什么不能只用随机 id：两台电脑各自生成同一天时，topicKey 必须不一样，
 * 否则 SQLite 的 (namespace, scope, topic_key) 唯一索引会在同步导入时冲突。
 * 所以用「机器名」做后缀，同一台机器重启后保持不变。
 *
 * 取名优先级：DSH_MACHINE_NAME → COMPUTERNAME（Windows）→ macOS ComputerName
 * → os.hostname()。名字里只去掉 @ 和控制字符，保留中文/空格，方便页面直接显示。
 */

import { execFileSync } from 'node:child_process'
import { hostname } from 'node:os'

let cached = ''

export function normalizeMachineName(value) {
  return String(value ?? '')
    .replace(/[@\u0000-\u001f]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, 40)
}

function macComputerName() {
  if (process.platform !== 'darwin') return ''
  try {
    return execFileSync('scutil', ['--get', 'ComputerName'], { encoding: 'utf8', timeout: 2000 }).trim()
  } catch {
    return ''
  }
}

export function detectMachineName() {
  if (cached) return cached
  const candidates = [
    process.env.DSH_MACHINE_NAME,
    process.env.COMPUTERNAME,
    macComputerName(),
    hostname(),
  ]
  for (const candidate of candidates) {
    const name = normalizeMachineName(candidate)
    if (name) {
      cached = name
      return name
    }
  }
  cached = 'unknown'
  return cached
}

/** 测试用：清掉缓存，让下一次 detectMachineName 重新取。 */
export function resetMachineNameCache() {
  cached = ''
}

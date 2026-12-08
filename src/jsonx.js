/**
 * JSON 读取小工具：先剥掉 UTF-8 BOM。
 *
 * Windows 上 PowerShell 5.1 的 `Set-Content -Encoding utf8`、记事本「UTF-8」都会写 BOM，
 * 直接用 JSON.parse 会抛错——本插件就被这个坑过一次（文件被当成坏文件改名备份）。
 */

import { renameSync } from 'node:fs'

export function parseJsonText(text) {
  return JSON.parse(String(text ?? '').replace(/^\uFEFF/, ''))
}

const RETRY_CODES = new Set(['EPERM', 'EACCES', 'EBUSY'])

/** 同步小睡：给 Windows 上偶发的 EPERM（杀毒/索引短暂占用）一点重试时间。 */
function sleepSync(ms) {
  try {
    Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, ms)
  } catch { /* 环境不支持就直接重试 */ }
}

/** rename 覆盖写：Windows 上目标文件偶尔被占用，失败重试几次再抛。 */
export function renameWithRetry(from, to, attempts = 5) {
  let lastError
  for (let attempt = 0; attempt < attempts; attempt += 1) {
    try {
      renameSync(from, to)
      return
    } catch (error) {
      lastError = error
      if (!RETRY_CODES.has(error?.code)) throw error
      sleepSync(10 * (attempt + 1))
    }
  }
  throw lastError
}

/**
 * 统一哈希：资产校验、人格基线、审计都用它，避免各模块各写一份。
 * 只做 sha256 十六进制；需要短哈希的调用方自己 slice。
 */

import { createHash } from 'node:crypto'

export function sha256Text(value) {
  return createHash('sha256').update(String(value ?? '')).digest('hex')
}

export function sha256Bytes(buffer) {
  return createHash('sha256').update(buffer).digest('hex')
}

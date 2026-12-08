/**
 * 备份/导出加密（可选）：
 *   - AES-256-GCM，scrypt 派生密钥，密文带 KDF 参数与 GCM tag；
 *   - 信封格式固定，便于脚本/手工解密；
 *   - 只保护「文件内容」，manifest/metadata 仍可读，方便列表和判断是否需要口令。
 *
 * 口令来源顺序：显式传入 > 环境变量 DSH_MEMORY_BACKUP_PASSPHRASE > 数据根下的 backup-key。
 * 没有环境变量时会生成 0600 的随机 key 文件——它和备份在同一台机器上时只能防「误传
 * 备份目录」，不能防整盘拷贝；真正跨机备份请设置环境变量口令并把口令放在别处。
 */

import { createCipheriv, createDecipheriv, randomBytes, scryptSync } from 'node:crypto'
import { chmodSync, mkdirSync, readFileSync, renameSync, writeFileSync } from 'node:fs'
import { dirname, join } from 'node:path'

export const ENCRYPTED_FORMAT = 'dsh-memory-encrypted'
export const ENCRYPTED_VERSION = 1
export const KEY_FILE = 'backup-key'
const AAD = Buffer.from('dsh-memory-encrypted:v1', 'utf8')
const KDF = Object.freeze({ name: 'scrypt', N: 16384, r: 8, p: 1, keyLen: 32 })

function deriveKey(passphrase, salt, kdf) {
  const params = {
    N: Number(kdf?.N) || KDF.N,
    r: Number(kdf?.r) || KDF.r,
    p: Number(kdf?.p) || KDF.p,
  }
  return scryptSync(String(passphrase ?? ''), salt, KDF.keyLen, { ...params, maxmem: 64 * 1024 * 1024 })
}

function envelopeError(code, message) {
  const error = new Error(message)
  error.code = code
  return error
}

/** 加密任意 JSON 可序列化值或字符串；返回信封对象。 */
export function encryptPayload(value, passphrase) {
  const text = typeof value === 'string' ? value : JSON.stringify(value)
  if (!text) throw envelopeError('empty-payload', '没有要加密的内容')
  const secret = String(passphrase ?? '')
  if (!secret) throw envelopeError('passphrase-required', '缺少加密口令')
  const salt = randomBytes(16)
  const iv = randomBytes(12)
  const key = deriveKey(secret, salt, KDF)
  const cipher = createCipheriv('aes-256-gcm', key, iv)
  cipher.setAAD(AAD)
  const encrypted = Buffer.concat([cipher.update(text, 'utf8'), cipher.final()])
  return {
    format: ENCRYPTED_FORMAT,
    version: ENCRYPTED_VERSION,
    kdf: { ...KDF, salt: salt.toString('base64') },
    cipher: {
      name: 'aes-256-gcm',
      iv: iv.toString('base64'),
      tag: cipher.getAuthTag().toString('base64'),
    },
    payload: encrypted.toString('base64'),
  }
}

/** 解信封，返回原始文本（JSON 调用方自己 parse）。 */
export function decryptPayload(envelope, passphrase) {
  if (!isEncryptedEnvelope(envelope)) {
    throw envelopeError('bad-envelope', '不是 dsh-memory 加密信封')
  }
  const secret = String(passphrase ?? '')
  if (!secret) throw envelopeError('passphrase-required', '缺少解密口令')
  let key
  try {
    key = deriveKey(secret, Buffer.from(envelope.kdf.salt, 'base64'), envelope.kdf)
  } catch (error) {
    throw envelopeError('decrypt-failed', `密钥派生失败：${error?.message ?? error}`)
  }
  try {
    const decipher = createDecipheriv('aes-256-gcm', key, Buffer.from(envelope.cipher.iv, 'base64'))
    decipher.setAAD(AAD)
    decipher.setAuthTag(Buffer.from(envelope.cipher.tag, 'base64'))
    const plain = Buffer.concat([decipher.update(Buffer.from(envelope.payload, 'base64')), decipher.final()])
    return plain.toString('utf8')
  } catch {
    throw envelopeError('decrypt-failed', '解密失败：口令不对或文件被篡改')
  }
}

export function isEncryptedEnvelope(value) {
  return Boolean(value && typeof value === 'object'
    && value.format === ENCRYPTED_FORMAT
    && Number(value.version) === ENCRYPTED_VERSION
    && value.kdf && value.cipher && typeof value.payload === 'string')
}

function secretFile(root) {
  return join(String(root), KEY_FILE)
}

/**
 * 只读解析口令来源，不生成 backup-key：
 *   - explicit：调用方直接传入；
 *   - env：DSH_MEMORY_BACKUP_PASSPHRASE；
 *   - file：数据根下已存在的 backup-key；
 *   - none：都没有（首次加密时会生成，但状态展示/恢复 CLI 不应凭空造 key）。
 * @param {{ root?: string, passphrase?: string, env?: NodeJS.ProcessEnv }} options
 */
export function passphraseInfo({ root = '', passphrase = '', env = process.env } = {}) {
  const explicit = String(passphrase ?? '').trim()
  if (explicit) return { passphrase: explicit, source: 'explicit' }
  const fromEnv = String(env?.DSH_MEMORY_BACKUP_PASSPHRASE ?? '').trim()
  if (fromEnv) return { passphrase: fromEnv, source: 'env' }
  if (root) {
    try {
      const saved = readFileSync(secretFile(root), 'utf8').trim()
      if (saved) return { passphrase: saved, source: 'file' }
    } catch { /* 没有 key 文件 */ }
  }
  return { passphrase: '', source: 'none' }
}

/**
 * 解析备份/导出用的口令，必要时生成 backup-key。enabled=false 返回空串。
 * @param {{ root: string, enabled: boolean, passphrase?: string, env?: NodeJS.ProcessEnv }} options
 */
export function resolvePassphrase({ root = '', enabled = false, passphrase = '', env = process.env } = {}) {
  if (!enabled) return ''
  const info = passphraseInfo({ root, passphrase, env })
  if (info.passphrase) return info.passphrase
  if (!root) throw envelopeError('passphrase-required', '未设置 DSH_MEMORY_BACKUP_PASSPHRASE，且没有数据根目录可放 backup-key')
  const file = secretFile(root)
  const generated = randomBytes(32).toString('base64')
  mkdirSync(dirname(file), { recursive: true })
  writeFileSync(file, `${generated}\n`, { encoding: 'utf8', mode: 0o600 })
  try { chmodSync(file, 0o600) } catch { /* Windows 尽力而为 */ }
  return generated
}

/** 写加密文件（原子写）。 */
export function writeEncryptedFile(path, value, passphrase) {
  const envelope = encryptPayload(value, passphrase)
  mkdirSync(dirname(path), { recursive: true })
  const tmp = `${path}.tmp-${process.pid}-${randomBytes(3).toString('hex')}`
  writeFileSync(tmp, `${JSON.stringify(envelope, null, 2)}\n`, { encoding: 'utf8', mode: 0o600 })
  try { chmodSync(tmp, 0o600) } catch { /* 尽力 */ }
  renameSync(tmp, path)
  try { chmodSync(path, 0o600) } catch { /* 尽力 */ }
  return { envelope }
}

/** 读加密文件并解出原文；文件不是信封/口令错误时抛错。 */
export function readEncryptedFile(path, passphrase) {
  const parsed = JSON.parse(readFileSync(path, 'utf8'))
  return decryptPayload(parsed, passphrase)
}

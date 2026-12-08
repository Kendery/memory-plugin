/**
 * T5：内置资产清单与白名单读取。
 *
 * 目的有两层：
 *   1. 路径白名单：插件只读安装包里 manifest 列出的资产，拒绝 `..`、绝对路径、
 *      盘符、UNC、保留设备名；sessionId/wxid 的路径白名单在 store/paths.js。
 *   2. 完整性：manifest 记录 sha256，读取时校验；`assets.status` 可做一次全量核对，
 *      发现被截断/篡改/漏打包的资产。资产缺失或 hash 不符时，调用方回退到内置兜底，
 *      不让插件整体不可用。
 *
 * manifest 由 scripts/gen-assets-manifest.mjs 生成；改 docs/persona-cards.json、
 * bundles/cordis.patch.yml 后必须重跑。
 */

import { readFileSync, readdirSync, statSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'

import { sha256Bytes } from './hash.js'

export const ASSET_MANIFEST_FORMAT = 'dsh-memory-assets'

const PACKAGE_ROOT = dirname(dirname(fileURLToPath(import.meta.url)))
const MANIFEST_PATH = join(PACKAGE_ROOT, 'bundles', 'assets-manifest.json')
const ALLOWED_ROOTS = ['docs', 'bundles']
/** bundles 目录被 manifest 完整覆盖，可以做「多出来的文件」检查。 */
const COVERED_DIRS = ['bundles']
const WINDOWS_RESERVED = /^(con|prn|aux|nul|com[1-9]|lpt[1-9])(\..*)?$/i
const MAX_LIST = 20

function assetError(code, message) {
  const error = new Error(message)
  error.code = code
  return error
}

export function packageRoot() {
  return PACKAGE_ROOT
}

/** 校验并归一化资产相对路径；只允许 manifest 的三个根目录。 */
export function normalizeAssetPath(value) {
  const raw = String(value ?? '').trim().replace(/\\/g, '/')
  if (!raw) throw assetError('asset-path-empty', '资产路径不能为空')
  if (raw.startsWith('/') || /^[A-Za-z]:/.test(raw) || raw.startsWith('//')) {
    throw assetError('asset-path-absolute', `拒绝绝对路径：${raw}`)
  }
  const parts = raw.split('/')
  if (parts.some((part) => !part || part === '.' || part === '..')) {
    throw assetError('asset-path-unsafe', `拒绝越界路径：${raw}`)
  }
  if (!ALLOWED_ROOTS.includes(parts[0])) {
    throw assetError('asset-path-root', `不在白名单根目录：${raw}`)
  }
  if (parts.some((part) => WINDOWS_RESERVED.test(part))) {
    throw assetError('asset-path-reserved', `拒绝保留设备名：${raw}`)
  }
  return parts.join('/')
}

function manifestStamp() {
  try {
    const stat = statSync(MANIFEST_PATH)
    return `${stat.mtimeMs}:${stat.size}`
  } catch {
    return ''
  }
}

/**
 * manifest 的 sha256 统一按 LF 计算。
 * Windows 在 core.autocrlf=true 时 checkout 成 CRLF，若不归一，12 个内置资产
 * 会全部报 hash 不一致（预设角色卡会退回只剩兜底卡）。
 * 这些资产都是 JSON / YAML 文本，只影响指纹，不影响读出的原始文本。
 */
function normalizedAssetBytes(buffer) {
  if (!buffer.includes(0x0d)) return buffer
  return Buffer.from(buffer.toString('utf8').replace(/\r\n/g, '\n'), 'utf8')
}

let cache = { stamp: null, manifest: null, error: null }

/** 读 manifest（按 mtime/size 缓存）；manifest 缺失/损坏返回 null，不抛。 */
export function loadAssetManifest({ fresh = false } = {}) {
  const stamp = manifestStamp()
  if (!fresh && cache.stamp === stamp && (cache.manifest || cache.error)) return cache.manifest
  try {
    const parsed = JSON.parse(readFileSync(MANIFEST_PATH, 'utf8'))
    if (parsed?.format !== ASSET_MANIFEST_FORMAT || !Array.isArray(parsed.files)) {
      throw new Error('格式不对')
    }
    cache = { stamp, manifest: parsed, error: null }
    return parsed
  } catch (error) {
    cache = { stamp, manifest: null, error }
    return null
  }
}

/** manifest 里登记过才允许读；读取时做 hash 校验。 */
export function readBuiltinAsset(relativePath, { verify = true } = {}) {
  const path = normalizeAssetPath(relativePath)
  const manifest = loadAssetManifest()
  if (!manifest) {
    throw assetError('asset-manifest-missing', '内置资产 manifest 缺失，无法校验资产')
  }
  const entry = manifest.files.find((file) => file?.path === path)
  if (!entry) throw assetError('asset-not-listed', `资产不在 manifest 里：${path}`)
  const buffer = readFileSync(join(PACKAGE_ROOT, ...path.split('/')))
  const normalized = normalizedAssetBytes(buffer)
  const actual = sha256Bytes(normalized)
  if (verify && actual !== entry.sha256) {
    throw assetError('asset-hash-mismatch', `内置资产与 manifest 不一致：${path}`)
  }
  return {
    path,
    text: buffer.toString('utf8'),
    bytes: normalized.length,
    sha256: actual,
    verified: actual === entry.sha256,
  }
}

function walkCovered(dir, out = []) {
  let entries
  try {
    entries = readdirSync(join(PACKAGE_ROOT, dir), { withFileTypes: true })
  } catch {
    return out
  }
  for (const entry of entries) {
    if (entry.name === '__pycache__' || entry.name.endsWith('.pyc')) continue
    const rel = `${dir}/${entry.name}`
    if (entry.isDirectory()) walkCovered(rel, out)
    else if (entry.isFile()) out.push(rel)
  }
  return out
}

function normalizePrefix(prefix) {
  const raw = String(prefix ?? '').trim().replace(/\\/g, '/').replace(/\/+$/, '')
  if (!raw) return ''
  const normalized = normalizeAssetPath(raw)
  return normalized
}

/**
 * 全量校验：缺文件、hash 不符、覆盖目录里多出来的文件。
 * deep=false 时只查存在性（启动/工具热路径用）。
 */
export function verifyBuiltinAssets({ prefix = '', deep = true } = {}) {
  const manifest = loadAssetManifest({ fresh: true })
  const wantedPrefix = normalizePrefix(prefix)
  if (!manifest) {
    return {
      ok: false,
      manifest: false,
      total: 0,
      verified: 0,
      bytes: 0,
      missing: [],
      mismatched: [],
      unexpected: [],
      error: 'manifest-missing',
    }
  }
  const listed = manifest.files.filter((file) => {
    const path = String(file?.path ?? '')
    return !wantedPrefix || path === wantedPrefix || path.startsWith(`${wantedPrefix}/`)
  })
  const missing = []
  const mismatched = []
  let verified = 0
  let bytes = 0
  for (const file of listed) {
    const path = String(file?.path ?? '')
    let buffer
    try {
      buffer = readFileSync(join(PACKAGE_ROOT, ...path.split('/')))
    } catch {
      missing.push(path)
      continue
    }
    const normalized = normalizedAssetBytes(buffer)
    bytes += normalized.length
    if (!deep) {
      verified += 1
      continue
    }
    const actual = sha256Bytes(normalized)
    if (actual !== file.sha256) {
      mismatched.push({ path, expected: file.sha256, actual })
    } else {
      verified += 1
    }
  }
  const unexpected = []
  for (const dir of COVERED_DIRS) {
    if (wantedPrefix && dir !== wantedPrefix && !dir.startsWith(`${wantedPrefix}/`)) continue
    for (const path of walkCovered(dir)) {
      if (path === 'bundles/assets-manifest.json') continue
      if (!manifest.files.some((file) => file?.path === path)) unexpected.push(path)
    }
  }
  return {
    ok: missing.length === 0 && mismatched.length === 0 && unexpected.length === 0,
    manifest: true,
    format: manifest.format,
    version: Number(manifest.version) || 1,
    generatedAt: manifest.generatedAt ?? '',
    total: listed.length,
    verified,
    bytes,
    missing: missing.slice(0, MAX_LIST),
    mismatched: mismatched.slice(0, MAX_LIST),
    unexpected: unexpected.slice(0, MAX_LIST),
    deep,
  }
}

/** 给 doctor / 设置页用的紧凑摘要。 */
export function assetSummary() {
  const status = verifyBuiltinAssets({ deep: true })
  return {
    ok: status.ok,
    manifest: status.manifest,
    version: status.version,
    generatedAt: status.generatedAt,
    total: status.total,
    verified: status.verified,
    bytes: status.bytes,
    missing: status.missing.length,
    mismatched: status.mismatched.length,
    unexpected: status.unexpected.length,
    detail: status.ok ? '' : '内置资产与 manifest 不一致，重装插件或重跑 gen-assets-manifest',
  }
}

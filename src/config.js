/**
 * 配置解析：与宿主无关，能脱离 DSH 单测。
 * 非法值一律回落默认并记警告——一个写错的数字不该让整个插件加载失败。
 */

import { homedir } from 'node:os'
import { join } from 'node:path'

import { defaultStorePath } from './store/index.js'
import { normalizeContactPrefixes } from './contact.js'
import { SEMANTIC_DEFAULTS } from './semantic.js'

export const DEFAULTS = {
  adapter: 'auto',
  storageLayout: 'single',
  promptRecentCount: 8,
  promptMaxChars: 2000,
  lineMaxChars: 160,
  indexEnabled: true,
  indexMaxChars: 1500,
  maxTextChars: 2000,
  searchLimitDefault: 8,
  searchLimitMax: 50,
  candidateTtlDays: 14,
  consolidateIntervalMs: 1_800_000,
  contactPrefixes: ['wechat-'],
}

export function expandHome(value) {
  if (value === '~') return homedir()
  if (value.startsWith('~/') || value.startsWith('~\\')) return join(homedir(), value.slice(2))
  return value
}

export function resolveConfig(config = {}) {
  const warnings = []
  const path = typeof config.path === 'string' && config.path.trim()
    ? expandHome(config.path.trim())
    : defaultStorePath()

  const integer = (key, fallback, min) => {
    const value = config[key]
    if (value === undefined) return fallback
    if (!Number.isInteger(value) || value < min) {
      warnings.push(`${key}=${String(value)} 不合法（需要 >= ${min} 的整数），已用默认值 ${fallback}`)
      return fallback
    }
    return value
  }

  const requestedAdapter = process.env.DSH_MEMORY_ADAPTER
    || (typeof config.adapter === 'string' && config.adapter.trim() ? config.adapter.trim() : DEFAULTS.adapter)
  const adapter = ['auto', 'json', 'sqlite'].includes(requestedAdapter) ? requestedAdapter : 'auto'
  if (adapter !== requestedAdapter) warnings.push(`adapter=${requestedAdapter} 不合法（auto / json / sqlite），已用 auto`)

  // 0.28：默认仍是单文件；physical 需要显式配置，迁移完成后再切。
  // 是否显式配置留给 store 层做布局探测（配置丢失/漏写时不要把 physical 数据当空库）。
  const requestedLayout = typeof config.storageLayout === 'string' ? config.storageLayout.trim() : ''
  let storageLayout = DEFAULTS.storageLayout
  let storageLayoutExplicit = false
  if (requestedLayout) {
    if (requestedLayout === 'single' || requestedLayout === 'physical') {
      storageLayout = requestedLayout
      storageLayoutExplicit = true
    } else {
      warnings.push(`storageLayout=${requestedLayout} 不合法（single / physical），已用 single`)
    }
  }

  const indexEnabled = typeof config.indexEnabled === 'boolean'
    ? config.indexEnabled
    : DEFAULTS.indexEnabled

  const modules = {
    jiri: config.modules?.jiri !== false,
    wechat: config.modules?.wechat === true,
  }

  const dshHome = process.env.DSH_HOME || join(homedir(), '.dsh')
  const wechat = {
    bridgeDir: typeof config.wechat?.bridgeDir === 'string' && config.wechat.bridgeDir.trim()
      ? expandHome(config.wechat.bridgeDir.trim())
      : join(dshHome, 'wechat-bridge'),
    pythonPath: typeof config.wechat?.pythonPath === 'string' && config.wechat.pythonPath.trim()
      ? expandHome(config.wechat.pythonPath.trim())
      : '',
    autoStart: config.wechat?.autoStart !== false,
  }

  const jiri = {
    file: typeof config.jiri?.file === 'string' && config.jiri.file.trim()
      ? expandHome(config.jiri.file.trim())
      : '',
  }

  // 可选语义通道：默认关闭；只有 config.semantic.enabled=true 或环境变量
  // DSH_MEMORY_SEMANTIC=1 才启用。运行时依赖不在主包 dependencies 里，按需加载。
  const rawSemantic = config.semantic && typeof config.semantic === 'object' ? config.semantic : {}
  const semanticNumber = (value, fallback, min) => {
    const number = Number(value)
    return value !== undefined && value !== null && Number.isFinite(number) && number >= min ? number : fallback
  }
  const semanticText = (value, fallback) => (typeof value === 'string' && value.trim() ? value.trim() : fallback)
  const semantic = {
    enabled: rawSemantic.enabled === true || process.env.DSH_MEMORY_SEMANTIC === '1',
    model: semanticText(rawSemantic.model, SEMANTIC_DEFAULTS.model),
    dtype: semanticText(rawSemantic.dtype, SEMANTIC_DEFAULTS.dtype),
    cacheDir: rawSemantic.cacheDir ? expandHome(String(rawSemantic.cacheDir).trim()) : join(dshHome, 'cache', 'dsh-memory-semantic'),
    runtimeDir: rawSemantic.runtimeDir ? expandHome(String(rawSemantic.runtimeDir).trim()) : '',
    endpoint: semanticText(rawSemantic.endpoint, process.env.HF_ENDPOINT || ''),
    lexGate: semanticNumber(rawSemantic.lexGate, SEMANTIC_DEFAULTS.lexGate, 0),
    lexWeight: semanticNumber(rawSemantic.lexWeight, SEMANTIC_DEFAULTS.lexWeight, 0),
    lexAnchor: semanticNumber(rawSemantic.lexAnchor, SEMANTIC_DEFAULTS.lexAnchor, 0),
    minSim: semanticNumber(rawSemantic.minSim, SEMANTIC_DEFAULTS.minSim, -1),
    rrfK: Math.floor(semanticNumber(rawSemantic.rrfK, SEMANTIC_DEFAULTS.rrfK, 1)),
    topK: Math.floor(semanticNumber(rawSemantic.topK, SEMANTIC_DEFAULTS.topK, 1)),
    batchSize: Math.floor(semanticNumber(rawSemantic.batchSize, SEMANTIC_DEFAULTS.batchSize, 1)),
  }

  return {
    adapter,
    storageLayout,
    storageLayoutExplicit,
    path,
    modules,
    wechat,
    jiri,
    semantic,
    promptRecentCount: integer('promptRecentCount', DEFAULTS.promptRecentCount, 0),
    promptMaxChars: integer('promptMaxChars', DEFAULTS.promptMaxChars, 200),
    lineMaxChars: integer('lineMaxChars', DEFAULTS.lineMaxChars, 40),
    indexEnabled,
    indexMaxChars: integer('indexMaxChars', DEFAULTS.indexMaxChars, 100),
    maxTextChars: integer('maxTextChars', DEFAULTS.maxTextChars, 100),
    searchLimitDefault: integer('searchLimitDefault', DEFAULTS.searchLimitDefault, 1),
    searchLimitMax: integer('searchLimitMax', DEFAULTS.searchLimitMax, 1),
    candidateTtlDays: integer('candidateTtlDays', DEFAULTS.candidateTtlDays, 1),
    consolidateIntervalMs: integer('consolidateIntervalMs', DEFAULTS.consolidateIntervalMs, 60_000),
    contactPrefixes: normalizeContactPrefixes(config.contactPrefixes),
    warnings,
  }
}

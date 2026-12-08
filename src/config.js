/**
 * 配置解析：与宿主无关，能脱离 DSH 单测。
 * 非法值一律回落默认并记警告——一个写错的数字不该让整个插件加载失败。
 */

import { homedir } from 'node:os'
import { join } from 'node:path'

import { defaultStorePath } from './store/index.js'
import { normalizeContactPrefixes } from './contact.js'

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

  return {
    adapter,
    storageLayout,
    storageLayoutExplicit,
    path,
    modules,
    wechat,
    jiri,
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

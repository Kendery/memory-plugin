/**
 * 密钥 / 口令识别：所有写入路径共用（显式写、候选、导入、证据摘录、快照、巩固）。
 *
 * 只在写入边界拒绝，读取旧数据不做拦截——避免因为一条历史内容让整个记忆库不可读。
 */

const SECRET_PATTERNS = [
  /\bsk-[A-Za-z0-9_-]{10,}/,
  /\bnpm_[A-Za-z0-9]{20,}/,
  /\bgh[pousr]_[A-Za-z0-9]{20,}/,
  /(?:api[_-]?key|secret|token|password|passwd)\s*[:=]\s*\S{8,}/i,
  /(?:密码|口令|私钥|令牌)\s*[:：=]\s*\S{4,}/,
]

export function looksLikeSecret(text) {
  const value = String(text ?? '')
  if (!value) return false
  return SECRET_PATTERNS.some((pattern) => pattern.test(value))
}

/** 返回第一个命中密钥的字段名，便于测试与错误提示；没有命中返回空串。 */
function evidenceQuoteOf(value) {
  if (typeof value === 'string') return value
  return value?.quote
}

/** tags/aliases/links 可能是数组，也可能是逗号分隔字符串。 */
function anySecret(value) {
  if (Array.isArray(value)) return value.some((item) => looksLikeSecret(item))
  return looksLikeSecret(value)
}

export function secretFieldOf(input = {}) {
  if (looksLikeSecret(input.text)) return 'text'
  if (looksLikeSecret(input.summary)) return 'summary'
  if (looksLikeSecret(evidenceQuoteOf(input.evidence))) return 'evidence'
  if (anySecret(input.tags)) return 'tags'
  if (anySecret(input.aliases)) return 'aliases'
  if (anySecret(input.links)) return 'links'
  if (looksLikeSecret(input.factKey)) return 'factKey'
  return ''
}

/**
 * 写入前调用：正文、摘要、证据摘录任一命中就拒绝。
 * 用 error.code 区分「密钥拒绝」和其它校验错误，调用方不必解析中文消息。
 */
export function assertNoSecret(input = {}) {
  const field = secretFieldOf(input)
  if (!field) return
  const error = new Error(`内容疑似包含密钥/口令（${field}），已拒绝写入；请先脱敏`)
  error.code = 'secret-rejected'
  error.field = field
  throw error
}

const REDACT_PATTERNS = SECRET_PATTERNS.map((pattern) => new RegExp(
  pattern.source,
  pattern.flags.includes('g') ? pattern.flags : `${pattern.flags}g`,
))

/** 展示/导出前把旧数据里的密钥样式片段替换掉；不改存储。 */
export function redactSecrets(text) {
  let value = String(text ?? '')
  for (const pattern of REDACT_PATTERNS) value = value.replace(pattern, '[已脱敏]')
  return value
}

export function safeEvidence(evidence) {
  if (!evidence) return null
  const quote = redactSecrets(evidence.quote)
  if (quote === evidence.quote) return evidence
  return { ...evidence, quote }
}

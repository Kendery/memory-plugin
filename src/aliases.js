/**
 * 轻量别名：只解决「同一个东西，用户用中文叫法、记忆里用英文名」的情况。
 *
 * 不做向量、不做同义词网：每组是几个等价写法，命中组内另一个写法就给一点
 * queryFit 加成。组要具体，避免「微信」这种过宽词把无关记忆一起拉进来。
 */

export const ALIAS_GROUPS = Object.freeze([
  Object.freeze(['dsh-memory', '记忆插件', '记忆系统']),
  Object.freeze(['subtitle_check', '字幕核对', '字幕插件']),
  Object.freeze(['wechat-bridge', '微信桥', '微信桥接']),
])

function normalize(value) {
  return String(value ?? '').toLowerCase()
}

/** 设置页/配置文件里的别名表：接受数组或「a,b,c」字符串，组内至少两个词。 */
export function normalizeAliasGroups(raw) {
  if (!Array.isArray(raw)) return null
  const groups = []
  for (const entry of raw) {
    const terms = (Array.isArray(entry) ? entry : String(entry ?? '').split(/[,，、\n]+/))
      .map((term) => normalize(term).trim())
      .filter(Boolean)
    const unique = [...new Set(terms)]
    if (unique.length >= 2) groups.push(unique)
  }
  return groups.slice(0, 50)
}

export function defaultAliasGroups() {
  return ALIAS_GROUPS.map((group) => [...group])
}

/** 查询和文档分别命中同一组的不同写法时返回 true。 */
export function hasAliasHit(query, text, groups = ALIAS_GROUPS) {
  const q = normalize(query)
  const doc = normalize(text)
  if (!q || !doc) return false
  for (const group of groups ?? []) {
    const queryTerms = group.filter((term) => q.includes(normalize(term)))
    if (!queryTerms.length) continue
    const docTerms = group.filter((term) => doc.includes(normalize(term)))
    if (docTerms.some((term) => !queryTerms.includes(term))) return true
  }
  return false
}

/** 给测试/调试用：查询命中了哪几组别名。 */
export function aliasGroupsFor(query, groups = ALIAS_GROUPS) {
  const q = normalize(query)
  return (groups ?? [])
    .map((group) => group.filter((term) => q.includes(normalize(term))))
    .filter((terms) => terms.length)
}

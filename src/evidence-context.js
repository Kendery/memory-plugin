/**
 * 证据回原话：从一条记忆的 evidence（sessionId + quote + at）回到来源会话，
 * 取原话前后几轮消息。只给 owner 管理页用。
 */

function blockText(content) {
  if (typeof content === 'string') return content
  if (!Array.isArray(content)) return ''
  return content
    .map((block) => (block && block.type === 'text' ? String(block.text ?? '') : ''))
    .join('')
}

function normalize(value) {
  return String(value ?? '').replace(/\s+/g, ' ').trim()
}

export function messagesFromEvents(events) {
  const out = []
  for (const event of events ?? []) {
    if (event?.type === 'user/message' && event.data?.role === 'user') {
      out.push({
        seq: Number(event.seq) || 0,
        time: Number(event.time) || 0,
        role: 'user',
        text: blockText(event.data.content),
      })
    } else if (event?.type === 'assistant/message' && event.data?.message?.role === 'assistant') {
      out.push({
        seq: Number(event.seq) || 0,
        time: Number(event.time) || 0,
        role: 'assistant',
        text: blockText(event.data.message.content),
      })
    }
  }
  return out.filter((message) => normalize(message.text))
}

export function extractEvidenceContext(events, { quote = '', at = 0, before = 6, after = 6 } = {}) {
  const messages = messagesFromEvents(events)
  if (!messages.length) return { found: false, messages: [], total: 0 }
  const needle = normalize(quote)
  let index = needle
    ? messages.findIndex((message) => normalize(message.text).includes(needle))
    : -1
  // 摘要里可能把原话截断/脱敏了：退化为找时间最近的一条。
  if (index < 0 && Number(at) > 0) {
    let best = -1
    let bestDistance = Infinity
    messages.forEach((message, i) => {
      const distance = message.time ? Math.abs(message.time - Number(at)) : Infinity
      if (distance < bestDistance) { best = i; bestDistance = distance }
    })
    if (best >= 0) index = best
  }
  if (index < 0) return { found: false, messages: [], total: messages.length }
  const start = Math.max(0, index - Math.max(0, Number(before) || 0))
  const end = Math.min(messages.length, index + Math.max(0, Number(after) || 0) + 1)
  return {
    found: true,
    index,
    total: messages.length,
    start,
    end,
    messages: messages.slice(start, end),
  }
}

export function renderEvidenceContext(result, { sessionId = '', quote = '' } = {}) {
  if (!result?.found) return ''
  const lines = result.messages.map((message) => {
    const who = message.role === 'user' ? '用户' : '助手'
    return `[${who}] ${message.text.length > 400 ? `${message.text.slice(0, 400)}…` : message.text}`
  })
  const head = `来源会话 ${sessionId ? sessionId.slice(0, 18) : ''}（共 ${result.total} 条消息，显示第 ${result.start + 1}–${result.end} 条）`
  const note = quote ? `\n证据摘录：「${quote}」` : ''
  return `${head}${note}\n\n${lines.join('\n')}`
}

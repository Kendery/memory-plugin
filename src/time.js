/**
 * 展示用时间：统一按本机时区格式化，存储仍是 epoch 毫秒。
 *
 * 之前用 toISOString()，在 Asia/Shanghai 会把 15:06 显示成 07:06，
 * 交接日期也会在午夜前后差一天。
 */

const pad = (value) => String(value).padStart(2, '0')

function dateOf(ts) {
  const value = Number(ts)
  if (!value) return null
  const date = new Date(value)
  return Number.isNaN(date.getTime()) ? null : date
}

export function formatLocalDate(ts) {
  const date = dateOf(ts)
  if (!date) return '—'
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}`
}

export function formatLocalDateTime(ts) {
  const date = dateOf(ts)
  if (!date) return '—'
  return `${formatLocalDate(ts)} ${pad(date.getHours())}:${pad(date.getMinutes())}`
}

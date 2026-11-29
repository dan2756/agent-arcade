export function compact(n: number): string {
  if (n >= 1e9) return (n / 1e9).toFixed(1).replace(/\.0$/, '') + 'B'
  if (n >= 1e6) return (n / 1e6).toFixed(2).replace(/\.?0+$/, '') + 'M'
  if (n >= 1e4) return (n / 1e3).toFixed(1).replace(/\.0$/, '') + 'k'
  return String(Math.round(n))
}

/** "0s ago", "12s ago", "3m ago". */
export function ago(t: number, now = Date.now()): string {
  const s = Math.max(0, Math.floor((now - t) / 1000))
  if (s < 60) return `${s}s ago`
  const m = Math.floor(s / 60)
  if (m < 60) return `${m}m ago`
  return `${Math.floor(m / 60)}h ago`
}

/** "4h 41m", "18m 44s", "2s". */
export function duration(ms: number): string {
  const s = Math.max(0, Math.floor(ms / 1000))
  const h = Math.floor(s / 3600)
  const m = Math.floor((s % 3600) / 60)
  if (h) return `${h}h ${m}m`
  if (m) return `${m}m ${String(s % 60).padStart(2, ' ')}s`
  return `${s}s`
}

/** Keep the tail of a path/arg, prefixed with an ellipsis: "…/providers/roster.rs". */
export function tail(s: string, n: number): string {
  return s.length > n ? '…' + s.slice(s.length - n + 1) : s
}

export const pad2 = (n: number) => String(n).padStart(2, '0')

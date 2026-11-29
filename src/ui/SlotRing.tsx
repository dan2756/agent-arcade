import { useEffect, useId, useMemo, useRef, useState, type CSSProperties } from 'react'
import { TOOLS, TOOL_COUNT, slotLabel } from '../engine/tools'
import { engine } from '../engine/engine'

/**
 * The shared dial of 29 tool slots (S01/29 … S29/29) that Loom, Chips and Rhythm
 * draw around. It rotates so the active tool's sector sits at `focusDeg`.
 * Angles are SVG angles in degrees: 0 = right, 90 = down, -90 = up.
 */
export function SlotRing({
  width,
  height,
  cx,
  cy,
  r,
  band = 110,
  focusDeg,
  activeToolId,
  showCounts = true,
  slotDeg = 360 / TOOL_COUNT,
  fontScale = 1,
  highlight = true,
  className,
  style,
}: {
  width: number
  height: number
  cx: number
  cy: number
  /** Outer radius of the slot band. */
  r: number
  /** Radial thickness of the slot band. */
  band?: number
  focusDeg: number
  activeToolId?: string
  showCounts?: boolean
  slotDeg?: number
  /** Multiplies the label font sizes. */
  fontScale?: number
  /** Fill the active sector amber (set false to draw your own highlight). */
  highlight?: boolean
  className?: string
  style?: CSSProperties
}) {
  const activeIdx = Math.max(0, TOOLS.findIndex((t) => t.id === activeToolId))
  const rot = useTweenedAngle(focusDeg - activeIdx * slotDeg)
  const rIn = r - band
  const gradId = useId()
  const ticks = useMemo(() => {
    const out = []
    for (let a = -180; a < 180; a += 1.5) {
      const long = Math.round(a / 1.5) % 6 === 0
      const p1 = polar(cx, cy, r + 4, a)
      const p2 = polar(cx, cy, r + (long ? 18 : 10), a)
      out.push(<line key={a} x1={p1.x} y1={p1.y} x2={p2.x} y2={p2.y} stroke="#9a9384" strokeWidth={long ? 1.1 : 0.6} />)
    }
    return out
  }, [cx, cy, r])
  return (
    <svg className={className} style={{ position: 'absolute', left: 0, top: 0, overflow: 'visible', ...style }} width={width} height={height}>
      <defs>
        <radialGradient id={gradId} cx={cx} cy={cy} r={r} gradientUnits="userSpaceOnUse">
          <stop offset={Math.max(0, (rIn - 30) / r)} stopColor="#ecE8df" />
          <stop offset={rIn / r} stopColor="#f6f4ef" />
          <stop offset="1" stopColor="#fbfaf7" />
        </radialGradient>
      </defs>
      {/* outer bezel + ruler */}
      <circle cx={cx} cy={cy} r={r + 26} fill="#f3f1eb" stroke="#d9d4c8" />
      <circle cx={cx} cy={cy} r={r + 2} fill={`url(#${gradId})`} stroke="#cfc9bc" />
      {ticks}
      {TOOLS.map((t, i) => {
        const a0 = rot + (i - 0.5) * slotDeg
        const a1 = a0 + slotDeg
        const mid = a0 + slotDeg / 2
        const active = highlight && i === activeIdx
        const lp = polar(cx, cy, rIn + band * 0.5, mid)
        const tang = normalizeUpright(mid + 90)
        return (
          <g key={t.id}>
            <path d={sector(cx, cy, rIn, r, a0, a1)} fill={active ? 'var(--amber-soft)' : 'transparent'} stroke={active ? 'var(--amber)' : '#d6d0c3'} strokeWidth={active ? 1.4 : 0.8} />
            <g transform={`translate(${lp.x} ${lp.y}) rotate(${tang})`} style={{ fontFamily: 'var(--mono)' }}>
              <text y={-6 * fontScale} textAnchor="middle" fontSize={9 * fontScale} fill={active ? 'var(--amber-ink)' : '#9a9384'}>
                {slotLabel(t)}
              </text>
              <text y={9 * fontScale} textAnchor="middle" fontSize={12 * fontScale} fontWeight={600} fill={active ? '#1d1b17' : '#6f695d'} letterSpacing="0.04em">
                {t.id.length > 9 ? t.id.slice(0, 8) + '…' : t.id}
                {active && showCounts ? ` ×${engine.stats(t.id).count}` : ''}
              </text>
            </g>
          </g>
        )
      })}
      <circle cx={cx} cy={cy} r={rIn} fill="#f0ede6" stroke="#cfc9bc" />
      <circle cx={cx} cy={cy} r={rIn - 14} fill="none" stroke="#e0dbd0" strokeDasharray="2 5" />
    </svg>
  )
}

export function polar(cx: number, cy: number, r: number, deg: number) {
  const a = (deg * Math.PI) / 180
  return { x: cx + r * Math.cos(a), y: cy + r * Math.sin(a) }
}

export function sector(cx: number, cy: number, r0: number, r1: number, a0: number, a1: number) {
  const p0 = polar(cx, cy, r1, a0)
  const p1 = polar(cx, cy, r1, a1)
  const p2 = polar(cx, cy, r0, a1)
  const p3 = polar(cx, cy, r0, a0)
  const large = a1 - a0 > 180 ? 1 : 0
  return `M${p0.x},${p0.y} A${r1},${r1} 0 ${large} 1 ${p1.x},${p1.y} L${p2.x},${p2.y} A${r0},${r0} 0 ${large} 0 ${p3.x},${p3.y} Z`
}

function normalizeUpright(deg: number) {
  let d = ((deg % 360) + 360) % 360
  if (d > 90 && d < 270) d -= 180
  return d
}

/** Eases towards `target`, always taking the short way round. */
export function useTweenedAngle(target: number) {
  return useTween(target, true)
}

/** Eases towards `target` without wrapping (for callers that unwrap angles themselves). */
export function useTweenedNumber(target: number) {
  return useTween(target, false)
}

function useTween(target: number, wrap: boolean) {
  const [value, setValue] = useState(target)
  const cur = useRef(target)
  const goal = useRef(target)
  useEffect(() => {
    let t = target
    if (wrap) {
      // pick the equivalent of target nearest to the current angle
      while (t - cur.current > 180) t -= 360
      while (cur.current - t > 180) t += 360
    }
    goal.current = t
    let raf = 0
    const step = () => {
      const d = goal.current - cur.current
      if (Math.abs(d) < 0.05) {
        cur.current = goal.current
        setValue(cur.current)
        return
      }
      cur.current += d * 0.16
      setValue(cur.current)
      raf = requestAnimationFrame(step)
    }
    raf = requestAnimationFrame(step)
    return () => cancelAnimationFrame(raf)
  }, [target, wrap])
  return value
}

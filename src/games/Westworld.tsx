import { useCallback, useEffect, useRef, useState, type Ref, type RefObject } from 'react'
import { engine, useEngine, useEngineValue, useOnCall, type ToolCall } from '../engine/engine'
import { TOOLS, TOOL_COUNT, slotLabel, tool } from '../engine/tools'
import { Sponsor } from '../ui/Sponsor'
import { useTweenedNumber } from '../ui/SlotRing'
import { useSize } from '../ui/useSize'
import { ago, pad2, tail } from '../ui/format'
import './westworld.css'

/**
 * Westworld: a giant drum of tool cards (one per slot) turns to face the tool being called;
 * each call throws sparks across to a rail that feeds the amber sight-glass and the blue flask.
 */
export default function Westworld() {
  const [ref, { width: w, height: h }] = useSize<HTMLDivElement>()
  const [activeId, setActiveId] = useState(() => engine.recentCalls(1)[0]?.toolId ?? 'GREP')
  const [pulse, setPulse] = useState(0)
  const sparks = useRef<SparkField>(null)
  // Follow history too (live backfill, Demo⇄Live switches), not just new calls.
  const latest = useEngineValue((e) => e.calls[e.calls.length - 1]?.toolId)
  useEffect(() => {
    if (latest) setActiveId(latest)
  }, [latest])

  useOnCall(
    useCallback((c: ToolCall) => {
      setActiveId(c.toolId)
      setPulse((p) => p + 1)
      sparks.current?.burst(tool(c.toolId).color)
    }, []),
  )

  if (!w || !h) return <div ref={ref} className="ww" />

  // Drum geometry: centre off-stage left, card faces on the visible right arc.
  const cardW = Math.min(300, Math.max(210, w * 0.2))
  const cardH = Math.min(168, Math.max(128, h * 0.24))
  const R = Math.max(h * 1.3, 760)
  const cy = h * 0.5 + 14
  const cx = cardW * 0.62 + 24 - R + Math.min(140, w * 0.09)
  const drumRight = cx + R + cardW / 2
  const railX = Math.round(Math.min(drumRight + Math.max(120, w * 0.2), w * 0.6))

  return (
    <div ref={ref} className="ww">
      <Drum w={w} h={h} cx={cx} cy={cy} R={R} cardW={cardW} cardH={cardH} activeId={activeId} />
      <SparkCanvas ref={sparks} w={w} h={h} fromX={cx + R + cardW / 2 + 6} fromY={cy} toX={railX} />
      <Plant w={w} h={h} railX={railX} pulse={pulse} activeColor={tool(activeId).color} />
    </div>
  )
}

// ---------------------------------------------------------------- drum

function Drum({ w, h, cx, cy, R, cardW, cardH, activeId }: { w: number; h: number; cx: number; cy: number; R: number; cardW: number; cardH: number; activeId: string }) {
  useEngine()
  const step = ((cardH + 10) / R) * (180 / Math.PI)
  const activeIdx = TOOLS.findIndex((t) => t.id === activeId)
  // Continuous rotation: track the unwrapped index so the drum never spins the long way round.
  const unwrapped = useRef(activeIdx)
  const prev = useRef(activeIdx)
  if (prev.current !== activeIdx) {
    let d = activeIdx - prev.current
    if (d > TOOL_COUNT / 2) d -= TOOL_COUNT
    if (d < -TOOL_COUNT / 2) d += TOOL_COUNT
    unwrapped.current += d
    prev.current = activeIdx
  }
  // Tween the card index itself (not an angle) so resizes and long jumps never knock it off-centre.
  const pos = useTweenedNumber(unwrapped.current) // fractional card index facing front
  const rot = -pos * step
  const now = Date.now()

  const histograms = recentHistograms(now)
  const cards = []
  const base = Math.round(pos)
  for (let k = -7; k <= 7; k++) {
    const u = base + k
    const idx = ((u % TOOL_COUNT) + TOOL_COUNT) % TOOL_COUNT
    const t = TOOLS[idx]
    const a = (u - pos) * step
    if (Math.abs(a) > 62) continue
    const rad = (a * Math.PI) / 180
    const x = cx + R * Math.cos(rad)
    const y = cy + R * Math.sin(rad)
    if (y < -cardH || y > h + cardH) continue
    const s = engine.stats(t.id)
    const hist = histograms.get(t.id) ?? EMPTY_HIST
    const hmax = Math.max(1, ...hist)
    const active = t.id === activeId
    cards.push(
      <div
        key={u}
        className={`ww-card ${active ? 'active' : ''} ${s.count ? '' : 'empty'}`}
        style={{ width: cardW, height: cardH, transform: `translate(${x - cardW / 2}px, ${y - cardH / 2}px) rotate(${a}deg)` }}
      >
        <div className="ww-slot">{slotLabel(t)}</div>
        <div className="ww-title">
          <b>{t.id.length > 10 ? t.id.slice(0, 7) + '_…' : t.id}</b>
          <span>×{s.count}</span>
          <span className="muted">{s.lastAt ? ago(s.lastAt, now) : '—'}</span>
        </div>
        <div className="ww-hist">
          {hist.map((v, i) => (
            <i key={i} style={{ height: `${v ? 20 + (v / hmax) * 80 : 0}%` }} />
          ))}
        </div>
        <ol className="ww-args">
          {s.recent.slice(0, 5).map((r, i) => (
            <li key={i}>
              <span className="muted">{pad2(i + 1)}</span> {tail(r, 30)}
            </li>
          ))}
        </ol>
      </div>,
    )
  }

  // Ruler + circuitry rotate with the drum.
  const rulerR = R + cardW / 2 + 18
  const ticks = []
  for (let d = -70; d <= 70; d += 1) {
    const deg = d + (rot % 1)
    const raw = Math.round(d - rot)
    const major = raw % 5 === 0
    const r0 = rulerR
    const r1 = rulerR + (major ? 14 : 7)
    const rad = (deg * Math.PI) / 180
    const p = (r: number) => [cx + r * Math.cos(rad), cy + r * Math.sin(rad)]
    const [x0, y0] = p(r0)
    const [x1, y1] = p(r1)
    if (y1 < -20 || y1 > h + 20) continue
    ticks.push(<line key={d} x1={x0} y1={y0} x2={x1} y2={y1} stroke="#a59f92" strokeWidth={major ? 1 : 0.6} />)
    if (major && (((raw % 360) + 360) % 360) % 5 === 0) {
      const [tx, ty] = p(r1 + 16)
      ticks.push(
        <text key={'t' + d} x={tx} y={ty} fontSize={10} fill="#8f897c" textAnchor="middle" dominantBaseline="middle" transform={`rotate(${deg} ${tx} ${ty})`}>
          {String(((raw % 360) + 360) % 360).padStart(3, '0')}
        </text>,
      )
    }
  }

  const inner = R - cardW / 2 - 16
  const circuits = []
  for (let i = 0; i < 9; i++) {
    const r = inner - i * 9 - (i > 4 ? 18 : 0)
    circuits.push(
      <circle key={i} cx={cx} cy={cy} r={r} fill="none" stroke={i % 3 === 0 ? '#3b3833' : '#9d978a'} strokeWidth={i % 3 === 0 ? 1.4 : 0.7} strokeDasharray={i % 2 ? '1 5' : i === 4 ? '28 6 4 6' : undefined} transform={`rotate(${rot * (i % 2 ? 1 : 0.6)} ${cx} ${cy})`} />,
    )
  }
  // Fixed "PCB" engraving inside the drum: radial traces with pads and elbows.
  const traces = []
  for (let d = -64; d <= 64; d += 4) {
    const r0 = inner - 96 - (Math.abs(d) % 12) * 3
    const r1 = inner - 26
    const a = ((d + rot * 0.6) * Math.PI) / 180
    const a2 = a + (d % 8 === 0 ? 0.03 : -0.02)
    const P = (r: number, ang: number) => `${cx + r * Math.cos(ang)},${cy + r * Math.sin(ang)}`
    traces.push(
      <g key={'tr' + d}>
        <polyline points={`${P(r1, a)} ${P((r0 + r1) / 2, a)} ${P((r0 + r1) / 2 - 10, a2)} ${P(r0, a2)}`} fill="none" stroke="#56524a" strokeWidth={0.7} />
        <circle cx={cx + r0 * Math.cos(a2)} cy={cy + r0 * Math.sin(a2)} r={1.8} fill="#fbfaf7" stroke="#56524a" strokeWidth={0.7} />
      </g>,
    )
  }
  const dots = []
  for (let d = -60; d <= 60; d += 2.2) {
    const rad = ((d + rot) * Math.PI) / 180
    dots.push(<circle key={d} cx={cx + (inner + 8) * Math.cos(rad)} cy={cy + (inner + 8) * Math.sin(rad)} r={2.1} fill="#fbfaf7" stroke="#bdb7aa" strokeWidth={0.7} />)
  }

  return (
    <>
      <svg className="ww-svg" width={w} height={h}>
        <defs>
          <radialGradient id="ww-drum" cx={cx} cy={cy} r={R + cardW} gradientUnits="userSpaceOnUse">
            <stop offset="0.55" stopColor="#e9e6df" />
            <stop offset="0.8" stopColor="#f5f3ee" />
            <stop offset="1" stopColor="#fbfaf7" />
          </radialGradient>
        </defs>
        <circle cx={cx} cy={cy} r={rulerR + 40} fill="url(#ww-drum)" stroke="#dcd7cb" />
        <circle cx={cx} cy={cy} r={rulerR} fill="none" stroke="#cfc9bc" />
        {circuits}
        {traces}
        {dots}
        {ticks}
      </svg>
      <div className="ww-cards">{cards}</div>
    </>
  )
}

const HIST_BINS = 14
const HIST_BIN_MS = 2500
const EMPTY_HIST: number[] = Array(HIST_BINS).fill(0)

/** Per-tool call counts in 2.5 s bins over the last ~35 s. */
function recentHistograms(now: number) {
  const out = new Map<string, number[]>()
  for (let i = engine.calls.length - 1; i >= 0; i--) {
    const c = engine.calls[i]
    const bin = Math.floor((now - c.t) / HIST_BIN_MS)
    if (bin >= HIST_BINS) break
    let row = out.get(c.toolId)
    if (!row) out.set(c.toolId, (row = Array(HIST_BINS).fill(0)))
    row[HIST_BINS - 1 - bin]++
  }
  return out
}

// ---------------------------------------------------------------- sparks

interface SparkField {
  burst(color: string): void
}

interface Spark {
  x: number
  y: number
  vx: number
  vy: number
  life: number
  max: number
  color: string
  len: number
}

const SparkCanvas = function SparkCanvas({ ref, w, h, fromX, fromY, toX }: { ref: Ref<SparkField>; w: number; h: number; fromX: number; fromY: number; toX: number }) {
  const canvas = useRef<HTMLCanvasElement>(null)
  const parts = useRef<Spark[]>([])
  const geo = useRef({ fromX, fromY, toX })
  geo.current = { fromX, fromY, toX }

  useEffect(() => {
    const field: SparkField = {
      burst(color) {
        const { fromX, fromY, toX } = geo.current
        const n = 22
        for (let i = 0; i < n; i++) {
          const speed = 5 + Math.random() * 9
          const ang = (Math.random() - 0.5) * 0.9
          parts.current.push({
            x: fromX + Math.random() * 30,
            y: fromY + (Math.random() - 0.5) * 140,
            vx: Math.cos(ang) * speed,
            vy: Math.sin(ang) * speed * 0.6,
            life: 0,
            max: Math.min(80, (toX - fromX) / speed) * (0.6 + Math.random() * 0.5),
            color: Math.random() < 0.55 ? '#c9a243' : Math.random() < 0.5 ? '#3b3833' : color,
            len: 6 + Math.random() * 16,
          })
        }
        if (parts.current.length > 600) parts.current.splice(0, parts.current.length - 600)
      },
    }
    if (typeof ref === 'function') ref(field)
    else if (ref) (ref as RefObject<SparkField | null>).current = field
  }, [ref])

  useEffect(() => {
    const c = canvas.current
    if (!c) return
    const dpr = window.devicePixelRatio || 1
    c.width = w * dpr
    c.height = h * dpr
    const ctx = c.getContext('2d')!
    ctx.scale(dpr, dpr)
    let raf = 0
    const draw = () => {
      ctx.clearRect(0, 0, w, h)
      const keep: Spark[] = []
      for (const p of parts.current) {
        p.life++
        p.x += p.vx
        p.y += p.vy
        p.vx *= 0.985
        if (p.life > p.max || p.x > geo.current.toX) continue
        keep.push(p)
        const a = 1 - p.life / p.max
        ctx.globalAlpha = a * 0.85
        ctx.strokeStyle = p.color
        ctx.lineWidth = 1.2
        const m = Math.hypot(p.vx, p.vy) || 1
        ctx.beginPath()
        ctx.moveTo(p.x, p.y)
        ctx.lineTo(p.x - (p.vx / m) * p.len, p.y - (p.vy / m) * p.len)
        ctx.stroke()
      }
      parts.current = keep
      ctx.globalAlpha = 1
      raf = requestAnimationFrame(draw)
    }
    raf = requestAnimationFrame(draw)
    return () => cancelAnimationFrame(raf)
  }, [w, h])

  return <canvas ref={canvas} className="ww-sparks" style={{ width: w, height: h }} />
}

// ---------------------------------------------------------------- plant (rail, pipes, sight-glass, flask)

function Plant({ w, h, railX, pulse, activeColor }: { w: number; h: number; railX: number; pulse: number; activeColor: string }) {
  const e = useEngine()
  // Everything right of the rail scales with the room left over, so narrow stages don't push it off-screen.
  const right = w - 16
  const room = Math.max(160, right - railX)
  const sponsorW = Math.min(250, Math.max(140, room - 40))
  const sponsorX = right - sponsorW - 6
  const sponsorY = 58
  const sponsorH = sponsorW * 0.5

  const glassR = Math.max(24, Math.min(46, room * 0.14))
  const towerX = right - 58
  const glassX = Math.min(railX + Math.max(70, room * 0.42), towerX - glassR - 22)
  const glassY = h * 0.6
  const flaskX = glassX
  const flaskTop = glassY + glassR + 26
  const flaskBot = Math.min(h - 20, flaskTop + 150)

  // levels: amber = call rate, blue = token flow
  const rate = e.rateBuckets[e.rateBuckets.length - 1] + e.rateBuckets[e.rateBuckets.length - 2]
  const amber = Math.min(0.92, 0.25 + rate / 160)
  const tok = e.tokenRate[e.tokenRate.length - 1] ?? 0
  const blue = Math.min(0.9, 0.3 + tok / 1600)

  const amberPipes = [0, 1, 2].map((i) => {
    const y0 = h * 0.24 + i * 46
    const x1 = glassX - glassR - 18 + i * 4
    const y1 = glassY - 14 + i * 12
    return `M${railX},${y0} H${x1 - 30 - i * 8} q12,0 12,12 V${y1 - 12} q0,12 12,12 H${glassX - glassR * 0.98}`
  })
  const bluePipes = [0, 1, 2].map((i) => {
    const y0 = h * 0.72 + i * 22
    const y1 = flaskBot - 34 + i * 10
    return `M${railX},${y0} C${railX + 60},${y0} ${flaskX - 120},${y1} ${flaskX - 52 + i * 3},${y1}`
  })

  return (
    <svg className="ww-plant" width={w} height={h}>
      {/* rail */}
      <rect x={railX - 5} y={40} width={10} height={h - 40} fill="#f3f1ec" stroke="#cbc5b8" />
      {Array.from({ length: Math.floor((h - 50) / 14) }, (_, i) => (
        <line key={i} x1={railX - 5} x2={railX - (i % 5 ? 1 : -3)} y1={50 + i * 14} y2={50 + i * 14} stroke="#a59f92" strokeWidth={0.7} />
      ))}
      <line x1={railX - 9} x2={railX - 9} y1={40} y2={h} stroke="#ddd8cd" />

      {/* rainbow feed from the sponsor */}
      {[0, 1, 2, 3, 4].map((i) => (
        <path
          key={i}
          className="ww-feed"
          d={`M${sponsorX + sponsorW * 0.45 + i * 3},${sponsorY + sponsorH + 12} C${sponsorX + sponsorW * 0.45 + (i - 2) * 6},${(sponsorY + glassY) / 2} ${towerX + 6 + i * 2},${glassY - 120} ${towerX + 10 + i * 2},${glassY - 40}`}
          stroke={['#e2674a', '#e7b03a', '#3aa957', '#3c7ee0', '#b85fd0'][i]}
          strokeWidth={1.4}
          fill="none"
          style={{ animationDelay: `${i * 0.15}s` }}
        />
      ))}

      {/* pipes */}
      {amberPipes.map((d, i) => (
        <g key={i}>
          <path d={d} stroke="#d8b14d" strokeWidth={5} fill="none" strokeLinejoin="round" />
          <path d={d} stroke="#fbf3dc" strokeWidth={2} fill="none" />
          <path key={pulse} d={d} className="ww-flow" stroke={activeColor} strokeWidth={2.4} fill="none" style={{ animationDelay: `${i * 0.08}s` }} />
          <rect x={railX + 3} y={h * 0.24 + i * 46 - 4} width={7} height={8} fill="#fbfaf7" stroke="#bdb7aa" />
        </g>
      ))}
      {bluePipes.map((d, i) => (
        <g key={i}>
          <path d={d} stroke="#4f9fd6" strokeWidth={3.2} fill="none" />
          <path d={d} stroke="#dff0fb" strokeWidth={1} fill="none" />
          <rect x={railX + 3} y={h * 0.72 + i * 22 - 4} width={7} height={8} fill="#fbfaf7" stroke="#bdb7aa" />
        </g>
      ))}

      {/* sight glass */}
      <g>
        <circle cx={glassX} cy={glassY} r={glassR + 9} fill="#f6f4ef" stroke="#c9c3b6" />
        {Array.from({ length: 12 }, (_, i) => {
          const a = (i / 12) * Math.PI * 2
          return <circle key={i} cx={glassX + (glassR + 5) * Math.cos(a)} cy={glassY + (glassR + 5) * Math.sin(a)} r={1.6} fill="#bdb7aa" />
        })}
        <clipPath id="ww-glass">
          <circle cx={glassX} cy={glassY} r={glassR} />
        </clipPath>
        <circle cx={glassX} cy={glassY} r={glassR} fill="#fbfaf7" stroke="#b5afa2" />
        <rect className="ww-level" clipPath="url(#ww-glass)" x={glassX - glassR} y={glassY + glassR - 2 * glassR * amber} width={glassR * 2} height={glassR * 2} fill="#e7b03a" opacity={0.85} />
        <line x1={glassX - glassR} x2={glassX + glassR} y1={glassY} y2={glassY} stroke="#8f897c" strokeWidth={0.6} clipPath="url(#ww-glass)" />
        <line x1={glassX} x2={glassX} y1={glassY - glassR} y2={glassY + glassR} stroke="#8f897c" strokeWidth={0.6} clipPath="url(#ww-glass)" />
        <rect x={glassX - 16} y={glassY + glassR + 9} width={32} height={10} fill="#f0ede6" stroke="#c9c3b6" />
      </g>

      {/* flask */}
      <g>
        <clipPath id="ww-flask">
          <path d={`M${flaskX - 14},${flaskTop + 8} V${flaskTop + 36} L${flaskX - 56},${flaskBot - 8} Q${flaskX - 60},${flaskBot} ${flaskX - 50},${flaskBot} H${flaskX + 50} Q${flaskX + 60},${flaskBot} ${flaskX + 56},${flaskBot - 8} L${flaskX + 14},${flaskTop + 36} V${flaskTop + 8} Z`} />
        </clipPath>
        <rect x={flaskX - 20} y={flaskTop - 4} width={40} height={12} fill="#f0ede6" stroke="#c9c3b6" />
        <g clipPath="url(#ww-flask)">
          <rect x={flaskX - 70} y={flaskTop} width={140} height={flaskBot - flaskTop} fill="#fbfaf7" />
          <rect className="ww-level" x={flaskX - 70} y={flaskBot - (flaskBot - flaskTop - 30) * blue} width={140} height={flaskBot} fill="#4f9fd6" opacity={0.8} />
          <line x1={flaskX} x2={flaskX} y1={flaskTop} y2={flaskBot} stroke="#ffffff" strokeOpacity={0.5} />
        </g>
        <path
          d={`M${flaskX - 14},${flaskTop + 8} V${flaskTop + 36} L${flaskX - 56},${flaskBot - 8} Q${flaskX - 60},${flaskBot} ${flaskX - 50},${flaskBot} H${flaskX + 50} Q${flaskX + 60},${flaskBot} ${flaskX + 56},${flaskBot - 8} L${flaskX + 14},${flaskTop + 36} V${flaskTop + 8} Z`}
          fill="none"
          stroke="#bdb7aa"
          strokeWidth={1.4}
        />
        {[0.3, 0.45, 0.6].map((f) => (
          <line key={f} x1={flaskX - 30} x2={flaskX - 22} y1={flaskTop + (flaskBot - flaskTop) * f} y2={flaskTop + (flaskBot - flaskTop) * f} stroke="#a59f92" />
        ))}
      </g>

      {/* tower */}
      <g>
        <path d={`M${towerX + 6},${glassY - 70} l10,-26 h16 l10,26 Z`} fill="#f3f1ec" stroke="#c9c3b6" />
        <rect x={towerX} y={glassY - 70} width={52} height={h - (glassY - 70)} fill="#f8f6f2" stroke="#c9c3b6" />
        {Array.from({ length: 6 }, (_, i) => (
          <line key={i} x1={towerX} x2={towerX + 52} y1={glassY - 60 + i * 6} y2={glassY - 60 + i * 6} stroke="#ddd8cd" />
        ))}
        <rect x={towerX + 10} y={glassY + 10} width={30} height={9} rx={2} fill="#fbfaf7" stroke="#bdb7aa" />
        <rect x={towerX + 12} y={glassY + 12} width={Math.max(2, 26 * amber)} height={5} fill="#e7b03a" />
        <rect x={towerX + 10} y={glassY + 30} width={30} height={7} rx={2} fill="#fbfaf7" stroke="#bdb7aa" />
        <circle cx={towerX + 25} cy={glassY + 70} r={6} fill="none" stroke="#a59f92" />
        <line x1={towerX + 46} x2={towerX + 46} y1={glassY - 40} y2={h} stroke="#c9c3b6" />
        <line x1={glassX + glassR + 9} x2={towerX} y1={glassY} y2={glassY} stroke="#c9c3b6" strokeWidth={4} />
      </g>

      {/* sponsor in an orange glowing frame */}
      <foreignObject x={sponsorX - 10} y={sponsorY - 10} width={sponsorW + 20} height={sponsorH + 20}>
        <div className="ww-sponsor-frame">
          <Sponsor variant="tile" start={0} style={{ height: '100%' }} />
        </div>
      </foreignObject>
    </svg>
  )
}

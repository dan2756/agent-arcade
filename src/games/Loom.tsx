// Loom: every tool call is one weft pick. A shuttle carries the tool's colour across the
// warp, the beater packs it against the cloth, and the cloth grows down the frame.
import { memo, useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { engine, useOnCall, type ToolCall } from '../engine/engine'
import { TOOLS, TOOL_COUNT, slotLabel, tool } from '../engine/tools'
import { SlotRing, polar, sector } from '../ui/SlotRing'
import { Sponsor } from '../ui/Sponsor'
import { useSize } from '../ui/useSize'
import { tail } from '../ui/format'
import './loom.css'

const SLOT_DEG = 360 / TOOL_COUNT
const TAB_TOOLS = TOOLS.slice(0, 16)
const QUEUE_CAP = 60
const ROWS_CAP = 400
const BOLT = 200

const WEAVES = [
  { name: 'Plain 1/1', p: 2, o: 1 },
  { name: 'Twill 2/1', p: 3, o: 2 },
  { name: 'Twill 2/2', p: 4, o: 2 },
]
const weaveOf = (toolId: string) => tool(toolId).slot % WEAVES.length

const clamp = (v: number, lo: number, hi: number) => Math.max(lo, Math.min(hi, v))

/** Mix a #rrggbb colour towards white by `t` (0..1). */
function tint(hex: string, t: number) {
  const n = parseInt(hex.slice(1), 16)
  const mix = (c: number) => Math.round(c + (255 - c) * t)
  return `rgb(${mix((n >> 16) & 255)},${mix((n >> 8) & 255)},${mix(n & 255)})`
}

const tabLabel = (id: string) => (id.length <= 3 ? id : '…' + id.slice(-2))

// ---------------------------------------------------------------- layout

function layout(W: number, H: number) {
  const top = 54
  const m = 14
  const k = clamp(Math.min(W / 1060, H / 770), 0.72, 1.45)
  const leftW = clamp(W * 0.36, 300, 620)
  /** text scale: never shrink labels below legibility */
  const kt = Math.max(0.9, k)
  const loomX = leftW + 6 * k
  const gaugeW = 34 * k
  const gaugeX = loomX - 8 * k - gaugeW
  const tabH = 22 * k
  const tabsY = top + 2
  const frameTop = tabsY + tabH + 6 * k
  const loomR = W - m
  const bottom = H - m

  // shuttle card (bottom-left)
  const cardW = clamp(leftW * 0.68, 210, 340)
  const cardHead = 24 * k
  const infoH = 70 * kt
  const sponsorH = clamp(118 * k, 104, 170)
  const cardH = cardHead + infoH + sponsorH + 22 * k
  const cardTop = bottom - cardH

  // controller box, piped to the card; squeezed on short stages so the ring pointer keeps room
  const armLen = 30 * k
  const minBy = top + 0.2 * (H - top)
  const need = (98 + 54 + 44) * k
  const avail = cardTop - minBy - armLen * 0.6
  const f = clamp(avail / need, 0.5, 1)
  const boxK = k * f
  const boxW = 112 * boxK
  const boxH = 98 * boxK
  const boxBottom = cardTop - 54 * k * f
  const boxTop = boxBottom - boxH

  // ring: centre off-screen to the upper-left, sized like the reference (bezel ≈ 1.65 × the
  // left column) and placed so the pointer lands just above the controller.
  const by = Math.max(minBy, Math.min(top + 0.34 * (H - top), boxTop - 44 * k * f - armLen * 0.6))
  const bx = leftW * 0.5
  const focusDeg = 38
  const rB = leftW * 1.65
  const cx = bx - rB * Math.cos((focusDeg * Math.PI) / 180)
  const cy = by - rB * Math.sin((focusDeg * Math.PI) / 180)
  const r = rB - 26
  const band = Math.min(leftW * 0.4, 260)
  const armEnd = polar(cx, cy, rB + armLen, focusDeg)
  const boxX = clamp(armEnd.x - boxW / 2, m, gaugeX - boxW - 40 * k)

  return {
    W, H, top, m, k, kt, leftW, loomX, loomR, gaugeX, gaugeW, tabH, tabsY, frameTop, bottom,
    cardW, cardHead, infoH, sponsorH, cardH, cardTop,
    boxX, boxTop, boxW, boxH, boxBottom, boxK,
    cx, cy, r, rB, band, armLen, armEnd, focusDeg,
  }
}
type Lay = ReturnType<typeof layout>


// ---------------------------------------------------------------- shared sim state

interface Row {
  toolId: string
  color: string
  weave: number
  n: number
  marks: number[]
}

interface Pick {
  call: ToolCall
  t0: number
  dur: number
  dir: 1 | -1
  n: number
}

export interface PickInfo {
  call: ToolCall
  run: number
  shuttle: number
  weave: number
}

interface Sim {
  queue: ToolCall[]
  rows: Row[]
  cur: Pick | null
  woven: number
  shuttle: number
  beatAt: number
  /** Pause-aware clock (ms); stands still while the engine is paused. */
  clock: number
  lastTool: string
  run: number
  dirty: boolean
}

function rowFor(call: ToolCall, n: number): Row {
  const marks: number[] = []
  if (Math.random() < 0.06) marks.push(0.1 + Math.random() * 0.8)
  if (Math.random() < 0.02) marks.push(0.1 + Math.random() * 0.8)
  return { toolId: call.toolId, color: tool(call.toolId).color, weave: weaveOf(call.toolId), n, marks }
}

// ---------------------------------------------------------------- root

export default function Loom() {
  const [ref, size] = useSize<HTMLDivElement>()
  const simRef = useRef<Sim | null>(null)
  if (!simRef.current) {
    const seed = engine.recentCalls(7).reverse()
    simRef.current = {
      queue: [],
      rows: seed.map((c, i) => rowFor(c, i)),
      cur: null,
      woven: 0,
      shuttle: 20 + seed.length,
      beatAt: 0,
      clock: 0,
      lastTool: '',
      run: 0,
      dirty: true,
    }
  }
  const sim = simRef.current
  const [info, setInfo] = useState<PickInfo | null>(() => {
    const c = engine.recentCalls(1)[0]
    return c ? { call: c, run: 1, shuttle: sim.shuttle, weave: weaveOf(c.toolId) } : null
  })

  useOnCall(
    useCallback(
      (c: ToolCall) => {
        if (engine.paused) return
        sim.queue.push(c)
        if (sim.queue.length > QUEUE_CAP) sim.queue.splice(0, sim.queue.length - QUEUE_CAP)
      },
      [sim],
    ),
  )

  const lay = useMemo(() => (size.width > 0 ? layout(size.width, size.height) : null), [size.width, size.height])
  const activeId = info?.call.toolId ?? 'READ'

  return (
    <div ref={ref} className="loom">
      {lay && (
        <>
          <RingSide lay={lay} activeId={activeId} />
          <ShuttleCard lay={lay} info={info} />
          <LoomTabs lay={lay} activeId={activeId} />
          <LoomCanvas lay={lay} sim={sim} onPick={setInfo} />
        </>
      )}
    </div>
  )
}

// ---------------------------------------------------------------- left side: ring, arm, controller, pipes

const RingSide = memo(function RingSide({ lay, activeId }: { lay: Lay; activeId: string }) {
  const { W, H, k, boxK, cx, cy, r, rB, band, armEnd, focusDeg, boxX, boxTop, boxW, boxH, boxBottom, cardTop, cardW, m, gaugeX, gaugeW, bottom } = lay
  const p0 = polar(cx, cy, rB - 4, focusDeg)
  const tri = [polar(cx, cy, r + 6, focusDeg), polar(cx, cy, r + 20, focusDeg - 0.9), polar(cx, cy, r + 20, focusDeg + 0.9)]
  const elbowW = 22 * k
  const elbowH = 16 * k
  const cableX = armEnd.x
  const cardMidX = m + cardW * 0.48
  const jx = m + cardW - 40 * k // junction box on top of the card
  const pipeY1 = boxBottom + 24 * k
  const downX = boxX + boxW * 0.86
  const gaugeBottom = bottom - 40 * k
  return (
    <>
      <SlotRing width={W} height={H} cx={cx} cy={cy} r={r} band={band} focusDeg={focusDeg} activeToolId={activeId} highlight={false} />
      <RingOverlay lay={lay} activeId={activeId} />
      <svg className="loom-svg" width={W} height={H}>
        {/* pipes */}
        <g className="pipe">
          <path d={`M${boxX + boxW * 0.2} ${boxBottom} V${pipeY1} H${cardMidX} V${cardTop}`} />
          <path d={`M${boxX + boxW} ${boxTop + boxH * 0.32} H${gaugeX}`} />
          <path d={`M${boxX + boxW} ${boxTop + boxH * 0.68} H${gaugeX}`} />
          <path d={`M${downX} ${boxBottom} V${gaugeBottom + 14 * k} H${gaugeX + gaugeW * 0.5}`} />
          <path d={`M${jx + 34 * k} ${cardTop - 8 * k} V${bottom - 4 * k}`} />
        </g>
        <g className="pipe-in">
          <path d={`M${boxX + boxW * 0.2} ${boxBottom} V${pipeY1} H${cardMidX} V${cardTop}`} />
          <path d={`M${boxX + boxW} ${boxTop + boxH * 0.32} H${gaugeX}`} />
          <path d={`M${boxX + boxW} ${boxTop + boxH * 0.68} H${gaugeX}`} />
          <path d={`M${downX} ${boxBottom} V${gaugeBottom + 14 * k} H${gaugeX + gaugeW * 0.5}`} />
          <path d={`M${jx + 34 * k} ${cardTop - 8 * k} V${bottom - 4 * k}`} />
        </g>
        {[0.3, 0.55, 0.8].map((f) => (
          <rect key={f} className="coupling" x={downX - 4 * k} y={boxBottom + (gaugeBottom - boxBottom) * f} width={8 * k} height={5 * k} rx={1} />
        ))}
        <rect className="coupling" x={cardMidX - 5 * k} y={cardTop - 10 * k} width={10 * k} height={6 * k} rx={1} />
        {/* junction box on the card */}
        <g transform={`translate(${jx} ${cardTop - 22 * k})`}>
          <rect className="part" width={40 * k} height={22 * k} rx={2} />
          {Array.from({ length: 6 }, (_, i) => (
            <line key={i} className="hair" x1={(6 + i * 5.5) * k} x2={(6 + i * 5.5) * k} y1={5 * k} y2={15 * k} />
          ))}
          <circle cx={36 * k} cy={3 * k} r={2.4 * k} fill="var(--amber)" />
        </g>

        {/* pointer arm from the ring */}
        <line x1={p0.x} y1={p0.y} x2={armEnd.x} y2={armEnd.y} stroke="#cfc9bc" strokeWidth={12 * k} strokeLinecap="round" />
        <line x1={p0.x} y1={p0.y} x2={armEnd.x} y2={armEnd.y} stroke="#f7f5f0" strokeWidth={10 * k} strokeLinecap="round" />
        <polygon points={tri.map((p) => `${p.x},${p.y}`).join(' ')} fill="#26241f" />
        {[-7, 7].map((d) => {
          const q = polar(cx, cy, rB - 2, focusDeg + d)
          return (
            <rect key={d} className="part" x={q.x - 7 * k} y={q.y - 5 * k} width={14 * k} height={10 * k} rx={1.5} transform={`rotate(${focusDeg + d + 90} ${q.x} ${q.y})`} />
          )
        })}
        <rect className="part" x={armEnd.x - elbowW / 2} y={armEnd.y - elbowH / 2} width={elbowW} height={elbowH} rx={3} />
        <circle cx={armEnd.x} cy={armEnd.y} r={3 * k} className="part" />
        {/* coiled cable down to the controller */}
        <rect className="part" x={cableX - 5 * k} y={armEnd.y + elbowH / 2} width={10 * k} height={Math.max(0, boxTop - armEnd.y - elbowH / 2)} />
        <line
          x1={cableX}
          x2={cableX}
          y1={armEnd.y + elbowH / 2 + 2}
          y2={boxTop - 2}
          stroke="#e2bf5e"
          strokeWidth={6 * k}
          strokeDasharray={`${3 * k} ${2 * k}`}
        />

        <Controller x={boxX} y={boxTop} k={boxK} />
      </svg>
    </>
  )
})

function RingOverlay({ lay, activeId }: { lay: Lay; activeId: string }) {
  const { W, H, cx, cy, r, band, k, focusDeg } = lay
  const activeIdx = Math.max(0, TOOLS.findIndex((t) => t.id === activeId))
  const rotRef = useRef<SVGGElement>(null)
  const cur = useRef<number | null>(null)
  // Mirror SlotRing's easing with a ref + transform instead of a second per-frame React tween.
  useEffect(() => {
    let goal = focusDeg - activeIdx * SLOT_DEG
    if (cur.current === null) cur.current = goal
    while (goal - cur.current > 180) goal -= 360
    while (cur.current - goal > 180) goal += 360
    let raf = 0
    const step = () => {
      const d = goal - cur.current!
      cur.current = Math.abs(d) < 0.05 ? goal : cur.current! + d * 0.16
      rotRef.current?.setAttribute('transform', `rotate(${cur.current} ${cx} ${cy})`)
      if (cur.current !== goal) raf = requestAnimationFrame(step)
    }
    raf = requestAnimationFrame(step)
    return () => cancelAnimationFrame(raf)
  }, [activeIdx, focusDeg, cx, cy])
  const rIn = r - band
  const recent = new Set(engine.recentCalls(40).map((c) => c.toolId))
  const pillR = rIn - Math.min(60, band * 0.32)
  const lc = polar(cx, cy, r - band * 0.5, focusDeg)
  const rot0 = cur.current ?? focusDeg - activeIdx * SLOT_DEG
  return (
    <svg className="loom-svg" width={W} height={H}>
      {/* drawn at rotation 0; the group transform carries the ring's current angle */}
      <g ref={rotRef} transform={`rotate(${rot0} ${cx} ${cy})`}>
        {TOOLS.map((t, i) => {
          const a0 = (i - 0.5) * SLOT_DEG
          const mid = a0 + SLOT_DEG / 2
          const pc = polar(cx, cy, pillR, mid)
          return (
            <g key={t.id}>
              <rect
                x={pc.x - 15 * k}
                y={pc.y - 30 * k}
                width={30 * k}
                height={60 * k}
                rx={15 * k}
                fill="#e9e6de"
                stroke="#dcd7cb"
                strokeWidth={0.8}
                transform={`rotate(${mid + 90} ${pc.x} ${pc.y})`}
              />
              {recent.has(t.id) && (
                <path d={arcPath(cx, cy, r - 4, a0 + 0.3, a0 + SLOT_DEG - 0.3)} fill="none" stroke={t.color} strokeWidth={5 * k} strokeLinecap="butt" />
              )}
            </g>
          )
        })}
      </g>
      <path
        d={sector(cx, cy, rIn - 4, r + 1, focusDeg - SLOT_DEG / 2, focusDeg + SLOT_DEG / 2)}
        fill="#efede7"
        stroke="#26241f"
        strokeWidth={1.6}
      />
      <path
        d={arcPath(cx, cy, r - 4, focusDeg - SLOT_DEG / 2 + 0.4, focusDeg + SLOT_DEG / 2 - 0.4)}
        fill="none"
        stroke={tool(activeId).color}
        strokeWidth={5 * k}
      />
      <g transform={`translate(${lc.x} ${lc.y})`} fontFamily="var(--mono)">
        <text x={-band * 0.36} y={-2 * k} fontSize={14 * k} fontWeight={700} fill="#26241f" letterSpacing="0.04em">
          {activeId.length > 9 ? activeId.slice(0, 8) + '…' : activeId}
          <tspan dx={10 * k} fontSize={12.5 * k}>
            ×{engine.stats(activeId).count}
          </tspan>
        </text>
        <text x={band * 0.02} y={20 * k} fontSize={10 * k} fill="#6f695d">
          {slotLabel(tool(activeId))}
        </text>
      </g>
    </svg>
  )
}

function arcPath(cx: number, cy: number, r: number, a0: number, a1: number) {
  const p0 = polar(cx, cy, r, a0)
  const p1 = polar(cx, cy, r, a1)
  return `M${p0.x},${p0.y} A${r},${r} 0 0 1 ${p1.x},${p1.y}`
}

function Controller({ x, y, k }: { x: number; y: number; k: number }) {
  return (
    <g transform={`translate(${x} ${y}) scale(${k})`} className="ctl">
      <rect className="part" width={112} height={98} rx={3} />
      <rect className="part" x={3} y={3} width={106} height={92} rx={2} fill="#f8f7f3" />
      {/* reel console */}
      <rect className="part" x={9} y={9} width={50} height={46} rx={2} fill="#efece5" />
      <rect className="part" x={13} y={14} width={20} height={34} rx={1} fill="#e3dfd5" />
      <rect className="part" x={35} y={14} width={20} height={34} rx={1} fill="#e3dfd5" />
      {[18, 22, 26, 30, 34, 38, 42].map((yy) => (
        <g key={yy}>
          <line className="hair" x1={15} x2={31} y1={yy} y2={yy} />
          <line className="hair" x1={37} x2={53} y1={yy} y2={yy} />
        </g>
      ))}
      <rect x={24} y={24} width={20} height={14} fill="#f8f7f3" stroke="#8f897c" strokeWidth={0.8} />
      {/* dial */}
      <circle className="part" cx={88} cy={22} r={13} fill="#fff" />
      {Array.from({ length: 9 }, (_, i) => {
        const a = -210 + i * 30
        const p1 = polar(88, 22, 10, a)
        const p2 = polar(88, 22, 12, a)
        return <line key={i} className="hair" x1={p1.x} y1={p1.y} x2={p2.x} y2={p2.y} />
      })}
      <g className="loom-needle" style={{ transformOrigin: '88px 22px' }}>
        <line x1={88} y1={22} x2={88} y2={12} stroke="#26241f" strokeWidth={1.1} />
      </g>
      <circle cx={88} cy={22} r={1.6} fill="#26241f" />
      {/* lights */}
      {[76, 88, 100].map((cx, i) => (
        <circle key={cx} cx={cx} cy={45} r={3.2} fill="var(--amber)" className="loom-light" style={{ animationDelay: `${i * 0.35}s` }} />
      ))}
      {/* fader bank */}
      {Array.from({ length: 8 }, (_, i) => (
        <rect key={i} className="part" x={68 + i * 4.6} y={53} width={3.4} height={12} rx={0.6} fill="#fbfaf7" />
      ))}
      <rect className="part" x={9} y={61} width={50} height={9} rx={1.5} fill="#fbfaf7" />
      <line className="hair" x1={14} x2={44} y1={65.5} y2={65.5} />
      <rect x={44} y={63} width={8} height={5} fill="#cfc9bc" />
      {[71, 74, 77].map((yy) => (
        <line key={yy} className="hair" x1={66} x2={106} y1={yy} y2={yy} />
      ))}
      {/* button row */}
      <rect className="part" x={6} y={81} width={100} height={11} rx={1.5} fill="#f1eee7" />
      {Array.from({ length: 9 }, (_, i) => (
        <g key={i}>
          <rect className="part" x={9 + i * 10.8} y={83} width={7} height={7} rx={1} fill="#fbfaf7" />
          {i % 3 === 1 && <circle cx={12.5 + i * 10.8} cy={86.5} r={1.4} fill="#8f897c" />}
        </g>
      ))}
    </g>
  )
}

// ---------------------------------------------------------------- shuttle card

function ShuttleCard({ lay, info }: { lay: Lay; info: PickInfo | null }) {
  const { m, cardW, cardH, cardTop, cardHead, infoH, sponsorH, kt: k } = lay
  const parts = info ? info.call.arg.split(' · ') : []
  const extra = parts.length - 1
  return (
    <div className="loom-card" style={{ left: m, top: cardTop, width: cardW, height: cardH, fontSize: 11 * k }}>
      <div className="loom-card-head" style={{ height: cardHead }}>
        {Array.from({ length: 6 }, (_, i) => (
          <i key={i} />
        ))}
      </div>
      <div className="loom-card-info" style={{ height: infoH }}>
        {info ? (
          <>
            <div className="loom-card-title" style={{ fontSize: 15 * k }}>
              {info.call.toolId} <span style={{ fontSize: 12 * k }}>×{info.run}</span>
              {extra > 0 && <span className="loom-card-extra">+{extra} params</span>}
            </div>
            <div className="loom-card-arg">{tail(parts.join(' · '), Math.max(18, Math.round(cardW / (7.2 * k))))}</div>
            <div className="loom-card-meta">
              Shuttle #{String(info.shuttle).padStart(5, '0')} · {WEAVES[info.weave].name}
            </div>
          </>
        ) : (
          <div className="loom-card-meta">Waiting for the first pick…</div>
        )}
      </div>
      <Sponsor variant="tile" start={1} style={{ height: sponsorH, marginTop: 6 * k }} />
    </div>
  )
}

// ---------------------------------------------------------------- tool tabs

const LoomTabs = memo(function LoomTabs({ lay, activeId }: { lay: Lay; activeId: string }) {
  const { loomX, loomR, tabsY, tabH, k, kt } = lay
  const inset = 18 * k
  return (
    <div className="loom-tabs" style={{ left: loomX + inset, width: loomR - loomX - inset * 2, top: tabsY, height: tabH, gap: 5 * k, fontSize: Math.min(10.5 * kt, (loomR - loomX - inset * 2) / 16 / 3.4) }}>
      {TAB_TOOLS.map((t) => (
        <div key={t.id} className={'loom-tab' + (t.id === activeId ? ' on' : '')} title={t.label}>
          {tabLabel(t.id)}
          <i style={{ background: t.color }} />
        </div>
      ))}
    </div>
  )
})

// ---------------------------------------------------------------- the loom itself (canvas)

const LoomCanvas = memo(function LoomCanvas({ lay, sim, onPick }: { lay: Lay; sim: Sim; onPick: (p: PickInfo) => void }) {
  const canvasRef = useRef<HTMLCanvasElement>(null)
  const counterRef = useRef<HTMLSpanElement>(null)
  const queueRef = useRef<HTMLSpanElement>(null)
  const { k, gaugeX, loomX, loomR, frameTop, bottom, gaugeW } = lay
  const cw = loomR - gaugeX
  const ch = bottom - frameTop

  useEffect(() => {
    const canvas = canvasRef.current
    if (!canvas) return
    const dpr = Math.min(2, window.devicePixelRatio || 1)
    canvas.width = Math.round(cw * dpr)
    canvas.height = Math.round(ch * dpr)
    const ctx = canvas.getContext('2d')!

    // geometry (canvas-local)
    const L = loomX - gaugeX
    const FW = cw - L
    const postW = 13 * k
    const beamY = 6 * k
    const beamH = 24 * k
    const ix0 = L + postW + 8 * k
    const ix1 = L + FW - postW - 8 * k
    const iw = ix1 - ix0
    const clothTop = beamY + beamH + 14 * k
    const botBeamY = ch - 30 * k
    const sp = Math.max(3, Math.round(4 * k * 10) / 10)
    const threads = Math.floor(iw / sp)
    const rowH = Math.max(5, Math.round(6.5 * k))
    const maxRows = Math.max(4, Math.floor((botBeamY - 46 * k - clothTop) / rowH))
    const maxVisible = maxRows - 1
    const gTop = 22 * k
    const gBot = ch - 40 * k

    const warpBase: string[] = []
    const warpStrong: string[] = []
    for (let j = 0; j < threads; j++) {
      const t = TAB_TOOLS[Math.floor(j / 3 + (j % 7 === 0 ? 5 : 0)) % TAB_TOOLS.length]
      warpBase.push(tint(t.color, 0.55))
      warpStrong.push(tint(t.color, 0.25))
    }

    // ---- static layer: frame, beams, warp
    const stat = document.createElement('canvas')
    stat.width = canvas.width
    stat.height = canvas.height
    const s = stat.getContext('2d')!
    s.scale(dpr, dpr)
    s.lineWidth = 1
    const hair = '#cfc9bc'
    const face = '#f4f2ec'
    // gauge column
    roundRect(s, 0.5, gTop, gaugeW - 1, gBot - gTop, 3 * k, '#fbfaf7', '#d3cec2')
    s.strokeStyle = '#e3dfd5'
    s.beginPath()
    s.moveTo(gaugeW * 0.5, gTop + 26 * k)
    s.lineTo(gaugeW * 0.5, gBot - 8 * k)
    s.stroke()
    for (let y = gTop + 30 * k; y < gBot - 8 * k; y += 18 * k) {
      s.beginPath()
      s.moveTo(gaugeW - 6 * k, y)
      s.lineTo(gaugeW - 1, y)
      s.stroke()
    }
    roundRect(s, gaugeW * 0.15, gBot, gaugeW * 0.7, 12 * k, 2, face, hair)
    // warp threads
    for (let j = 0; j < threads; j++) {
      const x = Math.round(ix0 + j * sp + sp / 2) + 0.5
      s.strokeStyle = warpBase[j]
      s.beginPath()
      s.moveTo(x, beamY + beamH)
      s.lineTo(x, botBeamY)
      s.stroke()
    }
    // posts
    for (const px of [L, L + FW - postW]) {
      roundRect(s, px + 0.5, 0.5, postW - 1, ch - 1, 2, face, hair)
      s.fillStyle = '#d6d0c3'
      for (let y = beamY + beamH + 20 * k; y < ch - 40 * k; y += 46 * k) {
        s.beginPath()
        s.arc(px + postW / 2, y, 1.3 * k, 0, Math.PI * 2)
        s.fill()
      }
      // ladder marks mid-way
      s.strokeStyle = hair
      for (let i = 0; i < 7; i++) {
        const y = ch * 0.45 + i * 5 * k
        s.beginPath()
        s.moveTo(px + postW * 0.3, y)
        s.lineTo(px + postW * 0.7, y)
        s.stroke()
      }
    }
    // top (warp) beam with hatching + end knobs
    roundRect(s, L - 4 * k, beamY, FW + 8 * k, beamH, 3 * k, '#efece5', hair)
    s.strokeStyle = '#d8d2c5'
    for (let x = L + postW + 4; x < L + FW - postW - 4; x += 2.5) {
      s.beginPath()
      s.moveTo(x + 0.5, beamY + 5 * k)
      s.lineTo(x + 0.5, beamY + beamH - 5 * k)
      s.stroke()
    }
    for (const kx of [L + postW / 2, L + FW - postW / 2]) {
      s.fillStyle = '#f8f7f3'
      s.strokeStyle = '#bdb6a8'
      s.beginPath()
      s.arc(kx, beamY + beamH / 2, 10 * k, 0, Math.PI * 2)
      s.fill()
      s.stroke()
      s.beginPath()
      s.arc(kx, beamY + beamH / 2, 5 * k, 0, Math.PI * 2)
      s.stroke()
    }
    // breast bar under the beam
    s.strokeStyle = hair
    s.strokeRect(ix0 - 4 * k + 0.5, beamY + beamH + 4 * k + 0.5, iw + 8 * k, 3 * k)
    // bottom beam
    roundRect(s, L - 4 * k, botBeamY, FW + 8 * k, 24 * k, 3 * k, '#f3f1eb', hair)
    for (const kx of [L + postW / 2, L + FW - postW / 2]) {
      roundRect(s, kx - 8 * k, botBeamY + 4 * k, 16 * k, 16 * k, 2, '#fbfaf7', '#bdb6a8')
    }

    // ---- cloth layer (re-rendered when a pick lands)
    const cloth = document.createElement('canvas')
    cloth.width = Math.ceil((iw + 2) * dpr)
    cloth.height = Math.ceil((maxRows * rowH + 2) * dpr)
    const c = cloth.getContext('2d')!
    c.scale(dpr, dpr)

    const drawRow = (g: CanvasRenderingContext2D, row: Row, y: number, ox: number, from = 0, to = threads) => {
      const wv = WEAVES[row.weave]
      const xa = ox + from * sp
      const xb = ox + to * sp
      g.fillStyle = '#f9f8f4'
      g.fillRect(xa, y, xb - xa, rowH)
      g.fillStyle = tint(row.color, 0.15)
      g.fillRect(xa, y + rowH / 2 - 0.6, xb - xa, 1.2)
      g.fillStyle = tint(row.color, 0.05)
      for (let j = from; j < to; j++) {
        if ((j + row.n) % wv.p < wv.o) g.fillRect(ox + j * sp + 0.4, y + 1, sp - 0.4, rowH - 2.2)
      }
      for (let j = from; j < to; j++) {
        if ((j + row.n) % wv.p >= wv.o) {
          g.fillStyle = warpStrong[j]
          g.fillRect(ox + j * sp + sp / 2 - 0.7, y, 1.4, rowH)
        }
      }
      if (to === threads && row.marks.length) {
        g.strokeStyle = '#3a372f'
        g.lineWidth = 1.1
        for (const f of row.marks) {
          const mx = ox + f * threads * sp
          const r2 = rowH * 0.55
          g.beginPath()
          g.moveTo(mx - r2, y + rowH / 2 - r2)
          g.lineTo(mx + r2, y + rowH / 2 + r2)
          g.moveTo(mx + r2, y + rowH / 2 - r2)
          g.lineTo(mx - r2, y + rowH / 2 + r2)
          g.stroke()
        }
      }
    }

    const redrawCloth = () => {
      c.clearRect(0, 0, cloth.width, cloth.height)
      const vis = sim.rows.slice(-maxVisible)
      vis.forEach((row, i) => drawRow(c, row, i * rowH, 0))
      sim.dirty = false
    }
    redrawCloth()

    const setCounter = () => {
      if (counterRef.current) counterRef.current.textContent = String(sim.woven % 10000).padStart(4, '0')
    }
    setCounter()
    let shownQ = -1

    let raf = 0
    let last = performance.now()
    const root = canvas.parentElement
    const frame = () => {
      raf = requestAnimationFrame(frame)
      const real = performance.now()
      const dt = Math.min(100, real - last)
      last = real
      root?.classList.toggle('is-paused', engine.paused)
      // pause-aware clock: in-flight picks freeze where they are, but the frame is still drawn
      const paused = engine.paused
      if (!paused) sim.clock += dt
      const now = sim.clock

      // advance the shuttle
      if (sim.cur && now - sim.cur.t0 >= sim.cur.dur) {
        const p = sim.cur
        sim.rows.push(rowFor(p.call, p.n))
        if (sim.rows.length > ROWS_CAP) sim.rows.splice(0, sim.rows.length - ROWS_CAP)
        sim.woven++
        sim.beatAt = now
        sim.cur = null
        sim.dirty = true
        setCounter()
        if (sim.woven >= BOLT) engine.award('loom-bolt')
      }
      if (!paused && !sim.cur && sim.queue.length) {
        const call = sim.queue.shift()!
        const q = sim.queue.length
        sim.shuttle++
        sim.run = call.toolId === sim.lastTool ? sim.run + 1 : 1
        sim.lastTool = call.toolId
        const dir: 1 | -1 = sim.shuttle % 2 ? 1 : -1
        sim.cur = { call, t0: now, dur: clamp(620 / (1 + q / 6), 110, 620), dir, n: sim.shuttle }
        onPick({ call, run: sim.run, shuttle: sim.shuttle, weave: weaveOf(call.toolId) })
      }
      if (sim.dirty) redrawCloth()
      if (shownQ !== sim.queue.length) {
        shownQ = sim.queue.length
        if (queueRef.current) queueRef.current.textContent = String(shownQ)
      }

      ctx.setTransform(dpr, 0, 0, dpr, 0, 0)
      ctx.clearRect(0, 0, cw, ch)
      ctx.drawImage(stat, 0, 0, cw, ch)
      const vis = Math.min(sim.rows.length, maxVisible)
      if (vis > 0) ctx.drawImage(cloth, 0, 0, iw * dpr, vis * rowH * dpr, ix0, clothTop, iw, vis * rowH)
      const front = clothTop + vis * rowH

      // pick being laid
      let shuttleX = -1
      if (sim.cur) {
        const p = sim.cur
        const t = clamp((now - p.t0) / p.dur, 0, 1)
        const e = t < 0.5 ? 2 * t * t : 1 - Math.pow(-2 * t + 2, 2) / 2
        const n = Math.round(e * threads)
        const row = { toolId: p.call.toolId, color: tool(p.call.toolId).color, weave: weaveOf(p.call.toolId), n: p.n, marks: [] }
        if (p.dir === 1) drawRow(ctx, row, front, ix0, 0, n)
        else drawRow(ctx, row, front, ix0, threads - n, threads)
        shuttleX = p.dir === 1 ? ix0 + e * iw : ix1 - e * iw
      }

      // beater / reed
      const bt = clamp((now - sim.beatAt) / 160, 0, 1)
      const gap = 14 * k * (1 - Math.sin(Math.PI * bt) * 0.85)
      const by = front + rowH + gap
      ctx.fillStyle = '#f3f1eb'
      ctx.strokeStyle = hair
      ctx.lineWidth = 1
      ctx.fillRect(L - 2 * k, by, FW + 4 * k, 4 * k)
      ctx.strokeRect(L - 2 * k + 0.5, by + 0.5, FW + 4 * k, 4 * k)
      ctx.fillRect(L - 2 * k, by + 14 * k, FW + 4 * k, 5 * k)
      ctx.strokeRect(L - 2 * k + 0.5, by + 14 * k + 0.5, FW + 4 * k, 5 * k)
      ctx.fillStyle = 'rgba(246,244,239,0.75)'
      ctx.fillRect(ix0 - 2, by + 4 * k, iw + 4, 10 * k)
      ctx.strokeStyle = '#d3cdc0'
      ctx.beginPath()
      for (let x = ix0; x < ix1; x += 2.4) {
        ctx.moveTo(x + 0.5, by + 4 * k)
        ctx.lineTo(x + 0.5, by + 14 * k)
      }
      ctx.stroke()
      for (const kx of [L + 1, L + FW - postW - 1]) {
        ctx.fillStyle = '#fbfaf7'
        ctx.strokeStyle = '#bdb6a8'
        ctx.fillRect(kx, by - 3 * k, postW, 24 * k)
        ctx.strokeRect(kx + 0.5, by - 3 * k + 0.5, postW - 1, 24 * k)
      }

      // shuttle
      if (shuttleX >= 0 && sim.cur) {
        const sy = front + rowH + gap * 0.5
        const sw = 34 * k
        const sh = 7 * k
        ctx.save()
        ctx.translate(shuttleX, sy)
        ctx.fillStyle = '#f2ecda'
        ctx.strokeStyle = '#a89f8d'
        ctx.beginPath()
        ctx.moveTo(-sw / 2, 0)
        ctx.quadraticCurveTo(-sw / 4, -sh / 2 - 1, 0, -sh / 2)
        ctx.quadraticCurveTo(sw / 4, -sh / 2 - 1, sw / 2, 0)
        ctx.quadraticCurveTo(sw / 4, sh / 2 + 1, 0, sh / 2)
        ctx.quadraticCurveTo(-sw / 4, sh / 2 + 1, -sw / 2, 0)
        ctx.fill()
        ctx.stroke()
        ctx.fillStyle = tool(sim.cur.call.toolId).color
        ctx.fillRect(-sw * 0.18, -sh * 0.22, sw * 0.36, sh * 0.44)
        ctx.restore()
      }

      // gauge marker tracks the fell of the cloth
      const my = clamp(front, gTop + 26 * k, gBot - 4)
      ctx.fillStyle = '#e7b03a'
      ctx.fillRect(gaugeW - 10 * k, my - 1, 12 * k, 2)

      // queue squares on the bottom beam
      const sq = 8 * k
      const step = 13 * k
      const slots = Math.floor((iw - 8 * k) / step)
      const filled = Math.min(sim.queue.length, slots)
      for (let i = 0; i < slots; i++) {
        const x = ix0 + 4 * k + i * step
        const y = botBeamY + 8 * k
        if (i < filled) {
          ctx.fillStyle = '#3d3a34'
          ctx.fillRect(x, y, sq, sq)
        } else {
          ctx.strokeStyle = '#d6d0c3'
          ctx.beginPath()
          ctx.moveTo(x + sq / 2 + 0.5, y - 1)
          ctx.lineTo(x + sq / 2 + 0.5, y + sq + 1)
          ctx.stroke()
        }
      }
    }
    raf = requestAnimationFrame(frame)
    return () => cancelAnimationFrame(raf)
  }, [cw, ch, k, gaugeX, loomX, gaugeW, sim, onPick])

  return (
    <>
      <canvas ref={canvasRef} className="loom-canvas" style={{ left: gaugeX, top: frameTop, width: cw, height: ch }} />
      <div className="loom-counter" style={{ left: gaugeX - 3 * k, top: frameTop + 22 * k + 4 * k, width: gaugeW + 6 * k, fontSize: 11 * k }}>
        <span ref={counterRef}>0000</span>
      </div>
      <div className="loom-queue" style={{ left: gaugeX - 66 * k, top: bottom - 26 * k, width: gaugeW + 66 * k + 8 * k, height: 24 * k, fontSize: 11 * k }}>
        Queue <span ref={queueRef}>0</span>
      </div>
    </>
  )
})

function roundRect(g: CanvasRenderingContext2D, x: number, y: number, w: number, h: number, r: number, fill: string, stroke: string) {
  g.beginPath()
  g.roundRect(x, y, w, h, r)
  g.fillStyle = fill
  g.fill()
  g.strokeStyle = stroke
  g.lineWidth = 1
  g.stroke()
}

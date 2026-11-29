// Chips — a Balatro-style card table fed by tool calls.
// Every call is a card: it is dealt from the draw pile, played in the centre (chips + mult),
// then slides into the fanned hand history. Eight cards make a hand; the hand scores Chips × Mult.
import { memo, useCallback, useEffect, useMemo, useRef, useState, type CSSProperties, type RefObject } from 'react'
import { Zap } from 'lucide-react'
import { engine, useOnCall, type ToolCall } from '../engine/engine'
import { TOOLS, tool } from '../engine/tools'
import { polar, sector, useTweenedAngle } from '../ui/SlotRing'
import { Sponsor } from '../ui/Sponsor'
import { ToolIcon } from '../ui/ToolIcon'
import { useSize } from '../ui/useSize'
import './chips.css'

const HAND_SIZE = 8
const TRAY_MAX = 30
const QUEUE_MAX = 24
const JACKPOT = 2000
const SLOT_DEG = 360 / TOOLS.length

interface Card {
  id: number
  toolId: string
  arg: string
  /** Tool total at the time of the call. */
  count: number
  /** Seconds since the previous call of the same tool. */
  gap: number
  chips: number
  multAdd: number
  bonus: string
  hand: number
}

type Phase = 'play' | 'settle' | 'score'

interface Particle {
  x0: number
  y0: number
  x1: number
  y1: number
  cx: number
  cy: number
  t0: number
  dur: number
  color: string
  w: number
}

interface Spark {
  x: number
  y: number
  vx: number
  vy: number
  t0: number
  life: number
}

const clamp = (v: number, a: number, b: number) => Math.max(a, Math.min(b, v))

function baseChips(toolId: string) {
  return Math.round(6 + 20 / Math.sqrt(Math.max(0.1, tool(toolId).weight)))
}

function code(toolId: string) {
  return tool(toolId).label.slice(0, 2)
}

function argLines(arg: string, n: number): [string, string] {
  const a = arg.replace(/\s+/g, ' ').trim()
  if (a.length <= n) return [a, '']
  if (a.length <= n * 2) return [a.slice(0, n), a.slice(n)]
  return [a.slice(0, n), '…' + a.slice(-(n - 1))]
}

function barcode(s: string): number[] {
  let h = 2166136261
  const out: number[] = []
  for (let i = 0; i < 9; i++) {
    h ^= s.charCodeAt(i % Math.max(1, s.length)) || 7
    h = Math.imul(h, 16777619)
    out.push(0.3 + ((h >>> 0) % 70) / 100)
  }
  return out
}

// ---------- layout ----------
function computeLayout(W: number, H: number) {
  const top = 56
  const bottom = H - 10
  const h = Math.max(200, bottom - top)
  const k = clamp(Math.min(W / 1100, h / 690), 0.6, 1.45)

  // right column: draw panel + draw pile
  const drawW = 232 * k
  const drawX = W - drawW - 0.03 * W
  const drawY = top + 2
  const posterH = (drawW - 24 * k) * 0.56
  const drawH = (12 + 26 + 8 + 8 + 26 + 8 + 22 + 12) * k + posterH
  const pileW = drawW * 0.68
  const pileX = drawX + (drawW - pileW) / 2
  const pileY = drawY + drawH + 6 * k
  const pileH = bottom - pileY

  // hand tray along the bottom
  const trayH = 206 * k
  const tray = { x: 10 * k, y: bottom - trayH, w: pileX - 14 * k - 10 * k, h: trayH, cw: 124 * k, ch: 176 * k }

  // scoreboard + centre card
  const boardW = 370 * k
  const boardH = 198 * k
  // start below the top-centre toast pill (~44–74 px)
  const board = { x: drawX - 14 * k - boardW, y: Math.max(top + 2, 80), w: boardW, h: boardH }
  const innerW = boardW - 36 * k
  const boxW = (innerW - 12 * k) / 2
  const chipsAt = { x: board.x + 18 * k + boxW / 2, y: board.y + 104 * k }
  const multAt = { x: board.x + boardW - 18 * k - boxW / 2, y: board.y + 104 * k }
  const scoreAt = { x: board.x + boardW - 18 * k - innerW * 0.2, y: board.y + 34 * k }

  const cardW = 150 * k
  const cardH = 212 * k
  const fw = cardW + 36 * k
  const fh = cardH + 36 * k
  const free = Math.max(0, tray.y - (board.y + boardH) - fh)
  const cardCx = board.x + boardW * 0.32
  const frame = { x: cardCx - fw / 2, y: board.y + boardH + free * 0.62, w: fw, h: fh }
  const card = { x: frame.x + 18 * k, y: frame.y + 18 * k, w: cardW, h: cardH }

  // dial on the left, centre far off-stage
  const edge = clamp(Math.max(0.25 * W, board.x - 300 * k), 120 * k, frame.x - 150 * k)
  const R = 1.35 * h
  const band = 0.34 * h
  const focusY = top + 0.46 * h
  const ring = { cx: edge - 26 - R, cy: focusY, R, band, edge, focusY }
  const railR = R + 26 + 112 * k
  const railA0 = (Math.asin(clamp((top + 0.03 * h - focusY) / railR, -1, 1)) * 180) / Math.PI
  const railA1 = (Math.asin(clamp((top + 0.58 * h - focusY) / railR, -1, 1)) * 180) / Math.PI

  return {
    W, H, k, top, bottom, h,
    draw: { x: drawX, y: drawY, w: drawW, h: drawH, posterH },
    pile: { x: pileX, y: pileY, w: pileW, h: pileH },
    tray, board, chipsAt, multAt, scoreAt, frame, card, ring,
    rail: { r: railR, a0: railA0, a1: railA1 },
  }
}
type Layout = ReturnType<typeof computeLayout>

// ---------- card face ----------
const CardFace = memo(function CardFace({ card, fs, className = '', style }: { card: Card; fs: number; className?: string; style?: CSSProperties }) {
  const t = tool(card.toolId)
  const [l1, l2] = argLines(card.arg, 13)
  const bars = useMemo(() => barcode(card.arg + card.toolId), [card.arg, card.toolId])
  return (
    <div className={`ch-card ${className}`} style={{ fontSize: fs, ...style }}>
      <div className="ch-card-top">
        <div className="ch-card-code">
          <b>{code(card.toolId)}</b>
          <ToolIcon toolId={card.toolId} size={Math.round(fs * 1.05)} />
        </div>
        <span className="ch-card-gap">{card.gap} s</span>
      </div>
      <div className="ch-card-icon">
        <ToolIcon toolId={card.toolId} size={Math.round(fs * 2.1)} />
      </div>
      <div className="ch-card-name">{t.label}</div>
      <div className="ch-card-bar">
        <span className="ch-card-dots" />
        {bars.map((b, i) => (
          <i key={i} style={{ height: `${b * 100}%` }} />
        ))}
      </div>
      <div className="ch-card-arg">
        <div>{l1}</div>
        <div>{l2}</div>
      </div>
      <div className="ch-card-foot">
        <span>×{card.count}</span>
        <span className="ch-card-code ch-card-code-r">
          <b>{code(card.toolId)}</b>
          <ToolIcon toolId={card.toolId} size={Math.round(fs * 1.05)} />
        </span>
      </div>
    </div>
  )
})

// ---------- dial ----------
const ChipsRing = memo(function ChipsRing({ L, activeToolId }: { L: Layout; activeToolId?: string }) {
  const { cx, cy, R, band, focusY } = L.ring
  const activeIdx = Math.max(0, TOOLS.findIndex((t) => t.id === activeToolId))
  const rot = useTweenedAngle(-activeIdx * SLOT_DEG)
  const rIn = R - band
  // visible half-angle on the right side of the off-stage centre
  const vis = Math.min(80, (Math.asin(clamp(L.H / R, 0, 1)) * 180) / Math.PI + 4)
  const ticks = []
  for (let a = -vis; a <= vis; a += 0.75) {
    const n = Math.round(a / 0.75)
    const long = n % 8 === 0
    const mid = n % 4 === 0
    const p1 = polar(cx, cy, R + 5, a)
    const p2 = polar(cx, cy, R + (long ? 20 : mid ? 14 : 10), a)
    ticks.push(<line key={n} x1={p1.x} y1={p1.y} x2={p2.x} y2={p2.y} stroke="#9a9384" strokeWidth={long ? 1.1 : 0.6} />)
  }
  const fs = 12 * L.k
  return (
    <svg className="ch-ring" width={L.W} height={L.H}>
      <defs>
        <radialGradient id="ch-ring-face" cx={cx} cy={cy} r={R} gradientUnits="userSpaceOnUse">
          <stop offset={Math.max(0, (rIn - 40) / R)} stopColor="#ece8df" />
          <stop offset={rIn / R} stopColor="#f6f4ef" />
          <stop offset="1" stopColor="#fbfaf7" />
        </radialGradient>
      </defs>
      <circle cx={cx} cy={cy} r={R + 64 * L.k} fill="#f1efe9" stroke="#e0dbd0" />
      <circle cx={cx} cy={cy} r={R + 26} fill="#f3f1eb" stroke="#d9d4c8" />
      <circle cx={cx} cy={cy} r={R + 2} fill="url(#ch-ring-face)" stroke="#cfc9bc" />
      {ticks}
      {TOOLS.map((t, i) => {
        const a0 = rot + (i - 0.5) * SLOT_DEG
        const mid = a0 + SLOT_DEG / 2
        const m = ((((mid + 180) % 360) + 360) % 360) - 180
        if (Math.abs(m) > vis + SLOT_DEG) return null
        const active = i === activeIdx
        const lp = polar(cx, cy, R - band * 0.42, mid)
        return (
          <g key={t.id}>
            <path
              d={sector(cx, cy, rIn, R, a0, a0 + SLOT_DEG)}
              fill={active ? 'var(--amber-soft)' : 'transparent'}
              stroke={active ? 'var(--amber)' : '#d6d0c3'}
              strokeWidth={active ? 1.4 : 0.8}
            />
            <g transform={`translate(${lp.x} ${lp.y})`} style={{ color: active ? '#1d1b17' : '#7d776b' }}>
              <g transform={`translate(${-fs * 0.6} ${-fs * 1.9})`}>
                <ToolIcon toolId={t.id} size={Math.round(fs * 1.2)} />
              </g>
              <text y={fs * 0.9} textAnchor="middle" fontSize={fs * 1.05} fill="currentColor" letterSpacing="0.03em" style={{ fontFamily: 'var(--mono)' }}>
                {t.label}
              </text>
            </g>
          </g>
        )
      })}
      <circle cx={cx} cy={cy} r={rIn} fill="#f0ede6" stroke="#cfc9bc" />
      <line x1={cx + R + 26} y1={focusY} x2={cx + R + 64 * L.k} y2={focusY} stroke="#cfc9bc" />
    </svg>
  )
})

// ---------- rail (hand progress) ----------
const Rail = memo(function Rail({ L, played }: { L: Layout; played: number }) {
  const { cx, cy } = L.ring
  const { r, a0, a1 } = L.rail
  const p0 = polar(cx, cy, r, a1)
  const p1 = polar(cx, cy, r, a0)
  const d = `M${p0.x},${p0.y} A${r},${r} 0 0 0 ${p1.x},${p1.y}`
  const zap = { x: p1.x - 10 * L.k, y: p1.y - 26 * L.k }
  return (
    <svg className="ch-rail" width={L.W} height={L.H}>
      <path d={d} stroke="#dcd7cc" strokeWidth={9 * L.k} fill="none" strokeLinecap="round" />
      <path d={d} stroke="#f7f5f0" strokeWidth={5 * L.k} fill="none" strokeLinecap="round" />
      <path
        d={d}
        pathLength={1}
        stroke="#3a3731"
        strokeWidth={4 * L.k}
        fill="none"
        strokeLinecap="round"
        strokeDasharray={`${(played / HAND_SIZE) * 0.62 + 0.02} 2`}
        style={{ transition: 'stroke-dasharray .35s ease' }}
      />
      <circle cx={p0.x} cy={p0.y} r={8 * L.k} fill="#f7f5f0" stroke="#bdb7aa" />
      <circle cx={p0.x} cy={p0.y} r={4.5 * L.k} fill="#3a3731" />
      <g transform={`translate(${zap.x - 7 * L.k} ${zap.y - 7 * L.k})`} color="#8f897c">
        <Zap size={Math.round(14 * L.k)} strokeWidth={1.6} />
      </g>
    </svg>
  )
})

// ---------- hand tray ----------
const Tray = memo(function Tray({ L, cards, markId }: { L: Layout; cards: Card[]; markId: number }) {
  const { tray } = L
  const n = cards.length
  const avail = tray.w - 28 * L.k - tray.cw
  const step = n > 1 ? Math.min(tray.cw * 0.92, avail / (n - 1)) : 0
  const fs = tray.cw / 12.5
  return (
    <div className="ch-tray" style={{ left: tray.x, top: tray.y, width: tray.w, height: tray.h }}>
      <div className="ch-tray-rule" />
      {cards.map((c, i) => {
        const u = n > 1 ? i / (n - 1) : 1
        const x = 14 * L.k + i * step
        const y = (tray.h - tray.ch) / 2 + 4 * L.k + 10 * L.k * (u * 2 - 1) ** 2 - 4 * L.k
        const rot = (u - 0.5) * 3
        return (
          <div
            key={c.id}
            className="ch-tray-slot"
            style={{ width: tray.cw, height: tray.ch, transform: `translate(${x}px, ${y}px) rotate(${i === n - 1 ? 0 : rot}deg)`, zIndex: i }}
          >
            <CardFace card={c} fs={fs} className={`ch-card-small ${i > 0 && i < n - 1 ? 'ch-stub' : ''} ${c.id === markId ? 'ch-mark' : ''}`} />
          </div>
        )
      })}
    </div>
  )
})

// ---------- scoreboard ----------
const Board = memo(function Board({
  L,
  handNo,
  played,
  refs,
}: {
  L: Layout
  handNo: number
  played: number
  refs: {
    score: RefObject<HTMLSpanElement | null>
    chips: RefObject<HTMLElement | null>
    mult: RefObject<HTMLElement | null>
    pop: RefObject<HTMLSpanElement | null>
    bonus: RefObject<HTMLSpanElement | null>
    chipsBox: RefObject<HTMLDivElement | null>
    multBox: RefObject<HTMLDivElement | null>
  }
}) {
  const { board } = L
  return (
    <div className="ch-board" style={{ left: board.x, top: board.y, width: board.w, height: board.h }}>
      <div className="ch-plate">
        <div className="ch-row1">
          <span className="ch-tag">Hand {handNo}</span>
          <span ref={refs.pop} className="ch-pop" />
          <span className="ch-tag">Score</span>
          <div className="ch-well ch-score">
            <span ref={refs.score}>0</span>
          </div>
        </div>
        <div className="ch-row2">
          <div className="ch-well ch-big" ref={refs.chipsBox}>
            <span className="ch-lab">Chips</span>
            <b ref={refs.chips}>0</b>
          </div>
          <div className="ch-well ch-big" ref={refs.multBox}>
            <span className="ch-lab">Mult</span>
            <span className="ch-x">×</span>
            <b ref={refs.mult}>1</b>
          </div>
        </div>
        <div className="ch-row3">
          <span className="ch-tag">This hand</span>
          <span className="ch-dots">
            {Array.from({ length: HAND_SIZE }, (_, i) => (
              <i key={i} className={i < played ? 'on' : ''} />
            ))}
          </span>
          <span ref={refs.bonus} className="ch-bonus" />
          <span className="ch-lines" />
        </div>
      </div>
    </div>
  )
})

// ---------- draw panel ----------
const DrawPanel = memo(function DrawPanel({
  L,
  countRef,
  fillRef,
}: {
  L: Layout
  countRef: RefObject<HTMLSpanElement | null>
  fillRef: RefObject<HTMLDivElement | null>
}) {
  const { draw, pile, k } = L
  const slotH = Math.min(pile.h - 20 * k, (pile.w - 20 * k) * 1.36)
  return (
    <>
      <div className="ch-draw" style={{ left: draw.x, top: draw.y, width: draw.w, height: draw.h }}>
        <div className="ch-draw-head">
          <span className="ch-tag">Draw</span>
          <span className="ch-leds">
            <i className="on" />
            <i />
            <i />
          </span>
          <span className="ch-lines" />
        </div>
        <Sponsor variant="poster" start={3} style={{ height: draw.posterH }} />
        <div className="ch-draw-row">
          <div className="ch-well ch-barcode">
            <span />
          </div>
          <div className="ch-well ch-count">
            <span ref={countRef}>0</span>
          </div>
        </div>
        <div className="ch-slider">
          <div ref={fillRef} className="ch-slider-fill" />
        </div>
      </div>
      <div className="ch-pile" style={{ left: pile.x, top: pile.y, width: pile.w, height: pile.h }}>
        <div className="ch-pile-slot" style={{ height: slotH }}>
          <div className="ch-pile-card" />
        </div>
      </div>
    </>
  )
})

// ---------- main ----------
export default function Chips() {
  const [rootRef, size] = useSize<HTMLDivElement>()
  const L = useMemo(() => computeLayout(Math.max(320, size.width), Math.max(300, size.height)), [size.width, size.height])
  const Lref = useRef(L)
  Lref.current = L

  const [current, setCurrent] = useState<Card | null>(null)
  const [tray, setTray] = useState<Card[]>([])
  const [handNo, setHandNo] = useState(1)
  const [played, setPlayed] = useState(0)
  const [markId, setMarkId] = useState(-1)

  const canvasRef = useRef<HTMLCanvasElement>(null)
  const scoreEl = useRef<HTMLSpanElement>(null)
  const chipsEl = useRef<HTMLElement>(null)
  const multEl = useRef<HTMLElement>(null)
  const popEl = useRef<HTMLSpanElement>(null)
  const bonusEl = useRef<HTMLSpanElement>(null)
  const chipsBox = useRef<HTMLDivElement>(null)
  const multBox = useRef<HTMLDivElement>(null)
  const countEl = useRef<HTMLSpanElement>(null)
  const fillEl = useRef<HTMLDivElement>(null)
  const boardRefs = useMemo(
    () => ({ score: scoreEl, chips: chipsEl, mult: multEl, pop: popEl, bonus: bonusEl, chipsBox, multBox }),
    [],
  )

  // mutable game state (read by the rAF loop)
  const g = useRef({
    queue: [] as Card[],
    hand: [] as Card[],
    handNo: 1,
    chips: 0,
    mult: 1,
    score: 0,
    phase: 'play' as Phase,
    phaseAt: 0,
    lastDeal: 0,
    current: null as Card | null,
    bumps: [] as { at: number; chips: number; mult: number }[],
    target: { chips: 0, mult: 1, score: 0 },
    disp: { chips: 0, mult: 1, score: 0 },
    shown: { chips: -1, mult: -1, score: -1, queue: -1 },
    particles: [] as Particle[],
    sparks: [] as Spark[],
    clock: 0,
    lastSeen: new Map<string, number>(TOOLS.map((t) => [t.id, engine.stats(t.id).lastAt || Date.now()])),
  })

  const makeCard = useCallback((c: ToolCall, hand: number): Card => {
    const s = g.current
    const prev = s.lastSeen.get(c.toolId) ?? c.t
    s.lastSeen.set(c.toolId, c.t)
    return {
      id: c.id,
      toolId: c.toolId,
      arg: c.arg,
      count: engine.stats(c.toolId).count,
      gap: Math.max(0, Math.round((c.t - prev) / 1000)),
      chips: baseChips(c.toolId),
      multAdd: 1,
      bonus: '',
      hand,
    }
  }, [])

  // seed the tray with recent history so the table isn't empty on mount
  useEffect(() => {
    const recent = engine.recentCalls(TRAY_MAX + 1).reverse()
    if (!recent.length) return
    const cards = recent.map((c) => makeCard(c, 0))
    const last = cards.pop()!
    g.current.current = last
    setTray(cards)
    setCurrent(last)
  }, [makeCard])

  useOnCall(
    useCallback(
      (c: ToolCall) => {
        if (engine.paused) return
        const s = g.current
        s.queue.push(makeCard(c, 0))
        if (s.queue.length > QUEUE_MAX) s.queue.splice(0, s.queue.length - QUEUE_MAX)
      },
      [makeCard],
    ),
  )

  // the game loop: dealing, scoring, tweens, particles
  useEffect(() => {
    const s = g.current
    let raf = 0
    let last = performance.now()

    const emit = (card: Card, now: number) => {
      const L = Lref.current
      const k = L.k
      const ox = L.card.x + L.card.w / 2
      const oy = L.card.y + L.card.h * 0.3
      const n = clamp(Math.round(card.chips / 2.2), 5, 16)
      for (let i = 0; i < n; i++) {
        const x0 = ox + (Math.random() - 0.5) * L.card.w * 0.6
        const y0 = oy + Math.random() * L.card.h * 0.3
        const x1 = L.chipsAt.x + (Math.random() - 0.5) * 50 * k
        const y1 = L.chipsAt.y + (Math.random() - 0.3) * 30 * k
        s.particles.push({ x0, y0, x1, y1, cx: (x0 + x1) / 2 + (Math.random() - 0.5) * 40 * k, cy: y0 - (y0 - y1) * 0.35, t0: now + i * 14, dur: 380 + Math.random() * 220, color: '58,55,49', w: 0.8 + Math.random() * 0.9 })
      }
      const m = 3 + card.multAdd * 4
      for (let i = 0; i < m; i++) {
        const x0 = ox + (Math.random() - 0.3) * L.card.w * 0.6
        const y0 = oy + Math.random() * L.card.h * 0.4
        const x1 = L.multAt.x + (Math.random() - 0.5) * 60 * k
        const y1 = L.multAt.y + (Math.random() - 0.2) * 34 * k
        s.particles.push({ x0, y0, x1, y1, cx: x1 - (x1 - x0) * 0.15 + (Math.random() - 0.5) * 30 * k, cy: y0 - (y0 - y1) * 0.55, t0: now + 40 + i * 18, dur: 420 + Math.random() * 260, color: '231,176,58', w: 0.9 + Math.random() * 1.1 })
      }
      for (let i = 0; i < 14; i++) {
        const a = Math.random() * Math.PI * 2
        const v = (40 + Math.random() * 120) * k
        s.sparks.push({ x: ox + (Math.random() - 0.5) * L.card.w * 0.8, y: L.card.y + L.card.h * (0.3 + Math.random() * 0.5), vx: Math.cos(a) * v, vy: Math.sin(a) * v - 40 * k, t0: now, life: 500 + Math.random() * 500 })
      }
      if (s.particles.length > 400) s.particles.splice(0, s.particles.length - 400)
      if (s.sparks.length > 300) s.sparks.splice(0, s.sparks.length - 300)
    }

    const flash = (text: string, el: HTMLElement | null, dur = 1300) => {
      if (!el) return
      for (const a of el.getAnimations()) a.cancel()
      el.textContent = text
      el.animate(
        [
          { opacity: 0, transform: 'translateY(6px) scale(.9)' },
          { opacity: 1, transform: 'translateY(0) scale(1.05)', offset: 0.15 },
          { opacity: 1, transform: 'translateY(-2px) scale(1)', offset: 0.75 },
          { opacity: 0, transform: 'translateY(-10px) scale(1)' },
        ],
        { duration: dur, easing: 'ease-out' },
      )
    }

    const busy = () => s.queue.length > 4
    const deal = (now: number) => {
      const card = s.queue.shift()!
      const hand = s.hand
      const same = hand.filter((c) => c.toolId === card.toolId).length
      const prev = hand[hand.length - 1]
      let add = 1
      let bonus = ''
      if (same > 0) {
        add += same
        bonus = same === 1 ? 'Pair' : same === 2 ? 'Trips' : same === 3 ? 'Quads' : `${same + 1} of a kind`
      }
      if (prev && Math.abs(tool(prev.toolId).slot - tool(card.toolId).slot) === 1) {
        add += 2
        bonus = bonus ? bonus + '+Run' : 'Run'
      }
      const c: Card = { ...card, multAdd: add, bonus, hand: s.handNo }
      hand.push(c)
      s.chips += c.chips
      s.mult += add
      s.bumps.push({ at: now + (busy() ? 260 : 420), chips: s.chips, mult: s.mult })
      const prevCard = s.current
      s.current = c
      setCurrent(c)
      if (prevCard) setTray((t) => (t.length >= TRAY_MAX ? [...t.slice(t.length - TRAY_MAX + 1), prevCard] : [...t, prevCard]))
      if (hand.length === 1) setMarkId(c.id)
      setPlayed(hand.length)
      emit(c, now)
      if (bonus) flash(`${bonus} +${add}`, bonusEl.current, 1100)
      if (hand.length >= HAND_SIZE) {
        s.phase = 'settle'
        s.phaseAt = now
      }
    }

    const scoreHand = (now: number) => {
      const total = s.chips * s.mult
      s.score += total
      s.target.score = s.score
      const best = engine.recordBest('chips-hand', total)
      if (total > JACKPOT) engine.award('chips-jackpot')
      flash(`+${total.toLocaleString('en-US')}${best ? ' ★' : ''}`, popEl.current, 1700)
      for (const el of [chipsBox.current, multBox.current]) {
        if (!el) continue
        for (const a of el.getAnimations()) a.cancel()
        el.animate(
          [{ boxShadow: 'inset 0 0 0 2px rgba(231,176,58,0)' }, { boxShadow: 'inset 0 0 0 2px rgba(231,176,58,.9)', background: '#fbf0d2' }, { boxShadow: 'inset 0 0 0 2px rgba(231,176,58,0)' }],
          { duration: 900, easing: 'ease-out' },
        )
      }
      // streaks from chips + mult boxes into the score
      const L = Lref.current
      for (const from of [L.chipsAt, L.multAt]) {
        for (let i = 0; i < 10; i++) {
          const x0 = from.x + (Math.random() - 0.5) * 60 * L.k
          const y0 = from.y + (Math.random() - 0.5) * 30 * L.k
          const x1 = L.scoreAt.x + (Math.random() - 0.5) * 70 * L.k
          const y1 = L.scoreAt.y + (Math.random() - 0.5) * 16 * L.k
          s.particles.push({ x0, y0, x1, y1, cx: (x0 + x1) / 2, cy: Math.min(y0, y1) - 20 * L.k, t0: now + i * 22, dur: 380 + Math.random() * 200, color: from === L.multAt ? '231,176,58' : '58,55,49', w: 1 + Math.random() })
        }
      }
    }

    const newHand = () => {
      s.hand = []
      s.handNo++
      s.chips = 0
      s.mult = 1
      s.target.chips = 0
      s.target.mult = 1
      setHandNo(s.handNo)
      setPlayed(0)
    }

    const setText = (el: HTMLElement | null, key: 'chips' | 'mult' | 'score' | 'queue', v: number) => {
      if (!el || s.shown[key] === v) return
      s.shown[key] = v
      el.textContent = String(v)
    }

    const draw = (now: number) => {
      const cv = canvasRef.current
      const L = Lref.current
      if (!cv) return
      const dpr = window.devicePixelRatio || 1
      const w = Math.round(L.W * dpr)
      const h = Math.round(L.H * dpr)
      if (cv.width !== w || cv.height !== h) {
        cv.width = w
        cv.height = h
      }
      const ctx = cv.getContext('2d')!
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0)
      ctx.clearRect(0, 0, L.W, L.H)
      ctx.lineCap = 'round'
      s.particles = s.particles.filter((p) => now < p.t0 + p.dur)
      for (const p of s.particles) {
        const t = (now - p.t0) / p.dur
        if (t < 0) continue
        const head = Math.min(1, t)
        const tailT = clamp(t - 0.1, 0, 1)
        const pt = (u: number) => {
          const e = u * (2 - u) * 0.6 + u * 0.4
          const a = (1 - e) * (1 - e)
          const b = 2 * (1 - e) * e
          const c = e * e
          return [a * p.x0 + b * p.cx + c * p.x1, a * p.y0 + b * p.cy + c * p.y1]
        }
        const [hx, hy] = pt(head)
        const [tx, ty] = pt(tailT)
        const alpha = t > 1 ? 0 : Math.min(1, t * 5) * (1 - t * t * 0.7)
        ctx.strokeStyle = `rgba(${p.color},${0.75 * alpha})`
        ctx.lineWidth = p.w
        ctx.beginPath()
        ctx.moveTo(tx, ty)
        ctx.lineTo(hx, hy)
        ctx.stroke()
      }
      s.sparks = s.sparks.filter((p) => now < p.t0 + p.life)
      for (const p of s.sparks) {
        const t = (now - p.t0) / 1000
        const x = p.x + p.vx * t
        const y = p.y + p.vy * t + 120 * L.k * t * t
        const a = 1 - (now - p.t0) / p.life
        ctx.fillStyle = `rgba(214,160,40,${0.85 * a})`
        ctx.beginPath()
        ctx.arc(x, y, 1.4 * L.k, 0, Math.PI * 2)
        ctx.fill()
      }
    }

    const step = (wall: number) => {
      raf = requestAnimationFrame(step)
      const dt = Math.min(0.1, (wall - last) / 1000)
      last = wall
      if (engine.paused) return
      s.clock += dt * 1000
      const now = s.clock

      // deal
      if (s.phase === 'play' && s.queue.length) {
        const interval = Math.max(45, 230 - s.queue.length * 22) / Math.max(1, engine.speed * 0.6)
        if (now - s.lastDeal >= interval) {
          s.lastDeal = now
          deal(now)
        }
      } else if (s.phase === 'settle' && now - s.phaseAt > (busy() ? 320 : 700)) {
        s.phase = 'score'
        s.phaseAt = now
        scoreHand(now)
      } else if (s.phase === 'score' && now - s.phaseAt > (busy() ? 320 : 1250)) {
        s.phase = 'play'
        newHand()
      }
      // particles land -> numbers bump
      while (s.bumps.length && s.bumps[0].at <= now) {
        const b = s.bumps.shift()!
        s.target.chips = b.chips
        s.target.mult = b.mult
      }
      // tweens
      const ease = (cur: number, to: number, rate: number) => {
        const v = cur + (to - cur) * (1 - Math.exp(-dt * rate))
        return Math.abs(to - v) < 0.5 ? to : v
      }
      s.disp.chips = ease(s.disp.chips, s.target.chips, 14)
      s.disp.mult = ease(s.disp.mult, s.target.mult, 14)
      s.disp.score = ease(s.disp.score, s.target.score, 4.5)
      setText(chipsEl.current, 'chips', Math.round(s.disp.chips))
      setText(multEl.current, 'mult', Math.round(s.disp.mult))
      setText(scoreEl.current, 'score', Math.round(s.disp.score))
      if (s.shown.queue !== s.queue.length) {
        setText(countEl.current, 'queue', s.queue.length)
        if (fillEl.current) fillEl.current.style.width = `${8 + (s.queue.length / QUEUE_MAX) * 92}%`
      }
      draw(now)
    }
    raf = requestAnimationFrame(step)
    return () => cancelAnimationFrame(raf)
  }, [])

  const { k } = L
  const dealFrom = { x: L.pile.x + L.pile.w / 2 - (L.card.x + L.card.w / 2), y: L.pile.y + L.pile.h - L.pile.w * 0.7 - (L.card.y + L.card.h / 2) }
  return (
    <div ref={rootRef} className="ch-root" style={{ ['--k' as string]: k }}>
      {size.width > 0 && (
        <>
          <ChipsRing L={L} activeToolId={current?.toolId} />
          <Rail L={L} played={played} />
          <div className="ch-handle" style={{ left: L.ring.edge - 16 * k, top: L.ring.focusY - 20 * k }}>
            <span className="ch-handle-tri" />
            <span className="ch-handle-box">
              <i />
              <span className="ch-lines" />
            </span>
            <span className="ch-handle-knob" />
          </div>
          <Board L={L} handNo={handNo} played={played} refs={boardRefs} />
          <div className="ch-frame" style={{ left: L.frame.x, top: L.frame.y, width: L.frame.w, height: L.frame.h }}>
            <span className="ch-frame-tick ch-ft-l" />
            <span className="ch-frame-tick ch-ft-r" />
            <span className="ch-frame-tick ch-ft-b" />
            {!current && <div className="ch-frame-empty">Waiting for the first call…</div>}
          </div>
          {current && (
            <CardFace
              key={current.id}
              card={current}
              fs={L.card.w / 12.5}
              className="ch-card-big"
              style={{ left: L.card.x, top: L.card.y, width: L.card.w, height: L.card.h, ['--dx' as string]: `${dealFrom.x}px`, ['--dy' as string]: `${dealFrom.y}px` }}
            />
          )}
          <DrawPanel L={L} countRef={countEl} fillRef={fillEl} />
          <Tray L={L} cards={tray} markId={markId} />
          <canvas ref={canvasRef} className="ch-canvas" style={{ width: L.W, height: L.H }} />
        </>
      )}
    </div>
  )
}

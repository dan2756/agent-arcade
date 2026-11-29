// Rhythm — every tool call becomes a note on a perspective highway. Notes travel down
// towards the amber hit line above the slot dial; in Auto they are hit for you, in Play
// you hit them yourself with D F J K (or Space).
import { memo, useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { engine, useOnCall, type ToolCall } from '../engine/engine'
import { tool } from '../engine/tools'
import { SlotRing } from '../ui/SlotRing'
import { Sponsor } from '../ui/Sponsor'
import { sound } from '../ui/sound'
import { useSize } from '../ui/useSize'
import './rhythm.css'

const LANES = 40
const TRAVEL = 2200 // ms from spawn to the hit line
const MAX_NOTES = 90
const HIST = 56
const KEYS = ['D', 'F', 'J', 'K']
const WIN = { PERFECT: 45, GREAT: 95, GOOD: 160 }
const FONT = "'JetBrains Mono', ui-monospace, Consolas, monospace"

type Mode = 'auto' | 'play'
type Judge = 'PERFECT' | 'GREAT' | 'GOOD' | 'MISS'

interface Note {
  id: number
  toolId: string
  arg: string
  lane: number
  zone: number
  spawn: number
  hitAt: number
  x2: boolean
}

interface Streak {
  x: number
  y: number
  vx: number
  vy: number
  t0: number
  life: number
}

interface Pop {
  text: string
  x: number
  y: number
  t0: number
  color: string
}

const clamp = (v: number, a: number, b: number) => Math.max(a, Math.min(b, v))
const POINTS: Record<Judge, number> = { PERFECT: 300, GREAT: 200, GOOD: 100, MISS: 0 }

function laneFor(mode: Mode, toolId: string, id: number) {
  const slot = tool(toolId).slot
  // spread across the whole highway by slot; READ/GREP (slots 2–3) cluster on the left like the video
  if (mode === 'auto') return { lane: clamp(Math.round(((slot - 1) * (LANES - 1)) / 28) + (id % 3) - 1, 0, LANES - 1), zone: 0 }
  const zone = slot % 4
  return { lane: zone * 10 + 3 + (id % 4), zone }
}

function computeGeom(W: number, H: number) {
  const top = 56
  const h = Math.max(240, H - top - 6)
  const k = clamp(Math.min(W / 1100, h / 700), 0.6, 1.5)
  const cx = W / 2
  const barH = 34 * k
  const barY = H - 6 - barH
  const laneTop = top + 0.14 * h
  const hitY = top + 0.6 * h
  const topHalf = 0.082 * W
  const botHalf = Math.min(0.235 * W, 0.6 * h)
  const ringR = Math.max(0.64 * W, botHalf * 2.6)
  const outerR = ringR + 26
  const dialCy = hitY + 6 + outerR
  const band = clamp(0.13 * h, 70, 130)
  const panelW = clamp(0.21 * W, 170, 360)
  const panelH = clamp(0.185 * h, 92, 190)
  const sideW = clamp(0.088 * W, 76, 150)
  const sideH = clamp(0.08 * h, 46, 80)
  return { W, H, top, h, k, cx, barH, barY, laneTop, hitY, topHalf, botHalf, ringR, outerR, dialCy, band, panelW, panelH, sideW, sideH }
}
type Geom = ReturnType<typeof computeGeom>

function laneBottomY(G: Geom, x: number) {
  return G.dialCy - Math.sqrt(Math.max(0, G.outerR * G.outerR - (x - G.cx) ** 2)) - 6
}

/** Screen point on lane-coordinate u (0..1 across the highway) at depth q (0 = far, 1 = hit line). */
function lanePoint(G: Geom, u: number, q: number) {
  const xt = G.cx + (u - 0.5) * 2 * G.topHalf
  const xb = G.cx + (u - 0.5) * 2 * G.botHalf
  const yb = laneBottomY(G, xb)
  return { x: xt + (xb - xt) * q, y: G.laneTop + (yb - G.laneTop) * q, dx: xb - xt, dy: yb - G.laneTop }
}

/** Time progress (0..1) → screen depth with perspective (far notes crawl, near notes rush). */
function persp(p: number) {
  const z = 3 - 2 * Math.min(p, 1.2)
  return (1 / z - 1 / 3) * 1.5
}

const Dial = memo(function Dial({ G, toolId }: { G: Geom; toolId?: string; n: number }) {
  return <SlotRing width={G.W} height={G.H} cx={G.cx} cy={G.dialCy} r={G.ringR} band={G.band} focusDeg={-90} activeToolId={toolId} fontScale={Math.max(0.72, Math.min(1.25, G.W / 860))} className="rh-dial" />
})

export default function Rhythm() {
  const [rootRef, size] = useSize<HTMLDivElement>()
  const G = useMemo(() => computeGeom(Math.max(360, size.width), Math.max(300, size.height)), [size.width, size.height])
  const Gref = useRef(G)
  Gref.current = G

  const [mode, setMode] = useState<Mode>('auto')
  const modeRef = useRef<Mode>('auto')
  const [active, setActive] = useState<{ toolId?: string; n: number }>(() => ({ toolId: engine.recentCalls(1)[0]?.toolId ?? 'GREP', n: 0 }))

  const canvasRef = useRef<HTMLCanvasElement>(null)
  const scoreEl = useRef<HTMLSpanElement>(null)
  const metaEl = useRef<HTMLSpanElement>(null)
  const comboEl = useRef<HTMLSpanElement>(null)
  const queueEl = useRef<HTMLSpanElement>(null)
  const barToolEl = useRef<HTMLElement>(null)
  const barArgEl = useRef<HTMLSpanElement>(null)

  const g = useRef({
    clock: 0,
    notes: [] as Note[],
    streaks: [] as Streak[],
    pops: [] as Pop[],
    flash: { x: 0, y: 0, t0: -1e9 },
    label: { text: '', x: 0, y: 0, t0: -1e9 },
    zoneAt: [-1e9, -1e9, -1e9, -1e9],
    score: 0,
    scoreDisp: 0,
    combo: 0,
    maxCombo: 0,
    lastTool: '',
    spawns: [] as number[],
    hist: [] as number[],
    histAt: 0,
    shown: { score: -1, combo: -1, queue: -1, meta: '' },
    lastActive: 0,
    pendingActive: null as { toolId: string } | null,
    lastBest: 0,
    playerHit: false,
    stripLane: 2,
    stripDisp: 2,
  })

  // seed the skyline from the engine's 15 s buckets so it isn't flat on mount
  useEffect(() => {
    const rb = engine.rateBuckets
    g.current.hist = Array.from({ length: HIST }, (_, i) => {
      const v = (rb[Math.floor((i * rb.length) / HIST)] ?? 0) / 15
      return (v > 0.5 ? v : 3 + Math.random() * 3) * (0.4 + Math.random() * 1.2)
    })
  }, [])

  useOnCall(
    useCallback((c: ToolCall) => {
      if (engine.paused) return
      const s = g.current
      s.hist[HIST - 1] = (s.hist[HIST - 1] ?? 0) + 1
      s.spawns.push(s.clock)
      if (s.spawns.length > 300) s.spawns.shift()
      if (s.notes.length >= MAX_NOTES) return
      const { lane, zone } = laneFor(modeRef.current, c.toolId, c.id)
      s.notes.push({ id: c.id, toolId: c.toolId, arg: c.arg, lane, zone, spawn: s.clock, hitAt: s.clock + TRAVEL, x2: c.toolId === s.lastTool })
      s.stripLane = lane
      s.lastTool = c.toolId
    }, []),
  )

  const judge = useCallback((note: Note, j: Judge, byPlayer: boolean) => {
    const s = g.current
    const G = Gref.current
    s.notes = s.notes.filter((n) => n !== note)
    const u = (note.lane + 0.5) / LANES
    const p = lanePoint(G, u, 1)
    if (j === 'MISS') {
      s.combo = 0
    } else {
      s.combo++
      s.maxCombo = Math.max(s.maxCombo, s.combo)
      s.score += Math.round(POINTS[j] * (note.x2 ? 2 : 1) * (1 + Math.min(s.combo, 100) / 25))
      if (s.combo >= 50) engine.award('rhythm-combo-50')
      if (byPlayer) {
        if (!s.playerHit) {
          s.playerHit = true
          engine.award('rhythm-player')
        }
        sound.blip(tool(note.toolId).slot, 0.05)
      }
      s.flash = { x: p.x, y: p.y, t0: s.clock }
      const n = j === 'PERFECT' ? 16 : j === 'GREAT' ? 12 : 8
      for (let i = 0; i < n; i++) {
        const a = -Math.PI / 2 - 0.35 + (Math.random() - 0.5) * 1.3
        const v = (90 + Math.random() * 220) * G.k
        s.streaks.push({ x: p.x + (Math.random() - 0.5) * 16 * G.k, y: p.y - Math.random() * 10 * G.k, vx: Math.cos(a) * v, vy: Math.sin(a) * v, t0: s.clock, life: 380 + Math.random() * 320 })
      }
      if (s.streaks.length > 260) s.streaks.splice(0, s.streaks.length - 260)
    }
    const color = j === 'PERFECT' ? '#b8861a' : j === 'MISS' ? '#b9b3a6' : '#26241f'
    s.pops.push({ text: j, x: p.x, y: p.y - 44 * G.k, t0: s.clock, color })
    if (s.pops.length > 4) s.pops.shift()
    s.label = { text: tool(note.toolId).id, x: p.x, y: p.y + 14 * G.k, t0: s.clock }
    s.pendingActive = { toolId: note.toolId }
    if (barToolEl.current) barToolEl.current.textContent = tool(note.toolId).id
    if (barArgEl.current) barArgEl.current.textContent = note.arg
  }, [])

  useEffect(() => {
    if (barToolEl.current && !barToolEl.current.textContent) barToolEl.current.textContent = active.toolId ?? ''
  }, [active.toolId, size.width])

  // keyboard play
  useEffect(() => {
    const onKey = (ev: KeyboardEvent) => {
      if (modeRef.current !== 'play' || ev.metaKey || ev.ctrlKey || ev.altKey) return
      const target = ev.target as HTMLElement | null
      if (target?.closest?.('input, textarea, [contenteditable]')) return
      const key = ev.key.toUpperCase()
      const zone = KEYS.indexOf(key)
      const space = ev.key === ' '
      if (zone < 0 && !space) return
      ev.preventDefault()
      if (ev.type === 'keyup' || ev.repeat || engine.paused) return
      const s = g.current
      if (zone >= 0) s.zoneAt[zone] = s.clock
      let best: Note | undefined
      let bestDt = Infinity
      for (const n of s.notes) {
        if (zone >= 0 && n.zone !== zone) continue
        const dt = Math.abs(s.clock - n.hitAt)
        if (dt < bestDt) {
          bestDt = dt
          best = n
        }
      }
      if (space && best) s.zoneAt[best.zone] = s.clock
      if (!best || bestDt > WIN.GOOD) return
      judge(best, bestDt <= WIN.PERFECT ? 'PERFECT' : bestDt <= WIN.GREAT ? 'GREAT' : 'GOOD', true)
    }
    window.addEventListener('keydown', onKey)
    window.addEventListener('keyup', onKey)
    return () => {
      window.removeEventListener('keydown', onKey)
      window.removeEventListener('keyup', onKey)
    }
  }, [judge])

  const switchMode = (m: Mode) => {
    if (m === modeRef.current) return
    const s = g.current
    // each mode keeps its own run: bank the old one, then start fresh
    engine.recordBest(modeRef.current === 'play' ? 'rhythm-play' : 'rhythm-score', s.score)
    s.score = 0
    s.scoreDisp = 0
    s.combo = 0
    s.maxCombo = 0
    s.pops = []
    modeRef.current = m
    setMode(m)
    for (const n of s.notes) Object.assign(n, laneFor(m, n.toolId, n.id))
  }

  // main loop
  useEffect(() => {
    const s = g.current
    let raf = 0
    let last = performance.now()

    const draw = () => {
      const cv = canvasRef.current
      if (!cv) return
      const G = Gref.current
      const { k, cx } = G
      const dpr = window.devicePixelRatio || 1
      const w = Math.round(G.W * dpr)
      const h = Math.round(G.H * dpr)
      if (cv.width !== w || cv.height !== h) {
        cv.width = w
        cv.height = h
      }
      const ctx = cv.getContext('2d')!
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0)
      ctx.clearRect(0, 0, G.W, G.H)
      const now = s.clock
      const play = modeRef.current === 'play'

      // skyline of recent call volume
      const sx0 = 0.012 * G.W + G.panelW + 6 * k
      const sx1 = G.W - 0.012 * G.W - G.panelW - 6 * k
      const base = G.laneTop - 3 * k
      const skyH = Math.min(0.075 * G.h, base - G.top - 30 * k)
      const bw = (sx1 - sx0) / HIST
      let maxV = 4
      for (const v of s.hist) maxV = Math.max(maxV, v)
      ctx.fillStyle = '#dcd8cf'
      for (let i = 0; i < HIST; i++) {
        const v = s.hist[i] ?? 0
        const bh = 2 * k + (v / maxV) * skyH
        ctx.fillRect(sx0 + i * bw + bw * 0.19, base - bh, bw * 0.62, bh)
      }
      ctx.fillStyle = '#c9c4b9'
      ctx.fillRect(sx0, base, sx1 - sx0, 1)

      // vanishing marker
      ctx.fillStyle = '#9a9384'
      for (let x = cx - G.topHalf; x <= cx + G.topHalf; x += 4 * k) ctx.fillRect(x, G.laneTop - 1, 1.4, 1.4)
      ctx.save()
      ctx.translate(cx, G.laneTop)
      ctx.rotate(Math.PI / 4)
      ctx.fillStyle = '#3a3731'
      ctx.fillRect(-3 * k, -3 * k, 6 * k, 6 * k)
      ctx.restore()
      const mult = 1 + Math.floor(s.combo / 10)
      ctx.font = `700 ${11 * k}px ${FONT}`
      ctx.fillStyle = '#b8861a'
      ctx.textBaseline = 'middle'
      ctx.fillText(`×${mult}`, cx + G.topHalf + 10 * k, G.laneTop)

      // highway body
      const bl = lanePoint(G, 0, 1)
      const br = lanePoint(G, 1, 1)
      ctx.beginPath()
      ctx.moveTo(cx - G.topHalf, G.laneTop)
      ctx.lineTo(cx + G.topHalf, G.laneTop)
      ctx.lineTo(br.x, br.y)
      ctx.arc(cx, G.dialCy, G.outerR + 6, Math.atan2(br.y - G.dialCy, br.x - cx), Math.atan2(bl.y - G.dialCy, bl.x - cx), true)
      ctx.closePath()
      const grad = ctx.createLinearGradient(0, G.laneTop, 0, G.hitY)
      grad.addColorStop(0, 'rgba(236,233,226,0.55)')
      grad.addColorStop(1, 'rgba(226,222,212,0.85)')
      ctx.fillStyle = grad
      ctx.fill()

      // highlighted travel strip (auto) or flashing zones (play)
      const strip = (u0: number, u1: number, q0: number, color: string) => {
        const a = lanePoint(G, u0, q0)
        const b = lanePoint(G, u1, q0)
        const c = lanePoint(G, u1, 1)
        const d = lanePoint(G, u0, 1)
        ctx.beginPath()
        ctx.moveTo(a.x, a.y)
        ctx.lineTo(b.x, b.y)
        ctx.lineTo(c.x, c.y)
        ctx.lineTo(d.x, d.y)
        ctx.closePath()
        ctx.fillStyle = color
        ctx.fill()
      }
      if (!play) {
        s.stripDisp += (s.stripLane - s.stripDisp) * 0.12
        const l0 = clamp(s.stripDisp - 1.5, 0, LANES - 4)
        strip(l0 / LANES, (l0 + 4) / LANES, 0, 'rgba(240,212,140,0.28)')
      }
      else {
        for (let z = 0; z < 4; z++) {
          const age = now - s.zoneAt[z]
          if (age < 220) strip((z * 10) / LANES, (z * 10 + 10) / LANES, 0.55, `rgba(231,176,58,${0.35 * (1 - age / 220)})`)
        }
      }

      // lane rails
      for (let i = 0; i <= LANES; i++) {
        const u = i / LANES
        const t = lanePoint(G, u, 0)
        const b = lanePoint(G, u, 1)
        const zoneEdge = play && i % 10 === 0 && i > 0 && i < LANES
        ctx.strokeStyle = zoneEdge ? 'rgba(90,84,72,0.9)' : 'rgba(150,143,128,0.75)'
        ctx.lineWidth = zoneEdge ? 1.4 : 0.9
        ctx.beginPath()
        ctx.moveTo(t.x, t.y)
        ctx.lineTo(b.x, b.y)
        ctx.stroke()
        if (i < LANES) {
          ctx.strokeStyle = 'rgba(255,255,255,0.95)'
          ctx.lineWidth = 1.3
          const t2 = lanePoint(G, u + 0.32 / LANES, 0)
          const b2 = lanePoint(G, u + 0.32 / LANES, 1)
          ctx.beginPath()
          ctx.moveTo(t2.x, t2.y)
          ctx.lineTo(b2.x, b2.y)
          ctx.stroke()
        }
      }
      // faint depth guide
      ctx.strokeStyle = 'rgba(231,176,58,0.22)'
      ctx.lineWidth = 1
      ctx.beginPath()
      for (let i = 0; i <= 20; i++) {
        const p = lanePoint(G, i / 20, persp(0.8))
        if (i === 0) ctx.moveTo(p.x, p.y)
        else ctx.lineTo(p.x, p.y)
      }
      ctx.stroke()

      // hit line
      const aL = Math.atan2(bl.y - G.dialCy, bl.x - cx)
      const aR = Math.atan2(br.y - G.dialCy, br.x - cx)
      ctx.lineCap = 'round'
      ctx.strokeStyle = 'rgba(231,176,58,0.2)'
      ctx.lineWidth = 12 * k
      ctx.beginPath()
      ctx.arc(cx, G.dialCy, G.outerR + 4, aL, aR)
      ctx.stroke()
      ctx.save()
      ctx.shadowColor = 'rgba(231,176,58,0.8)'
      ctx.shadowBlur = 8 * k
      ctx.strokeStyle = '#d9a12c'
      ctx.lineWidth = 3.2 * k
      ctx.beginPath()
      ctx.arc(cx, G.dialCy, G.outerR + 6, aL, aR)
      ctx.stroke()
      ctx.restore()
      // lane caps
      ctx.fillStyle = '#f7f5f0'
      ctx.strokeStyle = '#b9b3a6'
      ctx.lineWidth = 0.8
      for (let i = 0; i <= LANES; i += 1) {
        const p = lanePoint(G, i / LANES, 0.985)
        ctx.beginPath()
        ctx.arc(p.x, p.y - 4 * k, 1.8 * k, 0, Math.PI * 2)
        ctx.fill()
        ctx.stroke()
      }

      // key caps (play)
      if (play) {
        ctx.font = `800 ${11 * k}px ${FONT}`
        ctx.textAlign = 'center'
        for (let z = 0; z < 4; z++) {
          const p = lanePoint(G, (z * 10 + 5) / LANES, 1)
          const lit = now - s.zoneAt[z] < 140
          const bw2 = 20 * k
          const y = p.y + 10 * k
          ctx.fillStyle = lit ? '#e7b03a' : '#fdfcfa'
          ctx.strokeStyle = lit ? '#b8861a' : '#bdb7aa'
          ctx.lineWidth = 1
          ctx.beginPath()
          ctx.roundRect(p.x - bw2 / 2, y, bw2, bw2, 4 * k)
          ctx.fill()
          ctx.stroke()
          ctx.fillStyle = lit ? '#fff' : '#26241f'
          ctx.fillText(KEYS[z], p.x, y + bw2 / 2 + 0.5)
        }
        ctx.textAlign = 'start'
      }

      // notes
      for (const n of s.notes) {
        const p = (now - n.spawn) / TRAVEL
        if (p < 0) continue
        const q = persp(p)
        const u = (n.lane + 0.5) / LANES
        const pt = lanePoint(G, u, q)
        const sz = (3.5 + 7 * Math.min(q, 1.2)) * k
        const len = Math.hypot(pt.dx, pt.dy)
        const dx = (pt.dx / len) * sz * 0.5
        const dy = (pt.dy / len) * sz * 0.5
        const hx = sz * 0.5
        const late = play && now > n.hitAt ? clamp(1 - (now - n.hitAt) / WIN.GOOD, 0.2, 1) : 1
        ctx.globalAlpha = Math.min(1, p * 6) * late
        ctx.beginPath()
        ctx.moveTo(pt.x - hx - dx, pt.y - dy)
        ctx.lineTo(pt.x + hx - dx, pt.y - dy)
        ctx.lineTo(pt.x + hx + dx, pt.y + dy)
        ctx.lineTo(pt.x - hx + dx, pt.y + dy)
        ctx.closePath()
        ctx.fillStyle = 'rgba(253,252,250,0.95)'
        ctx.fill()
        ctx.strokeStyle = '#26241f'
        ctx.lineWidth = 0.9 + q * 0.7
        ctx.stroke()
        if (n.x2) {
          ctx.font = `700 ${(8 + 3 * q) * k}px ${FONT}`
          ctx.fillStyle = '#b8861a'
          ctx.fillText('×2', pt.x + hx + 3 * k, pt.y - sz * 0.3)
        }
      }
      ctx.globalAlpha = 1

      // hit flash
      const fa = (now - s.flash.t0) / 260
      if (fa < 1) {
        const r = (10 + 26 * fa) * k
        const rg = ctx.createRadialGradient(s.flash.x, s.flash.y, 0, s.flash.x, s.flash.y, r)
        rg.addColorStop(0, `rgba(231,176,58,${0.55 * (1 - fa)})`)
        rg.addColorStop(1, 'rgba(231,176,58,0)')
        ctx.fillStyle = rg
        ctx.beginPath()
        ctx.arc(s.flash.x, s.flash.y, r, 0, Math.PI * 2)
        ctx.fill()
      }

      // burst streaks
      s.streaks = s.streaks.filter((st) => now - st.t0 < st.life)
      for (const st of s.streaks) {
        const t = (now - st.t0) / 1000
        const a = 1 - (now - st.t0) / st.life
        const x = st.x + st.vx * t
        const y = st.y + st.vy * t
        ctx.strokeStyle = `rgba(38,36,31,${0.7 * a})`
        ctx.lineWidth = 1.1
        ctx.beginPath()
        ctx.moveTo(x, y)
        ctx.lineTo(x - st.vx * 0.05, y - st.vy * 0.05)
        ctx.stroke()
      }

      // judgement pops (latest on top, older fade quickly)
      s.pops = s.pops.filter((pp) => now - pp.t0 < 900)
      s.pops.slice(-1).forEach((pp) => {
        const a = (now - pp.t0) / 1000
        const scale = a < 0.08 ? 1.3 - (a / 0.08) * 0.3 : 1
        const alpha = a < 0.55 ? 1 : 1 - (a - 0.55) / 0.35
        ctx.save()
        ctx.globalAlpha = Math.max(0, alpha)
        ctx.translate(pp.x, pp.y - a * 14 * k)
        ctx.scale(scale, scale)
        ctx.font = `800 ${19 * k}px ${FONT}`
        ctx.textAlign = 'center'
        ctx.fillStyle = pp.color
        ctx.fillText(pp.text, 0, 0)
        ctx.restore()
        ctx.textAlign = 'start'
      })

      // tool label under the hit point
      const la = (now - s.label.t0) / 1600
      if (la < 1 && s.label.text && !play) {
        ctx.globalAlpha = 1 - la * la
        ctx.font = `700 ${11 * k}px ${FONT}`
        ctx.fillStyle = '#26241f'
        ctx.textAlign = 'left'
        // keep clear of the centre marker box on the dial
        const half = 28 * k
        const lx = s.label.x + 4 * k
        const tw = ctx.measureText(s.label.text).width
        if (lx < cx + half + 2 * k && lx + tw > cx - half - 2 * k) {
          if (s.label.x >= cx) ctx.fillText(s.label.text, cx + half + 4 * k, s.label.y)
          else {
            ctx.textAlign = 'right'
            ctx.fillText(s.label.text, cx - half - 4 * k, s.label.y)
            ctx.textAlign = 'left'
          }
        } else ctx.fillText(s.label.text, lx, s.label.y)
        ctx.globalAlpha = 1
      }
    }

    const setText = (el: HTMLElement | null, key: 'score' | 'combo' | 'queue', v: number) => {
      if (!el || s.shown[key] === v) return
      s.shown[key] = v
      el.textContent = String(v)
    }

    const step = (wall: number) => {
      raf = requestAnimationFrame(step)
      const dt = Math.min(100, wall - last)
      last = wall
      if (engine.paused) return
      s.clock += dt
      const now = s.clock

      // roll the skyline buckets (1 s each)
      while (Math.floor(now / 1000) > s.histAt) {
        s.histAt++
        s.hist.push(0)
        if (s.hist.length > HIST) s.hist.shift()
      }

      // judge notes reaching the line
      const play = modeRef.current === 'play'
      for (const n of [...s.notes]) {
        if (!play && now >= n.hitAt) {
          const r = Math.random()
          judge(n, r < 0.04 ? 'MISS' : r < 0.47 ? 'PERFECT' : r < 0.86 ? 'GREAT' : 'GOOD', false)
        } else if (play && now > n.hitAt + WIN.GOOD) {
          judge(n, 'MISS', false)
        }
      }

      // throttle dial / record updates
      if (s.pendingActive && now - s.lastActive > 120) {
        const a = s.pendingActive
        s.pendingActive = null
        s.lastActive = now
        setActive((prev) => ({ toolId: a.toolId, n: prev.n + 1 }))
      }
      if (now - s.lastBest > 2000) {
        s.lastBest = now
        engine.recordBest(play ? 'rhythm-play' : 'rhythm-score', s.score)
      }

      s.scoreDisp += (s.score - s.scoreDisp) * (1 - Math.exp(-dt / 90))
      if (Math.abs(s.score - s.scoreDisp) < 1) s.scoreDisp = s.score
      setText(scoreEl.current, 'score', Math.round(s.scoreDisp))
      setText(comboEl.current, 'combo', s.combo)
      setText(queueEl.current, 'queue', s.notes.length)
      while (s.spawns.length && now - s.spawns[0] > 15000) s.spawns.shift()
      const meta = `Max combo ${s.maxCombo} · ${s.spawns.length * 4} BPM`
      if (meta !== s.shown.meta && metaEl.current) {
        s.shown.meta = meta
        metaEl.current.textContent = meta
      }
      draw()
    }
    raf = requestAnimationFrame(step)
    return () => {
      cancelAnimationFrame(raf)
      engine.recordBest(modeRef.current === 'play' ? 'rhythm-play' : 'rhythm-score', s.score)
    }
  }, [judge])

  const { k, cx } = G
  const laneL = cx - G.botHalf
  const laneR = cx + G.botHalf
  const sideBottom = laneBottomY(G, laneL) + 14 * k
  const ready = size.width > 0
  return (
    <div ref={rootRef} className="rh-root" style={{ ['--k' as string]: k }}>
      {ready && (
        <>
          <Dial G={G} toolId={active.toolId} n={active.n} />
          <canvas ref={canvasRef} className="rh-canvas" style={{ width: G.W, height: G.H }} />

          <div className="rh-panel rh-score" style={{ left: 0.012 * G.W, top: G.top + 2, width: G.panelW, height: G.panelH, ['--hang' as string]: `${G.top + 2}px` }}>
            <span className="rh-lab">Score</span>
            <div className="rh-well">
              <span ref={scoreEl} className="rh-score-num" style={{ fontSize: Math.min(G.panelH * 0.3, G.panelW * 0.155) }}>
                0
              </span>
              <span ref={metaEl} className="rh-meta">
                Max combo 0 · 0 BPM
              </span>
            </div>
          </div>
          <div className="rh-panel rh-sponsor" style={{ right: 0.012 * G.W, top: G.top + 2, width: G.panelW, height: G.panelH, ['--hang' as string]: `${G.top + 2}px` }}>
            <span className="rh-lab">Sponsored</span>
            <Sponsor variant="poster" start={2} />
          </div>

          <div className="seg rh-mode" style={{ left: 0.012 * G.W, top: G.top + G.panelH + 12 * k }}>
            <button
              aria-pressed={mode === 'auto'}
              onClick={(e) => {
                switchMode('auto')
                e.currentTarget.blur()
              }}
              title="Notes are hit automatically"
            >
              Auto
            </button>
            <button
              aria-pressed={mode === 'play'}
              onClick={(e) => {
                switchMode('play')
                e.currentTarget.blur()
              }}
              title="Hit notes yourself with D F J K or Space"
            >
              Play
            </button>
          </div>
          {mode === 'play' && (
            <div className="rh-hint" style={{ left: 0.012 * G.W, top: G.top + G.panelH + 46 * k }}>
              Hit with <kbd>D</kbd> <kbd>F</kbd> <kbd>J</kbd> <kbd>K</kbd> or <kbd>Space</kbd>
            </div>
          )}

          <div className="rh-panel rh-side rh-combo" style={{ left: laneL - 16 * k - G.sideW, top: sideBottom - G.sideH, width: G.sideW, height: G.sideH }}>
            <div className="rh-well">
              <span ref={comboEl} className="rh-side-num" style={{ fontSize: G.sideH * 0.46 }}>
                0
              </span>
              <span className="rh-side-lab">Combo</span>
            </div>
          </div>
          <div className="rh-panel rh-side rh-queue" style={{ left: laneR + 16 * k, top: sideBottom - G.sideH, width: G.sideW, height: G.sideH }}>
            <div className="rh-well">
              <span ref={queueEl} className="rh-side-num" style={{ fontSize: G.sideH * 0.46 }}>
                0
              </span>
              <span className="rh-side-lab">Queue</span>
            </div>
          </div>

          <div className="rh-marker" style={{ left: cx - 28 * k, top: G.hitY + 2, width: 56 * k, height: 40 * k }}>
            <i />
          </div>

          <div className="rh-bar" style={{ top: G.barY, height: G.barH }}>
            <span className="rh-bar-deco rh-bar-lines" />
            <span className="rh-bar-deco rh-bar-pill">
              <i />
              <span />
              <i />
            </span>
            <div className="rh-bar-main">
              <b ref={barToolEl} />
              <span ref={barArgEl}>…</span>
            </div>
            <span className="rh-bar-deco rh-bar-pill">
              <i />
              <span />
              <i />
            </span>
            <span className="rh-bar-deco rh-bar-lines" />
          </div>
        </>
      )}
    </div>
  )
}

// AI DEV BRAWL — the session's agents fight with their tool calls.
// Every live call = the calling agent attacks another fighter on the ring.
// Game state lives in a mutable ref; projectiles/sparks are drawn on a canvas in one rAF loop,
// and React only re-renders (throttled) when HP/KO/log state actually changes.
import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react'
import { Crown, Shield, Swords, Timer } from 'lucide-react'
import { engine, useOnCall, type ToolCall } from '../engine/engine'
import { tool } from '../engine/tools'
import { Sponsor } from '../ui/Sponsor'
import { ToolIcon } from '../ui/ToolIcon'
import { useSize } from '../ui/useSize'
import { polar } from '../ui/SlotRing'
import { pad2 } from '../ui/format'
import './brawl.css'

const MAX_FIGHTERS = 12
const MAX_HP = 100
const MAX_SHIELD = 24
const RESPAWN_MS = 3800
const ROUND_MS = 90_000
const FLIGHT_MS = 520
const DUMMY = '__bugs'
const LOG_CAP = 14

// ---------- rules ----------
type MoveKind = 'hit' | 'splash' | 'shield' | 'heal'
interface Move {
  kind: MoveKind
  min: number
  max: number
  /** Crit chance 0..1. */
  crit: number
  mult: number
}
const mv = (kind: MoveKind, min: number, max: number, crit = 0.06, mult = 1.6): Move => ({ kind, min, max, crit, mult })

function moveFor(toolId: string): Move {
  switch (toolId) {
    case 'EDIT':
      return mv('hit', 14, 22)
    case 'WRITE':
      return mv('hit', 16, 24)
    case 'NOTEBOOK':
      return mv('hit', 12, 18)
    case 'READ':
    case 'GREP':
    case 'GLOB':
    case 'LS':
      return mv('hit', 3, 7, 0.04)
    case 'TEST':
    case 'LINT':
      return mv('hit', 8, 12, 0.3, 2.4)
    case 'GIT':
    case 'MCP_GITHUB':
      return mv('shield', 6, 10, 0)
    case 'TODOWRITE':
    case 'PLAN':
      return mv('heal', 8, 12, 0)
    case 'AGENT':
    case 'TASK':
      return mv('splash', 6, 9, 0.05)
    case 'WEBSEARCH':
    case 'WEBFETCH':
    case 'CURL':
      return mv('hit', 6, 10)
    case 'FORMAT':
    case 'DIFF':
      return mv('hit', 5, 9)
    default:
      return mv('hit', 8, 13)
  }
}

const LEGEND: { ids: string[]; text: string }[] = [
  { ids: ['EDIT', 'WRITE'], text: 'heavy 14–24' },
  { ids: ['READ', 'GREP'], text: 'jab 3–7' },
  { ids: ['TEST', 'LINT'], text: '30% crit ×2.4' },
  { ids: ['GIT'], text: 'shield +6–10' },
  { ids: ['PLAN', 'TODOWRITE'], text: 'heal +8–12' },
  { ids: ['AGENT'], text: 'splash ×2' },
]

/** Deterministic per-call randomness. */
function rngFor(seed: number) {
  let a = (seed * 2654435761) >>> 0
  return () => {
    a = (a + 0x6d2b79f5) | 0
    let t = Math.imul(a ^ (a >>> 15), 1 | a)
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296
  }
}

// ---------- state ----------
interface Fighter {
  id: string
  dummy: boolean
  hp: number
  shield: number
  kos: number
  roundKos: number
  deaths: number
  dmg: number
  roundDmg: number
  wins: number
  lastTool?: string
  /** Game time of last attack. */
  lastAttack: number
  /** Game time when the fighter respawns; 0 = standing. */
  downUntil: number
  lastHitBy?: string
}
interface Shot {
  from: string
  to: string
  toolId: string
  color: string
  t0: number
  dmg: number
  crit: boolean
  bend: number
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
interface Floater {
  x: number
  y: number
  text: string
  color: string
  t0: number
  big: boolean
}
interface Pulse {
  id: string
  color: string
  t0: number
}
interface LogEntry {
  key: number
  kind: 'hit' | 'ko' | 'buff' | 'round'
  a: string
  b?: string
  toolId: string
  value: string
  crit?: boolean
}
interface Pt {
  x: number
  y: number
}

function newFighter(id: string, dummy = false): Fighter {
  return { id, dummy, hp: MAX_HP, shield: 0, kos: 0, roundKos: 0, deaths: 0, dmg: 0, roundDmg: 0, wins: 0, lastAttack: -1e9, downUntil: 0 }
}

function createState() {
  return {
    gt: 0,
    fighters: new Map<string, Fighter>(),
    rosterIds: [] as string[],
    pos: new Map<string, Pt>(),
    card: { w: 140, h: 66 },
    shots: [] as Shot[],
    sparks: [] as Spark[],
    floaters: [] as Floater[],
    pulses: [] as Pulse[],
    log: [] as LogEntry[],
    logKey: 1,
    round: 1,
    roundStart: 0,
    banner: null as null | { title: string; sub: string; until: number },
    shake: 0,
    dirty: true,
    paused: false,
    totalKos: 0,
  }
}
type State = ReturnType<typeof createState> & { sessionKey?: string }

const sessionKeyNow = () => `${engine.source}:${engine.liveSession ?? ''}:${engine.sessionStartedAt}`

/** A source/session switch starts the brawl over: fighters, KOs, log and round reset (layout is kept). */
function checkSession(st: State) {
  const key = sessionKeyNow()
  if (st.sessionKey === key) return false
  const first = st.sessionKey === undefined
  st.sessionKey = key
  if (first) return false
  Object.assign(st, createState(), { gt: st.gt, roundStart: st.gt, pos: st.pos, rosterIds: st.rosterIds, card: st.card, paused: st.paused, sessionKey: key })
  return true
}

const displayName = (id: string) => (id === DUMMY ? 'bug-swarm' : id)
const badge = (id: string) => {
  if (id === DUMMY) return '🐛'
  if (id === 'main') return 'M'
  const m = /^eng-(\d+)$/.exec(id)
  return m ? 'E' + m[1] : id.slice(0, 2).toUpperCase()
}

function syncFighters(S: State) {
  const agents = engine.agents
  for (const [id, f] of S.fighters) if (!f.dummy && !agents.has(id)) S.fighters.delete(id)
  for (const a of agents.values()) if (!S.fighters.has(a.id)) S.fighters.set(a.id, newFighter(a.id))
}

/** Fighters shown on the ring: up to MAX_FIGHTERS most-recently-active agents (plus a dummy when alone). */
function visibleRoster(S: State): Fighter[] {
  const real = [...S.fighters.values()].filter((f) => !f.dummy)
  let list = real
  if (real.length > MAX_FIGHTERS) {
    const lastAt = (f: Fighter) => (f.id === 'main' ? Infinity : (engine.agents.get(f.id)?.lastAt ?? 0))
    const keep = new Set(
      [...real]
        .sort((a, b) => lastAt(b) - lastAt(a))
        .slice(0, MAX_FIGHTERS)
        .map((f) => f.id),
    )
    list = real.filter((f) => keep.has(f.id))
  }
  if (list.length < 2) {
    let d = S.fighters.get(DUMMY)
    if (!d) S.fighters.set(DUMMY, (d = newFighter(DUMMY, true)))
    list = [...list, d]
  }
  return list
}

export default function Brawl() {
  const [rootRef, size] = useSize<HTMLDivElement>()
  const S = useRef<State>(null as unknown as State)
  if (!S.current) S.current = createState()
  const st = S.current
  checkSession(st)
  const [, setV] = useState(0)
  const canvasRef = useRef<HTMLCanvasElement>(null)
  const floorRef = useRef<HTMLCanvasElement>(null)
  const arenaRef = useRef<HTMLDivElement>(null)
  const timerRef = useRef<HTMLSpanElement>(null)
  const lcdRef = useRef<HTMLSpanElement>(null)
  const arcRef = useRef<SVGCircleElement>(null)
  const cardEls = useRef(new Map<string, HTMLDivElement>())
  const sizeRef = useRef(size)
  sizeRef.current = size

  // ---------- layout ----------
  const W = size.width
  const H = size.height
  // compact stages get a narrower panel so the ring keeps its room
  const panelW = Math.round(W < 760 ? Math.max(184, W * 0.3) : Math.max(236, Math.min(320, W * 0.24)))
  // the arena starts below the mode bar *and* the top-centre toast pill
  const top = 86
  const arena = { x: 8, y: top, w: Math.max(200, W - panelW - 30), h: Math.max(200, H - top - 10) }
  const cx = arena.x + arena.w / 2
  const cy = arena.y + arena.h / 2
  const R = Math.max(80, Math.min(arena.w, arena.h) / 2 - 4)
  const rh = Math.max(40, R * 0.24)

  syncFighters(st)
  const roster = visibleRoster(st)
  const rosterKey = roster.map((f) => f.id).join('|')

  const { cw, ch, positions } = useMemo(() => {
    const ids = rosterKey.split('|')
    const ring = ringLayout(ids.length, arena.x, arena.y, arena.w, arena.h)
    const m = new Map<string, Pt>()
    ids.forEach((id, i) => m.set(id, ring.pts[i]))
    return { cw: ring.cw, ch: ring.ch, positions: m }
  }, [rosterKey, arena.x, arena.y, arena.w, arena.h])
  const compactCard = cw < 110

  useLayoutEffect(() => {
    st.pos = positions
    st.rosterIds = [...positions.keys()]
    st.card = { w: cw, h: ch }
  }, [positions, cw, ch, st])

  // ---------- attacks ----------
  const log = useCallback(
    (e: Omit<LogEntry, 'key'>) => {
      st.log.unshift({ ...e, key: st.logKey++ })
      if (st.log.length > LOG_CAP) st.log.length = LOG_CAP
    },
    [st],
  )

  const onCall = useCallback(
    (c: ToolCall) => {
      if (engine.paused) return
      checkSession(st)
      syncFighters(st)
      const me = st.fighters.get(c.agentId)
      if (!me) return
      me.lastTool = c.toolId
      me.lastAttack = st.gt
      st.dirty = true
      const p = st.pos.get(me.id)
      if (!p || me.downUntil) return
      const rng = rngFor(c.id)
      const m = moveFor(c.toolId)
      const color = tool(c.toolId).color
      const roll = () => Math.round(m.min + rng() * (m.max - m.min))
      if (m.kind === 'shield' || m.kind === 'heal') {
        const v = roll()
        if (m.kind === 'shield') {
          me.shield = Math.min(MAX_SHIELD, me.shield + v)
          me.hp = Math.min(MAX_HP, me.hp + 3)
        } else me.hp = Math.min(MAX_HP, me.hp + v)
        st.pulses.push({ id: me.id, color, t0: st.gt })
        if (st.pulses.length > 20) st.pulses.shift()
        st.floaters.push({ x: p.x, y: p.y - st.card.h / 2 - 4, text: `${m.kind === 'shield' ? '◆' : '+'}${v}`, color, t0: st.gt, big: false })
        log({ kind: 'buff', a: me.id, toolId: c.toolId, value: `${m.kind} +${v}` })
        return
      }
      // pick targets: standing, on the ring, not me; 35% revenge on whoever hit me last
      const cand = st.rosterIds.filter((id) => id !== me.id && !st.fighters.get(id)?.downUntil)
      const n = m.kind === 'splash' ? 2 : 1
      const picks: string[] = []
      if (me.lastHitBy && cand.includes(me.lastHitBy) && rng() < 0.35) picks.push(me.lastHitBy)
      while (picks.length < n && picks.length < cand.length) {
        const id = cand[Math.floor(rng() * cand.length)]
        if (!picks.includes(id)) picks.push(id)
      }
      for (const to of picks) {
        let dmg = roll()
        const crit = rng() < m.crit
        if (crit) dmg = Math.round(dmg * m.mult)
        st.shots.push({ from: me.id, to, toolId: c.toolId, color, t0: st.gt, dmg, crit, bend: (rng() - 0.5) * 0.5 })
      }
      if (st.shots.length > 60) st.shots.splice(0, st.shots.length - 60)
    },
    [st, log],
  )
  useOnCall(onCall)

  // ---------- simulation + canvas ----------
  useEffect(() => {
    const cv = canvasRef.current!
    const ctx = cv.getContext('2d')!
    const fl = floorRef.current!
    const fctx = fl.getContext('2d')!
    let fadeAcc = 0
    let raf = 0
    let last = performance.now()
    let lastRender = 0
    let lastSec = -1

    const flash = (id: string) => {
      const el = cardEls.current.get(id)
      if (!el) return
      el.classList.remove('hit')
      void el.offsetWidth
      el.classList.add('hit')
    }

    /** Leave a faint ink fleck on the floor layer (fades out slowly). */
    const fleck = (x: number, y: number, color: string, ang: number, len: number, alpha = 0.4) => {
      fctx.globalAlpha = alpha
      fctx.strokeStyle = color
      fctx.lineWidth = 1
      fctx.beginPath()
      fctx.moveTo(x, y)
      fctx.lineTo(x + Math.cos(ang) * len, y + Math.sin(ang) * len)
      fctx.stroke()
    }

    const burst = (x: number, y: number, color: string, n: number, speed: number) => {
      for (let i = 0; i < n; i++) {
        const a = Math.random() * Math.PI * 2
        const r = 18 + Math.random() * 46
        fleck(x + Math.cos(a) * r, y + Math.sin(a) * r, Math.random() < 0.4 ? '#6f695d' : color, a, 3 + Math.random() * 8, 0.3)
      }
      for (let i = 0; i < n; i++) {
        const a = Math.random() * Math.PI * 2
        const v = speed * (0.35 + Math.random())
        st.sparks.push({
          x,
          y,
          vx: Math.cos(a) * v,
          vy: Math.sin(a) * v,
          life: 0,
          max: 380 + Math.random() * 420,
          color: Math.random() < 0.35 ? '#4a463e' : color,
          len: 4 + Math.random() * 9,
        })
      }
      if (st.sparks.length > 420) st.sparks.splice(0, st.sparks.length - 420)
    }

    const curve = (s: Shot, t: number): Pt | null => {
      const a = st.pos.get(s.from)
      const b = st.pos.get(s.to)
      if (!a || !b) return null
      const mx = (a.x + b.x) / 2
      const my = (a.y + b.y) / 2
      const dx = b.x - a.x
      const dy = b.y - a.y
      const qx = mx - dy * s.bend
      const qy = my + dx * s.bend
      const u = 1 - t
      return { x: u * u * a.x + 2 * u * t * qx + t * t * b.x, y: u * u * a.y + 2 * u * t * qy + t * t * b.y }
    }

    const impact = (s: Shot) => {
      const tgt = st.fighters.get(s.to)
      const atk = st.fighters.get(s.from)
      const p = st.pos.get(s.to)
      if (!tgt || !atk || !p) return
      if (tgt.downUntil) {
        burst(p.x, p.y, '#b9b3a6', 5, 0.05)
        return
      }
      const absorbed = Math.min(tgt.shield, s.dmg)
      tgt.shield -= absorbed
      const d = s.dmg - absorbed
      tgt.hp = Math.max(0, tgt.hp - d)
      atk.dmg += s.dmg
      atk.roundDmg += s.dmg
      tgt.lastHitBy = s.from
      burst(p.x, p.y, s.color, s.crit ? 26 : 12, s.crit ? 0.22 : 0.13)
      st.floaters.push({
        x: p.x + (Math.random() - 0.5) * 30,
        y: p.y - st.card.h / 2,
        text: d === 0 ? 'BLOCK' : s.crit ? `CRIT −${s.dmg}` : `−${s.dmg}`,
        color: s.crit ? '#b8861a' : s.color,
        t0: st.gt,
        big: s.crit,
      })
      flash(tgt.id)
      if (s.crit) st.shake = Math.max(st.shake, 4)
      let ko = false
      if (tgt.hp <= 0) {
        ko = true
        tgt.downUntil = st.gt + RESPAWN_MS
        tgt.deaths++
        tgt.shield = 0
        atk.kos++
        atk.roundKos++
        st.totalKos++
        st.shake = 9
        burst(p.x, p.y, '#d9534f', 34, 0.28)
        st.floaters.push({ x: p.x, y: p.y - st.card.h / 2 - 18, text: 'K.O.', color: '#d9534f', t0: st.gt, big: true })
        engine.award('brawl-ko')
        if (!atk.dummy) engine.recordBest('brawl-kos', atk.roundKos)
      }
      st.log.unshift({
        key: st.logKey++,
        kind: ko ? 'ko' : 'hit',
        a: s.from,
        b: s.to,
        toolId: s.toolId,
        value: d === 0 ? 'blocked' : `−${s.dmg}`,
        crit: s.crit,
      })
      if (st.log.length > LOG_CAP) st.log.length = LOG_CAP
      st.dirty = true
    }

    const endRound = () => {
      const list = [...st.fighters.values()].filter((f) => !f.dummy && st.rosterIds.includes(f.id))
      list.sort((a, b) => b.roundKos - a.roundKos || b.roundDmg - a.roundDmg)
      const w = list[0]
      if (w && (w.roundKos > 0 || w.roundDmg > 0)) {
        w.wins++
        st.banner = { title: `${displayName(w.id)} wins round ${pad2(st.round)}`, sub: `${w.roundKos} K.O. · ${w.roundDmg} damage`, until: st.gt + 3200 }
      } else st.banner = { title: `Round ${pad2(st.round)} — no contest`, sub: 'nobody threw a punch', until: st.gt + 2600 }
      st.log.unshift({ key: st.logKey++, kind: 'round', a: w?.id ?? '', toolId: 'PLAN', value: `round ${pad2(st.round)} → ${w ? displayName(w.id) : '—'}` })
      st.round++
      st.roundStart = st.gt
      for (const f of st.fighters.values()) {
        f.hp = MAX_HP
        f.shield = 0
        f.downUntil = 0
        f.roundKos = 0
        f.roundDmg = 0
      }
      st.shots.length = 0
      st.dirty = true
    }

    // rAF drives frames; a slow timer keeps the fight going when rAF is throttled (background tab, headless).
    let lastTick = performance.now()
    const loop = () => {
      raf = requestAnimationFrame(loop)
      tick(performance.now())
    }
    const watchdog = window.setInterval(() => {
      const now = performance.now()
      if (now - lastTick > 140) tick(now)
    }, 100)
    const tick = (now: number) => {
      lastTick = now
      let dt = Math.max(0, Math.min(250, now - last))
      last = now
      if (engine.paused !== st.paused) {
        st.paused = engine.paused
        st.dirty = true
      }
      if (st.paused) dt = 0
      if (checkSession(st)) {
        fctx.clearRect(0, 0, fl.width, fl.height)
        st.shake = 0
      }
      st.gt += dt
      const gt = st.gt

      // resolve shots
      for (let i = st.shots.length - 1; i >= 0; i--) {
        const s = st.shots[i]
        if (gt - s.t0 >= FLIGHT_MS) {
          st.shots.splice(i, 1)
          impact(s)
        }
      }
      // respawns
      for (const f of st.fighters.values()) {
        if (f.downUntil && gt >= f.downUntil) {
          f.downUntil = 0
          f.hp = MAX_HP
          const p = st.pos.get(f.id)
          if (p) st.floaters.push({ x: p.x, y: p.y - st.card.h / 2 - 4, text: 'BACK IN', color: '#3aa957', t0: gt, big: false })
          st.dirty = true
        }
      }
      if (gt - st.roundStart >= ROUND_MS) endRound()
      if (st.banner && gt > st.banner.until) {
        st.banner = null
        st.dirty = true
      }

      // timer (DOM writes only when the second changes)
      const remain = Math.max(0, ROUND_MS - (gt - st.roundStart))
      const sec = Math.ceil(remain / 1000)
      if (sec !== lastSec) {
        lastSec = sec
        const txt = `${pad2(Math.floor(sec / 60))}:${pad2(sec % 60)}`
        if (timerRef.current) timerRef.current.textContent = txt
        if (lcdRef.current) lcdRef.current.textContent = txt
      }
      const arc = arcRef.current
      if (arc) arc.style.strokeDashoffset = String((1 - remain / ROUND_MS) * Number(arc.dataset.len ?? 0))

      // shake
      const ar = arenaRef.current
      if (ar) {
        if (st.shake > 0.05) {
          ar.style.transform = `translate(${(Math.random() - 0.5) * st.shake}px, ${(Math.random() - 0.5) * st.shake}px)`
          st.shake *= Math.pow(0.86, dt / 16.7)
        } else if (st.shake) {
          st.shake = 0
          ar.style.transform = ''
        }
      }

      draw(gt, dt)

      if (st.dirty && now - lastRender > 110) {
        st.dirty = false
        lastRender = now
        setV((v) => v + 1)
      }
    }

    const draw = (gt: number, dt: number) => {
      const { width, height } = sizeRef.current
      const dpr = Math.min(2, window.devicePixelRatio || 1)
      const pw = Math.round(width * dpr)
      const ph = Math.round(height * dpr)
      if (cv.width !== pw || cv.height !== ph) {
        cv.width = fl.width = pw
        cv.height = fl.height = ph
        fctx.setTransform(dpr, 0, 0, dpr, 0, 0)
        fctx.lineCap = 'round'
      }
      fadeAcc += dt
      if (fadeAcc > 250) {
        fadeAcc = 0
        fctx.globalCompositeOperation = 'destination-out'
        fctx.globalAlpha = 0.05
        fctx.fillStyle = '#000'
        fctx.fillRect(0, 0, width, height)
        fctx.globalCompositeOperation = 'source-over'
      }
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0)
      ctx.clearRect(0, 0, width, height)
      ctx.lineCap = 'round'

      // pulses (shield / heal rings)
      for (let i = st.pulses.length - 1; i >= 0; i--) {
        const pu = st.pulses[i]
        const k = (gt - pu.t0) / 700
        const p = st.pos.get(pu.id)
        if (k >= 1 || !p) {
          st.pulses.splice(i, 1)
          continue
        }
        const { w, h } = st.card
        const grow = 6 + k * 18
        ctx.strokeStyle = pu.color
        ctx.globalAlpha = (1 - k) * 0.8
        ctx.lineWidth = 2 - k
        roundRect(ctx, p.x - w / 2 - grow, p.y - h / 2 - grow, w + grow * 2, h + grow * 2, 10 + grow)
        ctx.stroke()
      }

      // shots: hairline guide + streak + head
      for (const s of st.shots) {
        const t = Math.min(1, (gt - s.t0) / FLIGHT_MS)
        const e = t * t * (3 - 2 * t)
        const a = curve(s, 0)
        const b = curve(s, 1)
        if (!a || !b) continue
        ctx.globalAlpha = 0.18 * (1 - t)
        ctx.strokeStyle = s.color
        ctx.lineWidth = 0.8
        ctx.setLineDash([2, 4])
        ctx.beginPath()
        for (let i = 0; i <= 16; i++) {
          const q = curve(s, i / 16)!
          if (i) ctx.lineTo(q.x, q.y)
          else ctx.moveTo(q.x, q.y)
        }
        ctx.stroke()
        ctx.setLineDash([])
        const tail = Math.max(0, e - 0.28)
        const N = 9
        let prev = curve(s, tail)!
        for (let i = 1; i <= N; i++) {
          const q = curve(s, tail + ((e - tail) * i) / N)!
          ctx.globalAlpha = (i / N) * 0.95
          ctx.lineWidth = s.crit ? 1 + (i / N) * 4 : 0.8 + (i / N) * 2.6
          ctx.beginPath()
          ctx.moveTo(prev.x, prev.y)
          ctx.lineTo(q.x, q.y)
          ctx.stroke()
          prev = q
        }
        const h = curve(s, e)!
        if (dt > 0 && Math.random() < 0.5) {
          const ang = Math.atan2(h.y - prev.y, h.x - prev.x) + (Math.random() - 0.5) * 0.5
          fleck(
            h.x + (Math.random() - 0.5) * 16,
            h.y + (Math.random() - 0.5) * 16,
            Math.random() < 0.3 ? '#6f695d' : s.color,
            ang,
            4 + Math.random() * 10,
            0.28,
          )
        }
        ctx.globalAlpha = 0.22
        ctx.fillStyle = s.color
        ctx.beginPath()
        ctx.arc(h.x, h.y, s.crit ? 9 : 6, 0, Math.PI * 2)
        ctx.fill()
        ctx.globalAlpha = 1
        ctx.fillStyle = '#fffdf7'
        ctx.strokeStyle = s.color
        ctx.lineWidth = 1.6
        ctx.beginPath()
        ctx.arc(h.x, h.y, s.crit ? 4 : 3, 0, Math.PI * 2)
        ctx.fill()
        ctx.stroke()
      }

      // sparks: short flecks along their velocity, like the reference's particle streaks
      for (let i = st.sparks.length - 1; i >= 0; i--) {
        const p = st.sparks[i]
        p.life += dt
        if (p.life >= p.max) {
          st.sparks.splice(i, 1)
          continue
        }
        p.x += p.vx * dt
        p.y += p.vy * dt
        p.vx *= Math.pow(0.992, dt)
        p.vy *= Math.pow(0.992, dt)
        const sp = Math.hypot(p.vx, p.vy) || 1
        ctx.globalAlpha = 1 - p.life / p.max
        ctx.strokeStyle = p.color
        ctx.lineWidth = 1.1
        ctx.beginPath()
        ctx.moveTo(p.x, p.y)
        ctx.lineTo(p.x - (p.vx / sp) * p.len, p.y - (p.vy / sp) * p.len)
        ctx.stroke()
      }

      // floating numbers
      ctx.textAlign = 'center'
      for (let i = st.floaters.length - 1; i >= 0; i--) {
        const f = st.floaters[i]
        const k = (gt - f.t0) / (f.big ? 1300 : 950)
        if (k >= 1) {
          st.floaters.splice(i, 1)
          continue
        }
        const pop = f.big ? 1 + Math.max(0, 0.6 - k * 4) : 1
        ctx.globalAlpha = k < 0.7 ? 1 : 1 - (k - 0.7) / 0.3
        ctx.font = `800 ${Math.round((f.big ? 17 : 12) * pop)}px 'JetBrains Mono', ui-monospace, monospace`
        const y = f.y - k * 26
        ctx.lineWidth = 3.5
        ctx.strokeStyle = 'rgba(250,249,246,0.95)'
        ctx.strokeText(f.text, f.x, y)
        ctx.fillStyle = f.color
        ctx.fillText(f.text, f.x, y)
      }
      if (st.floaters.length > 40) st.floaters.splice(0, st.floaters.length - 40)
      ctx.globalAlpha = 1
    }

    raf = requestAnimationFrame(loop)
    return () => {
      cancelAnimationFrame(raf)
      window.clearInterval(watchdog)
    }
  }, [st])

  // ---------- static dial ----------
  const dial = useMemo(() => {
    if (!W || !H) return null
    const ticks = []
    for (let a = 0; a < 360; a += 2) {
      const long = a % 10 === 0
      const p1 = polar(cx, cy, R - 24, a)
      const p2 = polar(cx, cy, R - 24 - (long ? 9 : 4.5), a)
      ticks.push(<line key={a} x1={p1.x} y1={p1.y} x2={p2.x} y2={p2.y} stroke="#a8a193" strokeWidth={long ? 1 : 0.55} />)
    }
    const nums = []
    for (let a = 0; a < 360; a += 30) {
      const p = polar(cx, cy, R - 44, a - 90)
      nums.push(
        <text key={a} x={p.x} y={p.y + 3} textAnchor="middle" fontSize={8.5} fill="#aaa395" fontFamily="var(--mono)">
          {String(a).padStart(3, '0')}
        </text>,
      )
    }
    const tethers = [...positions.entries()].map(([id, p]) => {
      const ang = (Math.atan2(p.y - cy, p.x - cx) * 180) / Math.PI
      const h0 = polar(cx, cy, rh + 16, ang)
      const n0 = polar(cx, cy, R - 24, ang)
      return (
        <g key={id}>
          <line x1={h0.x} y1={h0.y} x2={p.x} y2={p.y} stroke="#cfc8b9" strokeWidth={0.8} strokeDasharray="2 4" />
          <circle cx={h0.x} cy={h0.y} r={2.6} fill="#fbfaf7" stroke="#b5ae9f" strokeWidth={0.8} />
          <rect x={n0.x - 3} y={n0.y - 3} width={6} height={6} transform={`rotate(${ang + 45} ${n0.x} ${n0.y})`} fill="var(--amber)" opacity={0.75} />
        </g>
      )
    })
    const arcR = rh + 8
    const len = 2 * Math.PI * arcR
    return (
      <svg className="br-dial" width={W} height={H}>
        <defs>
          <radialGradient id="br-floor" cx={cx} cy={cy} r={R} gradientUnits="userSpaceOnUse">
            <stop offset="0" stopColor="#f1eee7" />
            <stop offset="0.62" stopColor="#f7f5f0" />
            <stop offset="1" stopColor="#efece5" />
          </radialGradient>
          <pattern id="br-hatch" width="6" height="6" patternUnits="userSpaceOnUse" patternTransform="rotate(45)">
            <line x1="0" y1="0" x2="0" y2="6" stroke="#e2ddd2" strokeWidth="1" />
          </pattern>
        </defs>
        <circle cx={cx} cy={cy} r={R} fill="#f3f1eb" stroke="#d6d0c3" />
        <circle cx={cx} cy={cy} r={R - 6} fill="none" stroke="#e4dfd4" />
        <circle cx={cx} cy={cy} r={R - 22} fill="url(#br-floor)" stroke="#cfc9bc" />
        {ticks}
        {nums}
        {/* ring ropes */}
        {[0.7, 0.68, 0.66].map((k, i) => (
          <circle key={k} cx={cx} cy={cy} r={R * k} fill="none" stroke={i === 0 ? '#d8cdb3' : '#e2dccf'} strokeWidth={i === 0 ? 1.4 : 0.8} />
        ))}
        <circle cx={cx} cy={cy} r={R * 0.5} fill="none" stroke="#e0dbd0" strokeDasharray="1 6" />
        <line x1={cx - R * 0.64} y1={cy} x2={cx + R * 0.64} y2={cy} stroke="#e6e1d6" strokeWidth={0.7} />
        <line x1={cx} y1={cy - R * 0.64} x2={cx} y2={cy + R * 0.64} stroke="#e6e1d6" strokeWidth={0.7} />
        {tethers}
        {/* hub */}
        <circle cx={cx} cy={cy} r={rh + 15} fill="url(#br-hatch)" stroke="#d6d0c3" />
        <circle cx={cx} cy={cy} r={arcR} fill="none" stroke="#e3dfd5" strokeWidth={5} />
        <circle
          ref={arcRef}
          data-len={len}
          cx={cx}
          cy={cy}
          r={arcR}
          fill="none"
          stroke="var(--amber)"
          strokeWidth={5}
          strokeDasharray={len}
          strokeDashoffset={0}
          transform={`rotate(-90 ${cx} ${cy})`}
        />
        <circle cx={cx} cy={cy} r={rh} fill="#fbfaf7" stroke="#cfc9bc" />
        <circle cx={cx} cy={cy} r={rh - 6} fill="none" stroke="#ebe7de" />
      </svg>
    )
  }, [W, H, cx, cy, R, rh, positions])

  // ---------- derived view data ----------
  const standing = roster.filter((f) => !f.downUntil).length
  const board = roster.filter((f) => !f.dummy).sort((a, b) => b.roundKos - a.roundKos || b.roundDmg - a.roundDmg || b.kos - a.kos)
  const leaderId = board[0] && (board[0].roundKos > 0 || board[0].roundDmg > 0) ? board[0].id : ''
  const best = engine.best['brawl-kos'] ?? 0
  const recentWindow = 450
  const sec = Math.ceil(Math.max(0, ROUND_MS - (st.gt - st.roundStart)) / 1000)
  const clock = `${pad2(Math.floor(sec / 60))}:${pad2(sec % 60)}`
  const avail = H - top - 10
  const showRound = avail >= 560
  const showLegend = avail >= 660

  return (
    <div className={`brawl${st.paused ? ' paused' : ''}`} ref={rootRef} style={{ ['--pw' as string]: `${panelW}px` }}>
      <div className="br-arena" ref={arenaRef}>
        {dial}
        <canvas className="br-floor" ref={floorRef} style={{ width: W, height: H }} />
        {W > 0 && (
          <div className="br-hub" style={{ left: cx, top: cy, width: rh * 2, height: rh * 2 }}>
            <span className="br-hub-k">AI DEV BRAWL</span>
            <b>R{pad2(st.round)}</b>
            <span className="br-hub-t" ref={timerRef}>
              {clock}
            </span>
            <span className="br-hub-s">
              {standing}/{roster.length} standing
            </span>
          </div>
        )}
        {roster.map((f) => {
          const p = positions.get(f.id)
          if (!p) return null
          const down = f.downUntil > 0
          const active = !down && st.gt - f.lastAttack < recentWindow
          const hpPct = (f.hp / MAX_HP) * 100
          const hpCls = hpPct > 60 ? 'ok' : hpPct > 30 ? 'mid' : 'low'
          const lt = f.lastTool ? tool(f.lastTool) : null
          return (
            <div
              key={f.id}
              ref={(el) => {
                if (el) cardEls.current.set(f.id, el)
                else cardEls.current.delete(f.id)
              }}
              className={`br-card${compactCard ? ' compact' : ''}${active ? ' active' : ''}${down ? ' down' : ''}${f.id === leaderId ? ' leader' : ''}${f.dummy ? ' dummy' : ''}`}
              style={{ width: cw, height: ch, transform: `translate(${p.x - cw / 2}px, ${p.y - ch / 2}px)` }}
            >
              {f.id === leaderId && (
                <span className="br-crown">
                  <Crown size={10} /> LEAD
                </span>
              )}
              <div className="br-inner">
                <div className="br-row">
                  <span className="br-badge">{badge(f.id)}</span>
                  <b className="br-name">{displayName(f.id)}</b>
                  <span className="br-ko">
                    KO <b>{f.kos}</b>
                  </span>
                </div>
                <div className="br-hp">
                  <b style={{ width: `${hpPct}%` }} />
                  <i className={hpCls} style={{ width: `${hpPct}%` }} />
                </div>
                <div className="br-sh">
                  <i style={{ width: `${(f.shield / MAX_SHIELD) * 100}%` }} />
                </div>
                <div className="br-row br-foot">
                  {lt ? (
                    <span className="br-tool" style={{ color: lt.color }}>
                      <ToolIcon toolId={lt.id} size={11} />
                      {lt.id}
                    </span>
                  ) : (
                    <span className="br-tool idle">idle</span>
                  )}
                  <span className="br-hpn">
                    {Math.ceil(f.hp)}
                    {f.shield > 0 && <em>+{f.shield}</em>}
                  </span>
                </div>
              </div>
              {down && (
                <>
                  <div className="br-stamp" key={f.downUntil}>
                    K.O.
                  </div>
                  <div className="br-respawn">
                    <i key={f.downUntil} style={{ animationDuration: `${Math.max(0, f.downUntil - st.gt)}ms` }} />
                  </div>
                </>
              )}
            </div>
          )
        })}
      </div>

      <canvas className="br-canvas" ref={canvasRef} style={{ width: W, height: H }} />

      {st.banner && (
        <div className="br-banner" key={st.banner.until} style={{ left: cx, top: cy - rh - 70 }}>
          <span>ROUND OVER</span>
          <b>{st.banner.title}</b>
          <em>{st.banner.sub}</em>
        </div>
      )}

      <aside className={`br-panel${showLegend ? '' : ' compact'}${W < 760 ? ' narrow' : ''}`}>
        <div className="br-box br-sponsor">
          <div className="br-box-h">
            <span className="br-tag">Ring-side</span>
            <span>Sponsored by</span>
          </div>
          <Sponsor variant="tile" start={2} className="br-ad" />
        </div>
        {showRound && (
          <div className="br-box">
            <div className="br-box-h">
              <span className="br-tag">
                <Timer size={10} /> Round {pad2(st.round)}
              </span>
              <span>{st.paused ? 'PAUSED' : 'LIVE'}</span>
            </div>
            <div className="br-lcds">
              <div className="br-lcd big">
                <label>Clock</label>
                <span ref={lcdRef}>{clock}</span>
              </div>
              <div className="br-lcd">
                <label>K.O.s</label>
                <span>{st.totalKos}</span>
              </div>
              <div className="br-lcd">
                <label>Best</label>
                <span>{best}</span>
              </div>
            </div>
          </div>
        )}

        {showLegend && (
          <div className="br-box br-legend">
            {LEGEND.map((l) => (
              <span key={l.text}>
                {l.ids.map((id) => (
                  <ToolIcon key={id} toolId={id} size={11} color={tool(id).color} />
                ))}
                {l.text}
              </span>
            ))}
          </div>
        )}

        <div className="br-box br-board">
          <div className="br-box-h">
            <span className="br-tag">
              <Swords size={10} /> Leaderboard
            </span>
            <span className="br-cols">
              <i>KO</i>
              <i>DMG</i>
              <i>W</i>
            </span>
          </div>
          <ol>
            {board.map((f, i) => (
              <li key={f.id} className={`${i === 0 && leaderId ? 'lead' : ''}${f.downUntil ? ' down' : ''}`}>
                <span className="br-rank">{pad2(i + 1)}</span>
                <span className="br-badge sm">{badge(f.id)}</span>
                <span className="br-bn">{f.id}</span>
                <span className="br-cols">
                  <i>{f.roundKos}</i>
                  <i>{f.roundDmg}</i>
                  <i>{f.wins ? f.wins : '·'}</i>
                </span>
              </li>
            ))}
          </ol>
        </div>

        <div className="br-box br-log">
          <div className="br-box-h">
            <span className="br-tag">Fight log</span>
            <span>last {Math.min(st.log.length, LOG_CAP)}</span>
          </div>
          <ul>
            {st.log.length === 0 && <li className="br-empty">waiting for the first punch…</li>}
            {st.log.map((e) => (
              <li key={e.key} className={`br-l-${e.kind}${e.crit ? ' crit' : ''}`}>
                {e.kind === 'round' ? (
                  <span className="br-l-round">— {e.value} —</span>
                ) : (
                  <>
                    <ToolIcon toolId={e.toolId} size={11} color={tool(e.toolId).color} />
                    <span className="br-l-who">
                      {displayName(e.a)}
                      {e.b ? (
                        <>
                          {' '}
                          <span className="br-arrow">⟶</span> {displayName(e.b)}
                        </>
                      ) : (
                        <Shield size={9} className="br-l-sh" />
                      )}
                    </span>
                    <span className="br-l-val">
                      <span style={{ color: tool(e.toolId).color }}>{e.toolId}</span> {e.value}
                      {e.kind === 'ko' && <b> K.O.</b>}
                    </span>
                  </>
                )}
              </li>
            ))}
          </ul>
        </div>
      </aside>
    </div>
  )
}

/** n points spaced evenly by arc length around an ellipse, starting at the top. */
function arcPoints(n: number, cx: number, cy: number, rx: number, ry: number): Pt[] {
  const M = 720
  const cum: number[] = [0]
  const at = (k: number) => {
    const a = -Math.PI / 2 + (k / M) * Math.PI * 2
    return { x: cx + rx * Math.cos(a), y: cy + ry * Math.sin(a) }
  }
  let prev = at(0)
  for (let k = 1; k <= M; k++) {
    const p = at(k)
    cum.push(cum[k - 1] + Math.hypot(p.x - prev.x, p.y - prev.y))
    prev = p
  }
  const L = cum[M]
  const out: Pt[] = []
  let k = 0
  for (let i = 0; i < n; i++) {
    const target = (L * i) / n
    while (k < M && cum[k + 1] < target) k++
    out.push(at(k))
  }
  return out
}

/** Largest card size whose ring of n cards has no overlapping neighbours (cards shrink in compact arenas). */
function ringLayout(n: number, ax: number, ay: number, aw: number, ah: number) {
  const cx = ax + aw / 2
  const cy = ay + ah / 2
  const maxW = Math.round(Math.max(76, Math.min(158, Math.min(aw, ah) * 0.2)))
  let res = { cw: maxW, ch: 60, pts: [] as Pt[] }
  for (let cw = maxW; cw >= 68; cw -= 4) {
    const ch = Math.round(Math.max(42, Math.min(70, cw * 0.48)))
    const pts = arcPoints(n, cx, cy, Math.max(10, aw / 2 - cw / 2 - 6), Math.max(10, ah / 2 - ch / 2 - 4))
    res = { cw, ch, pts }
    let clash = false
    for (let i = 0; i < n && !clash; i++)
      for (let j = i + 1; j < n; j++)
        if (Math.abs(pts[i].x - pts[j].x) < cw + 6 && Math.abs(pts[i].y - pts[j].y) < ch + 6) {
          clash = true
          break
        }
    if (!clash) break
  }
  return res
}

function roundRect(ctx: CanvasRenderingContext2D, x: number, y: number, w: number, h: number, r: number) {
  ctx.beginPath()
  ctx.moveTo(x + r, y)
  ctx.arcTo(x + w, y, x + w, y + h, r)
  ctx.arcTo(x + w, y + h, x, y + h, r)
  ctx.arcTo(x, y + h, x, y, r)
  ctx.arcTo(x, y, x + w, y, r)
  ctx.closePath()
}

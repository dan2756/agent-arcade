// Factory: every tool call becomes a cardboard crate. A robot arm lifts it off the pallet
// stack onto an isometric conveyor that ships it off-screen; the machine room next door
// (sponsor screen + generator) puffs smoke whenever work arrives.
import { memo, useCallback, useEffect, useRef, useState, type Dispatch, type RefObject, type SetStateAction } from 'react'
import { engine, useOnCall, type ToolCall } from '../engine/engine'
import { tool } from '../engine/tools'
import { Sponsor } from '../ui/Sponsor'
import { ToolIcon } from '../ui/ToolIcon'
import { useSize } from '../ui/useSize'
import { tail } from '../ui/format'
import './factory.css'

// ---------------------------------------------------------------- projection (design units ≈ reference crop px)

const DW = 1600
const DH = 1290
const U = { x: 0.61, y: 0.79 } // along the belt (down-right)
const V = { x: 0.97, y: -0.22 } // across the belt (towards the far side)
const C0 = { x: 420, y: 700 }
const P = (x: number, y: number, z = 0) => ({ x: C0.x + x * U.x + y * V.x, y: C0.y + x * U.y + y * V.y - z })
const pts = (...ps: { x: number; y: number }[]) => ps.map((p) => `${p.x.toFixed(1)},${p.y.toFixed(1)}`).join(' ')
const seg = (a: { x: number; y: number }, b: { x: number; y: number }) => `M${a.x.toFixed(1)} ${a.y.toFixed(1)}L${b.x.toFixed(1)} ${b.y.toFixed(1)}`

const BELT_HALF = 125
const RAIL = 138
const X0 = -1150
const X1 = 1150
const DROP_X = -384
const EXIT_X = 900
const SLAT = 34
// Crates are drawn front-on (oblique), like the reference: a front rectangle plus a shallow top.
const CW = 104 // front face width
const CH = 84 // front face height
const CDX = 10 // depth vector
const CDY = -34
const CL = 70 // footprint along the belt (spacing)
const MAX_CRATES = 40
const SHIFT = 100
const SCREEN_ZOOM = 1.3

const SHOULDER = { x: 512, y: 352 }
const L1 = 178
const L2 = 196
const PALLET_AT = { x: -400, y: 192 }
const PALLET_H = 52
const PALLET = P(PALLET_AT.x, PALLET_AT.y, PALLET_H)
const clamp = (v: number, lo: number, hi: number) => Math.max(lo, Math.min(hi, v))
const lerp = (a: number, b: number, t: number) => a + (b - a) * t
const ease = (t: number) => (t < 0.5 ? 2 * t * t : 1 - Math.pow(-2 * t + 2, 2) / 2)

interface Crate {
  id: number
  toolId: string
  no: number
}

interface Sim {
  queue: ToolCall[]
  xs: Map<number, number>
  nextId: number
  shipped: number
  made: number
  beltOff: number
  /** Pause-aware clock (ms); stands still while the engine is paused. */
  clock: number
  cycle: { call: ToolCall; t0: number; dur: number; released: boolean } | null
}

// ---------------------------------------------------------------- root

export default function Factory() {
  const [ref, size] = useSize<HTMLDivElement>()
  const simRef = useRef<Sim>({ queue: [], xs: new Map(), nextId: 1, shipped: 0, made: 0, beltOff: 0, clock: 0, cycle: null })
  const sim = simRef.current
  const [crates, setCrates] = useState<Crate[]>([])
  const [held, setHeld] = useState<string | null>(null)
  const [latest, setLatest] = useState<{ call: ToolCall; no: number } | null>(() => {
    const c = engine.recentCalls(1)[0]
    return c ? { call: c, no: 0 } : null
  })
  const [puffs, setPuffs] = useState<number[]>([])
  const lastPuff = useRef(0)
  const onPuffDone = useCallback((id: number) => setPuffs((p) => p.filter((x) => x !== id)), [])

  useOnCall(
    useCallback(
      (c: ToolCall) => {
        if (engine.paused) return
        sim.queue.push(c)
        if (sim.queue.length > 12) sim.queue.splice(0, sim.queue.length - 12)
        const now = performance.now()
        if (now - lastPuff.current > 380) {
          lastPuff.current = now
          setPuffs((p) => [...p.slice(-5), now])
        }
      },
      [sim],
    ),
  )

  const W = size.width
  const H = size.height
  const s = W > 0 ? Math.min(W / 1480, H / 1180) : 1
  const ox = (W - 1560 * s) / 2 - 20 * s
  const oy = (H - DH * s) / 2 + 30 * s

  return (
    <div ref={ref} className="factory">
      {W > 0 && (
        <div className="factory-world" style={{ width: DW, height: DH, transform: `translate(${ox}px, ${oy}px) scale(${s})` }}>
          <BackScene />
          <Machines puffs={puffs} onPuffDone={onPuffDone} />
          <Belt sim={sim} crates={crates} setCrates={setCrates} held={held} setHeld={setHeld} setLatest={setLatest} />
        </div>
      )}
      {W > 0 && <InfoCard latest={latest} sim={sim} crates={crates.length} />}
    </div>
  )
}

// ---------------------------------------------------------------- belt, crates, arm

const Belt = memo(function Belt({
  sim,
  crates,
  setCrates,
  held,
  setHeld,
  setLatest,
}: {
  sim: Sim
  crates: Crate[]
  setCrates: Dispatch<SetStateAction<Crate[]>>
  held: string | null
  setHeld: (t: string | null) => void
  setLatest: (l: { call: ToolCall; no: number }) => void
}) {
  const slatsRef = useRef<SVGGElement>(null)
  const crateEls = useRef(new Map<number, SVGGElement>())
  const armRef = useRef<SVGGElement>(null)
  const heldRef = useRef<SVGGElement>(null)
  const ledRef = useRef<SVGGElement>(null)
  const badgeRef = useRef<SVGTextElement>(null)

  useEffect(() => {
    let raf = 0
    let last = performance.now()
    let armT = { x: PALLET.x, y: PALLET.y - CH }
    let ledShown = -1
    let badgeShown = -1
    const root = slatsRef.current?.closest('.factory')
    const frame = () => {
      raf = requestAnimationFrame(frame)
      const real = performance.now()
      const dt = Math.min(0.05, (real - last) / 1000)
      last = real
      root?.classList.toggle('is-paused', engine.paused)
      if (engine.paused) return // belt, crates and arm freeze in place
      sim.clock += dt * 1000
      const now = sim.clock

      // nearest crate downstream of the drop point decides how hard the belt pushes
      let gap = Infinity
      for (const x of sim.xs.values()) if (x >= DROP_X - 1) gap = Math.min(gap, x - DROP_X)
      const speed = 110 + sim.queue.length * 40 + (gap < CL + 18 ? 260 : 0)
      sim.beltOff = (sim.beltOff + speed * dt) % SLAT

      // move crates; ship the ones that left the stage
      let gone: number[] | null = null
      for (const [id, x] of sim.xs) {
        const nx = x + speed * dt
        sim.xs.set(id, nx)
        if (nx > EXIT_X) (gone ??= []).push(id)
        else {
          const el = crateEls.current.get(id)
          if (el) {
            const p = P(nx, 0)
            el.setAttribute('transform', `translate(${p.x.toFixed(1)} ${p.y.toFixed(1)})`)
          }
        }
      }
      if (gone) {
        for (const id of gone) sim.xs.delete(id)
        sim.shipped += gone.length
        if (sim.shipped >= SHIFT) engine.award('factory-shift')
        const g = new Set(gone)
        setCrates((cs) => cs.filter((c) => !g.has(c.id)))
      }

      // robot arm cycle: pallet → over the belt → lower → release → back
      if (!sim.cycle && sim.queue.length) {
        const call = sim.queue.shift()!
        sim.cycle = { call, t0: now, dur: clamp(1100 / (1 + sim.queue.length * 0.8), 170, 1100), released: false }
        setHeld(call.toolId)
      }
      const drop = P(DROP_X, 0)
      const dropTop = { x: drop.x, y: drop.y - CH }
      const above = { x: drop.x + 10, y: drop.y - CH - 70 }
      const home = { x: PALLET.x, y: PALLET.y - CH - 6 }
      let target = home
      let crateAttached = false
      if (sim.cycle) {
        const c = sim.cycle
        const t = (now - c.t0) / c.dur
        if (t < 0.4) {
          const e = ease(t / 0.4)
          target = { x: lerp(home.x, above.x, e), y: lerp(home.y, above.y, e) - Math.sin(e * Math.PI) * 40 }
          crateAttached = true
        } else if (t < 0.55) {
          const e = ease((t - 0.4) / 0.15)
          target = { x: lerp(above.x, dropTop.x, e), y: lerp(above.y, dropTop.y, e) }
          crateAttached = true
        } else {
          if (!c.released && (gap > CL + 6 || t > 1.6)) {
            c.released = true
            const id = sim.nextId++
            sim.made++
            sim.xs.set(id, DROP_X)
            setCrates((cs) => [{ id, toolId: c.call.toolId, no: sim.made }, ...cs].slice(0, MAX_CRATES))
            setLatest({ call: c.call, no: sim.made })
            setHeld(null)
          }
          if (!c.released) {
            target = dropTop
            crateAttached = true
          } else {
            const e = ease(clamp((t - 0.55) / 0.45, 0, 1))
            target = { x: lerp(dropTop.x, home.x, e), y: lerp(dropTop.y, home.y, e) - Math.sin(e * Math.PI) * 50 }
            if (t >= 1) sim.cycle = null
          }
        }
      }
      // smooth the arm a touch so the cycle reads as motion, not teleporting
      armT = { x: armT.x + (target.x - armT.x) * 0.5, y: armT.y + (target.y - armT.y) * 0.5 }
      drawArm(armRef.current, armT)
      if (heldRef.current) {
        heldRef.current.setAttribute('transform', `translate(${armT.x.toFixed(1)} ${(armT.y + CH).toFixed(1)})`)
        heldRef.current.style.opacity = crateAttached ? '1' : '0'
      }
      if (slatsRef.current) {
        slatsRef.current.setAttribute('transform', `translate(${(sim.beltOff * U.x).toFixed(2)} ${(sim.beltOff * U.y).toFixed(2)})`)
      }
      if (badgeShown !== sim.queue.length && badgeRef.current) {
        badgeShown = sim.queue.length
        badgeRef.current.textContent = badgeShown ? `+${badgeShown}` : ''
      }
      // LED bar on the cabinet = belt load
      const lit = Math.min(10, sim.xs.size + sim.queue.length)
      if (lit !== ledShown && ledRef.current) {
        ledShown = lit
        const cells = ledRef.current.children
        for (let i = 0; i < cells.length; i++) (cells[i] as SVGElement).setAttribute('fill', i < lit ? '#e7b03a' : '#5a554b')
      }
    }
    raf = requestAnimationFrame(frame)
    return () => cancelAnimationFrame(raf)
  }, [sim, setCrates, setHeld, setLatest])

  return (
    <>
      <svg className="factory-svg" width={DW} height={DH} viewBox={`0 0 ${DW} ${DH}`}>
        <defs>
          <radialGradient id="fx-crate-shadow">
            <stop offset="0" stopColor="rgba(60,50,30,0.28)" />
            <stop offset="0.6" stopColor="rgba(60,50,30,0.12)" />
            <stop offset="1" stopColor="rgba(60,50,30,0)" />
          </radialGradient>
        </defs>
        <BeltBack slatsRef={slatsRef} />
        <g>
          {crates.map((c) => (
            <g
              key={c.id}
              ref={(el) => {
                if (el) {
                  crateEls.current.set(c.id, el)
                  const p = P(sim.xs.get(c.id) ?? DROP_X, 0)
                  el.setAttribute('transform', `translate(${p.x.toFixed(1)} ${p.y.toFixed(1)})`)
                } else crateEls.current.delete(c.id)
              }}
            >
              <CrateArt toolId={c.toolId} />
            </g>
          ))}
        </g>
        <BeltFront />
        <g ref={heldRef} style={{ opacity: 0 }}>
          {held && <CrateArt toolId={held} lifted />}
        </g>
        <g ref={armRef} className="arm">
          <line className="arm-o" data-k="u" strokeWidth={54} />
          <line className="arm-f" data-k="u" strokeWidth={50} />
          <line className="arm-s" data-k="u" strokeWidth={14} />
          <line className="arm-o" data-k="f" strokeWidth={38} />
          <line className="arm-f" data-k="f" strokeWidth={34} />
          <circle className="arm-j" data-k="e" r={31} />
          <circle className="arm-j2" data-k="e" r={13} />
          <circle className="arm-j" data-k="w" r={18} />
          <g data-k="g">
            <rect x={-10} y={0} width={20} height={14} className="arm-j" />
            <rect x={-30} y={14} width={60} height={12} rx={3} className="arm-j" />
            <rect x={-30} y={26} width={10} height={26} className="arm-j" />
            <rect x={20} y={26} width={10} height={26} className="arm-j" />
          </g>
        </g>
        {/* shoulder housing sits over the upper arm root */}
        <circle cx={SHOULDER.x} cy={SHOULDER.y} r={38} className="arm-j" />
        <circle cx={SHOULDER.x} cy={SHOULDER.y} r={24} className="arm-j2" />
        <circle cx={SHOULDER.x} cy={SHOULDER.y} r={6} fill="#cfc9bc" />
        <Led ledRef={ledRef} />
        <text ref={badgeRef} x={PALLET.x + 70} y={PALLET.y + 8} className="fx-tiny" />
      </svg>
    </>
  )
})

function drawArm(g: SVGGElement | null, wristTarget: { x: number; y: number }) {
  if (!g) return
  // the gripper hangs below the wrist; the target is where the crate's top sits
  const w = { x: wristTarget.x, y: wristTarget.y - 52 }
  const dx = w.x - SHOULDER.x
  const dy = w.y - SHOULDER.y
  const d = clamp(Math.hypot(dx, dy), Math.abs(L1 - L2) + 1, L1 + L2 - 1)
  const a = Math.atan2(dy, dx)
  const b = Math.acos(clamp((L1 * L1 + d * d - L2 * L2) / (2 * L1 * d), -1, 1))
  const e1 = { x: SHOULDER.x + L1 * Math.cos(a - b), y: SHOULDER.y + L1 * Math.sin(a - b) }
  const e2 = { x: SHOULDER.x + L1 * Math.cos(a + b), y: SHOULDER.y + L1 * Math.sin(a + b) }
  const e = e1.y < e2.y ? e1 : e2
  const wr = { x: e.x + ((w.x - e.x) / Math.hypot(w.x - e.x, w.y - e.y)) * L2, y: e.y + ((w.y - e.y) / Math.hypot(w.x - e.x, w.y - e.y)) * L2 }
  for (const el of Array.from(g.children) as SVGElement[]) {
    const k = el.getAttribute('data-k')
    if (k === 'u') setLine(el, SHOULDER, e)
    else if (k === 'f') setLine(el, e, wr)
    else if (k === 'e') {
      el.setAttribute('cx', e.x.toFixed(1))
      el.setAttribute('cy', e.y.toFixed(1))
    } else if (k === 'w') {
      el.setAttribute('cx', wr.x.toFixed(1))
      el.setAttribute('cy', wr.y.toFixed(1))
    } else if (k === 'g') el.setAttribute('transform', `translate(${wr.x.toFixed(1)} ${wr.y.toFixed(1)})`)
  }
}

function setLine(el: SVGElement, a: { x: number; y: number }, b: { x: number; y: number }) {
  el.setAttribute('x1', a.x.toFixed(1))
  el.setAttribute('y1', a.y.toFixed(1))
  el.setAttribute('x2', b.x.toFixed(1))
  el.setAttribute('y2', b.y.toFixed(1))
}

// ---------------------------------------------------------------- crate artwork (local origin = ground centre)

const CrateArt = memo(function CrateArt({ toolId, lifted }: { toolId: string; lifted?: boolean }) {
  const t = tool(toolId)
  // front-bottom-left corner so the footprint is centred on the origin
  const x0 = -CW / 2 - CDX / 2
  const y0 = -CDY / 2
  const x1 = x0 + CW
  const yt = y0 - CH
  const front = pts({ x: x0, y: y0 }, { x: x1, y: y0 }, { x: x1, y: yt }, { x: x0, y: yt })
  const top = pts({ x: x0, y: yt }, { x: x1, y: yt }, { x: x1 + CDX, y: yt + CDY }, { x: x0 + CDX, y: yt + CDY })
  const side = pts({ x: x1, y: y0 }, { x: x1 + CDX, y: y0 + CDY }, { x: x1 + CDX, y: yt + CDY }, { x: x1, y: yt })
  const tx = x0 + CW * 0.36
  const tw = CW * 0.13
  const tape = pts({ x: tx, y: yt }, { x: tx + tw, y: yt }, { x: tx + tw + CDX, y: yt + CDY }, { x: tx + CDX, y: yt + CDY })
  const lx = x0 + CW * 0.5
  const ly = y0 - CH * 0.46
  const lw = CW * 0.36
  const lh = CH * 0.33
  return (
    <g className="crate">
      {!lifted && <ellipse cx={CDX / 2 + 6} cy={y0 + CDY / 2 + 4} rx={CW * 0.68} ry={-CDY * 0.75} fill="url(#fx-crate-shadow)" />}
      <polygon points={side} className="crate-side" />
      <polygon points={front} className="crate-front" />
      <polygon points={top} className="crate-top" />
      <polygon points={tape} className="crate-tape" />
      <rect x={tx} y={yt} width={tw} height={CH * 0.3} className="crate-tape" />
      <path d={`M${x0 + 3} ${yt + 3} V ${y0 - 3}`} className="crate-hi" />
      <rect x={lx} y={ly} width={lw} height={lh} className="crate-label" />
      <g transform={`translate(${lx + lw / 2 - 12} ${ly + lh / 2 - 12})`} color="#26241f">
        <ToolIcon toolId={toolId} size={24} strokeWidth={2.3} />
      </g>
      <circle cx={lx + lw} cy={ly} r={8} fill={t.color} />
    </g>
  )
})

// ---------------------------------------------------------------- static belt geometry

function BeltBack({ slatsRef }: { slatsRef: RefObject<SVGGElement | null> }) {
  const legs = []
  for (let x = -1100; x <= 1100; x += 230) {
    for (const y of [BELT_HALF - 14, -BELT_HALF + 14]) {
      const a = P(x, y, -40)
      const b = P(x, y, -175)
      legs.push(
        <g key={`${x}:${y}`} className={y > 0 ? 'leg far' : 'leg'}>
          <path d={seg(a, b)} className="tube-o" strokeWidth={14} />
          <path d={seg(a, b)} className="tube-f" strokeWidth={11} />
          <polygon points={pts(P(x - 22, y - 16, -175), P(x + 22, y - 16, -175), P(x + 22, y + 16, -175), P(x - 22, y + 16, -175))} className="foot" />
        </g>,
      )
    }
  }
  const surf = pts(P(X0, -BELT_HALF), P(X1, -BELT_HALF), P(X1, BELT_HALF), P(X0, BELT_HALF))
  const skirt = pts(P(X0, -BELT_HALF), P(X1, -BELT_HALF), P(X1, -BELT_HALF, -42), P(X0, -BELT_HALF, -42))
  const slats = []
  for (let x = X0 - SLAT; x <= X1; x += SLAT) slats.push(<path key={x} d={seg(P(x, -BELT_HALF + 4), P(x, BELT_HALF - 4))} />)
  const panels = []
  for (let x = X0; x <= X1; x += 115) panels.push(<path key={x} d={seg(P(x, -BELT_HALF, -4), P(x, -BELT_HALF, -38))} />)
  return (
    <g>
      {legs}
      <polygon points={surf} className="belt-surf" />
      <clipPath id="factory-belt-clip">
        <polygon points={surf} />
      </clipPath>
      <g clipPath="url(#factory-belt-clip)">
        <g ref={slatsRef} className="slats">
          {slats}
        </g>
      </g>
      <path d={seg(P(X0, -BELT_HALF + 4), P(X1, -BELT_HALF + 4))} className="hair" />
      <path d={seg(P(X0, BELT_HALF - 4), P(X1, BELT_HALF - 4))} className="hair" />
      <polygon points={skirt} className="belt-skirt" />
      <g className="hair">{panels}</g>
      <path d={seg(P(X0, -BELT_HALF, -21), P(X1, -BELT_HALF, -21))} className="hair" />
      <Rail y={RAIL} />
    </g>
  )
}

function BeltFront() {
  return <Rail y={-RAIL} near />
}

function Rail({ y, near }: { y: number; near?: boolean }) {
  const posts = []
  for (let x = -1100; x <= 1100; x += 112) {
    const a = P(x, y, 0)
    const b = P(x, y, 66)
    posts.push(
      <g key={x}>
        <path d={seg(a, b)} className="tube-o" strokeWidth={8} />
        <path d={seg(a, b)} className="tube-f" strokeWidth={5.5} />
        <polygon points={pts(P(x - 9, y - 7, 0), P(x + 9, y - 7, 0), P(x + 9, y + 7, 0), P(x - 9, y + 7, 0))} className="foot" />
      </g>,
    )
  }
  const top = seg(P(X0, y, 66), P(X1, y, 66))
  const mid = seg(P(X0, y, 34), P(X1, y, 34))
  const kick = pts(P(X0, y, 0), P(X1, y, 0), P(X1, y, 12), P(X0, y, 12))
  return (
    <g className={near ? 'rail near' : 'rail'}>
      <polygon points={kick} className="kick" />
      {posts}
      <path d={mid} className="tube-o" strokeWidth={6} />
      <path d={mid} className="tube-f" strokeWidth={3.5} />
      <path d={top} className="tube-o" strokeWidth={9} />
      <path d={top} className="tube-f" strokeWidth={6} />
    </g>
  )
}

// ---------------------------------------------------------------- scenery behind the belt: pallet, robot base, hose

const BackScene = memo(function BackScene() {
  // pallet stack of flattened boxes
  const pl = 58
  const pd = 62
  const base = P(PALLET_AT.x, PALLET_AT.y, 0)
  const q = (x: number, y: number, z: number) => ({ x: base.x + x * U.x + y * V.x, y: base.y + x * U.y + y * V.y - z })
  const layers = []
  for (let i = 0; i < 8; i++) {
    const z = 4 + i * 6.2
    layers.push(<path key={i} d={`M${pts(q(-pl, -pd, z), q(pl, -pd, z), q(pl, pd, z))}`} className="hair" />)
  }
  const ph = PALLET_H
  return (
    <svg className="factory-svg" width={DW} height={DH} viewBox={`0 0 ${DW} ${DH}`}>
      <defs>
        <filter id="fx-soft" x="-20%" y="-20%" width="140%" height="140%">
          <feGaussianBlur stdDeviation="12" />
        </filter>
      </defs>
      {/* soft contact shadows on the drafting surface */}
      <g filter="url(#fx-soft)" fill="rgba(60,50,30,0.09)">
        <polygon points={pts(P(X0, -BELT_HALF - 30, -178), P(X1, -BELT_HALF - 30, -178), P(X1, BELT_HALF + 10, -178), P(X0, BELT_HALF + 10, -178))} />
        <polygon points={pts(q(-pl - 8, -pd - 14, 0), q(pl + 14, -pd - 14, 0), q(pl + 14, pd + 4, 0), q(-pl - 8, pd + 4, 0))} />
        <ellipse cx={510} cy={556} rx={104} ry={38} fill="rgba(60,50,30,0.16)" />
      </g>
      {/* pallet */}
      <polygon points={pts(q(-pl, -pd, 0), q(pl, -pd, 0), q(pl, -pd, ph), q(-pl, -pd, ph))} className="m-side" />
      <polygon points={pts(q(pl, -pd, 0), q(pl, pd, 0), q(pl, pd, ph), q(pl, -pd, ph))} className="m-front" />
      <polygon points={pts(q(-pl, -pd, ph), q(pl, -pd, ph), q(pl, pd, ph), q(-pl, pd, ph))} className="m-top" />
      {layers}
      {/* hose from robot base to the cabinet */}
      <path d="M560 520 C 610 530, 600 575, 650 572 S 712 545, 722 520" className="hose-o" />
      <path d="M560 520 C 610 530, 600 575, 650 572 S 712 545, 722 520" className="hose-f" />
      {[
        [600, 548],
        [665, 568],
      ].map(([x, y]) => (
        <rect key={x} x={x - 7} y={y - 10} width={14} height={20} rx={2} className="m-part" transform={`rotate(-20 ${x} ${y})`} />
      ))}
      {/* robot base */}
      <path d="M422 548 V 520 A 80 30 0 0 0 582 520 V 548 A 80 30 0 0 1 422 548 Z" className="m-front" />
      <ellipse cx={502} cy={520} rx={80} ry={30} className="m-top" />
      <path d="M447 515 V 420 A 55 22 0 0 0 557 420 V 515 A 55 22 0 0 1 447 515 Z" className="m-side" />
      <ellipse cx={502} cy={420} rx={55} ry={22} className="m-top" />
      <path d="M462 418 V 372 A 40 16 0 0 0 542 372 V 418 Z" className="m-front" />
      <ellipse cx={502} cy={372} rx={40} ry={16} className="m-top" />
      {[470, 492, 514, 536].map((x) => (
        <path key={x} d={`M${x} 438 V 500`} className="hair" />
      ))}
    </svg>
  )
})

// ---------------------------------------------------------------- machine room: cabinet, motor, turbine, chimney

const Machines = memo(function Machines({ puffs, onPuffDone }: { puffs: number[]; onPuffDone: (id: number) => void }) {
  return (
    <>
      <svg className="factory-svg" width={DW} height={DH} viewBox={`0 0 ${DW} ${DH}`}>
        <defs>
          <filter id="fx-soft-m" x="-10%" y="-60%" width="120%" height="220%">
            <feGaussianBlur stdDeviation="9" />
          </filter>
        </defs>
        <g filter="url(#fx-soft-m)">
          <rect x={712} y={596} width={858} height={30} rx={14} fill="rgba(60,50,30,0.14)" />
          <rect x={758} y={206} width={362} height={392} rx={6} fill="rgba(60,50,30,0.07)" transform="translate(10 8)" />
          <circle cx={1404} cy={484} r={98} fill="rgba(60,50,30,0.07)" />
        </g>
        {/* base plate */}
        <path d="M738 592 H1540 L1548 600 V612 H730 V600 Z" className="m-front" />
        <path d="M730 600 H1548" className="hair" />
        {[750, 860, 980, 1100, 1220, 1340, 1460, 1530].map((x) => (
          <circle key={x} cx={x} cy={606} r={2.5} className="m-part" />
        ))}
        {/* side junction box */}
        <rect x={700} y={440} width={56} height={76} rx={3} className="m-front" />
        <rect x={706} y={446} width={44} height={64} rx={2} className="m-top" />
        <path d="M728 474 L740 494 H716 Z" className="warn" />
        <rect x={713} y={514} width={18} height={14} className="m-part" />
        {/* cabinet */}
        <rect x={752} y={200} width={358} height={392} rx={4} className="m-front" />
        <rect x={752} y={200} width={358} height={70} rx={4} className="m-top" />
        <circle cx={786} cy={226} r={6} className="m-part" />
        <circle cx={1077} cy={226} r={6} className="m-part" />
        <ellipse cx={1010} cy={230} rx={38} ry={18} className="m-side" />
        <ellipse cx={1010} cy={226} rx={34} ry={14} className="m-top" />
        {Array.from({ length: 12 }, (_, i) => {
          const a = (i / 12) * Math.PI * 2
          return <path key={i} d={`M${1010 + Math.cos(a) * 8} ${226 + Math.sin(a) * 3.5} L${1010 + Math.cos(a) * 30} ${226 + Math.sin(a) * 12}`} className="hair" />
        })}
        {/* control strip */}
        <rect x={758} y={274} width={346} height={36} rx={2} className="m-side" />
        <circle cx={789} cy={292} r={15} fill="#fff" className="m-part" />
        <g className="fx-needle" style={{ transformOrigin: '789px 292px' }}>
          <path d="M789 292 L800 283" stroke="#26241f" strokeWidth={2} />
        </g>
        <circle cx={822} cy={292} r={5} fill="#e7b03a" />
        <circle cx={839} cy={292} r={5} fill="#b9b3a6" />
        <rect x={854} y={282} width={90} height={20} rx={2} fill="#3d3a34" />
        <rect x={958} y={283} width={66} height={18} rx={2} className="m-top" />
        <path d="M968 292 H1012" className="hair" />
        <path d="M1046 283 L1058 302 H1034 Z" className="warn" />
        <circle cx={1083} cy={292} r={8} className="m-part" />
        {/* screen bezel (the sponsor sits on top as HTML) */}
        <rect x={768} y={314} width={326} height={182} rx={3} className="m-side" />
        <rect x={782} y={324} width={298} height={164} fill="#3d3a34" />
        {/* grill + drawers */}
        <rect x={768} y={500} width={326} height={22} rx={2} className="m-top" />
        {[505, 510, 515].map((y) => (
          <path key={y} d={`M776 ${y} H1086`} className="hair" />
        ))}
        {Array.from({ length: 6 }, (_, i) => (
          <g key={i}>
            <rect x={766 + i * 55} y={526} width={50} height={46} rx={2} className="m-top" />
            <rect x={778 + i * 55} y={540} width={26} height={6} rx={1} className="m-part" />
            <circle cx={791 + i * 55} cy={530} r={1.8} fill="#e2674a" />
          </g>
        ))}
        {/* coupling pipes */}
        {[408, 422, 436].map((y) => (
          <g key={y}>
            <path d={`M1108 ${y} H1160`} stroke="#b08a63" strokeWidth={7} strokeLinecap="round" />
            <path d={`M1108 ${y} H1160`} stroke="#e0c4a2" strokeWidth={4} strokeLinecap="round" />
          </g>
        ))}
        <rect x={1100} y={398} width={10} height={48} rx={2} className="m-part" />
        {/* motor */}
        <rect x={1156} y={396} width={46} height={64} rx={3} className="m-front" />
        <rect x={1164} y={404} width={30} height={30} rx={2} className="m-top" />
        <path d="M1140 452 H1282 A 22 60 0 0 1 1282 572 H1140 A 22 60 0 0 1 1140 452 Z" className="m-front" />
        <ellipse cx={1140} cy={512} rx={22} ry={60} className="m-top" />
        {Array.from({ length: 9 }, (_, i) => (
          <path key={i} d={`M${1170 + i * 13} 454 V 570`} className="hair" />
        ))}
        <rect x={1155} y={566} width={20} height={26} className="m-part" />
        <rect x={1245} y={566} width={20} height={26} className="m-part" />
        {/* turbine */}
        <rect x={1290} y={420} width={16} height={130} rx={3} className="m-part" />
        <circle cx={1398} cy={478} r={98} className="m-front" />
        <circle cx={1398} cy={478} r={84} className="m-top" />
        {Array.from({ length: 16 }, (_, i) => {
          const a = (i / 16) * Math.PI * 2
          return <circle key={i} cx={1398 + Math.cos(a) * 91} cy={478 + Math.sin(a) * 91} r={3} className="m-part" />
        })}
        <g className="fx-rotor" style={{ transformOrigin: '1398px 478px' }}>
          {Array.from({ length: 6 }, (_, i) => (
            <path
              key={i}
              d="M1398 478 q 30 -10 52 -44"
              className="hair"
              strokeWidth={1.4}
              transform={`rotate(${i * 60} 1398 478)`}
            />
          ))}
          <circle cx={1398} cy={478} r={46} fill="none" className="hair" />
        </g>
        <circle cx={1398} cy={478} r={20} className="m-side" />
        <circle cx={1398} cy={478} r={8} className="m-part" />
        <rect x={1336} y={568} width={22} height={26} className="m-part" />
        <rect x={1440} y={568} width={22} height={26} className="m-part" />
        <rect x={1345} y={376} width={30} height={22} rx={3} className="m-part" />
        {/* chimney + valves */}
        <path d="M1418 376 C 1418 356, 1440 360, 1450 360 H1490" stroke="#b9b2a3" strokeWidth={9} fill="none" />
        <path d="M1418 376 C 1418 356, 1440 360, 1450 360 H1490" stroke="#f4f2ec" strokeWidth={6} fill="none" />
        <rect x={1436} y={348} width={30} height={24} rx={3} className="m-front" />
        <rect x={1490} y={270} width={20} height={290} className="m-front" />
        <path d="M1500 276 V 554" className="hair" />
        <rect x={1484} y={330} width={32} height={36} rx={4} className="m-top" />
        <rect x={1486} y={262} width={28} height={12} rx={2} className="m-side" />
        <rect x={1452} y={300} width={38} height={8} className="m-part" />
        <rect x={1446} y={296} width={8} height={26} className="m-part" />
        <rect x={1480} y={548} width={40} height={44} className="m-part" />
        {puffs.map((id) => (
          <g key={id} className="fx-puff" onAnimationEnd={() => onPuffDone(id)}>
            <circle cx={1500} cy={250} r={20} />
            <circle cx={1512} cy={240} r={14} />
          </g>
        ))}
      </svg>
      <div className="factory-screen" style={{ left: 782, top: 324, width: 298, height: 164 }}>
        <div style={{ width: 298 / SCREEN_ZOOM, height: 164 / SCREEN_ZOOM, transform: `scale(${SCREEN_ZOOM})`, transformOrigin: '0 0' }}>
          <Sponsor variant="poster" start={2} style={{ width: '100%', height: '100%' }} />
        </div>
      </div>
    </>
  )
})

function Led({ ledRef }: { ledRef: RefObject<SVGGElement | null> }) {
  return (
    <g ref={ledRef}>
      {Array.from({ length: 10 }, (_, i) => (
        <rect key={i} x={858 + i * 8.4} y={286} width={6.2} height={12} rx={1} fill="#5a554b" />
      ))}
    </g>
  )
}

// ---------------------------------------------------------------- info card

function InfoCard({ latest, sim, crates }: { latest: { call: ToolCall; no: number } | null; sim: Sim; crates: number }) {
  const load = Math.min(6, Math.ceil((crates + sim.queue.length) / 2))
  return (
    <div className="factory-card">
      {latest ? (
        <>
          <div className="factory-card-title">{tool(latest.call.toolId).label}</div>
          <div className="factory-card-arg">{tail(latest.call.arg, 40)}</div>
          <div className="factory-card-meta">
            <span>#{latest.no}</span>
            <span className="factory-load">
              {Array.from({ length: 6 }, (_, i) => (
                <i key={i} className={i < load ? 'on' : ''} />
              ))}
            </span>
            <span>{sim.shipped}</span>
          </div>
        </>
      ) : (
        <div className="factory-card-arg">Waiting for the first crate…</div>
      )}
    </div>
  )
}

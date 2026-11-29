import { useCallback, useMemo, useRef, useState } from 'react'
import { Bug, Hexagon } from 'lucide-react'
import { useEngine, useOnCall, type AgentInfo, type ToolCall } from '../engine/engine'
import { tool } from '../engine/tools'
import { ToolIcon } from '../ui/ToolIcon'
import { ago, compact, duration, pad2, tail } from '../ui/format'
import { useSize } from '../ui/useSize'
import './pages.css'

const ACTIVE_MS = 1600
const MIX_CALLS = 40

function agentName(id: string) {
  if (id === 'main') return 'main'
  const m = /^eng-(\d+)$/.exec(id)
  if (m) return `engineer ${pad2(Number(m[1]))}`
  return `agent ${id.replace(/^sub-/, '').slice(0, 6)}`
}

function shortName(id: string) {
  if (id === 'main') return 'main'
  const m = /^eng-(\d+)$/.exec(id)
  if (m) return `eng-${pad2(Number(m[1]))}`
  return id.replace(/^sub-/, '').slice(0, 6)
}

/** Pointy-top hexagon path centred on 0,0. */
function hexPath(r: number) {
  let d = ''
  for (let k = 0; k < 6; k++) {
    const a = ((-90 + k * 60) * Math.PI) / 180
    d += `${k ? 'L' : 'M'}${(r * Math.cos(a)).toFixed(2)},${(r * Math.sin(a)).toFixed(2)}`
  }
  return d + 'Z'
}

interface Pos {
  x: number
  y: number
  r: number
}

interface AgentExtra {
  last?: ToolCall
  mix: { id: string; n: number }[]
  recent: number
}

function useAgentExtras(calls: ToolCall[], lastId: number) {
  return useMemo(() => {
    const out = new Map<string, AgentExtra>()
    const counts = new Map<string, Map<string, number>>()
    const cutoff = Date.now() - 60_000
    for (let i = calls.length - 1; i >= 0; i--) {
      const c = calls[i]
      let x = out.get(c.agentId)
      if (!x) {
        x = { last: c, mix: [], recent: 0 }
        out.set(c.agentId, x)
        counts.set(c.agentId, new Map())
      }
      if (c.t >= cutoff) x.recent++
      const m = counts.get(c.agentId)!
      let seen = 0
      for (const v of m.values()) seen += v
      if (seen < MIX_CALLS) m.set(c.toolId, (m.get(c.toolId) ?? 0) + 1)
    }
    for (const [id, m] of counts) {
      out.get(id)!.mix = [...m.entries()].map(([tid, n]) => ({ id: tid, n })).sort((a, b) => b.n - a.n)
    }
    return out
  }, [calls, lastId]) // lastId: `calls` is mutated in place
}

export default function SwarmPage() {
  const e = useEngine()
  const now = Date.now()
  const [ref, size] = useSize<HTMLDivElement>()
  const [sel, setSel] = useState<string>('')
  const layerRef = useRef<HTMLDivElement>(null)
  const nodeRefs = useRef(new Map<string, { ring: SVGPathElement | null; body: SVGGElement | null }>())
  const posRef = useRef(new Map<string, Pos>())

  const agents = [...e.agents.values()]
  const main = agents.find((a) => a.role === 'main')
  const engineers = agents.filter((a) => a !== main)
  const lastId = e.calls[e.calls.length - 1]?.id ?? 0
  const extras = useAgentExtras(e.calls, lastId)

  // ---------- layout ----------
  const W = size.width
  const H = size.height
  const cx = W / 2
  const cy = H / 2 + 8
  const n = engineers.length
  const twoRings = n > 12
  const R = Math.max(60, Math.min(W * 0.36, H * 0.34))
  const nodeR = Math.max(17, Math.min(28, (R * Math.PI) / Math.max(n, 6) / (twoRings ? 1.2 : 2.1)))
  const mainR = Math.max(30, Math.min(46, R * 0.26))

  // distance between neighbouring nodes decides how much label text fits
  const roomy = (2 * Math.PI * (twoRings ? R * 0.66 : R)) / Math.max(1, twoRings ? n / 2 : n) > 118

  const pos = new Map<string, Pos>()
  if (main) pos.set(main.id, { x: cx, y: cy, r: mainR })
  engineers.forEach((a, i) => {
    const ang = -Math.PI / 2 + (i / Math.max(1, n)) * Math.PI * 2
    const rr = twoRings && i % 2 ? R * 0.66 : R
    pos.set(a.id, { x: cx + rr * Math.cos(ang), y: cy + rr * Math.sin(ang), r: nodeR })
  })
  posRef.current = pos

  // ---------- per-call effects (imperative, no re-render) ----------
  const onCall = useCallback((c: ToolCall) => {
    const layer = layerRef.current
    const p = posRef.current.get(c.agentId)
    if (!layer || !p) return
    const t = tool(c.toolId)
    const node = nodeRefs.current.get(c.agentId)
    if (node?.ring) {
      node.ring.style.stroke = t.color
      node.ring.animate(
        [
          { opacity: 0.95, transform: 'scale(1)' },
          { opacity: 0, transform: 'scale(1.85)' },
        ],
        { duration: 900, easing: 'cubic-bezier(.2,.6,.3,1)' },
      )
    }
    node?.body?.animate([{ transform: 'scale(1)' }, { transform: 'scale(1.13)' }, { transform: 'scale(1)' }], {
      duration: 380,
      easing: 'ease-out',
    })
    if (layer.childElementCount > 48) return

    const mainPos = posRef.current.get('main')
    let dx = p.x - (mainPos?.x ?? p.x)
    let dy = p.y - (mainPos?.y ?? p.y)
    const len = Math.hypot(dx, dy)
    if (len < 1) {
      const a = -Math.PI / 2 + (Math.random() - 0.5) * 1.6
      dx = Math.cos(a)
      dy = Math.sin(a)
    } else {
      const jitter = (Math.random() - 0.5) * 0.7
      const a = Math.atan2(dy, dx) + jitter
      dx = Math.cos(a)
      dy = Math.sin(a)
    }

    // label pop
    const pop = document.createElement('div')
    pop.className = 'sw-pop'
    const dot = document.createElement('i')
    dot.style.background = t.color
    const label = document.createElement('b')
    label.textContent = t.label
    label.style.color = t.color
    const arg = document.createElement('em')
    arg.textContent = tail(c.arg, 22)
    pop.append(dot, label, arg)
    layer.appendChild(pop)
    const sx = p.x + dx * (p.r + 16)
    const sy = p.y + dy * (p.r + 16)
    const ex = sx + dx * 46
    const ey = sy + dy * 46
    // keep the label inside the card (labels are ~160px wide)
    const lw = layer.clientWidth
    const lh = layer.clientHeight
    const cxl = (x: number) => Math.max(84, Math.min(lw - 84, x))
    const cyl = (y: number) => Math.max(14, Math.min(lh - 14, y))
    const at = (x: number, y: number, s: number) =>
      `translate(${cxl(x).toFixed(1)}px, ${cyl(y).toFixed(1)}px) translate(-50%, -50%) scale(${s})`
    pop
      .animate(
        [
          { transform: at(sx, sy, 0.6), opacity: 0 },
          { transform: at(sx + dx * 10, sy + dy * 10, 1), opacity: 1, offset: 0.14 },
          { transform: at(ex - dx * 10, ey - dy * 10, 1), opacity: 1, offset: 0.7 },
          { transform: at(ex, ey, 0.96), opacity: 0 },
        ],
        { duration: 1700, easing: 'cubic-bezier(.2,.7,.4,1)' },
      )
      .finished.then(() => pop.remove(), () => pop.remove())

    // spark travelling back to main along the edge
    if (mainPos && len > 1) {
      const spark = document.createElement('div')
      spark.className = 'sw-spark'
      spark.style.background = t.color
      spark.style.boxShadow = `0 0 8px ${t.color}`
      layer.appendChild(spark)
      spark
        .animate(
          [
            { transform: `translate(${p.x}px, ${p.y}px) scale(0.6)`, opacity: 0 },
            { transform: `translate(${p.x + (mainPos.x - p.x) * 0.2}px, ${p.y + (mainPos.y - p.y) * 0.2}px) scale(1)`, opacity: 1, offset: 0.2 },
            { transform: `translate(${mainPos.x}px, ${mainPos.y}px) scale(0.5)`, opacity: 0.2 },
          ],
          { duration: 850, easing: 'cubic-bezier(.5,0,.6,1)' },
        )
        .finished.then(() => spark.remove(), () => spark.remove())
    }
  }, [])
  useOnCall(onCall)

  // ---------- header numbers ----------
  const activeCount = agents.filter((a) => now - a.lastAt < ACTIVE_MS).length
  let perMin = 0
  for (let i = e.calls.length - 1; i >= 0 && now - e.calls[i].t < 60_000; i--) perMin++
  const totalTokens = agents.reduce((s, a) => s + a.tokens, 0)

  const setNodeRef = (id: string, key: 'ring' | 'body') => (el: SVGPathElement | SVGGElement | null) => {
    let r = nodeRefs.current.get(id)
    if (!r) {
      r = { ring: null, body: null }
      nodeRefs.current.set(id, r)
    }
    if (key === 'ring') r.ring = el as SVGPathElement | null
    else r.body = el as SVGGElement | null
  }

  const toggleSel = (id: string) => setSel((s) => (s === id ? '' : id))

  const renderNode = (a: AgentInfo) => {
    const p = pos.get(a.id)
    if (!p) return null
    const on = now - a.lastAt < ACTIVE_MS
    const isMain = a === main
    const last = a.lastToolId ? tool(a.lastToolId) : undefined
    const icon = Math.round(p.r * 0.9)
    const badgeX = p.r * 0.78
    const badgeY = -p.r * 0.72
    return (
      <g
        key={a.id}
        className={`sw-node${on ? ' on' : ''}${isMain ? ' main' : ''}${sel === a.id ? ' sel' : ''}`}
        transform={`translate(${p.x.toFixed(1)} ${p.y.toFixed(1)})`}
        onClick={() => toggleSel(a.id)}
      >
        <path ref={setNodeRef(a.id, 'ring')} className="ring" d={hexPath(p.r + 3)} />
        <g ref={setNodeRef(a.id, 'body')} className="body">
          <path className="hex" d={hexPath(p.r)} />
          {isMain && <path d={hexPath(p.r - 6)} fill="none" stroke="var(--line)" strokeDasharray="2 3" />}
          <Bug className="bug" x={-icon / 2} y={-icon / 2} width={icon} height={icon} strokeWidth={1.6} />
        </g>
        {last && !isMain && (
          <g transform={`translate(${badgeX.toFixed(1)} ${badgeY.toFixed(1)})`}>
            <circle r={8.5} fill="#fff" stroke={last.color} strokeWidth={1.2} />
            <ToolIcon toolId={last.id} size={10} x={-5} y={-5} color={last.color} />
          </g>
        )}
        <text className="name" y={p.r + 15}>
          {isMain ? 'main' : shortName(a.id)}
        </text>
        <text className="sub" y={p.r + 27}>
          {isMain
            ? `${compact(totalTokens)} tok · ${n} eng`
            : `${a.calls}${roomy ? ' calls' : ''} · ${on ? 'now' : ago(a.lastAt, now).replace(' ago', '')}`}
        </text>
      </g>
    )
  }

  const ticks = useMemo(() => Array.from({ length: 72 }, (_, i) => (i / 72) * Math.PI * 2), [])

  return (
    <div className="pg">
      <div className="pg-head">
        <div className="pg-title">
          <b>
            <Hexagon size={16} strokeWidth={1.8} /> Swarm
          </b>
          <span>main + {n} engineers · live tool calls</span>
        </div>
        <div className="pg-stats">
          <div className="card pg-stat">
            <span>Agents</span>
            <b>{agents.length}</b>
          </div>
          <div className="card pg-stat hot">
            <span>Active now</span>
            <b>{activeCount}</b>
          </div>
          <div className="card pg-stat">
            <span>Calls / min</span>
            <b>{perMin}</b>
          </div>
          <div className="card pg-stat">
            <span>Tokens</span>
            <b>{compact(totalTokens)}</b>
          </div>
        </div>
      </div>

      <div className="sw-main">
        <div className="card sw-graph" ref={ref}>
          {W > 0 && (
            <svg className="sw-svg" width={W} height={H}>
              <circle className="sw-orbit" cx={cx} cy={cy} r={R} />
              {twoRings && <circle className="sw-orbit" cx={cx} cy={cy} r={R * 0.66} />}
              <circle cx={cx} cy={cy} r={R + 26} fill="none" stroke="var(--line)" />
              {ticks.map((a, i) => {
                const r1 = R + 26
                const r2 = R + (i % 6 === 0 ? 34 : 30)
                return (
                  <line
                    key={i}
                    className="sw-tick"
                    x1={cx + r1 * Math.cos(a)}
                    y1={cy + r1 * Math.sin(a)}
                    x2={cx + r2 * Math.cos(a)}
                    y2={cy + r2 * Math.sin(a)}
                    strokeWidth={i % 6 === 0 ? 1.2 : 0.8}
                  />
                )
              })}
              {engineers.map((a) => {
                const p = pos.get(a.id)!
                const on = now - a.lastAt < ACTIVE_MS
                // stop the edge at the hexagon rims
                const dx = p.x - cx
                const dy = p.y - cy
                const L = Math.hypot(dx, dy) || 1
                return (
                  <line
                    key={a.id}
                    className={`sw-edge${on ? ' on' : ''}`}
                    x1={cx + (dx / L) * (mainR + 4)}
                    y1={cy + (dy / L) * (mainR + 4)}
                    x2={p.x - (dx / L) * (p.r + 4)}
                    y2={p.y - (dy / L) * (p.r + 4)}
                  />
                )
              })}
              {engineers.map(renderNode)}
              {main && renderNode(main)}
            </svg>
          )}
          <div className="sw-layer" ref={layerRef} />
          <div className="sw-legend">
            <span>
              <i className="live-pip on" /> calling a tool
            </span>
            <span>
              <i className="live-pip" /> idle
            </span>
            <span>badge = last tool</span>
          </div>
          {agents.length === 0 && <div className="pg-empty">No agents yet.</div>}
        </div>

        <div className="card pg-card">
          <div className="pc-head">
            <i className="sq" />
            <span>Agents</span>
            <span className="grow" />
            <span className="meta">
              {activeCount}/{agents.length} active
            </span>
          </div>
          <div className="pc-body scroll">
            <div className="sw-list">
              {[...(main ? [main] : []), ...engineers].map((a) => {
                const x = extras.get(a.id)
                const on = now - a.lastAt < ACTIVE_MS
                const last = x?.last
                const total = x ? x.mix.reduce((s, m) => s + m.n, 0) : 0
                return (
                  <button
                    key={a.id}
                    className={`sw-agent${on ? ' on' : ''}${sel === a.id ? ' sel' : ''}`}
                    onClick={() => toggleSel(a.id)}
                  >
                    <div className="sw-agent-top">
                      <Bug size={13} strokeWidth={1.7} color={on ? 'var(--amber-ink)' : a.role === 'main' ? 'var(--ink)' : 'var(--faint)'} />
                      <b>{agentName(a.id)}</b>
                      <span className="role">{a.role}</span>
                      <i className={`live-pip${on ? ' on' : ''}`} />
                    </div>
                    <div className="sw-agent-nums">
                      <span>
                        <small>uptime</small>
                        {duration(now - a.startedAt)}
                      </span>
                      <span>
                        <small>tokens</small>
                        {compact(a.tokens)}
                      </span>
                      <span>
                        <small>calls</small>
                        <span className="nowrap">
                          {a.calls}
                          {x && x.recent > 0 && <em> · {x.recent}/m</em>}
                        </span>
                      </span>
                    </div>
                    {total > 0 && (
                      <div className="sw-mix" title={x!.mix.map((m) => `${tool(m.id).label} ${m.n}`).join(' · ')}>
                        {x!.mix.map((m) => (
                          <i key={m.id} style={{ flex: m.n, background: tool(m.id).color }} />
                        ))}
                      </div>
                    )}
                    <div className="sw-agent-last">
                      {last ? (
                        <>
                          <ToolIcon toolId={last.toolId} size={12} color={tool(last.toolId).color} style={{ flex: 'none' }} />
                          <b style={{ color: tool(last.toolId).color, flex: 'none' }}>{tool(last.toolId).label}</b>
                          <span title={last.arg}>{last.arg}</span>
                        </>
                      ) : (
                        <span>{a.role === 'main' ? `orchestrating ${n} engineers` : a.lastToolId ? `last: ${tool(a.lastToolId).label}` : 'waiting for first call…'}</span>
                      )}
                    </div>
                  </button>
                )
              })}
            </div>
          </div>
        </div>
      </div>
    </div>
  )
}

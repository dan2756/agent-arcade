import { memo, useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { Copy, Footprints, Pause, Play, Search, Users, X } from 'lucide-react'
import { engine, useEngine, type ToolCall } from '../engine/engine'
import { TOOLS, slotLabel, tool } from '../engine/tools'
import { ToolIcon } from '../ui/ToolIcon'
import { ago, pad2 } from '../ui/format'
import { useSize } from '../ui/useSize'
import './pages.css'

const ROW_CAP = 300
const WINDOW_MS = 120_000
const NEW_MS = 1400

function agentName(id: string) {
  if (id === 'main') return 'main'
  const m = /^eng-(\d+)$/.exec(id)
  if (m) return `engineer ${pad2(Number(m[1]))}`
  return `agent ${id.replace(/^sub-/, '').slice(0, 6)}`
}

function agentShort(id: string) {
  if (id === 'main') return 'main'
  const m = /^eng-(\d+)$/.exec(id)
  if (m) return `eng-${pad2(Number(m[1]))}`
  return id.replace(/^sub-/, '').slice(0, 6)
}

function clock(t: number) {
  const d = new Date(t)
  return `${pad2(d.getHours())}:${pad2(d.getMinutes())}:${pad2(d.getSeconds())}`
}
const millis = (t: number) => '.' + String(new Date(t).getMilliseconds()).padStart(3, '0')

// ---------- timeline strip (canvas, drawn every frame from engine.calls) ----------
interface StripState {
  hidden: Set<string>
  agent: string
  selected?: number
  frozenAt?: number
}

function Timeline({ state, onPick }: { state: StripState; onPick: (c: ToolCall) => void }) {
  const [wrapRef, size] = useSize<HTMLDivElement>()
  const canvasRef = useRef<HTMLCanvasElement>(null)
  const stateRef = useRef(state)
  stateRef.current = state

  const PAD_L = 8
  const PAD_R = 34
  const PAD_T = 8
  const PAD_B = 16

  useEffect(() => {
    const cv = canvasRef.current
    if (!cv || !size.width) return
    const dpr = window.devicePixelRatio || 1
    cv.width = Math.round(size.width * dpr)
    cv.height = Math.round(size.height * dpr)
    const ctx = cv.getContext('2d')!
    let raf = 0
    const draw = () => {
      raf = requestAnimationFrame(draw)
      const W = size.width
      const H = size.height
      const now = Date.now()
      const st = stateRef.current
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0)
      ctx.clearRect(0, 0, W, H)
      const plotW = W - PAD_L - PAD_R
      const plotH = H - PAD_T - PAD_B
      const xOf = (t: number) => PAD_L + plotW * (1 - (now - t) / WINDOW_MS)
      // grid: every 15 s, labelled every 30 s (lines drift left with time)
      ctx.font = '9.5px "JetBrains Mono", ui-monospace, monospace'
      ctx.textBaseline = 'alphabetic'
      for (let s = 0; s <= WINDOW_MS / 1000; s += 15) {
        const x = PAD_L + plotW * (1 - s / (WINDOW_MS / 1000))
        ctx.strokeStyle = s === 0 ? 'rgba(231,176,58,0.8)' : s % 30 === 0 ? 'rgba(60,50,30,0.12)' : 'rgba(60,50,30,0.06)'
        ctx.lineWidth = 1
        ctx.beginPath()
        ctx.moveTo(Math.round(x) + 0.5, PAD_T - 2)
        ctx.lineTo(Math.round(x) + 0.5, PAD_T + plotH + 2)
        ctx.stroke()
        if (s % 30 === 0) {
          ctx.fillStyle = s === 0 ? '#b8861a' : '#b9b3a6'
          const label = s === 0 ? 'now' : s % 60 === 0 ? `-${s / 60}m` : `-${Math.floor(s / 60) ? Math.floor(s / 60) + 'm' : ''}${s % 60}s`
          ctx.textAlign = s === 0 ? 'left' : 'center'
          ctx.fillText(label, s === 0 ? x + 4 : x, H - 4)
        }
      }
      // frozen marker
      if (st.frozenAt && now - st.frozenAt < WINDOW_MS) {
        const x = xOf(st.frozenAt)
        ctx.fillStyle = 'rgba(231,176,58,0.10)'
        ctx.fillRect(x, PAD_T - 2, PAD_L + plotW - x, plotH + 4)
        ctx.strokeStyle = 'rgba(184,134,26,0.7)'
        ctx.setLineDash([3, 3])
        ctx.beginPath()
        ctx.moveTo(Math.round(x) + 0.5, PAD_T - 2)
        ctx.lineTo(Math.round(x) + 0.5, PAD_T + plotH + 2)
        ctx.stroke()
        ctx.setLineDash([])
      }
      // dots: one lane per tool slot
      const calls = engine.calls
      let sel: { x: number; y: number; c: string } | undefined
      for (let i = calls.length - 1; i >= 0; i--) {
        const c = calls[i]
        const age = now - c.t
        if (age > WINDOW_MS) break
        const t = tool(c.toolId)
        const x = xOf(c.t)
        const y = PAD_T + ((t.slot - 1) / (TOOLS.length - 1)) * plotH
        const dim = st.hidden.has(c.toolId) || (st.agent && c.agentId !== st.agent)
        ctx.globalAlpha = dim ? 0.12 : age < 900 ? 1 : 0.85
        ctx.fillStyle = t.color
        ctx.beginPath()
        ctx.arc(x, y, age < 600 ? 4.5 - age / 300 : 2.6, 0, Math.PI * 2)
        ctx.fill()
        if (c.id === st.selected) sel = { x, y, c: t.color }
      }
      ctx.globalAlpha = 1
      if (sel) {
        ctx.strokeStyle = '#26241f'
        ctx.lineWidth = 1.5
        ctx.beginPath()
        ctx.arc(sel.x, sel.y, 6, 0, Math.PI * 2)
        ctx.stroke()
      }
    }
    draw()
    return () => cancelAnimationFrame(raf)
  }, [size.width, size.height])

  const onClick = (ev: React.MouseEvent<HTMLCanvasElement>) => {
    const r = ev.currentTarget.getBoundingClientRect()
    const mx = ev.clientX - r.left
    const my = ev.clientY - r.top
    const now = Date.now()
    const plotW = size.width - PAD_L - PAD_R
    const plotH = size.height - PAD_T - PAD_B
    let best: ToolCall | undefined
    let bestD = 12 * 12
    for (let i = engine.calls.length - 1; i >= 0; i--) {
      const c = engine.calls[i]
      if (now - c.t > WINDOW_MS) break
      const x = PAD_L + plotW * (1 - (now - c.t) / WINDOW_MS)
      const y = PAD_T + ((tool(c.toolId).slot - 1) / (TOOLS.length - 1)) * plotH
      const d = (x - mx) ** 2 + (y - my) ** 2
      if (d < bestD) {
        bestD = d
        best = c
      }
    }
    if (best) onPick(best)
  }

  return (
    <div className="pc-body" ref={wrapRef}>
      <canvas ref={canvasRef} onClick={onClick} />
    </div>
  )
}

// ---------- table rows ----------
const Row = memo(function Row({
  c,
  selected,
  fresh,
  onSelect,
}: {
  c: ToolCall
  selected: boolean
  fresh: boolean
  onSelect: (c: ToolCall) => void
}) {
  const t = tool(c.toolId)
  return (
    <tr className={`${selected ? 'sel' : ''}${fresh ? ' new' : ''}`} onClick={() => onSelect(c)}>
      <td className="tr-time">
        {clock(c.t)}
        <small>{millis(c.t)}</small>
      </td>
      <td className="fl-agent">{agentShort(c.agentId)}</td>
      <td className="tr-slot">{slotLabel(t)}</td>
      <td>
        <span className="tr-tool" style={{ color: t.color }}>
          <ToolIcon toolId={t.id} size={12} />
          {t.label}
        </span>
      </td>
      <td className="tr-arg" title={c.arg}>
        {c.arg}
      </td>
      <td className="num c-tok muted">{c.tokens || '—'}</td>
    </tr>
  )
})

export default function TracesPage() {
  const e = useEngine()
  const now = Date.now()
  const [follow, setFollow] = useState(true)
  const [snapshot, setSnapshot] = useState<{ calls: ToolCall[]; at: number; lastId: number } | null>(null)
  const [hidden, setHidden] = useState<Set<string>>(() => new Set())
  const [query, setQuery] = useState('')
  const [agent, setAgent] = useState('')
  const [selected, setSelected] = useState<ToolCall | null>(null)
  const bodyRef = useRef<HTMLDivElement>(null)

  const lastId = e.calls[e.calls.length - 1]?.id ?? 0
  const source = follow || !snapshot ? e.calls : snapshot.calls
  const sourceKey = follow || !snapshot ? lastId : snapshot.lastId

  const q = query.trim().toLowerCase()
  const rows = useMemo(() => {
    const out: ToolCall[] = []
    for (let i = source.length - 1; i >= 0 && out.length < ROW_CAP; i--) {
      const c = source[i]
      if (hidden.has(c.toolId)) continue
      if (agent && c.agentId !== agent) continue
      if (q && !c.arg.toLowerCase().includes(q) && !tool(c.toolId).label.toLowerCase().includes(q)) continue
      out.push(c)
    }
    return out
  }, [source, sourceKey, hidden, agent, q])

  const toolCounts = useMemo(() => {
    const m = new Map<string, number>()
    for (const c of e.calls) m.set(c.toolId, (m.get(c.toolId) ?? 0) + 1)
    return m
  }, [e.calls, lastId])

  const freeze = useCallback(() => {
    setFollow(false)
    setSnapshot({ calls: engine.calls.slice(), at: Date.now(), lastId: engine.calls[engine.calls.length - 1]?.id ?? 0 })
  }, [])
  const resume = useCallback(() => {
    setFollow(true)
    setSnapshot(null)
    bodyRef.current?.scrollTo({ top: 0 })
  }, [])

  const onScroll = () => {
    const el = bodyRef.current
    if (follow && el && el.scrollTop > 60) freeze()
  }

  const toggleTool = (id: string) =>
    setHidden((h) => {
      const n = new Set(h)
      if (n.has(id)) n.delete(id)
      else n.add(id)
      return n
    })
  const solo = (id: string) => setHidden(new Set(TOOLS.filter((t) => t.id !== id).map((t) => t.id)))

  const newSince = snapshot ? e.calls.filter((c) => c.id > snapshot.lastId).length : 0
  const agents = [...e.agents.values()]
  const chipTools = TOOLS.filter((t) => (toolCounts.get(t.id) ?? 0) > 0 || hidden.has(t.id))

  const onSelect = useCallback((c: ToolCall) => setSelected((s) => (s?.id === c.id ? null : c)), [])

  return (
    <div className="pg">
      <div className="pg-head">
        <div className="pg-title">
          <b>
            <Footprints size={16} strokeWidth={1.8} /> Traces
          </b>
          <span>every tool call, newest first</span>
        </div>
        <div className="pg-stats">
          <div className="card pg-stat">
            <span>In window</span>
            <b>{e.calls.length}</b>
          </div>
          <div className="card pg-stat">
            <span>Last 2 min</span>
            <b>{countSince(e.calls, now - WINDOW_MS)}</b>
          </div>
          <div className="card pg-stat">
            <span>Session total</span>
            <b>{e.totals.calls.toLocaleString('en-US')}</b>
          </div>
        </div>
      </div>

      <div className="card pg-card tr-strip">
        <div className="pc-head">
          <i className="sq" />
          <span>Timeline</span>
          <span className="meta">last 2 min · one lane per tool slot</span>
          <span className="grow" />
          <span className="meta">click a dot to inspect</span>
        </div>
        <Timeline state={{ hidden, agent, selected: selected?.id, frozenAt: snapshot?.at }} onPick={setSelected} />
      </div>

      <div className="tr-bar">
        <label className="pg-input search">
          <Search size={12} />
          <input value={query} onChange={(ev) => setQuery(ev.target.value)} placeholder="Search arguments…" spellCheck={false} />
          {query && (
            <button className="x" onClick={() => setQuery('')} aria-label="Clear search">
              <X size={12} />
            </button>
          )}
        </label>
        <label className="pg-input agent">
          <Users size={12} />
          <select value={agent} onChange={(ev) => setAgent(ev.target.value)}>
            <option value="">All agents</option>
            {agents.map((a) => (
              <option key={a.id} value={a.id}>
                {agentName(a.id)}
              </option>
            ))}
          </select>
        </label>
        <button className={`pg-btn${follow ? ' on' : ''}`} onClick={follow ? freeze : resume} title={follow ? 'Freeze the list to read it' : 'Resume following live calls'}>
          {follow ? (
            <>
              <i className="live-pip on" /> Following live <Pause size={11} />
            </>
          ) : (
            <>
              <Play size={11} /> Paused
              {newSince > 0 && <span className="badge">+{newSince}</span>}
            </>
          )}
        </button>
        <span className="count">
          {rows.length}
          {rows.length >= ROW_CAP ? '+' : ''} rows
          {hidden.size > 0 && ` · ${hidden.size} tools hidden`}
        </span>
      </div>

      <div className="tr-chips">
        <button className="tr-chip ctl" onClick={() => setHidden(new Set())}>
          all
        </button>
        <button className="tr-chip ctl" onClick={() => setHidden(new Set(TOOLS.map((t) => t.id)))}>
          none
        </button>
        {chipTools.map((t) => {
          const off = hidden.has(t.id)
          return (
            <button
              key={t.id}
              className={`tr-chip${off ? ' off' : ''}`}
              onClick={() => toggleTool(t.id)}
              onDoubleClick={() => solo(t.id)}
              title={`${t.label} · ${slotLabel(t)} — click to toggle, double-click to solo`}
            >
              <ToolIcon toolId={t.id} size={11} color={t.color} />
              {t.label}
              <small>{toolCounts.get(t.id) ?? 0}</small>
            </button>
          )
        })}
      </div>

      <div className="tr-main">
        <div className="card pg-card">
          <div className="pc-body scroll" ref={bodyRef} onScroll={onScroll}>
            <table className="pg-table tr-table">
              <colgroup>
                <col style={{ width: 104 }} />
                <col style={{ width: 70 }} />
                <col style={{ width: 62 }} />
                <col style={{ width: 118 }} />
                <col />
                <col className="c-tok" style={{ width: 54 }} />
              </colgroup>
              <thead>
                <tr>
                  <th>Time</th>
                  <th>Agent</th>
                  <th>Slot</th>
                  <th>Tool</th>
                  <th>Argument</th>
                  <th className="num c-tok">Tok</th>
                </tr>
              </thead>
              <tbody>
                {rows.map((c) => (
                  <Row key={c.id} c={c} selected={selected?.id === c.id} fresh={follow && now - c.t < NEW_MS} onSelect={onSelect} />
                ))}
              </tbody>
            </table>
            {rows.length === 0 && <div className="pg-empty">{e.calls.length ? 'No calls match the filters.' : 'Waiting for tool calls…'}</div>}
          </div>
        </div>

        <aside className={`card pg-card tr-side${selected ? '' : ' idle'}`}>
          <div className="pc-head">
            <i className="sq" />
            <span>{selected ? `Call #${selected.id}` : 'Details'}</span>
            <span className="grow" />
            {selected && (
              <button className="pg-input x" style={{ border: 0, padding: 0, height: 'auto' }} onClick={() => setSelected(null)} aria-label="Close details">
                <X size={13} />
              </button>
            )}
          </div>
          <div className="pc-body scroll">
            {selected ? <Detail c={selected} now={now} onSelect={setSelected} /> : <Overview calls={e.calls} lastId={lastId} now={now} />}
          </div>
        </aside>
      </div>
    </div>
  )
}

function countSince(calls: ToolCall[], since: number) {
  let n = 0
  for (let i = calls.length - 1; i >= 0 && calls[i].t >= since; i--) n++
  return n
}

function Detail({ c, now, onSelect }: { c: ToolCall; now: number; onSelect: (c: ToolCall) => void }) {
  const t = tool(c.toolId)
  const calls = engine.calls
  const [copied, setCopied] = useState(false)

  const idx = calls.findIndex((x) => x.id === c.id)
  const sameAgent: ToolCall[] = []
  if (idx >= 0) {
    const before: ToolCall[] = []
    for (let i = idx - 1; i >= 0 && before.length < 3; i--) if (calls[i].agentId === c.agentId) before.push(calls[i])
    const after: ToolCall[] = []
    for (let i = idx + 1; i < calls.length && after.length < 3; i++) if (calls[i].agentId === c.agentId) after.push(calls[i])
    sameAgent.push(...after.reverse(), c, ...before)
  }
  const fileTouches = c.file ? calls.filter((x) => x.file === c.file).length : 0

  const copy = () => {
    navigator.clipboard?.writeText(c.arg).then(
      () => {
        setCopied(true)
        setTimeout(() => setCopied(false), 1200)
      },
      () => undefined,
    )
  }

  return (
    <div className="tr-detail">
      <div className="tr-detail-tool">
        <div className="ic" style={{ background: `color-mix(in srgb, ${t.color} 14%, #fff)`, color: t.color }}>
          <ToolIcon toolId={t.id} size={20} />
        </div>
        <div>
          <b style={{ color: t.color }}>{t.label}</b>
          <span>
            {slotLabel(t)} · {ago(c.t, now)}
          </span>
        </div>
      </div>
      <dl className="tr-kv">
        <dt>Time</dt>
        <dd>
          {clock(c.t)}
          <span className="muted">{millis(c.t)}</span>
        </dd>
        <dt>Agent</dt>
        <dd>{agentName(c.agentId)}</dd>
        <dt>Tokens</dt>
        <dd>{c.tokens || '—'}</dd>
        {c.file && (
          <>
            <dt>File</dt>
            <dd title={c.file}>
              {c.file.split(/[\\/]/).pop()} <span className="muted">×{fileTouches}</span>
            </dd>
          </>
        )}
      </dl>
      <div className="tr-sec">
        <span>
          Argument
          <button className="pg-btn" style={{ height: 20, padding: '0 6px', fontSize: 10 }} onClick={copy}>
            <Copy size={10} /> {copied ? 'copied' : 'copy'}
          </button>
        </span>
        <pre className="tr-pre">{c.arg || '—'}</pre>
      </div>
      {sameAgent.length > 1 && (
        <div className="tr-sec">
          <span>{agentShort(c.agentId)} · around this call</span>
          {sameAgent.map((x) => {
            const xt = tool(x.toolId)
            return (
              <button key={x.id} className={`tr-mini${x.id === c.id ? ' cur' : ''}`} onClick={() => onSelect(x)}>
                <ToolIcon toolId={xt.id} size={12} color={xt.color} />
                <span>
                  <b style={{ color: xt.color, fontWeight: 600 }}>{xt.label}</b> {x.arg}
                </span>
                <small>{clock(x.t).slice(3)}</small>
              </button>
            )
          })}
        </div>
      )}
    </div>
  )
}

function Overview({ calls, lastId, now }: { calls: ToolCall[]; lastId: number; now: number }) {
  const sec = Math.floor(now / 1000)
  const top = useMemo(() => {
    const m = new Map<string, number>()
    const since = Date.now() - WINDOW_MS
    for (let i = calls.length - 1; i >= 0 && calls[i].t >= since; i--) m.set(calls[i].toolId, (m.get(calls[i].toolId) ?? 0) + 1)
    return [...m.entries()].sort((a, b) => b[1] - a[1]).slice(0, 10)
  }, [calls, lastId, sec])
  const max = top[0]?.[1] ?? 1
  return (
    <div className="tr-detail">
      <div className="tr-sec">
        <span>Top tools · last 2 min</span>
        {top.map(([id, n]) => {
          const t = tool(id)
          return (
            <div key={id} className="tr-topbar">
              <ToolIcon toolId={id} size={12} color={t.color} />
              <span>{t.label}</span>
              <i style={{ width: `${(n / max) * 100}%`, background: t.color }} />
              <small>{n}</small>
            </div>
          )
        })}
        {top.length === 0 && <div className="muted">No calls yet.</div>}
      </div>
      <div className="muted" style={{ fontSize: 10.5, lineHeight: 1.6 }}>
        Click a row or a timeline dot to inspect a call. Scroll down or press <b>Following live</b> to freeze the list; double-click a tool chip to solo it.
      </div>
    </div>
  )
}

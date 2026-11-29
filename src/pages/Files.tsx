import { memo, useMemo, useState } from 'react'
import { ArrowDown, ArrowUp, FileText, Flame, Folder, Search, X } from 'lucide-react'
import { useEngine, type ToolCall } from '../engine/engine'
import { tool } from '../engine/tools'
import { ToolIcon } from '../ui/ToolIcon'
import { ago, compact, pad2 } from '../ui/format'
import { useSize } from '../ui/useSize'
import './pages.css'

const HOT_MS = 1400
const TREEMAP_MAX = 70
const TABLE_MAX = 250

const C_READ = tool('READ').color
const C_EDIT = tool('EDIT').color
const C_WRITE = tool('WRITE').color
const C_OTHER = '#b9b3a6'

interface FileAgg {
  path: string
  name: string
  dir: string
  group: string
  reads: number
  edits: number
  writes: number
  other: number
  total: number
  lastAt: number
  lastAgent: string
  lastTool: string
}

type SortKey = 'name' | 'reads' | 'edits' | 'writes' | 'total' | 'lastAt' | 'lastAgent'

function agentShort(id: string) {
  if (id === 'main') return 'main'
  const m = /^eng-(\d+)$/.exec(id)
  return m ? `eng-${pad2(Number(m[1]))}` : id.length > 12 ? id.slice(0, 11) + '…' : id
}

function aggregate(calls: ToolCall[]): FileAgg[] {
  const map = new Map<string, FileAgg>()
  for (const c of calls) {
    if (!c.file) continue
    let f = map.get(c.file)
    if (!f) {
      const norm = c.file.replace(/\\/g, '/')
      const parts = norm.split('/')
      const name = parts.pop() ?? norm
      f = {
        path: c.file,
        name,
        dir: parts.join('/'),
        group: parts.slice(0, Math.min(2, parts.length)).join('/') || '.',
        reads: 0,
        edits: 0,
        writes: 0,
        other: 0,
        total: 0,
        lastAt: 0,
        lastAgent: c.agentId,
        lastTool: c.toolId,
      }
      map.set(c.file, f)
    }
    if (c.toolId === 'READ') f.reads++
    else if (c.toolId === 'EDIT' || c.toolId === 'FORMAT' || c.toolId === 'NOTEBOOK') f.edits++
    else if (c.toolId === 'WRITE') f.writes++
    else f.other++
    f.total++
    if (c.t >= f.lastAt) {
      f.lastAt = c.t
      f.lastAgent = c.agentId
      f.lastTool = c.toolId
    }
  }
  return [...map.values()]
}

// ---------- squarified treemap ----------
interface Rect {
  x: number
  y: number
  w: number
  h: number
}

function squarify<T>(items: { v: number; d: T }[], box: Rect): (Rect & { d: T })[] {
  const out: (Rect & { d: T })[] = []
  const total = items.reduce((a, b) => a + b.v, 0)
  if (!total || box.w <= 1 || box.h <= 1) return out
  const scale = (box.w * box.h) / total
  const rest = items.map((i) => ({ a: i.v * scale, d: i.d })).sort((a, b) => b.a - a.a)
  let { x, y, w, h } = box
  let row: typeof rest = []
  const worst = (r: typeof rest, side: number) => {
    let s = 0
    let max = 0
    let min = Infinity
    for (const it of r) {
      s += it.a
      max = Math.max(max, it.a)
      min = Math.min(min, it.a)
    }
    return Math.max((side * side * max) / (s * s), (s * s) / (side * side * min))
  }
  const flush = () => {
    const s = row.reduce((a, b) => a + b.a, 0)
    if (!s) return
    if (w >= h) {
      const cw = s / h
      let cy = y
      for (const r of row) {
        const rh = r.a / cw
        out.push({ x, y: cy, w: cw, h: rh, d: r.d })
        cy += rh
      }
      x += cw
      w -= cw
    } else {
      const rh = s / w
      let cx = x
      for (const r of row) {
        const rw = r.a / rh
        out.push({ x: cx, y, w: rw, h: rh, d: r.d })
        cx += rw
      }
      y += rh
      h -= rh
    }
    row = []
  }
  let i = 0
  while (i < rest.length) {
    const side = Math.min(w, h)
    const item = rest[i]
    if (row.length === 0 || worst([...row, item], side) <= worst(row, side)) {
      row.push(item)
      i++
    } else flush()
  }
  flush()
  return out
}

function tileColor(f: FileAgg, maxTotal: number) {
  const base = f.writes >= f.edits && f.writes > 0 ? C_WRITE : f.edits > 0 ? C_EDIT : '#b4ab98'
  const pct = Math.round(8 + 26 * Math.sqrt(f.total / Math.max(1, maxTotal)))
  return `color-mix(in srgb, ${base} ${pct}%, #fdfcfa)`
}

function Treemap({
  files,
  now,
  selected,
  onPick,
}: {
  files: FileAgg[]
  now: number
  selected: string
  onPick: (filter: string) => void
}) {
  const [ref, size] = useSize<HTMLDivElement>()
  const layout = useMemo(() => {
    const top = [...files].sort((a, b) => b.total - a.total).slice(0, TREEMAP_MAX)
    const groups = new Map<string, FileAgg[]>()
    for (const f of top) {
      const g = groups.get(f.group)
      if (g) g.push(f)
      else groups.set(f.group, [f])
    }
    const maxTotal = top[0]?.total ?? 1
    const dirs = squarify(
      [...groups.entries()].map(([g, fs]) => ({ v: fs.reduce((a, b) => a + b.total, 0), d: { g, fs } })),
      { x: 0, y: 0, w: size.width, h: size.height },
    )
    return dirs.map((r) => {
      const pad = 3
      const head = r.h > 46 && r.w > 60 ? 18 : 0
      const inner = { x: pad, y: head + (head ? 0 : pad), w: r.w - 2 * pad - 2, h: r.h - head - (head ? pad : 2 * pad) - 2 }
      const tiles = squarify(
        r.d.fs.map((f) => ({ v: f.total, d: f })),
        inner,
      )
      return { ...r, head, tiles, total: r.d.fs.reduce((a, b) => a + b.total, 0), maxTotal }
    })
  }, [files, size.width, size.height])

  return (
    <div className="tm" ref={ref}>
      {layout.map((d) => (
        <div
          key={d.d.g}
          className="tm-dir"
          style={{ left: d.x + 1, top: d.y + 1, width: Math.max(0, d.w - 2), height: Math.max(0, d.h - 2) }}
        >
          {d.head > 0 && (
            <div className="tm-dir-head" onClick={() => onPick(d.d.g === '.' ? '' : d.d.g + '/')} title={`Filter to ${d.d.g}/`}>
              <Folder size={11} strokeWidth={1.8} />
              <b>{d.d.g}</b>
              <i>{d.total}</i>
            </div>
          )}
          {d.tiles.map((t) => {
            const f = t.d
            const hot = now - f.lastAt < HOT_MS
            const tw = Math.max(0, t.w - 2)
            const th = Math.max(0, t.h - 2)
            return (
              <div
                key={f.path}
                className={`tm-file${hot ? ' hot' : ''}${selected === f.path ? ' sel' : ''}`}
                style={{ left: t.x + 1, top: t.y + 1, width: tw, height: th, backgroundColor: tileColor(f, d.maxTotal) }}
                title={`${f.path}\n${f.reads} reads · ${f.edits} edits · ${f.writes} writes · ${f.other} other`}
                onClick={() => onPick(f.path)}
              >
                {tw > 44 && th > 17 && <b>{f.name}</b>}
                {tw > 44 && th > 34 && (
                  <span>
                    ×{f.total} · {ago(f.lastAt, now)}
                  </span>
                )}
                {th > 12 && (
                  <div className="tm-mix">
                    <i style={{ flex: f.reads, background: C_READ }} />
                    <i style={{ flex: f.edits, background: C_EDIT }} />
                    <i style={{ flex: f.writes, background: C_WRITE }} />
                    <i style={{ flex: f.other, background: C_OTHER }} />
                  </div>
                )}
              </div>
            )
          })}
        </div>
      ))}
    </div>
  )
}

const Row = memo(function Row({
  f,
  hot,
  maxTotal,
  lastLabel,
  onPick,
}: {
  f: FileAgg
  hot: boolean
  maxTotal: number
  lastLabel: string
  onPick: (p: string) => void
}) {
  const t = tool(f.lastTool)
  return (
    <tr className={hot ? 'hot' : ''} onDoubleClick={() => onPick(f.path)} title={f.path}>
      <td>
        <span className="fl-name">{f.name}</span>
        <span className="fl-dir">{f.dir || '.'}</span>
      </td>
      <td className={`num${f.reads ? '' : ' zero'}`}>{f.reads}</td>
      <td className={`num${f.edits ? '' : ' zero'}`}>{f.edits}</td>
      <td className={`num${f.writes ? '' : ' zero'}`}>{f.writes}</td>
      <td className="num">
        <span className="fl-bar" style={{ width: Math.max(2, (f.total / maxTotal) * 34) }} />
        <b>{f.total}</b>
      </td>
      <td className="num">{lastLabel}</td>
      <td>
        <ToolIcon toolId={t.id} size={11} color={t.color} style={{ verticalAlign: -1, marginRight: 5 }} />
        <span className="fl-agent">{agentShort(f.lastAgent)}</span>
      </td>
    </tr>
  )
})

const COLS: { key: SortKey; label: string; num?: boolean; width: string; dot?: string }[] = [
  { key: 'name', label: 'File', width: 'auto' },
  { key: 'reads', label: 'Read', num: true, width: '50px', dot: C_READ },
  { key: 'edits', label: 'Edit', num: true, width: '48px', dot: C_EDIT },
  { key: 'writes', label: 'Wrt', num: true, width: '46px', dot: C_WRITE },
  { key: 'total', label: 'Total', num: true, width: '70px' },
  { key: 'lastAt', label: 'Last', num: true, width: '66px' },
  { key: 'lastAgent', label: 'Agent', width: '82px' },
]

export default function FilesPage() {
  const e = useEngine()
  const now = Date.now()
  const [filter, setFilter] = useState('')
  const [sort, setSort] = useState<{ key: SortKey; desc: boolean }>({ key: 'total', desc: true })

  const lastId = e.calls[e.calls.length - 1]?.id ?? 0
  const files = useMemo(() => aggregate(e.calls), [e.calls, lastId])

  const q = filter.trim().toLowerCase()
  const shown = useMemo(() => (q ? files.filter((f) => f.path.toLowerCase().includes(q)) : files), [files, q])

  const rows = useMemo(() => {
    const k = sort.key
    const dir = sort.desc ? -1 : 1
    return [...shown]
      .sort((a, b) => {
        const av = a[k]
        const bv = b[k]
        const c = typeof av === 'string' ? av.localeCompare(bv as string) : av - (bv as number)
        return c * dir || b.lastAt - a.lastAt
      })
      .slice(0, TABLE_MAX)
  }, [shown, sort])

  const hottest = useMemo(() => files.reduce<FileAgg | undefined>((m, f) => (!m || f.total > m.total ? f : m), undefined), [files])
  const active60 = files.filter((f) => now - f.lastAt < 60_000).length
  const winEdits = files.reduce((a, f) => a + f.edits + f.writes, 0)
  const maxTotal = Math.max(1, ...shown.map((f) => f.total))

  const onSort = (key: SortKey) =>
    setSort((s) => (s.key === key ? { key, desc: !s.desc } : { key, desc: key !== 'name' && key !== 'lastAgent' }))
  const pick = (p: string) => setFilter((cur) => (cur === p ? '' : p))

  return (
    <div className="pg">
      <div className="pg-head">
        <div className="pg-title">
          <b>
            <FileText size={16} strokeWidth={1.8} /> Files
          </b>
          <span>what the swarm is touching · last {e.calls.length} calls</span>
        </div>
        <div className="pg-stats">
          <div className="card pg-stat">
            <span>Files touched</span>
            <b>{compact(e.totals.files)}</b>
          </div>
          <div className="card pg-stat">
            <span>Edits</span>
            <b>
              {compact(e.totals.edits)}
              <small>{winEdits} in view</small>
            </b>
          </div>
          <div className="card pg-stat opt">
            <span>Active · 60s</span>
            <b>{active60}</b>
          </div>
          <div className="card pg-stat wide hot" title={hottest?.path}>
            <span>
              <Flame size={10} style={{ verticalAlign: -1 }} /> Hottest file
            </span>
            <b>
              {hottest ? hottest.name : '—'}
              {hottest && <small>×{hottest.total}</small>}
            </b>
          </div>
        </div>
      </div>

      <div className="fl-main">
        <div className="card pg-card">
          <div className="pc-head">
            <i className="sq" />
            <span>Directories</span>
            <span className="meta">sized by touches</span>
            <span className="grow" />
            <span className="tm-legend">
              <span>
                <i style={{ background: C_READ }} />
                read
              </span>
              <span>
                <i style={{ background: C_EDIT }} />
                edit
              </span>
              <span>
                <i style={{ background: C_WRITE }} />
                write
              </span>
            </span>
          </div>
          <div className="pc-body">
            <Treemap files={shown} now={now} selected={filter} onPick={pick} />
            {shown.length === 0 && <div className="pg-empty">{q ? 'No files match the filter.' : 'Waiting for the first file touch…'}</div>}
          </div>
        </div>

        <div className="card pg-card">
          <div className="pc-head">
            <i className="sq" />
            <span>All files</span>
            <span className="meta">
              {shown.length}
              {q ? ` of ${files.length}` : ''}
            </span>
            <span className="grow" />
            <label className="pg-input" style={{ width: 210 }}>
              <Search size={12} />
              <input value={filter} onChange={(ev) => setFilter(ev.target.value)} placeholder="Filter path…" spellCheck={false} />
              {filter && (
                <button className="x" onClick={() => setFilter('')} aria-label="Clear filter">
                  <X size={12} />
                </button>
              )}
            </label>
          </div>
          <div className="pc-body scroll">
            <table className="pg-table">
              <colgroup>
                {COLS.map((c) => (
                  <col key={c.key} style={{ width: c.width }} />
                ))}
              </colgroup>
              <thead>
                <tr>
                  {COLS.map((c) => (
                    <th
                      key={c.key}
                      className={`sortable${c.num ? ' num' : ''}${sort.key === c.key ? ' sorted' : ''}`}
                      onClick={() => onSort(c.key)}
                    >
                      {c.dot && <i className="dot8" style={{ background: c.dot }} />}
                      {c.label}
                      {sort.key === c.key && (sort.desc ? <ArrowDown size={10} /> : <ArrowUp size={10} />)}
                    </th>
                  ))}
                </tr>
              </thead>
              <tbody>
                {rows.map((f) => (
                  <Row key={f.path} f={f} hot={now - f.lastAt < HOT_MS} maxTotal={maxTotal} lastLabel={ago(f.lastAt, now)} onPick={pick} />
                ))}
              </tbody>
            </table>
          </div>
        </div>
      </div>
    </div>
  )
}

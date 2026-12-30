import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import {
  Biohazard,
  Bug,
  CircleDashed,
  Copy,
  ExternalLink,
  Ghost,
  Hourglass,
  Maximize2,
  MessageSquareWarning,
  PackageX,
  RefreshCw,
  ShieldOff,
  SprayCan,
  SquareSlash,
} from 'lucide-react'
import { engine, useEngineValue, useOnCall, type ToolCall } from '../engine/engine'
import { countsAsEdit } from '../engine/tools'
import { ago, compact } from '../ui/format'
import './pages.css'

type Kind = 'todo' | 'stale' | 'orphan' | 'dup' | 'commented' | 'debug' | 'suppress' | 'any' | 'big'

interface Finding {
  kind: Kind
  line: number
  text: string
}
interface RotFile {
  path: string
  lines: number
  ageDays: number
  score: number
  findings: Finding[]
}
interface Report {
  name: string
  dir: string
  scannedAt: number
  ms: number
  git: boolean
  truncated: boolean
  files: number
  lines: number
  score: number
  perKloc: number
  grade: 'A' | 'B' | 'C' | 'D' | 'F'
  counts: Partial<Record<Kind | 'dep', number>>
  deps: { name: string; version: string }[]
  rotting: RotFile[]
}

const KINDS: Record<Kind, { label: string; Icon: typeof Bug; color: string }> = {
  orphan: { label: 'Unused file', Icon: Ghost, color: '#7a5fc4' },
  stale: { label: 'Stale', Icon: Hourglass, color: '#a07a2c' },
  todo: { label: 'TODO / FIXME', Icon: MessageSquareWarning, color: 'var(--amber-ink)' },
  dup: { label: 'Copy-paste', Icon: Copy, color: 'var(--blue)' },
  commented: { label: 'Commented-out code', Icon: SquareSlash, color: '#8f897c' },
  suppress: { label: 'Silenced check', Icon: ShieldOff, color: 'var(--red)' },
  debug: { label: 'Debug leftover', Icon: Bug, color: 'var(--orange)' },
  any: { label: 'any type', Icon: CircleDashed, color: '#4f8a9c' },
  big: { label: 'Long file', Icon: Maximize2, color: '#5f8a45' },
}
const KIND_ORDER = Object.keys(KINDS) as Kind[]
const DEPS = '__deps__'
const AUTO_RESCAN_MS = 4000
const TABLE_MAX = 200

const storeKey = (dir: string) => 'cromma:rot:' + dir
function lastScore(dir: string): number | undefined {
  try {
    const v = localStorage.getItem(storeKey(dir))
    return v === null ? undefined : Number(v)
  } catch {
    return undefined
  }
}
function saveScore(dir: string, score: number) {
  try {
    localStorage.setItem(storeKey(dir), String(score))
  } catch {
    /* ignore */
  }
}

const level = (score: number) => (score >= 15 ? 'bad' : score >= 6 ? 'warn' : 'ok')
const ageLabel = (d: number) => (d >= 365 ? `${(d / 365).toFixed(1).replace(/\.0$/, '')}y` : d >= 1 ? `${d}d` : 'today')
const editorLink = (dir: string, file: string, line: number) => `vscode://file/${encodeURI((dir + '/' + file).replace(/\\/g, '/'))}:${line}`

export default function RotPage() {
  // What to scan: demo scans this app's own source; live scans the selected session's folder.
  const target = useEngineValue((x) => (x.source === 'live' ? `live:${x.liveSession ?? ''}` : 'demo'))
  const [report, setReport] = useState<Report | null>(null)
  const [prev, setPrev] = useState<number | undefined>(undefined)
  const [loading, setLoading] = useState(false)
  const [error, setError] = useState('')
  const [kind, setKind] = useState<Kind | null>(null)
  const [selected, setSelected] = useState<string | null>(null)
  const [auto, setAuto] = useState(true)
  const [treated, setTreated] = useState<Set<string>>(() => new Set())
  const [, tick] = useState(0)
  const req = useRef(0)
  const rescanTimer = useRef<number | undefined>(undefined)

  const waitingForSession = target === 'live:'
  const scan = useCallback(async () => {
    if (target === 'live:') return
    const id = ++req.current
    setLoading(true)
    setError('')
    try {
      const res = await fetch('/api/rot' + (target.startsWith('live:') ? `?session=${encodeURIComponent(target.slice(5))}` : ''))
      const body = await res.json()
      if (id !== req.current) return
      if (!res.ok) throw new Error(body.error || `HTTP ${res.status}`)
      const r = body as Report
      const before = lastScore(r.dir)
      setPrev(before)
      saveScore(r.dir, r.score)
      setReport(r)
      setTreated(new Set())
      engine.award('rot-scan')
      if (before !== undefined && r.score < before) {
        engine.award('rot-cleaner')
        engine.toast('🧪 Rot is shrinking', `${r.name}: ${before - r.score} rot points cleared since the last scan.`)
      }
    } catch (err) {
      if (id === req.current) setError(err instanceof Error ? err.message : String(err))
    } finally {
      if (id === req.current) setLoading(false)
    }
  }, [target])

  useEffect(() => {
    setReport(null)
    setSelected(null)
    void scan()
  }, [scan])

  // Keep "scanned 12s ago" fresh.
  useEffect(() => {
    const t = window.setInterval(() => tick((n) => n + 1), 5000)
    return () => window.clearInterval(t)
  }, [])
  useEffect(() => () => window.clearTimeout(rescanTimer.current), [])

  // In live mode, edits by the agents treat rot: mark the file and rescan once the burst settles.
  const onCall = useCallback(
    (c: ToolCall) => {
      if (!target.startsWith('live:') || !report || !c.file || !countsAsEdit(c.toolId, c.name)) return
      const norm = c.file.replace(/\\/g, '/')
      const hit = report.rotting.find((f) => norm === f.path || norm.endsWith('/' + f.path))
      if (hit) setTreated((s) => (s.has(hit.path) ? s : new Set(s).add(hit.path)))
      if (auto) {
        window.clearTimeout(rescanTimer.current)
        rescanTimer.current = window.setTimeout(() => void scan(), AUTO_RESCAN_MS)
      }
    },
    [target, report, auto, scan],
  )
  useOnCall(onCall)

  const rows = useMemo(() => {
    const list = report?.rotting ?? []
    return (kind ? list.filter((f) => f.findings.some((x) => x.kind === kind)) : list).slice(0, TABLE_MAX)
  }, [report, kind])

  const keep = selected !== null && (selected === DEPS ? !kind && !!report?.deps.length : rows.some((r) => r.path === selected))
  const current = keep ? selected : ((report?.deps.length && !kind ? DEPS : rows[0]?.path) ?? null)
  const file = report?.rotting.find((f) => f.path === current)
  const findings = file ? (kind ? file.findings.filter((x) => x.kind === kind) : file.findings) : []
  const delta = report && prev !== undefined ? report.score - prev : 0
  const unused = (report?.counts.orphan ?? 0) + (report?.counts.dep ?? 0)
  const found = KIND_ORDER.filter((k) => report?.counts[k])
  const clean = KIND_ORDER.filter((k) => !report?.counts[k])

  return (
    <div className="pg rot">
      <div className="pg-head">
        <div className="pg-title">
          <b>
            <Biohazard size={16} strokeWidth={1.8} /> Code Rot
          </b>
          <span>
            {report
              ? `${report.name} · ${report.files} files · ${compact(report.lines)} lines · scanned ${ago(report.scannedAt)}`
              : target === 'demo'
                ? "demo mode scans this app's own code"
                : 'scans the live session’s project folder'}
          </span>
        </div>
        <div className="pg-stats">
          <div className={`card pg-stat rot-grade g-${report?.grade ?? 'none'}`} title="Rot points per 1,000 lines: A < 8, B < 16, C < 30, D < 50">
            <span>Health</span>
            <b>
              {report?.grade ?? '—'}
              {report && <small>{report.perKloc}/kloc</small>}
            </b>
          </div>
          <div className="card pg-stat" title="Weighted total of every finding">
            <span>Rot points</span>
            <b>
              {report ? compact(report.score) : '—'}
              {delta !== 0 && <small className={delta < 0 ? 'rot-down' : 'rot-up'}>{delta < 0 ? `▼ ${-delta}` : `▲ ${delta}`}</small>}
            </b>
          </div>
          <div className="card pg-stat opt">
            <span>TODO / FIXME</span>
            <b>{report?.counts.todo ?? 0}</b>
          </div>
          <div className="card pg-stat opt">
            <span>Stale files</span>
            <b>{report?.counts.stale ?? 0}</b>
          </div>
          <div className="card pg-stat">
            <span>Unused</span>
            <b>
              {unused}
              {report && <small>{report.counts.dep ?? 0} deps</small>}
            </b>
          </div>
          <div className="card pg-stat opt">
            <span>Copy-paste</span>
            <b>{report?.counts.dup ?? 0}</b>
          </div>
        </div>
      </div>

      <div className="rot-kinds">
        <button className={`pg-btn ${kind ? '' : 'on'}`} onClick={() => setKind(null)}>
          All
        </button>
        {found.map((k) => {
          const { Icon, label, color } = KINDS[k]
          return (
            <button key={k} className={`pg-btn ${kind === k ? 'on' : ''}`} onClick={() => setKind(kind === k ? null : k)}>
              <Icon size={12} color={color} /> {label} <span className="rot-n">{report?.counts[k]}</span>
            </button>
          )
        })}
        {report && clean.length > 0 && (
          <span className="rot-clean" title={'No rot of these kinds: ' + clean.map((k) => KINDS[k].label).join(', ')}>
            <SprayCan size={12} /> {clean.length} checks clean
          </span>
        )}
        <span className="grow" />
        <button className={`pg-btn ${auto ? 'on' : ''}`} onClick={() => setAuto((a) => !a)} title="Rescan a few seconds after agents edit files (live mode)">
          Auto-rescan
        </button>
        <button className="pg-btn" onClick={() => void scan()} disabled={loading || waitingForSession}>
          <RefreshCw size={12} className={loading ? 'spin' : ''} /> {loading ? 'Scanning…' : 'Rescan'}
        </button>
      </div>

      <div className="fl-main rot-main">
        <div className="card pg-card">
          <div className="pc-head">
            <i className="sq" />
            <span>Rotting files</span>
            <span className="meta">
              {rows.length}
              {report && rows.length < report.rotting.length ? ` of ${report.rotting.length}` : ''} · worst first
            </span>
            <span className="grow" />
            {report && <span className="meta">{report.git ? 'ages from git history' : 'ages from file dates'}</span>}
          </div>
          <div className="pc-body" style={{ overflow: 'auto' }}>
            {report && (
              <table className="pg-table rot-table">
                <colgroup>
                  <col />
                  <col style={{ width: 96 }} />
                  <col style={{ width: 52 }} />
                  <col style={{ width: 116 }} />
                </colgroup>
                <thead>
                  <tr>
                    <th>File</th>
                    <th className="num">Rot</th>
                    <th className="num">Age</th>
                    <th>Signals</th>
                  </tr>
                </thead>
                <tbody>
                  {report.deps.length > 0 && !kind && (
                    <tr className={current === DEPS ? 'sel' : ''} onClick={() => setSelected(DEPS)}>
                      <td>
                        <span className="fl-name">package.json</span>
                        <span className="fl-dir">dependencies</span>
                      </td>
                      <td className="num">
                        <RotBar score={report.deps.length * 5} />
                      </td>
                      <td className="num zero">—</td>
                      <td>
                        <span className="rot-sig" title="Unused dependencies">
                          <PackageX size={12} color="#7a5fc4" />
                          {report.deps.length}
                        </span>
                      </td>
                    </tr>
                  )}
                  {rows.map((f) => (
                    <FileRow key={f.path} f={f} sel={current === f.path} treated={treated.has(f.path)} onPick={setSelected} />
                  ))}
                </tbody>
              </table>
            )}
            {!report && (
              <div className="pg-empty">
                {waitingForSession ? 'Pick a live session in the sidebar to scan its project.' : error ? `Scan failed: ${error}` : 'Scanning for rot…'}
              </div>
            )}
            {report && rows.length === 0 && !report.deps.length && (
              <div className="pg-empty">
                <span>
                  <SprayCan size={22} style={{ display: 'block', margin: '0 auto 8px' }} />
                  {kind ? `No ${KINDS[kind].label.toLowerCase()} found.` : 'No rot found. Spotless.'}
                </span>
              </div>
            )}
          </div>
        </div>

        <div className="card pg-card">
          <div className="pc-head">
            <i className="sq" />
            <span className="rot-path">{current === DEPS ? 'Unused dependencies' : (file?.path ?? 'Findings')}</span>
            <span className="grow" />
            {file && (
              <span className="meta">
                {file.lines} lines · {file.score} pts
              </span>
            )}
          </div>
          <div className="pc-body" style={{ overflow: 'auto' }}>
            {current === DEPS && report ? (
              <ul className="rot-list">
                {report.deps.map((d) => (
                  <li key={d.name}>
                    <PackageX size={13} color="#7a5fc4" />
                    <b>{d.name}</b>
                    <span className="muted">{d.version}</span>
                    <span className="rot-text">listed in package.json, never imported</span>
                  </li>
                ))}
              </ul>
            ) : file ? (
              <ul className="rot-list">
                {treated.has(file.path) && (
                  <li className="rot-treated">
                    <SprayCan size={13} /> An agent edited this file since the scan{auto ? ' — rescanning shortly' : ''}.
                  </li>
                )}
                {findings.map((x, i) => {
                  const { Icon, label, color } = KINDS[x.kind]
                  return (
                    <li key={i}>
                      <Icon size={13} color={color} />
                      <b style={{ color }}>{label}</b>
                      <span className="muted">L{x.line}</span>
                      <span className="rot-text">{x.text}</span>
                      <a className="rot-open" href={editorLink(report!.dir, file.path, x.line)} title="Open in VS Code">
                        <ExternalLink size={12} />
                      </a>
                    </li>
                  )
                })}
              </ul>
            ) : (
              <div className="pg-empty">{report ? 'Pick a file to see why it is rotting.' : ''}</div>
            )}
          </div>
        </div>
      </div>
    </div>
  )
}

function RotBar({ score }: { score: number }) {
  return (
    <span className={`rot-bar ${level(score)}`}>
      <i style={{ width: `${Math.min(100, (score / 25) * 100)}%` }} />
      <b>{score}</b>
    </span>
  )
}

function FileRow({ f, sel, treated, onPick }: { f: RotFile; sel: boolean; treated: boolean; onPick: (p: string) => void }) {
  const counts = new Map<Kind, number>()
  for (const x of f.findings) counts.set(x.kind, (counts.get(x.kind) ?? 0) + 1)
  const slash = f.path.lastIndexOf('/')
  return (
    <tr className={sel ? 'sel' : ''} onClick={() => onPick(f.path)} title={f.path}>
      <td>
        {treated && <SprayCan size={11} className="rot-treated-icon" />}
        <span className="fl-name">{f.path.slice(slash + 1)}</span>
        <span className="fl-dir">{slash > 0 ? f.path.slice(0, slash) : '.'}</span>
      </td>
      <td className="num">
        <RotBar score={f.score} />
      </td>
      <td className="num">{ageLabel(f.ageDays)}</td>
      <td>
        {KIND_ORDER.filter((k) => counts.has(k)).map((k) => {
          const { Icon, label, color } = KINDS[k]
          const n = counts.get(k)!
          return (
            <span key={k} className="rot-sig" title={`${label} × ${n}`}>
              <Icon size={12} color={color} />
              {n > 1 ? n : ''}
            </span>
          )
        })}
      </td>
    </tr>
  )
}

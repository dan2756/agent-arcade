import { ArrowDown, Cpu, Maximize2 } from 'lucide-react'
import { useEngine } from '../engine/engine'
import { tool } from '../engine/tools'
import { ToolIcon } from '../ui/ToolIcon'
import { ago } from '../ui/format'
import type { Page } from './TopBar'

export function BottomCards({ onPage }: { onPage: (p: Page) => void }) {
  const e = useEngine()
  const recent = e.recentCalls(4)
  const now = Date.now()

  const buckets = e.rateBuckets
  const maxRate = Math.max(1, ...buckets)

  const tok = e.tokenRate
  const maxTok = Math.max(50, ...tok)
  const W = 200
  const H = 70
  // keep the trace above the two metadata rows, like the reference card
  const pts = tok.map((v, i) => [(i / (tok.length - 1)) * W, H - 30 - (v / maxTok) * (H - 36)] as const)
  const line = pts.map(([x, y], i) => `${i ? 'L' : 'M'}${x.toFixed(1)},${y.toFixed(1)}`).join('')
  const current = tok[tok.length - 1] ?? 0

  // Tool × time: the four most recently active tools
  const active = [...e.perTool.entries()]
    .filter(([, s]) => s.lastAt > 0)
    .sort((a, b) => b[1].lastAt - a[1].lastAt)
    .slice(0, 4)
    .map(([id]) => id)

  return (
    <div className="bottom-cards">
      <div className="card bc">
        <CardHead title="Tool stream" onExpand={() => onPage('traces')} />
        <ul className="stream">
          {recent.map((c) => (
            <li key={c.id}>
              <ToolIcon toolId={c.toolId} size={13} color={tool(c.toolId).color} />
              <span>{tool(c.toolId).label}</span>
              <span className="muted">{ago(c.t, now)}</span>
            </li>
          ))}
        </ul>
      </div>
      <div className="card bc">
        <CardHead title="Call rate / 15 s" onExpand={() => onPage('leaderboard')} />
        <div className="bars">
          {buckets.map((b, i) => (
            <i key={i} style={{ height: `${(b / maxRate) * 100}%`, opacity: i === buckets.length - 1 ? 0.75 : 1 }} title={`${b} calls`} />
          ))}
        </div>
      </div>
      <div className="card bc">
        <CardHead title="Token flow" />
        <div className="tokflow">
          <svg viewBox={`0 0 ${W} ${H}`} preserveAspectRatio="none">
            <defs>
              <linearGradient id="tokfill" x1="0" x2="0" y1="0" y2="1">
                <stop offset="0" stopColor="#3c7ee0" stopOpacity="0.18" />
                <stop offset="1" stopColor="#3c7ee0" stopOpacity="0" />
              </linearGradient>
            </defs>
            <path d={`${line}L${W},${H - 30}L0,${H - 30}Z`} fill="url(#tokfill)" />
            <path d={line} fill="none" stroke="#3c7ee0" strokeWidth="1.4" vectorEffect="non-scaling-stroke" />
          </svg>
          <div className="tok-meta">
            <span>
              <ArrowDown size={13} color="#3c7ee0" />
              <span>
                <b className="mono-num" style={{ color: '#3c7ee0' }}>{current}</b> tok/s
              </span>
            </span>
            <span>
              <Cpu size={13} />
              <span>
                <b className="mono-num">{Math.round(e.memoryMb)}</b> MB
              </span>
            </span>
          </div>
        </div>
      </div>
      <div className="card bc">
        <CardHead title="Tool × time" onExpand={() => onPage('leaderboard')} />
        <div className="heat">
          {active.map((id) => {
            const row = e.toolBuckets.get(id) ?? []
            const m = Math.max(1, ...row)
            return (
              <div key={id} className="heat-row">
                <span>{tool(id).label}</span>
                <span className="cells">
                  {row.slice(-24).map((v, i) => (
                    <i key={i} style={{ background: v ? `rgba(231,176,58,${0.25 + 0.75 * (v / m)})` : undefined }} />
                  ))}
                </span>
              </div>
            )
          })}
        </div>
      </div>
    </div>
  )
}

function CardHead({ title, onExpand }: { title: string; onExpand?: () => void }) {
  return (
    <div className="bc-head">
      <span>
        <i className="sq" /> {title}
      </span>
      {onExpand && (
        <button onClick={onExpand} aria-label={`Expand ${title}`}>
          <Maximize2 size={11} />
        </button>
      )}
    </div>
  )
}

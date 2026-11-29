import { useEngine } from '../engine/engine'
import { TOOL_COUNT } from '../engine/tools'
import { compact } from '../ui/format'

export function StatusLine() {
  const e = useEngine()
  const t = e.totals
  const items: [string, string | number][] = [
    ['AGENT', e.agents.size],
    ['TOOLS', e.source === 'demo' ? TOOL_COUNT : [...e.perTool.values()].filter((s) => s.count > 0).length],
    ['CALLS', t.calls],
    ['FILES', t.files],
    ['EDITS', t.edits],
    ['THINKING', t.thinking],
    ['OUTPUT', compact(t.output)],
  ]
  return (
    <div className="statusline">
      <span className="muted">CLAUDE CODE</span>
      <b className="status-title">{e.sessionTitle}</b>
      {e.paused && <span className="paused-tag">PAUSED</span>}
      {e.source === 'live' && e.liveStatus === 'error' && <span className="err-tag" title={e.liveError}>LIVE OFFLINE</span>}
      <span className="status-nums">
        {items.map(([k, v]) => (
          <span key={k}>
            <span className="muted">{k}</span> <b className="mono-num">{v}</b>
          </span>
        ))}
      </span>
    </div>
  )
}

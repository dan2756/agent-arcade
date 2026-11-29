import { Fragment, useCallback, useEffect, useRef, useState, type ReactNode } from 'react'
import { Maximize2, MessageSquare, Minus, SquareTerminal, X, Bot } from 'lucide-react'
import { engine, useEngine, useOnCall, type ToolCall } from '../engine/engine'
import { compact, duration } from '../ui/format'

export function ClaudePane({ onClose }: { onClose: () => void }) {
  const e = useEngine()
  const [view, setView] = useState<'tui' | 'gui'>('tui')
  const [min, setMin] = useState(false)
  const [wide, setWide] = useState(false)
  const [sent, setSent] = useState<string[]>([])
  const [draft, setDraft] = useState('')
  const [showAll, setShowAll] = useState(false)
  const bodyRef = useRef<HTMLDivElement>(null)

  const engineers = [...e.agents.values()].filter((a) => a.role === 'engineer').sort((a, b) => a.startedAt - b.startedAt)
  const now = Date.now()
  const busy = engineers.filter((a) => now - a.lastAt < 60_000).length
  const shown = showAll ? engineers : engineers.slice(0, 5)

  useEffect(() => {
    bodyRef.current?.scrollTo({ top: bodyRef.current.scrollHeight })
  }, [sent.length, e.transcript])

  const submit = () => {
    const text = draft.trim()
    if (!text) return
    setSent((s) => [...s, text])
    setDraft('')
    engine.toast(
      'Queued for main agent',
      e.source === 'live' ? 'Read-only in Live mode — type into Claude Code itself.' : 'Demo mode: the swarm keeps working.',
    )
  }

  return (
    <aside className={`claude-pane ${wide ? 'wide' : ''}`}>
      <div className={`card tui ${min ? 'min' : ''}`}>
        <div className="tui-head">
          <span className="tui-name">
            <Bot size={14} color="#d9774f" /> <span>claude</span>
          </span>
          <div className="seg small">
            <button aria-pressed={view === 'tui'} onClick={() => setView('tui')}>
              <SquareTerminal size={12} /> TUI
            </button>
            <button aria-pressed={view === 'gui'} onClick={() => setView('gui')}>
              <MessageSquare size={12} /> GUI
            </button>
          </div>
          <span className="tui-actions">
            <button aria-label="Widen" onClick={() => setWide((w) => !w)}>
              <Maximize2 size={13} />
            </button>
            <button aria-label="Minimise" onClick={() => setMin((m) => !m)}>
              <Minus size={13} />
            </button>
            <button aria-label="Close pane" onClick={onClose}>
              <X size={13} />
            </button>
          </span>
        </div>
        {!min && (
          <div className="tui-body">
            {/* transcript scrolls; the status, prompt and agent list stay pinned like a real TUI */}
            <div className="tui-scroll scroll" ref={bodyRef}>
              {view === 'tui' ? (
                <div className="tui-text">{renderMarkdownLite(e.transcript || (e.source === 'live' ? waitingText(e.liveStatus, e.liveError) : ''))}</div>
              ) : (
                <div className="gui-text">
                  <div className="bubble">{renderMarkdownLite(e.transcript || '…')}</div>
                </div>
              )}
              {sent.map((s, i) => (
                <div key={i} className={view === 'tui' ? 'tui-sent' : 'bubble me'}>
                  {view === 'tui' ? '> ' : ''}
                  {s}
                </div>
              ))}
            </div>
            <div className="tui-foot">
              <div className="tui-wait">
                <span>
                  <span className="spin">✻</span> Waiting for <b>{Math.max(busy, e.source === 'demo' ? 8 : 0)}</b> background agents to finish
                </span>
                <span className="goal">◎ /goal active ({Math.max(1, Math.floor((now - e.goalStartedAt) / 60000))}m)</span>
              </div>
              <div className="tui-input">
                <span>›</span>
                <input
                  value={draft}
                  onChange={(ev) => setDraft(ev.target.value)}
                  onKeyDown={(ev) => ev.key === 'Enter' && submit()}
                  aria-label="Message main agent"
                  spellCheck={false}
                />
                {!draft && <i className="caret" />}
              </div>
              <div className="tui-perm">
                ▸▸ bypass permissions on <span className="muted">(shift+tab to cycle)</span>
              </div>
              <div className="agents">
                <div className="agent main">● main</div>
                {shown.map((a) => (
                  <div key={a.id} className={`agent ${now - a.lastAt < 2000 ? 'hot' : ''}`}>
                    <span>○ {a.name}</span>
                    <span className="mono-num">{duration(now - a.startedAt)}</span>
                    <span className="mono-num">· ↓ {compact(a.tokens)} tokens</span>
                  </div>
                ))}
                {engineers.length > 5 && (
                  <button className="agent more" onClick={() => setShowAll((s) => !s)}>
                    {showAll ? '↑ show less' : `↓ ${engineers.length - 5} more`}
                  </button>
                )}
              </div>
            </div>
          </div>
        )}
      </div>
      <DevServer />
    </aside>
  )
}

function waitingText(status: string, err: string) {
  if (status === 'error') return err
  if (status === 'connecting') return 'Connecting to local Claude Code transcripts…'
  return 'Watching ~/.claude/projects — the latest assistant message will appear here.'
}

/** Bold (**x**), bullet lists and paragraphs — enough for agent summaries. */
function renderMarkdownLite(src: string): ReactNode {
  return src.split('\n').map((line, i) => {
    const indent = line.match(/^\s*/)?.[0].length ?? 0
    const bullet = /^\s*[-*] /.test(line)
    const text = bullet ? line.replace(/^\s*[-*] /, '') : line
    const parts = text.split(/(\*\*[^*]+\*\*)/g).map((p, j) => (p.startsWith('**') ? <b key={j}>{p.slice(2, -2)}</b> : <Fragment key={j}>{p}</Fragment>))
    if (!line.trim()) return <div key={i} className="md-gap" />
    return (
      <div key={i} className={bullet ? 'md-li' : 'md-p'} style={bullet ? { paddingLeft: 4 + indent * 7 } : undefined}>
        {bullet && <span className="md-dash">-</span>}
        <span>{parts}</span>
      </div>
    )
  })
}

function DevServer() {
  const [lines, setLines] = useState<string[]>(['10:56:20 PM [vite] (client) hmr update /src/styles.css, /src/pages/code/CodeInstallsPage.tsx'])
  const [open, setOpen] = useState(true)
  useOnCall(
    useCallback((c: ToolCall) => {
      if (c.toolId !== 'EDIT' && c.toolId !== 'WRITE') return
      const time = new Date(c.t).toLocaleTimeString('en-US')
      const f = (c.file ?? c.arg).replace(/^.*?\/?(src\/)/, '/src/')
      setLines((l) => [...l.slice(-30), `${time} [vite] (client) hmr update ${f}`])
    }, []),
  )
  const ref = useRef<HTMLDivElement>(null)
  useEffect(() => {
    ref.current?.scrollTo({ top: ref.current.scrollHeight })
  }, [lines])
  return (
    <div className={`card devserver ${open ? '' : 'min'}`}>
      <button className="dev-head" onClick={() => setOpen((o) => !o)}>
        <span>
          <SquareTerminal size={13} /> bun run dev
        </span>
        <span className="muted">⌘↓</span>
      </button>
      {open && (
        <div className="dev-log scroll" ref={ref}>
          {lines.map((l, i) => {
            const m = l.match(/^(.*?) \[vite\] (\(client\)) (hmr update) (.*)$/)
            return m ? (
              <div key={i}>
                {m[1]} <span className="v-cyan">[vite]</span> <span className="muted">{m[2]}</span> <span className="v-green">{m[3]}</span> {m[4]}
              </div>
            ) : (
              <div key={i}>{l}</div>
            )
          })}
        </div>
      )}
    </div>
  )
}

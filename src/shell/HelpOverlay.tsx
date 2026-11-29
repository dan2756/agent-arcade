import { X } from 'lucide-react'
import { ACHIEVEMENTS } from '../engine/achievements'
import { useEngine } from '../engine/engine'

const KEYS: [string, string][] = [
  ['1 – 5', 'Westworld · Loom · Factory · Chips · Rhythm'],
  ['6 / 7', 'AI Dev Brawl · Ladder (once unlocked)'],
  ['P', 'Pause / resume the stream'],
  ['L', 'Switch Demo ⇄ Live transcripts'],
  ['Ctrl/⌘ J', 'Toggle the Claude pane'],
  ['D F J K', 'Hit notes in Rhythm play mode'],
  ['?', 'This panel'],
]

export function HelpOverlay({ onClose }: { onClose: () => void }) {
  const e = useEngine()
  return (
    <div className="overlay" onClick={onClose}>
      <div className="help card" onClick={(ev) => ev.stopPropagation()} role="dialog" aria-label="Shortcuts and achievements">
        <button className="help-x" onClick={onClose} aria-label="Close">
          <X size={16} />
        </button>
        <h3>Shortcuts</h3>
        <dl>
          {KEYS.map(([k, v]) => (
            <div key={k}>
              <dt>{k}</dt>
              <dd>{v}</dd>
            </div>
          ))}
        </dl>
        <h3>
          Achievements <span className="muted">{e.unlocked.size}/{ACHIEVEMENTS.length}</span>
        </h3>
        <ul className="ach">
          {ACHIEVEMENTS.map((a) => (
            <li key={a.id} className={e.unlocked.has(a.id) ? 'got' : ''}>
              <b>{e.unlocked.has(a.id) ? '🏆' : '·'} {a.title}</b>
              <span className="muted">{a.body}</span>
            </li>
          ))}
        </ul>
        <p className="muted">
          Live mode streams tool calls from Claude Code transcripts in <code>~/.claude/projects</code> (needs <code>npm run dev</code> or <code>npm start</code>).
        </p>
      </div>
    </div>
  )
}

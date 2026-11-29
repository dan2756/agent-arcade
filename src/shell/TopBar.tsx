import { useState } from 'react'
import { AudioLines, Biohazard, Eye, EyeOff, FileText, Footprints, Gamepad2, GitBranch, GitMerge, Hexagon, SquareTerminal, Trophy, Volume2, VolumeX, CircleHelp } from 'lucide-react'
import { engine, useEngine } from '../engine/engine'
import { sound } from '../ui/sound'

export type Page = 'games' | 'files' | 'swarm' | 'traces' | 'rot' | 'leaderboard'

const NAV: { id: Page; label: string; Icon: typeof Gamepad2 }[] = [
  { id: 'games', label: 'Games', Icon: Gamepad2 },
  { id: 'files', label: 'Files', Icon: FileText },
  { id: 'swarm', label: 'Swarm', Icon: Hexagon },
  { id: 'traces', label: 'Traces', Icon: Footprints },
  { id: 'rot', label: 'Rot', Icon: Biohazard },
  { id: 'leaderboard', label: 'Leaderboard', Icon: Trophy },
]

const SPEEDS = [1, 2, 4, 0.5]

export function TopBar({
  page,
  onPage,
  paneOpen,
  onTogglePane,
  onHelp,
}: {
  page: Page
  onPage: (p: Page) => void
  paneOpen: boolean
  onTogglePane: () => void
  onHelp: () => void
}) {
  const e = useEngine()
  const [soundOn, setSoundOn] = useState(sound.enabled)
  const project = e.source === 'live' ? ((e.sessions.find((s) => s.id === e.liveSession) ?? (e.liveMissing ? undefined : e.sessions[0]))?.project ?? 'Live') : 'Cromma-Code'
  return (
    <header className="topbar">
      <div className="crumbs">
        <b>{project}</b>
        <span className="muted">
          <GitMerge size={12} /> main / <GitBranch size={12} /> main
        </span>
      </div>
      <nav className="seg nav">
        {NAV.map(({ id, label, Icon }) => (
          <button key={id} aria-pressed={page === id} onClick={() => onPage(id)}>
            <Icon size={13} /> {label}
          </button>
        ))}
      </nav>
      <div className="top-right">
        <div className="seg source" title="Data source (L)">
          <button aria-pressed={e.source === 'demo'} onClick={() => engine.setSource('demo')}>
            Demo
          </button>
          <button aria-pressed={e.source === 'live'} onClick={() => engine.setSource('live')}>
            <span className={`live-dot ${e.liveStatus}`} /> Live
          </button>
        </div>
        <div className="level" title={`Level ${e.level} — ${e.sessionCalls} calls watched this session`}>
          <span>LV {e.level}</span>
          <i>
            <b style={{ width: `${Math.round(e.levelProgress * 100)}%` }} />
          </i>
        </div>
        <button className={`chip term-btn ${paneOpen ? 'on' : ''}`} onClick={onTogglePane} title="Toggle Claude pane (Ctrl/⌘ J)">
          <SquareTerminal size={13} /> Terminal <span className="muted">⌘J</span>
        </button>
        <button className="icon-btn" title={e.paused ? 'Resume (P)' : 'Pause (P)'} onClick={() => engine.setPaused(!e.paused)}>
          {e.paused ? <EyeOff size={15} /> : <Eye size={15} />}
        </button>
        <button className="icon-btn" title="Branch" onClick={() => engine.toast('main', `Working tree on main · ${engine.totals.edits} edits by agents`)}>
          <GitBranch size={15} />
        </button>
        <button
          className="icon-btn speed"
          title="Simulation speed"
          onClick={() => engine.setSpeed(SPEEDS[(SPEEDS.indexOf(e.speed) + 1) % SPEEDS.length])}
        >
          <AudioLines size={15} />
          {e.speed !== 1 && <span>{e.speed}×</span>}
        </button>
        <button className="icon-btn" title={soundOn ? 'Mute call blips' : 'Play a blip per tool call'} onClick={() => setSoundOn(sound.toggle())}>
          {soundOn ? <Volume2 size={15} /> : <VolumeX size={15} />}
        </button>
        <button className="icon-btn" title="Shortcuts (?)" onClick={onHelp}>
          <CircleHelp size={15} />
        </button>
      </div>
    </header>
  )
}

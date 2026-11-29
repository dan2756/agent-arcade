import { Suspense, lazy, useCallback, useEffect, useState } from 'react'
import { engine, useEngineValue } from './engine/engine'
import { tool } from './engine/tools'
import { sound } from './ui/sound'
import { ALL_MODES, MODES } from './games'
import { Sidebar } from './shell/Sidebar'
import { TopBar, type Page } from './shell/TopBar'
import { ModeBar } from './shell/ModeBar'
import { StatusLine } from './shell/StatusLine'
import { BottomCards } from './shell/BottomCards'
import { ClaudePane } from './shell/ClaudePane'
import { Toasts } from './shell/Toasts'
import { HelpOverlay } from './shell/HelpOverlay'
import './shell/shell.css'

const PAGES = {
  files: lazy(() => import('./pages/Files')),
  swarm: lazy(() => import('./pages/Swarm')),
  traces: lazy(() => import('./pages/Traces')),
  rot: lazy(() => import('./pages/Rot')),
  leaderboard: lazy(() => import('./pages/Leaderboard')),
}

const remembered = (key: string, fallback: string) => {
  const fromUrl = new URLSearchParams(location.search).get(key)
  if (fromUrl) return fromUrl
  try {
    return localStorage.getItem('cromma:' + key) ?? fallback
  } catch {
    return fallback
  }
}
const remember = (key: string, v: string) => {
  try {
    localStorage.setItem('cromma:' + key, v)
  } catch {
    /* ignore */
  }
}

export function App() {
  // Only the unlock set matters here; avoid re-rendering the whole stage on every engine tick.
  const unlockedKey = useEngineValue((x) => [...x.unlocked].sort().join(','))
  const [page, setPage] = useState<Page>(() => remembered('page', 'games') as Page)
  const [modeId, setModeId] = useState(() => remembered('mode', 'westworld'))
  // Below 1000px the pane is a drawer over the stage, so start with it closed there.
  const [paneOpen, setPaneOpen] = useState(() => window.innerWidth > 1000)
  const [help, setHelp] = useState(false)

  void unlockedKey // re-render when the unlock set changes
  const mode = ALL_MODES.find((m) => m.id === modeId && (!m.unlock || engine.isUnlocked(m.unlock))) ?? MODES[0]

  const selectMode = useCallback((id: string) => {
    const m = ALL_MODES.find((x) => x.id === id)
    if (!m) return
    if (m.unlock && !engine.isUnlocked(m.unlock)) {
      engine.toast(`🔒 ${m.label}`, m.unlock === 'unlock-brawl' ? 'Unlocks after 150 calls this session.' : 'Unlocks after 400 calls this session.')
      return
    }
    setModeId(id)
    setPage('games')
    remember('mode', id)
  }, [])

  const selectPage = useCallback((p: Page) => {
    setPage(p)
    remember('page', p)
  }, [])

  useEffect(() => engine.onCall((c) => sound.blip(tool(c.toolId).slot)), [])

  useEffect(() => {
    const onKey = (ev: KeyboardEvent) => {
      if (ev.target instanceof Element && ev.target.closest('input, textarea, select, [contenteditable]')) return
      if ((ev.metaKey || ev.ctrlKey) && ev.key.toLowerCase() === 'j') {
        ev.preventDefault()
        setPaneOpen((o) => !o)
        return
      }
      if (ev.metaKey || ev.ctrlKey || ev.altKey) return
      const order = ['westworld', 'loom', 'factory', 'chips', 'rhythm', 'brawl', 'ladder']
      const n = Number(ev.key)
      if (n >= 1 && n <= order.length) selectMode(order[n - 1])
      else if (ev.key === 'p' || ev.key === 'P') engine.setPaused(!engine.paused)
      else if (ev.key === 'l' || ev.key === 'L') engine.setSource(engine.source === 'demo' ? 'live' : 'demo')
      else if (ev.key === '?') setHelp((h) => !h)
      else if (ev.key === 'Escape') setHelp(false)
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [selectMode])

  const PageView = page === 'games' ? null : PAGES[page]
  const Game = mode.component

  return (
    <div className={`app ${paneOpen ? '' : 'pane-closed'}`}>
      <Sidebar onPage={selectPage} onHelp={() => setHelp(true)} />
      <main className="main">
        <TopBar page={page} onPage={selectPage} paneOpen={paneOpen} onTogglePane={() => setPaneOpen((o) => !o)} onHelp={() => setHelp(true)} />
        <div className="workspace">
          <section className="stage-col">
            <div className="stage dots" data-mode={page === 'games' ? mode.id : page}>
              <Suspense fallback={null}>{PageView ? <PageView /> : <Game key={mode.id} />}</Suspense>
              {page === 'games' && <ModeBar active={mode.id} onSelect={selectMode} />}
              <Toasts />
            </div>
            <StatusLine />
            <BottomCards onPage={selectPage} />
          </section>
          {paneOpen && <ClaudePane onClose={() => setPaneOpen(false)} />}
        </div>
      </main>
      {help && <HelpOverlay onClose={() => setHelp(false)} />}
    </div>
  )
}

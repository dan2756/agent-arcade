import { useState } from 'react'
import {
  ChartColumn, ChevronDown, Clock, Download, FileCode2, FileJson, Folder, FolderOpen, FolderPlus, GitFork, LogIn, Plus,
  Search, Settings, Sprout, SquareTerminal, Zap, Bot, Bug,
} from 'lucide-react'
import { engine, useEngine } from '../engine/engine'
import { compact, duration, pad2 } from '../ui/format'
import type { Page } from './TopBar'

interface TreeNode {
  name: string
  color: string
  dim?: boolean
  kind: 'dir' | 'file'
  icon?: 'git' | 'json' | 'lock'
  children?: TreeNode[]
}

const TREE: TreeNode[] = [
  { name: '.claude', color: '#e2674a', kind: 'dir' },
  { name: '.github', color: '#5d6b80', kind: 'dir' },
  {
    name: 'cromma-code',
    color: '#9a9384',
    kind: 'dir',
    children: [
      { name: '.bees', color: '#9aa3ad', kind: 'dir' },
      { name: '.cargo', color: '#e2674a', kind: 'dir' },
      { name: '.claude', color: '#e2674a', kind: 'dir', dim: true },
      { name: 'assets', color: '#e7b03a', kind: 'dir' },
      { name: 'crates', color: '#97c23c', kind: 'dir' },
      { name: 'design', color: '#3c7ee0', kind: 'dir' },
      { name: 'vendor', color: '#97c23c', kind: 'dir' },
      { name: '.gitignore', color: '#e2674a', kind: 'file', icon: 'git' },
      { name: '.mcp.json', color: '#e7b03a', kind: 'file', icon: 'json' },
      { name: 'Cargo.lock', color: '#b8861a', kind: 'file', icon: 'lock' },
      { name: 'Cargo.toml', color: '#b8861a', kind: 'file', icon: 'lock' },
    ],
  },
]

const DEMO_PROJECTS = [
  { name: 'Cromma-Code', sessions: [{ title: 'Revert unauthorized changes', n: 1, active: true }, { title: 'bun run dev', n: 2, terminal: true }] },
  { name: 'SideProject', sessions: [{ title: 'dev@workstation', n: 1, terminal: true }] },
  { name: 'Laper-For-Film', sessions: [{ title: 'Terminal 1', n: 1, terminal: true }] },
  { name: 'chunExport', sessions: [{ title: 'Terminal 1', n: 1, terminal: true }] },
]

export function Sidebar({ onPage, onHelp }: { onPage: (p: Page) => void; onHelp: () => void }) {
  const e = useEngine()
  const [filesOpen, setFilesOpen] = useState(true)
  const [projectsOpen, setProjectsOpen] = useState(true)
  const projects = e.source === 'live' ? liveProjects() : DEMO_PROJECTS

  return (
    <aside className="sidebar">
      <div className="traffic">
        <i style={{ background: '#ff5f57' }} />
        <i style={{ background: '#febc2e' }} />
        <i style={{ background: '#28c840' }} />
      </div>
      <div className="brand">
        <Bug size={16} strokeWidth={1.8} />
        <span>CrommaCode</span>
      </div>

      <div className="side-head">
        <button onClick={() => setProjectsOpen((o) => !o)}>Projects</button>
        <span>
          <ChevronDown size={13} className={projectsOpen ? '' : 'rot'} />
          <FolderPlus size={14} />
        </span>
      </div>
      {projectsOpen && (
        <div className="projects scroll">
          {projects.map((p) => (
            <div key={p.name}>
              <div className="proj-row">
                <Folder size={14} strokeWidth={1.6} />
                <span className="proj-name">{p.name}</span>
                <Plus size={14} className="muted" />
              </div>
              {p.sessions.map((s, i) =>
                'active' in s && s.active ? (
                  <ActiveSession key={i} title={e.source === 'live' ? e.sessionTitle : s.title} n={s.n} />
                ) : (
                  <button
                    key={i}
                    className="pill stripes"
                    disabled={!('id' in s)}
                    title={'id' in s ? 'Show this session' : undefined}
                    onClick={() => 'id' in s && s.id && engine.selectLiveSession(s.id)}
                  >
                    <SquareTerminal size={14} />
                    <span className="pill-title">{s.title}</span>
                    <span className="pill-n">{pad2(s.n)}</span>
                  </button>
                ),
              )}
            </div>
          ))}
        </div>
      )}

      <div className="side-head">
        <button onClick={() => setFilesOpen((o) => !o)}>Files</button>
        <span>
          <ChevronDown size={13} className={filesOpen ? '' : 'rot'} />
          <Search size={14} />
        </span>
      </div>
      {filesOpen && (
        <div className="tree scroll">
          {e.source === 'live' ? <LiveFiles /> : TREE.map((n) => <TreeRow key={n.name} node={n} depth={0} />)}
        </div>
      )}

      <div className="side-foot">
        <div className="foot-row">
          <button onClick={() => onPage('leaderboard')}>
            <ChartColumn size={13} /> Stats
          </button>
          <button
            onClick={() => engine.toast(`Level ${engine.level}`, `${Math.round(engine.levelProgress * 100)}% to level ${engine.level + 1} · ${engine.sessionCalls} calls watched`)}
          >
            <Sprout size={13} /> Evolve
          </button>
          <button onClick={onHelp}>
            <Settings size={13} /> Settings
          </button>
        </div>
        <button className="btn-login" onClick={() => engine.toast('Signed in locally', 'Accounts are local-only in this build.')}>
          <LogIn size={13} /> Log in
        </button>
        <button className="btn-update" onClick={() => engine.toast('Up to date', 'CrommaCode 0.1.0 is the latest version.')}>
          <Download size={13} /> Update
        </button>
      </div>
    </aside>
  )
}

function ActiveSession({ title, n }: { title: string; n: number }) {
  const e = engine
  const agents = [...e.agents.values()]
  const now = Date.now()
  const tokens = agents.reduce((a, x) => a + x.tokens, 0) + (e.source === 'demo' ? 2.3e9 - 1.8e6 : 0)
  return (
    <div className="session-active">
      <div className="pill pill-hot stripes">
        <Bot size={14} />
        <span className="pill-title">{title}</span>
        <span className="pill-n">{pad2(n)}</span>
      </div>
      <div className="session-stats">
        <span>
          <Clock size={12} /> {duration(now - e.sessionStartedAt)}
        </span>
        <span>
          <Zap size={12} /> {compact(tokens)}
        </span>
        <span>
          <Bot size={12} /> {e.source === 'demo' ? 20 : agents.length}
        </span>
      </div>
      <div className="bees" title="Swarm — each bee lights up while its agent is calling tools">
        {agents
          .filter((a) => a.role !== 'main')
          .slice(0, 6)
          .map((a) => (
            <span key={a.id} className={now - a.lastAt < 1500 ? 'bee on' : 'bee'}>
              <Bug size={13} strokeWidth={1.5} />
            </span>
          ))}
      </div>
    </div>
  )
}

function TreeRow({ node, depth }: { node: TreeNode; depth: number }) {
  const [open, setOpen] = useState(true)
  const Icon = node.kind === 'dir' ? (open && node.children ? FolderOpen : Folder) : node.icon === 'git' ? GitFork : node.icon === 'json' ? FileJson : FileCode2
  return (
    <>
      <button className={`tree-row ${node.dim ? 'dim' : ''}`} style={{ paddingLeft: 10 + depth * 14 }} onClick={() => node.children && setOpen((o) => !o)}>
        <Icon size={14} color={node.color} fill={node.kind === 'dir' ? node.color : 'none'} fillOpacity={0.85} strokeWidth={1.6} />
        <span>{node.name}</span>
      </button>
      {open && node.children?.map((c) => <TreeRow key={c.name} node={c} depth={depth + 1} />)}
    </>
  )
}

function LiveFiles() {
  const counts = new Map<string, number>()
  for (const c of engine.calls) if (c.file) counts.set(c.file, (counts.get(c.file) ?? 0) + 1)
  const top = [...counts.entries()].sort((a, b) => b[1] - a[1]).slice(0, 40)
  if (!top.length) return <div className="muted" style={{ padding: '6px 12px' }}>No files touched yet.</div>
  return (
    <>
      {top.map(([f, n]) => (
        <div key={f} className="tree-row" title={f}>
          <FileCode2 size={14} color="#9a9384" strokeWidth={1.6} />
          <span>{f.split(/[\\/]/).pop()}</span>
          <span className="muted" style={{ marginLeft: 'auto' }}>
            {n}
          </span>
        </div>
      ))}
    </>
  )
}

function liveProjects() {
  const by = new Map<string, { id: string; title: string; n: number; active?: boolean }[]>()
  const selected = engine.liveSession ?? engine.sessions[0]?.id
  for (const s of engine.sessions) {
    const list = by.get(s.project) ?? []
    list.push({ id: s.id, title: s.title || s.id.slice(0, 8), n: list.length + 1, active: s.id === selected })
    by.set(s.project, list)
  }
  if (!by.size) return [{ name: engine.liveStatus === 'error' ? 'Live server offline' : 'No live sessions', sessions: [] }]
  return [...by.entries()].map(([name, sessions]) => ({ name, sessions }))
}

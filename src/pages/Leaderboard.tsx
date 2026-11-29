import { useMemo, useState } from 'react'
import { Bug, Lock, Medal, Music, Spade, Swords, Trophy } from 'lucide-react'
import { useEngine } from '../engine/engine'
import { ACHIEVEMENTS } from '../engine/achievements'
import { TOOLS, slotLabel } from '../engine/tools'
import { ToolIcon } from '../ui/ToolIcon'
import { compact, duration, pad2 } from '../ui/format'
import './pages.css'

const ROW_H = 30
const MOMENTUM_MS = 120_000

function agentName(id: string) {
  if (id === 'main') return 'main'
  const m = /^eng-(\d+)$/.exec(id)
  if (m) return `engineer ${pad2(Number(m[1]))}`
  return `agent ${id.replace(/^sub-/, '').slice(0, 6)}`
}

const BESTS: { key: string; label: string; unit: string; Icon: typeof Spade }[] = [
  { key: 'chips-hand', label: 'Chips', unit: 'best hand', Icon: Spade },
  { key: 'rhythm-score', label: 'Rhythm', unit: 'best score', Icon: Music },
  { key: 'rhythm-play', label: 'Rhythm Play', unit: 'best score (you)', Icon: Music },
  { key: 'brawl-kos', label: 'Brawl', unit: 'most KOs', Icon: Swords },
]

export default function LeaderboardPage() {
  const e = useEngine()
  const now = Date.now()
  const [agentMetric, setAgentMetric] = useState<'calls' | 'tokens'>('tokens')

  const lastId = e.calls[e.calls.length - 1]?.id ?? 0
  const momentum = useMemo(() => {
    const m = new Map<string, number>()
    const since = Date.now() - MOMENTUM_MS
    for (let i = e.calls.length - 1; i >= 0 && e.calls[i].t >= since; i--) m.set(e.calls[i].toolId, (m.get(e.calls[i].toolId) ?? 0) + 1)
    return m
  }, [e.calls, lastId])

  // ---------- tools ----------
  const tools = TOOLS.map((t) => ({ t, s: e.stats(t.id) }))
  const ranked = [...tools].sort((a, b) => b.s.count - a.s.count || a.t.slot - b.t.slot)
  const rankOf = new Map(ranked.map((r, i) => [r.t.id, i]))
  const totalCount = ranked.reduce((a, r) => a + r.s.count, 0) || 1
  const maxCount = ranked[0]?.s.count || 1
  const leader = ranked[0]

  // ---------- agents ----------
  const agents = [...e.agents.values()]
  const val = (a: (typeof agents)[number]) => (agentMetric === 'calls' ? a.calls : a.tokens)
  const agentRanked = [...agents].sort((a, b) => val(b) - val(a) || a.id.localeCompare(b.id))
  const agentRank = new Map(agentRanked.map((a, i) => [a.id, i]))
  const maxAgent = Math.max(1, ...agents.map(val))
  const agentTotal = agents.reduce((s, a) => s + val(a), 0) || 1

  // ---------- records ----------
  const level = e.level
  const nextAt = level * level * 12
  const progress = Math.max(0, Math.min(1, e.levelProgress))
  const unlockedCount = ACHIEVEMENTS.filter((a) => e.unlocked.has(a.id)).length
  const achievements = [...ACHIEVEMENTS].sort((a, b) => Number(e.unlocked.has(b.id)) - Number(e.unlocked.has(a.id)))

  return (
    <div className="pg">
      <div className="pg-head">
        <div className="pg-title">
          <b>
            <Trophy size={16} strokeWidth={1.8} /> Leaderboard
          </b>
          <span>tools, agents and your records</span>
        </div>
        <div className="pg-stats">
          <div className="card pg-stat hot">
            <span>Top tool</span>
            <b>
              {leader ? leader.t.label : '—'}
              {leader && <small>{((leader.s.count / totalCount) * 100).toFixed(1)}%</small>}
            </b>
          </div>
          <div className="card pg-stat">
            <span>Total calls</span>
            <b>{totalCount.toLocaleString('en-US')}</b>
          </div>
          <div className="card pg-stat">
            <span>Level</span>
            <b>
              {level}
              <small>{Math.round(progress * 100)}%</small>
            </b>
          </div>
          <div className="card pg-stat">
            <span>Achievements</span>
            <b>
              {unlockedCount}
              <small>/ {ACHIEVEMENTS.length}</small>
            </b>
          </div>
        </div>
      </div>

      <div className="lb-main">
        {/* ---------- tools ---------- */}
        <div className="card pg-card lb-tools">
          <div className="pc-head">
            <i className="sq" />
            <span>Tools</span>
            <span className="meta">ranked by calls</span>
            <span className="grow" />
            <span className="meta">count · share</span>
          </div>
          <div className="pc-body scroll">
            <div className="lb-rows" style={{ height: tools.length * ROW_H }}>
              {tools.map(({ t, s }) => {
                const r = rankOf.get(t.id)!
                const mom = momentum.get(t.id) ?? 0
                const flash = now - s.lastAt < 700
                return (
                  <div
                    key={t.id}
                    className={`lb-row tool${flash ? ' flash' : ''}`}
                    style={{ transform: `translateY(${r * ROW_H}px)`, height: ROW_H }}
                    title={`${t.label} · ${slotLabel(t)} · ${s.count.toLocaleString('en-US')} calls · ${mom} in the last 2 min`}
                  >
                    <span className={`lb-rank${r < 3 ? ' top' : ''}`}>#{r + 1}</span>
                    <ToolIcon toolId={t.id} size={14} color={t.color} />
                    <span className="lb-label">
                      <b>{t.label}</b>
                      <small>
                        {slotLabel(t)}
                        {mom > 0 && <span className="lb-delta">+{mom}</span>}
                      </small>
                    </span>
                    <span className="lb-bar">
                      <b className={flash ? 'stripes' : ''} style={{ width: `${(s.count / maxCount) * 100}%`, backgroundColor: t.color }} />
                    </span>
                    <span className="lb-num">{compact(s.count)}</span>
                    <span className="lb-pct">{((s.count / totalCount) * 100).toFixed(1)}%</span>
                  </div>
                )
              })}
            </div>
          </div>
        </div>

        {/* ---------- agents ---------- */}
        <div className="card pg-card lb-agents">
          <div className="pc-head">
            <i className="sq" />
            <span>Agents</span>
            <span className="grow" />
            <div className="seg small">
              <button aria-pressed={agentMetric === 'tokens'} onClick={() => setAgentMetric('tokens')}>
                tokens
              </button>
              <button aria-pressed={agentMetric === 'calls'} onClick={() => setAgentMetric('calls')}>
                calls
              </button>
            </div>
          </div>
          <div className="pc-body scroll">
            <div className="lb-rows" style={{ height: agents.length * ROW_H }}>
              {agents.map((a) => {
                const r = agentRank.get(a.id)!
                const v = val(a)
                const on = now - a.lastAt < 1600
                return (
                  <div
                    key={a.id}
                    className="lb-row agent"
                    style={{ transform: `translateY(${r * ROW_H}px)`, height: ROW_H }}
                    title={`${agentName(a.id)} · ${a.calls} calls · ${compact(a.tokens)} tokens`}
                  >
                    <span className={`lb-rank${r < 3 ? ' top' : ''}`}>#{r + 1}</span>
                    <Bug size={14} strokeWidth={1.7} color={on ? 'var(--amber-ink)' : a.role === 'main' ? 'var(--ink)' : 'var(--faint)'} />
                    <span className="lb-label">
                      <b>{agentName(a.id)}</b>
                      <small>up {duration(now - a.startedAt)}</small>
                    </span>
                    <span className="lb-bar">
                      <b
                        style={{
                          width: `${(v / maxAgent) * 100}%`,
                          backgroundColor: r === 0 ? 'var(--amber)' : on ? '#e9c76f' : '#d6cfbf',
                        }}
                      />
                    </span>
                    <span className="lb-num" title={`${((v / agentTotal) * 100).toFixed(1)}%`}>
                      {compact(v)}
                    </span>
                  </div>
                )
              })}
            </div>
          </div>
        </div>

        {/* ---------- records ---------- */}
        <div className="card pg-card lb-records">
          <div className="pc-head">
            <i className="sq" />
            <span>Your records</span>
            <span className="grow" />
            <span className="meta">{e.sessionCalls.toLocaleString('en-US')} calls watched</span>
          </div>
          <div className="pc-body scroll">
            <div className="lb-records-body">
              <div className="lb-level">
                <div className="lb-lv">
                  <small>LV</small>
                  <b>{level}</b>
                </div>
                <div className="lb-xp">
                  <span>
                    <b>{e.sessionCalls.toLocaleString('en-US')}</b> / {nextAt.toLocaleString('en-US')} calls
                  </span>
                  <span>
                    {Math.max(0, nextAt - e.sessionCalls)} to LV {level + 1}
                  </span>
                </div>
                <div className="lb-xpbar">
                  <b style={{ width: `${progress * 100}%` }} />
                </div>
              </div>

              <div className="lb-bests">
                {BESTS.map(({ key, label, unit, Icon }) => {
                  const v = e.best[key]
                  return (
                    <div key={key} className="lb-best">
                      <span>
                        <Icon size={11} /> {label}
                      </span>
                      <b className={v ? '' : 'none'}>{v ? compact(v) : '—'}</b>
                      <small>{v ? unit : 'not played yet'}</small>
                    </div>
                  )
                })}
              </div>

              <div className="lb-sec">
                <span>Achievements</span>
                <span>
                  {unlockedCount} / {ACHIEVEMENTS.length}
                </span>
              </div>
              <div className="lb-ach">
                {achievements.map((a) => {
                  const got = e.unlocked.has(a.id)
                  return (
                    <div key={a.id} className={got ? 'got' : ''} title={a.body}>
                      {got ? <Medal size={16} strokeWidth={1.7} /> : <Lock size={14} strokeWidth={1.7} />}
                      <b>{a.title}</b>
                      <span>{a.body}</span>
                    </div>
                  )
                })}
              </div>
            </div>
          </div>
        </div>
      </div>
    </div>
  )
}

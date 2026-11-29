// LADDER — a ranked, season-style ladder of the session's agents.
// Ratings are a pure function of engine data (calls, tool mix, tokens); the ranking is
// re-snapshotted every 10 s of unpaused time, and rows glide to their new places.
import { useEffect, useRef } from 'react'
import { ArrowDown, ArrowUp, Minus, Trophy } from 'lucide-react'
import { engine, useEngine } from '../engine/engine'
import { tool } from '../engine/tools'
import { ACHIEVEMENTS } from '../engine/achievements'
import { Sponsor } from '../ui/Sponsor'
import { ToolIcon } from '../ui/ToolIcon'
import { useSize } from '../ui/useSize'
import { compact, duration, pad2, tail } from '../ui/format'
import './ladder.css'

const SNAPSHOT_MS = 10_000
const SPARK_BUCKETS = 24
const SPARK_MS = 10_000
const FEED_CAP = 10
const GAUGE_LABEL_W = 82

// ---------- rating model ----------
/** Rating points per call by tool (shipping work beats browsing). */
const TOOL_POINTS: Record<string, number> = {
  EDIT: 14,
  WRITE: 14,
  NOTEBOOK: 10,
  TEST: 12,
  LINT: 9,
  GIT: 10,
  RUN: 8,
  AGENT: 9,
  TASK: 9,
  DIFF: 7,
  PLAN: 7,
  FORMAT: 6,
  TODOWRITE: 5,
  READ: 3,
  GREP: 3,
  GLOB: 3,
  LS: 2,
}
const points = (toolId: string) => TOOL_POINTS[toolId] ?? 6

interface Rated {
  id: string
  rating: number
  calls: number
  tokens: number
  distinct: number
  top?: string
  last?: string
}

/**
 * score  = 6·calls + Σ tool points (last 800 calls) + tokens/150 + 15·distinct tools
 * rating = 800 + 180·ln(1 + score/50)            (diminishing returns → a long climb to Diamond)
 * `main` also earns 10 % of its engineers' score as the orchestrator.
 * `asOf` recomputes the ladder as it stood at an earlier time.
 */
function rateAll(asOf = Infinity): Map<string, Rated> {
  const acc = new Map<string, { pts: number; tools: Map<string, number>; callsAfter: number; tokAfter: number; last?: string }>()
  const get = (id: string) => {
    let a = acc.get(id)
    if (!a) acc.set(id, (a = { pts: 0, tools: new Map(), callsAfter: 0, tokAfter: 0 }))
    return a
  }
  for (const c of engine.calls) {
    const a = get(c.agentId)
    if (c.t > asOf) {
      a.callsAfter++
      a.tokAfter += c.tokens
      continue
    }
    a.pts += points(c.toolId)
    a.tools.set(c.toolId, (a.tools.get(c.toolId) ?? 0) + 1)
    a.last = c.toolId
  }
  const out = new Map<string, Rated>()
  const scores = new Map<string, number>()
  for (const ag of engine.agents.values()) {
    if (ag.startedAt > asOf) continue
    const a = get(ag.id)
    const calls = Math.max(0, ag.calls - a.callsAfter)
    const tokens = Math.max(0, ag.tokens - a.tokAfter)
    let top: string | undefined
    let topN = 0
    for (const [t, n] of a.tools) if (n > topN) ((top = t), (topN = n))
    scores.set(ag.id, 6 * calls + a.pts + tokens / 150 + 15 * a.tools.size)
    out.set(ag.id, { id: ag.id, rating: 0, calls, tokens, distinct: a.tools.size, top, last: a.last })
  }
  let others = 0
  for (const [id, s] of scores) if (id !== 'main') others += s
  for (const [id, r] of out) {
    const s = (scores.get(id) ?? 0) + (id === 'main' ? others * 0.1 : 0)
    r.rating = Math.round(800 + 180 * Math.log(1 + s / 50))
  }
  return out
}

// ---------- tiers ----------
const TIERS = [
  { name: 'Bronze', min: 800, color: '#b0784a', soft: '#f5e7da' },
  { name: 'Silver', min: 1200, color: '#8a939c', soft: '#ebeef0' },
  { name: 'Gold', min: 1400, color: '#e7b03a', soft: '#fbf0d2' },
  { name: 'Platinum', min: 1650, color: '#2f9e96', soft: '#d9f0ed' },
  { name: 'Diamond', min: 1900, color: '#5b6fe0', soft: '#e3e7fb' },
]
const DIVS = ['III', 'II', 'I']

function tierOf(r: number) {
  let i = 0
  while (i < TIERS.length - 1 && r >= TIERS[i + 1].min) i++
  const t = TIERS[i]
  if (i === TIERS.length - 1)
    return { i, t, div: '', label: t.name, frac: Math.min(1, (r - t.min) / 300), pos: (i + Math.min(1, (r - t.min) / 300)) / TIERS.length, key: `${i}` }
  const span = TIERS[i + 1].min - t.min
  const f = Math.max(0, Math.min(0.999, (r - t.min) / span))
  const d = Math.floor(f * 3)
  return { i, t, div: DIVS[d], label: `${t.name} ${DIVS[d]}`, frac: f * 3 - d, pos: (i + f) / TIERS.length, key: `${i}.${d}` }
}

function TierBadge({ r, size = 20 }: { r: number; size?: number }) {
  const { t, i } = tierOf(r)
  const id = `ld-g${i}`
  return (
    <svg width={size} height={size * 1.12} viewBox="0 0 20 22.4" className="ld-badge-svg" aria-hidden>
      <defs>
        <linearGradient id={id} x1="0" y1="0" x2="0" y2="1">
          <stop offset="0" stopColor="#fff" stopOpacity="0.55" />
          <stop offset="0.5" stopColor="#fff" stopOpacity="0" />
        </linearGradient>
      </defs>
      <path d="M10 1 L18.5 4.5 V11 C18.5 16 14.8 19.6 10 21.4 C5.2 19.6 1.5 16 1.5 11 V4.5 Z" fill={t.color} stroke="rgba(0,0,0,0.25)" strokeWidth="0.8" />
      <path d="M10 1 L18.5 4.5 V11 C18.5 16 14.8 19.6 10 21.4 C5.2 19.6 1.5 16 1.5 11 V4.5 Z" fill={`url(#${id})`} />
      <path
        d="M10 4 L15.6 6.3 V11 C15.6 14.3 13.2 16.8 10 18.1 C6.8 16.8 4.4 14.3 4.4 11 V6.3 Z"
        fill="none"
        stroke="rgba(255,255,255,0.6)"
        strokeWidth="0.8"
      />
      <text x="10" y="14.2" textAnchor="middle" fontSize="8" fontWeight="800" fill="#fff" fontFamily="var(--mono)">
        {t.name[0]}
      </text>
    </svg>
  )
}

// ---------- snapshots ----------
interface FeedItem {
  key: number
  id: string
  text: string
  color: string
  kind: 'promo' | 'demo' | 'top' | 'climb' | 'info'
}
interface Snap {
  seq: number
  order: string[]
  rating: Record<string, number>
  prevRank: Record<string, number>
  delta: Record<string, number>
  wins: Record<string, number>
  losses: Record<string, number>
  feed: FeedItem[]
  feedKey: number
  acc: number
}

const byRating = (m: Map<string, Rated>) =>
  [...m.values()].sort((a, b) => b.rating - a.rating || a.id.localeCompare(b.id, undefined, { numeric: true })).map((r) => r.id)

/** "Matches": every agent that gained rating plays the field — beat the median gain to win. */
function playMatches(s: Snap, delta: Record<string, number>) {
  const gains = Object.values(delta)
    .filter((d) => d > 0)
    .sort((a, b) => a - b)
  const median = gains.length ? gains[Math.floor(gains.length / 2)] : 0
  for (const [id, d] of Object.entries(delta)) {
    if (d <= 0) continue
    if (d >= median) s.wins[id] = (s.wins[id] ?? 0) + 1
    else s.losses[id] = (s.losses[id] ?? 0) + 1
  }
}

function initialSnap(): Snap {
  const now = Date.now()
  const before = rateAll(now - SNAPSHOT_MS)
  const cur = rateAll()
  const prevOrder = byRating(before)
  const s: Snap = { seq: 1, order: byRating(cur), rating: {}, prevRank: {}, delta: {}, wins: {}, losses: {}, feed: [], feedKey: 1, acc: 0 }
  prevOrder.forEach((id, i) => (s.prevRank[id] = i))
  for (const r of cur.values()) {
    s.rating[r.id] = r.rating
    s.delta[r.id] = r.rating - (before.get(r.id)?.rating ?? r.rating)
  }
  playMatches(s, s.delta)
  s.feed.push({ key: s.feedKey++, id: '', text: 'Season split opened — ranks reshuffle every 10 s', color: 'var(--amber-ink)', kind: 'info' })
  return s
}

function takeSnap(s: Snap) {
  const cur = rateAll()
  const order = byRating(cur)
  const prevRank: Record<string, number> = {}
  s.order.forEach((id, i) => (prevRank[id] = i))
  const delta: Record<string, number> = {}
  for (const r of cur.values()) {
    const before = s.rating[r.id]
    delta[r.id] = before === undefined ? 0 : r.rating - before
  }
  playMatches(s, delta)
  const push = (f: Omit<FeedItem, 'key'>) => s.feed.unshift({ ...f, key: s.feedKey++ })
  for (const r of cur.values()) {
    const before = s.rating[r.id]
    if (before === undefined) {
      push({ id: r.id, text: `${r.id} enters the ladder at ${tierOf(r.rating).label}`, color: tierOf(r.rating).t.color, kind: 'info' })
      continue
    }
    const a = tierOf(before)
    const b = tierOf(r.rating)
    if (a.key !== b.key) {
      const up = r.rating > before
      push({
        id: r.id,
        text: `${r.id} ${up ? (a.i !== b.i ? 'promoted to' : 'climbs to') : 'drops to'} ${b.label}`,
        color: b.t.color,
        kind: up ? 'promo' : 'demo',
      })
    }
  }
  if (order[0] && order[0] !== s.order[0]) push({ id: order[0], text: `${order[0]} takes #1`, color: 'var(--amber-ink)', kind: 'top' })
  order.forEach((id, i) => {
    const p = prevRank[id]
    if (p !== undefined && p - i >= 2 && i !== 0) push({ id, text: `${id} ▲${p - i} to #${i + 1}`, color: 'var(--green)', kind: 'climb' })
  })
  if (s.feed.length > FEED_CAP) s.feed.length = FEED_CAP
  s.order = order
  s.prevRank = prevRank
  s.delta = delta
  s.rating = Object.fromEntries([...cur.values()].map((r) => [r.id, r.rating]))
  s.seq++
}

/** Calls per agent in 10 s buckets over the last 4 minutes. */
function activity(now: number) {
  const m = new Map<string, number[]>()
  const t0 = now - SPARK_BUCKETS * SPARK_MS
  for (let i = engine.calls.length - 1; i >= 0; i--) {
    const c = engine.calls[i]
    if (c.t < t0) break
    let arr = m.get(c.agentId)
    if (!arr) m.set(c.agentId, (arr = Array(SPARK_BUCKETS).fill(0)))
    const b = Math.min(SPARK_BUCKETS - 1, Math.floor((c.t - t0) / SPARK_MS))
    arr[b]++
  }
  return m
}

function Spark({ data, max, w, h }: { data: number[]; max: number; w: number; h: number }) {
  const n = data.length
  const pts = data.map((v, i) => `${((i / (n - 1)) * w).toFixed(1)},${(h - 1 - (v / max) * (h - 3)).toFixed(1)}`)
  const lastY = h - 1 - (data[n - 1] / max) * (h - 3)
  return (
    <svg width={w} height={h} className="ld-spark" aria-hidden>
      <line x1={0} y1={h - 0.5} x2={w} y2={h - 0.5} stroke="#e3dfd5" />
      <polygon points={`0,${h} ${pts.join(' ')} ${w},${h}`} fill="rgba(231,176,58,0.16)" />
      <polyline points={pts.join(' ')} fill="none" stroke="var(--amber-ink)" strokeWidth={1.1} strokeLinejoin="round" />
      <circle cx={w} cy={lastY} r={2} fill="var(--amber)" />
    </svg>
  )
}

const badgeText = (id: string) => (id === 'main' ? 'M' : /^eng-(\d+)$/.exec(id) ? 'E' + /^eng-(\d+)$/.exec(id)![1] : id.slice(0, 2).toUpperCase())

export default function Ladder() {
  const e = useEngine()
  const [rootRef, size] = useSize<HTMLDivElement>()
  const [scaleRef, scaleSize] = useSize<HTMLDivElement>()
  const snapRef = useRef<Snap | null>(null)
  // a new source/session starts a fresh season: ratings, trends, W-L and feed all reset
  const sessionKey = `${e.source}:${e.liveSession ?? ''}:${e.sessionStartedAt}`
  const keyRef = useRef(sessionKey)
  if (!snapRef.current || keyRef.current !== sessionKey) {
    keyRef.current = sessionKey
    snapRef.current = initialSnap()
  }
  const snap = snapRef.current

  useEffect(() => {
    let last = performance.now()
    const t = window.setInterval(() => {
      const now = performance.now()
      const dt = Math.max(0, Math.min(1000, now - last))
      last = now
      if (engine.paused) return
      snap.acc += dt
      if (snap.acc >= SNAPSHOT_MS) {
        snap.acc = 0
        takeSnap(snap)
      }
    }, 200)
    return () => window.clearInterval(t)
  }, [snap])

  // ---------- data ----------
  const now = Date.now()
  const live = rateAll()
  const order = [...snap.order.filter((id) => live.has(id)), ...[...live.keys()].filter((id) => !snap.order.includes(id))]
  const act = activity(now)
  let actMax = 1
  for (const a of act.values()) for (const v of a) actMax = Math.max(actMax, v)

  // ---------- layout ----------
  const W = size.width
  const H = size.height
  // narrow stages: slimmer side column (no gauge), 2-card header, tight columns; Rating is never dropped
  const narrow = W < 760
  const top = 86 // below the mode bar and the top-centre toast pill
  const sideW = narrow ? 172 : Math.round(Math.max(214, Math.min(300, W * 0.22)))
  const headH = H < 620 ? 70 : 86
  const tableW = W - sideW - 34
  const showSpark = tableW > 540
  const showWL = tableW > 640
  const showCalls = tableW > 720
  const tight = tableW < 440 // tier collapses to badge + division
  const cols = tight
    ? ['30px', '30px', 'minmax(64px,1fr)', '48px', '96px']
    : narrow
      ? ['34px', '40px', 'minmax(80px,1fr)', '96px', '100px']
      : ['44px', '50px', 'minmax(110px,1fr)', '124px', '118px']
  if (showWL) cols.push('64px')
  if (showCalls) cols.push('56px')
  if (showSpark) cols.push('minmax(80px,1.1fr)')
  const grid = cols.join(' ')
  const bodyH = Math.max(120, H - top - headH - 10 - 10 - 30 - 16)
  const n = Math.max(1, order.length)
  const rowH = Math.round(Math.max(narrow ? 26 : 30, Math.min(62, bodyH / n)))
  const twoLine = rowH >= 40
  const sparkW = Math.max(60, Math.min(280, (tableW - 520) * 0.42))

  // header data
  const level = e.level
  const nextXp = level * level * 12
  const unlocked = ACHIEVEMENTS.filter((a) => e.unlocked.has(a.id)).length
  const month = new Date().getMonth() + 1
  const bests: [string, string][] = [
    ['Chips', 'chips-hand'],
    ['Rhythm', 'rhythm'],
    ['Brawl KO', 'brawl-kos'],
  ]
  // Rhythm keeps Auto and Play bests separately; show the higher one
  const bestOf = (key: string) => (key === 'rhythm' ? Math.max(e.best['rhythm-score'] ?? 0, e.best['rhythm-play'] ?? 0) : (e.best[key] ?? 0))
  const showFeed = H >= 600 || narrow
  const remain = Math.max(0, Math.ceil((SNAPSHOT_MS - snap.acc) / 1000))

  return (
    <div
      className={`ladder${e.paused ? ' paused' : ''}${narrow ? ' narrow' : ''}`}
      ref={rootRef}
      style={{ ['--side' as string]: `${sideW}px`, ['--head' as string]: `${headH}px`, ['--top' as string]: `${top}px` }}
    >
      {/* ---------- header ---------- */}
      <header className="ld-head">
        <div className="ld-box ld-season">
          <div className="ld-box-h">
            <span className="ld-tag">Season {pad2(month)}</span>
            <span>split {duration(now - e.sessionStartedAt)}</span>
          </div>
          <b className="ld-title">Swarm Ladder</b>
          <div className="ld-rerank">
            <span>{e.paused ? 'paused' : `re-rank in ${remain}s`}</span>
            <i>
              <b style={{ width: `${(snap.acc / SNAPSHOT_MS) * 100}%` }} />
            </i>
          </div>
        </div>
        <div className="ld-box ld-level">
          <div className="ld-box-h">
            <span className="ld-tag">Your level</span>
            <span>
              {e.sessionCalls} / {nextXp} xp
            </span>
          </div>
          <div className="ld-lv">
            <div className="ld-lcd">
              <label>LV</label>
              <span>{pad2(level)}</span>
            </div>
            <div className="ld-xp">
              <i>
                <b style={{ width: `${Math.round(e.levelProgress * 100)}%` }} />
              </i>
              <span>
                {Math.round(e.levelProgress * 100)}% to LV {level + 1}
              </span>
            </div>
          </div>
        </div>
        {!narrow && (
          <div className="ld-box ld-ach">
            <div className="ld-box-h">
              <span className="ld-tag">
                <Trophy size={10} /> Achievements
              </span>
              <span>
                {unlocked}/{ACHIEVEMENTS.length}
              </span>
            </div>
            <div className="ld-pips">
              {ACHIEVEMENTS.map((a) => (
                <i key={a.id} className={e.unlocked.has(a.id) ? 'on' : ''} title={`${a.title} — ${a.body}`} />
              ))}
            </div>
          </div>
        )}
        {!narrow && (
          <div className="ld-box ld-bests">
            <div className="ld-box-h">
              <span className="ld-tag">Personal bests</span>
            </div>
            <div className="ld-lcds">
              {bests.map(([label, key]) => (
                <div className="ld-lcd" key={key}>
                  <label>{label}</label>
                  <span>{bestOf(key) ? compact(bestOf(key)) : '—'}</span>
                </div>
              ))}
            </div>
          </div>
        )}
      </header>

      {/* ---------- table ---------- */}
      <section className="ld-box ld-table">
        <div className="ld-th" style={{ gridTemplateColumns: grid }}>
          <span>Rank</span>
          <span>{tight ? '' : 'Δ'}</span>
          <span>Agent</span>
          <span>Tier</span>
          <span className="r">Rating</span>
          {showWL && <span className="r">W–L</span>}
          {showCalls && <span className="r">Calls</span>}
          {showSpark && <span className="r">Activity · 4m</span>}
        </div>
        <div className="ld-body scroll">
          <div className="ld-rows" style={{ height: order.length * rowH }}>
            {order.length > 3 && (
              <div className="ld-podium" style={{ top: 3 * rowH }}>
                <span>podium</span>
              </div>
            )}
            {order.map((id, i) => {
              const r = live.get(id)!
              // the ladder shows the snapshot rating (what the order is sorted by); live drift is a pill
              const shown = snap.rating[id] ?? r.rating
              const drift = r.rating - shown
              const tr = tierOf(shown)
              const prev = snap.prevRank[id]
              const moved = prev === undefined ? null : prev - i
              const d = snap.delta[id] ?? 0
              const w = snap.wins[id] ?? 0
              const l = snap.losses[id] ?? 0
              const last = r.last ?? engine.agents.get(id)?.lastToolId
              const lt = last ? tool(last) : null
              return (
                <div
                  key={id}
                  className={`ld-row${i === 0 ? ' first' : ''}${twoLine ? '' : ' one'}`}
                  style={{ gridTemplateColumns: grid, height: rowH, transform: `translateY(${i * rowH}px)`, ['--tier' as string]: tr.t.color }}
                >
                  {moved !== null && moved !== 0 && <i key={snap.seq} className={`ld-flash ${moved > 0 ? 'up' : 'down'}`} />}
                  <span className={`ld-rank${i < 3 ? ' podium p' + (i + 1) : ''}`}>{pad2(i + 1)}</span>
                  <span className={`ld-trend ${moved === null ? 'new' : moved > 0 ? 'up' : moved < 0 ? 'down' : 'flat'}`}>
                    {moved === null ? (
                      'NEW'
                    ) : moved > 0 ? (
                      <>
                        <ArrowUp size={11} strokeWidth={2.5} />
                        {moved}
                      </>
                    ) : moved < 0 ? (
                      <>
                        <ArrowDown size={11} strokeWidth={2.5} />
                        {-moved}
                      </>
                    ) : (
                      <Minus size={11} />
                    )}
                  </span>
                  <span className="ld-agent">
                    <span className="ld-av">{badgeText(id)}</span>
                    <span className="ld-who">
                      <b>{tail(id, 16)}</b>
                      {twoLine && (
                        <em>
                          {id === 'main' ? 'orchestrator' : lt ? 'last' : 'idle'}
                          {lt && id !== 'main' && (
                            <>
                              {' '}
                              <span style={{ color: lt.color }}>
                                <ToolIcon toolId={lt.id} size={10} /> {lt.id}
                              </span>
                            </>
                          )}
                        </em>
                      )}
                    </span>
                  </span>
                  <span className="ld-tier">
                    <TierBadge r={shown} size={twoLine ? 20 : 16} />
                    {tight && <em className="ld-div">{tr.div}</em>}
                    <span hidden={tight}>
                      <b style={{ color: tr.t.color }}>{narrow && tr.t.name.length > 6 ? tr.t.name.slice(0, 4) : tr.t.name}</b>
                      {tr.div && <em> {tr.div}</em>}
                    </span>
                  </span>
                  <span className="ld-rating">
                    <span className="ld-mmr">
                      {drift !== 0 && (
                        <em className={`ld-live ${drift > 0 ? 'up' : 'down'}`} title="Live change since the last re-rank">
                          {drift > 0 ? `+${drift}` : drift}
                        </em>
                      )}
                      <b title={d ? `${d > 0 ? '+' : ''}${d} at last re-rank` : undefined}>{shown.toLocaleString('en-US')}</b>
                    </span>
                    {twoLine && (
                      <i className="ld-lp">
                        <b style={{ width: `${Math.round(tr.frac * 100)}%` }} />
                      </i>
                    )}
                  </span>
                  {showWL && (
                    <span className="ld-wl">
                      <b>
                        {w}–{l}
                      </b>
                      {twoLine && <em>{w + l ? `${Math.round((w / (w + l)) * 100)}%` : '—'}</em>}
                    </span>
                  )}
                  {showCalls && <span className="ld-calls">{compact(r.calls)}</span>}
                  {showSpark && (
                    <span className="ld-act">
                      <Spark data={act.get(id) ?? Array(SPARK_BUCKETS).fill(0)} max={actMax} w={sparkW} h={Math.min(26, rowH - 12)} />
                    </span>
                  )}
                </div>
              )
            })}
          </div>
        </div>
      </section>

      {/* ---------- side ---------- */}
      <aside className="ld-side">
        <div className="ld-box ld-sponsor">
          <div className="ld-box-h">
            <span className="ld-tag">Season</span>
            <span>presented by</span>
          </div>
          <Sponsor variant="tile" start={1} />
        </div>
        {!narrow && (
          <div className="ld-box ld-gauge">
            <div className="ld-box-h">
              <span className="ld-tag">Tiers</span>
              <span>MMR</span>
            </div>
            <div className="ld-scale" ref={scaleRef}>
              {[...TIERS].reverse().map((t) => (
                <div key={t.name} className="ld-band" style={{ background: t.soft, borderColor: t.color }}>
                  <b style={{ color: t.color }}>{t.name}</b>
                  <span>{t.min}+</span>
                </div>
              ))}
              {(() => {
                // pack markers into lanes so labels never overlap
                const rows = order.map((id) => ({ id, pos: tierOf(snap.rating[id] ?? live.get(id)!.rating).pos })).sort((a, b) => b.pos - a.pos)
                const minGap = 17 / Math.max(60, scaleSize.height)
                const laneN = Math.max(1, Math.floor((sideW - 24 - GAUGE_LABEL_W) / 25))
                const lanes: number[] = Array(laneN).fill(2)
                return rows.map((m) => {
                  let lane = lanes.findIndex((p) => p - m.pos >= minGap)
                  if (lane < 0) lane = lanes.indexOf(Math.max(...lanes))
                  lanes[lane] = m.pos
                  return (
                    <span
                      key={m.id}
                      className={`ld-marker${m.id === order[0] ? ' top' : ''}`}
                      style={{ bottom: `${m.pos * 100}%`, left: GAUGE_LABEL_W + lane * 25 }}
                      title={`${m.id} · ${snap.rating[m.id] ?? live.get(m.id)!.rating}`}
                    >
                      {badgeText(m.id)}
                    </span>
                  )
                })
              })()}
            </div>
          </div>
        )}
        {showFeed && (
          <div className="ld-box ld-feed">
            <div className="ld-box-h">
              <span className="ld-tag">Season feed</span>
              <span>#{snap.seq}</span>
            </div>
            <ul>
              {snap.feed.map((f) => (
                <li key={f.key} className={f.kind}>
                  <i style={{ background: f.color }} />
                  <span>{f.text}</span>
                </li>
              ))}
            </ul>
          </div>
        )}
      </aside>
    </div>
  )
}

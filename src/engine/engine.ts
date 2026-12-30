// Central event store. Sources (demo simulator or live transcripts) push tool calls in;
// the shell reads aggregates via useEngine(); game modes subscribe to individual calls via onCall().
import { useEffect, useRef, useState } from 'react'
import { TOOLS, classifyTool, countsAsEdit, tool } from './tools'
import { DEMO_SESSION_TITLE, DEMO_TRANSCRIPT, demoArg } from './demoData'
import { ACHIEVEMENTS, type Achievement } from './achievements'

export interface ToolCall {
  id: number
  /** Epoch ms. */
  t: number
  toolId: string
  agentId: string
  arg: string
  file?: string
  tokens: number
  /** Original Claude tool name, e.g. NotebookEdit. Demo calls omit it. */
  name?: string
}

export interface AgentInfo {
  id: string
  name: string
  role: 'main' | 'engineer'
  startedAt: number
  tokens: number
  calls: number
  lastToolId?: string
  lastAt: number
}

export interface ToolStats {
  count: number
  lastAt: number
  /** Most recent arguments, newest first (max 5). */
  recent: string[]
}

export interface SessionInfo {
  id: string
  project: string
  title: string
  mtime: number
}

export interface Toast {
  id: number
  title: string
  body: string
}

export type SourceKind = 'demo' | 'live'
export type LiveStatus = 'idle' | 'connecting' | 'connected' | 'error'

const BUCKET_MS = 15_000
const BUCKETS = 32
const TOKEN_SAMPLES = 90
const KEEP_CALLS = 800
const MAX_FILES_TRACKED = 20_000
const TOAST_GAP_MS = 3200
const URL_UNLOCKED = new URLSearchParams(location.search).has('unlocked')

type CallListener = (call: ToolCall) => void

const store = {
  get<T>(key: string, fallback: T): T {
    try {
      const v = localStorage.getItem('cromma:' + key)
      return v ? (JSON.parse(v) as T) : fallback
    } catch {
      return fallback
    }
  },
  set(key: string, value: unknown) {
    try {
      localStorage.setItem('cromma:' + key, JSON.stringify(value))
    } catch {
      /* storage unavailable */
    }
  },
}

class Engine {
  source: SourceKind = 'demo'
  liveStatus: LiveStatus = 'idle'
  liveError = ''
  paused = false
  speed = 1
  version = 0

  calls: ToolCall[] = []
  totals = { calls: 0, files: 0, edits: 0, thinking: 0, output: 0 }
  /** Calls observed since the app opened (drives XP and unlocks). */
  sessionCalls = 0
  perTool = new Map<string, ToolStats>()
  /** Per-15 s bucket counts, oldest first; last element is the live bucket. */
  rateBuckets: number[] = []
  /** Per-tool 15 s bucket counts (Tool × Time heatmap). */
  toolBuckets = new Map<string, number[]>()
  /** tok/s samples, oldest first. */
  tokenRate: number[] = []
  memoryMb = 214
  agents = new Map<string, AgentInfo>()
  sessions: SessionInfo[] = []
  /** Live session being shown (undefined = newest). */
  liveSession: string | undefined
  /** The pinned live session is no longer in ~/.claude/projects. */
  liveMissing = false
  sessionTitle = DEMO_SESSION_TITLE
  sessionStartedAt = demoStartedAt()
  transcript: string = DEMO_TRANSCRIPT
  goalStartedAt = Date.now() - 8 * 60 * 1000
  toasts: Toast[] = []
  unlocked = new Set<string>(store.get<string[]>('achievements', []))
  best = store.get<Record<string, number>>('best', {})

  private fileSet = new Set<string>()
  private listeners = new Set<() => void>()
  private callListeners = new Set<CallListener>()
  private nextId = 1
  private bucketStart = Date.now()
  private tokenAcc = 0
  private simTimer: number | undefined
  private sampleTimer: number | undefined
  private es: EventSource | undefined
  private notifyQueued = false
  private toastId = 1
  private toastQueue: Omit<Toast, 'id'>[] = []
  private toastBusyUntil = 0
  private lastDemoTool = ''
  private liveConnected = false
  /** Reconnect attempts since the stream last said hello (backs off 2 s → 8 s, gives up after 6). */
  private liveRetries = 0

  constructor() {
    this.resetAggregates()
    this.seedDemo()
    this.sampleTimer = window.setInterval(() => this.sample(), 500)
    this.startSim()
  }

  // ---------- subscriptions ----------
  subscribe(fn: () => void) {
    this.listeners.add(fn)
    return () => void this.listeners.delete(fn)
  }

  /** Fires once per tool call as it happens (not for backfilled history). */
  onCall(fn: CallListener) {
    this.callListeners.add(fn)
    return () => void this.callListeners.delete(fn)
  }

  private notify() {
    if (this.notifyQueued) return
    this.notifyQueued = true
    setTimeout(() => {
      this.notifyQueued = false
      this.version++
      this.listeners.forEach((l) => l())
    }, 120)
  }

  // ---------- derived getters ----------
  stats(toolId: string): ToolStats {
    let s = this.perTool.get(toolId)
    if (!s) {
      s = { count: 0, lastAt: 0, recent: [] }
      this.perTool.set(toolId, s)
    }
    return s
  }

  get level() {
    return Math.floor(Math.sqrt(this.sessionCalls / 12)) + 1
  }

  /** Progress 0..1 towards the next level. */
  get levelProgress() {
    const l = this.level - 1
    const lo = l * l * 12
    const hi = (l + 1) * (l + 1) * 12
    return (this.sessionCalls - lo) / (hi - lo)
  }

  isUnlocked(id: string) {
    return URL_UNLOCKED || this.unlocked.has(id)
  }

  recentCalls(n: number) {
    return this.calls.slice(-n).reverse()
  }

  // ---------- ingestion ----------
  private resetAggregates() {
    this.calls = []
    this.totals = { calls: 0, files: 0, edits: 0, thinking: 0, output: 0 }
    this.perTool.clear()
    this.toolBuckets.clear()
    this.rateBuckets = Array(BUCKETS).fill(0)
    for (const t of TOOLS) this.toolBuckets.set(t.id, Array(BUCKETS).fill(0))
    this.tokenRate = Array(TOKEN_SAMPLES).fill(0)
    this.agents.clear()
    this.fileSet.clear()
    this.bucketStart = Date.now()
  }

  private rollBuckets(now: number) {
    while (now - this.bucketStart >= BUCKET_MS) {
      this.bucketStart += BUCKET_MS
      this.rateBuckets.push(0)
      this.rateBuckets.shift()
      for (const arr of this.toolBuckets.values()) {
        arr.push(0)
        arr.shift()
      }
    }
  }

  /** Add a call. `live` = animate + count towards XP. */
  ingest(c: Omit<ToolCall, 'id'>, live = true) {
    const call: ToolCall = { ...c, id: this.nextId++ }
    this.calls.push(call)
    if (this.calls.length > KEEP_CALLS) this.calls.splice(0, this.calls.length - KEEP_CALLS)
    this.totals.calls++
    if (countsAsEdit(call.toolId, call.name)) this.totals.edits++
    if (call.file && !this.fileSet.has(call.file)) {
      if (this.fileSet.size >= MAX_FILES_TRACKED) this.fileSet.clear()
      this.fileSet.add(call.file)
      this.totals.files++
    }
    const s = this.stats(call.toolId)
    s.count++
    s.lastAt = call.t
    s.recent.unshift(call.arg)
    if (s.recent.length > 5) s.recent.pop()

    const agent = this.ensureAgent(call.agentId, call.t)
    agent.calls++
    agent.tokens += call.tokens
    agent.lastToolId = call.toolId
    agent.lastAt = call.t

    // bucket by timestamp so backfilled history shows up in the charts too
    this.rollBuckets(Date.now())
    const b = BUCKETS - 1 - Math.max(0, Math.floor((this.bucketStart + BUCKET_MS - 1 - call.t) / BUCKET_MS))
    if (b >= 0) {
      this.rateBuckets[b]++
      this.toolBuckets.get(call.toolId)![b]++
    }

    if (live) {
      this.tokenAcc += call.tokens
      this.sessionCalls++
      this.callListeners.forEach((l) => l(call))
      this.checkAchievements(call)
    }
    this.notify()
  }

  private ensureAgent(id: string, t: number) {
    let a = this.agents.get(id)
    if (!a) {
      const n = this.agents.size
      a = {
        id,
        name: id === 'main' ? 'main' : 'engineer',
        role: id === 'main' ? 'main' : 'engineer',
        startedAt: t,
        tokens: 0,
        calls: 0,
        lastAt: t,
      }
      if (id !== 'main' && n === 0) this.ensureAgent('main', t)
      this.agents.set(id, a)
    }
    return a
  }

  private sample() {
    const now = Date.now()
    this.rollBuckets(now)
    // tok/s over the last half second, smoothed a little
    const rate = (this.tokenAcc * 2) | 0
    this.tokenAcc = 0
    const prev = this.tokenRate[this.tokenRate.length - 1] ?? 0
    this.tokenRate.push(Math.round(prev * 0.35 + rate * 0.65))
    this.tokenRate.shift()
    this.memoryMb = Math.max(180, Math.min(260, this.memoryMb + (Math.random() - 0.5) * 2))
    this.notify()
  }

  // ---------- achievements & toasts ----------
  /** Queue a toast; one shows at a time (3.2 s each) so bursts of awards never stack over the stage. */
  toast(title: string, body: string) {
    this.toastQueue.push({ title, body })
    if (this.toastQueue.length > 6) this.toastQueue.shift()
    this.drainToasts()
  }

  private drainToasts() {
    const now = Date.now()
    if (!this.toastQueue.length || now < this.toastBusyUntil) return
    const t = { id: this.toastId++, ...this.toastQueue.shift()! }
    this.toastBusyUntil = now + TOAST_GAP_MS
    this.toasts = [t] // one at a time; the queue spaces them out
    this.notify()
    setTimeout(() => {
      this.toasts = this.toasts.filter((x) => x.id !== t.id)
      this.notify()
    }, TOAST_GAP_MS)
    setTimeout(() => this.drainToasts(), TOAST_GAP_MS + 10)
  }

  award(id: string) {
    if (this.unlocked.has(id)) return
    const a = ACHIEVEMENTS.find((x) => x.id === id)
    if (!a) return
    this.unlocked.add(id)
    store.set('achievements', [...this.unlocked])
    this.toast(`🏆 ${a.title}`, a.body)
  }

  /** Records a per-game best; returns true if it is a new record. */
  recordBest(key: string, value: number) {
    if ((this.best[key] ?? 0) >= value) return false
    this.best = { ...this.best, [key]: value }
    store.set('best', this.best)
    return true
  }

  private checkAchievements(call: ToolCall) {
    for (const a of ACHIEVEMENTS as Achievement[]) {
      if (!this.unlocked.has(a.id) && a.check?.(this, call)) this.award(a.id)
    }
  }

  dispose() {
    window.clearTimeout(this.simTimer)
    window.clearInterval(this.sampleTimer)
    this.es?.close()
  }

  // ---------- controls ----------
  setPaused(p: boolean) {
    this.paused = p
    this.notify()
  }

  setSpeed(s: number) {
    this.speed = s
    this.notify()
  }

  setSource(kind: SourceKind) {
    if (kind === this.source) {
      if (kind === 'live' && this.liveStatus === 'error') this.connectLive()
      return
    }
    this.source = kind
    this.es?.close()
    this.es = undefined
    this.resetAggregates()
    if (kind === 'demo') {
      this.sessionStartedAt = demoStartedAt()
      this.liveStatus = 'idle'
      this.sessionTitle = DEMO_SESSION_TITLE
      this.transcript = DEMO_TRANSCRIPT
      this.seedDemo()
    } else {
      this.liveSession = undefined // start from the newest session
      this.liveMissing = false
      this.liveRetries = 0
      this.connectLive()
    }
    this.notify()
  }

  /** Show a different live session (from the sidebar). */
  selectLiveSession(id: string) {
    if (this.source !== 'live' || id === this.liveSession) return
    this.liveSession = id
    this.liveRetries = 0
    this.connectLive()
  }

  // ---------- demo simulator ----------
  private seedDemo() {
    const now = Date.now()
    this.ensureAgent('main', this.sessionStartedAt)
    // Two minutes of history so pages and charts aren't empty on first paint.
    for (let i = 0; i < 260; i++) this.emitDemoCall(undefined, now - 120_000 + i * 460 + Math.random() * 200, false)
    // a token-flow trace with a couple of spikes, like the recording
    this.tokenRate = Array.from({ length: TOKEN_SAMPLES }, (_, i) => {
      const spike = Math.exp(-((i - 22) ** 2) / 6) * 1300 + Math.exp(-((i - 48) ** 2) / 5) * 1500
      return Math.round(260 + 140 * Math.sin(i / 3) + Math.random() * 120 + spike)
    })
    const fixed: Record<string, number> = { READ: 1479, GREP: 1346, GIT: 447, PYTHON: 288, LS: 271 }
    const rest = 6195 - Object.values(fixed).reduce((a, b) => a + b, 0)
    const others = TOOLS.filter((t) => !(t.id in fixed))
    const w = others.reduce((a, t) => a + t.weight, 0)
    let assigned = 0
    for (const t of TOOLS) {
      const n = fixed[t.id] ?? Math.round((t.weight / w) * rest)
      const s = this.stats(t.id)
      s.count = n
      s.lastAt ||= now - Math.random() * 30_000
      while (s.recent.length < 5) s.recent.push(demoArg(t.id).arg)
      if (!(t.id in fixed)) assigned += n
    }
    this.stats('BASH').count += rest - assigned
    this.totals = { calls: 6195, files: 1555, edits: 414, thinking: 178, output: 1_160_000 }
    const minutes = [18.7, 13.7, 4, 3.8, 3.6, 3.4, 2.2, 1.6, 0.9]
    const tokens = [108_800, 313_100, 259_600, 266_700, 246_400, 198_000, 120_500, 88_200, 41_000]
    const main = this.ensureAgent('main', this.sessionStartedAt)
    main.startedAt = this.sessionStartedAt
    main.tokens = 482_300
    minutes.forEach((m, i) => {
      const a = this.ensureAgent(`eng-${i + 1}`, now - m * 60_000)
      a.startedAt = now - m * 60_000
      a.tokens = tokens[i]
    })
  }

  private startSim() {
    const loop = () => {
      const base = 4.2 + 2.4 * Math.sin(Date.now() / 7000) + Math.random() * 1.5
      const delay = 1000 / Math.max(0.5, base * this.speed)
      this.simTimer = window.setTimeout(loop, delay)
      if (this.source !== 'demo' || this.paused) return
      this.emitDemoCall()
    }
    loop()
  }

  /** Emits one simulated call; returns its tool id. */
  emitDemoCall(toolId?: string, at = Date.now(), live = true) {
    const total = TOOLS.reduce((a, t) => a + t.weight, 0)
    let id = toolId
    // agents work in streaks (Grep, Grep, Read, Read…) — that's what makes Loom's bands and Chips' pairs
    if (!id && this.lastDemoTool && Math.random() < 0.55) id = this.lastDemoTool
    if (!id) {
      let r = Math.random() * total
      for (const t of TOOLS) {
        r -= t.weight
        if (r <= 0) {
          id = t.id
          break
        }
      }
    }
    id ??= 'READ'
    this.lastDemoTool = id
    const { arg, file } = demoArg(id)
    // occasionally discover a "new" file so the FILES counter moves (from a bounded pool)
    const f = file && Math.random() < 0.08 ? file.replace(/(\.\w+)$/, `_${this.nextId % 499}$1`) : file
    const agentIdx = 1 + Math.floor(Math.random() * 9)
    const tokens = 40 + Math.floor(Math.random() * 160)
    if (Math.random() < 0.03) this.totals.thinking++
    this.totals.output += Math.floor(tokens * 0.7)
    this.ingest({ t: at, toolId: id, agentId: `eng-${agentIdx}`, arg, file: f, tokens }, live)
    return id
  }

  // ---------- live transcripts ----------
  private connectLive() {
    this.es?.close()
    this.liveConnected = false
    this.liveStatus = 'connecting'
    this.liveError = ''
    this.sessionTitle = 'Live · waiting for transcripts'
    this.transcript = ''
    let es: EventSource
    try {
      es = new EventSource('/api/live' + (this.liveSession ? `?session=${encodeURIComponent(this.liveSession)}` : ''))
    } catch (e) {
      this.liveStatus = 'error'
      this.liveError = String(e)
      return
    }
    this.es = es
    const parse = <T,>(ev: Event) => JSON.parse((ev as MessageEvent).data) as T
    es.addEventListener('hello', (ev) => {
      // A hello is always followed by a full backfill, so start clean (this makes auto-reconnects safe).
      const data = parse<{ sessions: SessionInfo[]; selected?: string; missing?: boolean }>(ev)
      this.resetAggregates()
      this.transcript = ''
      this.liveConnected = true
      this.liveRetries = 0
      this.liveStatus = 'connected'
      this.liveMissing = !!data.missing
      if (data.selected) this.liveSession = data.selected
      this.setSessions(data.sessions)
    })
    es.addEventListener('sessions', (ev) => this.setSessions(parse<SessionInfo[]>(ev)))
    es.addEventListener('backfill', (ev) => {
      const data = parse<{ events: LiveEvent[]; totals?: Engine['totals']; startedAt?: number }>(ev)
      for (const e of data.events) this.ingestLive(e, false)
      // The server's totals cover the whole session; the event list is only the recent history.
      if (data.totals) this.totals = { ...data.totals }
      this.sessionStartedAt = data.startedAt ?? data.events[0]?.ts ?? Date.now()
      this.notify()
    })
    es.addEventListener('events', (ev) => {
      for (const e of parse<LiveEvent[]>(ev)) this.ingestLive(e, !this.paused)
    })
    es.onerror = () => {
      if (this.es !== es) return
      if ((this.liveConnected || this.liveRetries > 0) && this.liveRetries < 6) {
        // Reconnect ourselves, pinned to the session we were showing (EventSource's own retry
        // would reuse the original URL and could jump to a newer session).
        es.close()
        this.liveStatus = 'connecting'
        this.sessionTitle = 'Live · reconnecting…'
        const delay = Math.min(8000, 2000 * 2 ** this.liveRetries++)
        window.setTimeout(() => {
          if (this.source === 'live' && this.es === es) this.connectLive()
        }, delay)
      } else {
        this.liveRetries = 0
        es.close()
        this.liveStatus = 'error'
        this.liveError = 'No live server — run `npm run dev` or `npm start` to stream ~/.claude transcripts. Click Live to retry.'
      }
      this.notify()
    }
  }

  private setSessions(s: SessionInfo[]) {
    this.sessions = s.sort((a, b) => b.mtime - a.mtime)
    const cur = this.sessions.find((x) => x.id === this.liveSession) ?? (this.liveMissing ? undefined : this.sessions[0])
    this.sessionTitle = this.liveMissing
      ? 'That session is no longer active — pick one in the sidebar'
      : cur
        ? cur.title || cur.project
        : 'No active Claude Code sessions'
    this.notify()
  }

  private ingestLive(e: LiveEvent, live: boolean) {
    if (e.kind === 'call') {
      const toolId = classifyTool(e.name, e.arg)
      this.ingest({ t: e.ts, toolId: tool(toolId).id, agentId: e.agentId, arg: e.arg, file: e.file, tokens: 0, name: e.name }, live)
    } else if (e.kind === 'thinking') {
      this.totals.thinking++
    } else if (e.kind === 'tokens') {
      this.totals.output += e.n
      if (live) this.tokenAcc += e.n
      this.ensureAgent(e.agentId, e.ts).tokens += e.n
    } else if (e.kind === 'text') {
      this.transcript = e.text
    }
    this.notify()
  }
}

type LiveEvent =
  | { kind: 'call'; ts: number; agentId: string; name: string; arg: string; file?: string }
  | { kind: 'thinking'; ts: number; agentId: string }
  | { kind: 'tokens'; ts: number; agentId: string; n: number }
  | { kind: 'text'; ts: number; agentId: string; text: string }

function demoStartedAt() {
  return Date.now() - (4 * 3600 + 41 * 60) * 1000
}

export type { Engine }
export const engine = new Engine()
if (new URLSearchParams(location.search).get('source') === 'live') engine.setSource('live')

/** Re-render on engine changes (throttled to ~8 fps). */
export function useEngine() {
  const [, setV] = useState(0)
  useEffect(() => engine.subscribe(() => setV(engine.version)), [])
  return engine
}

/** Re-render only when `select(engine)` changes (compared with Object.is). */
export function useEngineValue<T>(select: (e: Engine) => T): T {
  const [v, setV] = useState(() => select(engine))
  const sel = useRef(select)
  sel.current = select
  useEffect(() => engine.subscribe(() => setV(sel.current(engine))), [])
  return v
}

/** Run a callback for every live tool call while mounted. */
export function useOnCall(fn: CallListener) {
  useEffect(() => engine.onCall(fn), [fn])
}

if (import.meta.hot) import.meta.hot.dispose(() => engine.dispose())

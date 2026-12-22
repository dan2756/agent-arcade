// Live source: tails Claude Code transcripts (~/.claude/projects/**/*.jsonl)
// and streams tool calls to the browser over Server-Sent Events at /api/live.
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'

const ACTIVE_WINDOW_MS = 6 * 60 * 60 * 1000
const BACKFILL_CALLS = 800
const POLL_MS = 1000
const MAX_FILES = 40
// Transcripts can hold base64 screenshots, so the streamed session gets a deep tail.
const BACKFILL_BYTES = 12 * 1024 * 1024
const OTHER_SESSION_BYTES = 256 * 1024
const MAX_READ_BYTES = 4 * 1024 * 1024

export function claudeProjectsDir() {
  const base = process.env.CLAUDE_CONFIG_DIR || path.join(os.homedir(), '.claude')
  return path.join(base, 'projects')
}

function listJsonl(dir, out = [], depth = 0) {
  if (depth > 4) return out
  let entries
  try {
    entries = fs.readdirSync(dir, { withFileTypes: true })
  } catch {
    return out
  }
  for (const e of entries) {
    const p = path.join(dir, e.name)
    if (e.isDirectory()) listJsonl(p, out, depth + 1)
    else if (e.isFile() && e.name.endsWith('.jsonl')) {
      try {
        const st = fs.statSync(p)
        out.push({ path: p, mtime: st.mtimeMs, size: st.size })
      } catch {
        /* file vanished */
      }
    }
  }
  return out
}

function activeFiles(root) {
  const now = Date.now()
  return listJsonl(root)
    .filter((f) => now - f.mtime < ACTIVE_WINDOW_MS)
    .sort((a, b) => b.mtime - a.mtime)
    .slice(0, MAX_FILES)
}

const short = (s, n = 160) => {
  const str = String(s ?? '').replace(/\s+/g, ' ').trim()
  return str.length > n ? str.slice(0, n - 1) + '…' : str
}

export function summarizeInput(name, input = {}) {
  switch (name) {
    case 'Read':
    case 'Write':
    case 'Edit':
    case 'MultiEdit':
    case 'NotebookEdit':
    case 'NotebookRead':
      return { arg: short(input.file_path || input.notebook_path), file: input.file_path || input.notebook_path }
    case 'Grep':
      return { arg: short(`${input.pattern ?? ''}${input.path ? ' · ' + input.path : ''}`) }
    case 'Glob':
      return { arg: short(input.pattern) }
    case 'LS':
      return { arg: short(input.path) }
    case 'Bash':
    case 'PowerShell':
      return { arg: short(input.command) }
    case 'WebFetch':
      return { arg: short(input.url) }
    case 'WebSearch':
      return { arg: short(input.query) }
    case 'Task':
    case 'Agent':
      return { arg: short(input.description || input.prompt) }
    case 'TodoWrite':
      return { arg: `${Array.isArray(input.todos) ? input.todos.length : 0} todos` }
    default:
      return { arg: short(JSON.stringify(input)) }
  }
}

function firstText(content) {
  if (typeof content === 'string') return content
  if (Array.isArray(content)) {
    const t = content.find((b) => b && b.type === 'text')
    return t && typeof t.text === 'string' ? t.text : ''
  }
  return ''
}

/** Parse one transcript line into zero or more stream events. Never throws: a bad record yields []. */
export function parseLine(line, fileInfo) {
  try {
    return parseRecord(line, fileInfo)
  } catch {
    return []
  }
}

function parseRecord(line, fileInfo) {
  let obj
  try {
    obj = JSON.parse(line)
  } catch {
    return []
  }
  if (!obj || typeof obj !== 'object') return []
  const parsed = typeof obj.timestamp === 'string' ? Date.parse(obj.timestamp) : NaN
  const ts = Number.isFinite(parsed) ? parsed : Date.now()
  const sessionId = typeof obj.sessionId === 'string' ? obj.sessionId : fileInfo.sessionId
  const agentId = obj.isSidechain ? String(obj.agentId || `sub-${path.basename(fileInfo.path, '.jsonl').slice(0, 8)}`) : 'main'
  if (typeof obj.cwd === 'string' && obj.cwd && path.basename(obj.cwd) !== fileInfo.project) {
    fileInfo.project = path.basename(obj.cwd)
    fileInfo.changed = true
  }
  const project = fileInfo.project
  const events = []
  const message = obj.message && typeof obj.message === 'object' ? obj.message : null
  if (obj.type === 'user' && !obj.isSidechain && !fileInfo.title && message) {
    const text = firstText(message.content)
    if (text && !text.startsWith('<')) {
      fileInfo.title = short(text, 60)
      fileInfo.changed = true
    }
  }
  if (obj.type === 'summary' && typeof obj.summary === 'string') {
    fileInfo.title = short(obj.summary, 60)
    fileInfo.changed = true
  }
  if (obj.type !== 'assistant' || !message) return events
  const content = Array.isArray(message.content) ? message.content : []
  for (const block of content) {
    if (!block || typeof block !== 'object') continue
    if (block.type === 'tool_use' && typeof block.name === 'string') {
      const input = block.input && typeof block.input === 'object' ? block.input : {}
      events.push({ kind: 'call', ts, sessionId, project, agentId, name: block.name, ...summarizeInput(block.name, input) })
    } else if (block.type === 'thinking') {
      events.push({ kind: 'thinking', ts, sessionId, agentId })
    } else if (block.type === 'text' && typeof block.text === 'string' && block.text && !obj.isSidechain) {
      events.push({ kind: 'text', ts, sessionId, agentId, text: short(block.text, 1200) })
    }
  }
  // Claude Code writes one row per content block and repeats the message's usage on each,
  // so report only the increase over what this message id has already reported.
  const out = Number(message.usage?.output_tokens)
  if (out > 0) {
    const id = typeof message.id === 'string' ? message.id : undefined
    const seen = (fileInfo.usage ??= new Map())
    const prev = id ? (seen.get(id) ?? 0) : 0
    if (out > prev) {
      if (id) {
        seen.set(id, out)
        if (seen.size > 2000) seen.delete(seen.keys().next().value)
      }
      events.push({ kind: 'tokens', ts, sessionId, agentId, n: out - prev })
    }
  }
  return events
}

/** Totals over a list of events, sent with the backfill so reconnects never shrink the dashboard. */
function totalsOf(events) {
  const files = new Set()
  const t = { calls: 0, edits: 0, files: 0, thinking: 0, output: 0 }
  for (const e of events) {
    if (e.kind === 'call') {
      t.calls++
      if (/^(Edit|MultiEdit|Write|NotebookEdit)$/.test(e.name)) t.edits++
      if (e.file) files.add(e.file)
    } else if (e.kind === 'thinking') t.thinking++
    else if (e.kind === 'tokens') t.output += e.n
  }
  t.files = files.size
  return t
}

/** Timestamp of the first record in a transcript (its session start), read from the file head. */
function firstTimestamp(p) {
  try {
    const head = readLines(p, 0, Math.min(fs.statSync(p).size, 64 * 1024))
    for (const line of head.lines) {
      const m = line.match(/"timestamp":"([^"]+)"/)
      const ts = m ? Date.parse(m[1]) : NaN
      if (Number.isFinite(ts)) return ts
    }
  } catch {
    /* unreadable: caller falls back */
  }
  return undefined
}

function fileMeta(p, root) {
  const rel = path.relative(root, p).split(path.sep)
  // Subagent transcripts live at <project>/<session>/subagents/agent-*.jsonl and belong to <session>.
  const sub = rel.length >= 4 && rel[rel.length - 2] === 'subagents'
  const sessionId = sub ? rel[rel.length - 3] : path.basename(p, '.jsonl')
  const meta = { path: p, project: rel[0] || 'project', sessionId, sub, title: '', changed: false }
  // The session's title is its first real request, which lives at the head of the file.
  if (!sub) {
    try {
      for (const line of readLines(p, 0, Math.min(fs.statSync(p).size, 64 * 1024)).lines) {
        if (meta.title) break
        if (line) parseLine(line, meta)
      }
    } catch {
      /* unreadable head: the tail may still supply a title */
    }
    meta.usage = undefined // token bookkeeping starts with the tail read
  }
  return meta
}

/** True when `start` is 0 or the previous byte is a newline, so `start` is the first byte of a line. */
function atLineStart(p, start) {
  if (start <= 0) return true
  const fd = fs.openSync(p, 'r')
  try {
    const buf = Buffer.alloc(1)
    return fs.readSync(fd, buf, 0, 1, start - 1) === 1 && buf[0] === 0x0a
  } finally {
    fs.closeSync(fd)
  }
}

/** Read bytes [start, end) and return the complete lines plus the number of bytes they span. */
function readLines(p, start, end) {
  const fd = fs.openSync(p, 'r')
  try {
    const size = fs.fstatSync(fd).size
    const buf = Buffer.alloc(Math.max(0, end - start))
    const data = buf.subarray(0, fs.readSync(fd, buf, 0, buf.length, start))
    const lastNl = data.lastIndexOf(0x0a)
    let bytes = lastNl < 0 ? 0 : lastNl + 1
    // A finished transcript may omit the final newline. Keep that record once it is complete JSON.
    if (end >= size && data.length > bytes) {
      const tail = data.subarray(bytes).toString('utf8').trim()
      if (tail) {
        try {
          JSON.parse(tail)
          bytes = data.length
        } catch {
          /* incomplete record: wait for the rest of the line */
        }
      }
    }
    if (!bytes) return { lines: [], bytes: 0 }
    return { lines: data.subarray(0, bytes).toString('utf8').split('\n'), bytes }
  } finally {
    fs.closeSync(fd)
  }
}

/**
 * Handle one SSE connection. `?session=<id>` picks the session to stream (default: the most
 * recently active one). Sends hello → backfill, then events / sessions as transcripts grow.
 */
export function handleLive(req, res) {
  const root = claudeProjectsDir()
  const wanted = new URL(req.url ?? '', 'http://localhost').searchParams.get('session') || undefined
  res.writeHead(200, {
    'Content-Type': 'text/event-stream',
    'Cache-Control': 'no-cache',
    Connection: 'keep-alive',
  })
  const send = (type, data) => res.write(`event: ${type}\ndata: ${JSON.stringify(data)}\n\n`)

  const tracked = new Map() // path -> { offset, meta, mtime, partial }
  const backfill = []

  /** Read what a tracked file gained, at most MAX_READ_BYTES per poll. A failed read skips the file's backlog. */
  const readNew = (t, size) => {
    const end = Math.min(size, t.offset + MAX_READ_BYTES)
    let r
    try {
      r = readLines(t.meta.path, t.offset, end)
    } catch {
      t.offset = size
      t.partial = false
      return []
    }
    if (!r.bytes) {
      // one line longer than the read cap (e.g. an inlined screenshot): skip past it
      if (end - t.offset >= MAX_READ_BYTES) {
        t.offset = end
        t.partial = true
      }
      return []
    }
    t.offset += r.bytes
    if (t.partial) {
      r.lines.shift()
      t.partial = false
    }
    const events = []
    for (const line of r.lines) if (line) events.push(...parseLine(line, t.meta))
    return events
  }
  /** Start tracking a file we haven't read: resumed old transcripts can be huge, so begin near the end. */
  const track = (f) => {
    const offset = Math.max(0, f.size - OTHER_SESSION_BYTES)
    const t = { offset, meta: fileMeta(f.path, root), mtime: f.mtime, partial: offset > 0 && !atLineStart(f.path, offset) }
    tracked.set(f.path, t)
    return t
  }
  const backfillFor = (id, events) => {
    const own = events.filter((e) => e.sessionId === id).sort((a, b) => a.ts - b.ts)
    const calls = own.filter((e) => e.kind === 'call').slice(-BACKFILL_CALLS)
    const since = calls[0]?.ts ?? 0
    const callSet = new Set(calls)
    const mainFile = [...tracked.values()].find((t) => t.meta.sessionId === id && !t.meta.sub)
    return {
      // Calls are capped for the visual history; totals cover everything read for this session.
      events: own.filter((e) => (e.kind === 'call' ? callSet.has(e) : e.kind !== 'text' && e.ts >= since)).concat(own.filter((e) => e.kind === 'text').slice(-1)),
      totals: totalsOf(own),
      startedAt: (mainFile && firstTimestamp(mainFile.meta.path)) ?? own[0]?.ts,
    }
  }
  const files = activeFiles(root).map((f) => ({ ...f, meta: fileMeta(f.path, root) }))
  // Read deep into the session we'll stream; other sessions only need a short tail (project, title).
  // (files are newest-first, so files[0] is the session sessions() will rank first too)
  const target = wanted && files.some((f) => f.meta.sessionId === wanted) ? wanted : files[0]?.meta.sessionId
  for (const f of files) {
    const meta = f.meta
    const start = Math.max(0, f.size - (meta.sessionId === target ? BACKFILL_BYTES : OTHER_SESSION_BYTES))
    let read
    try {
      read = readLines(f.path, start, f.size)
    } catch {
      continue
    }
    if (start > 0 && !atLineStart(f.path, start)) read.lines.shift() // first line is partial
    for (const line of read.lines) if (line) backfill.push(...parseLine(line, meta))
    meta.changed = false
    tracked.set(f.path, { offset: start + read.bytes, meta, mtime: f.mtime })
  }

  const sessions = () => {
    const by = new Map()
    for (const { meta, mtime } of tracked.values()) {
      const cur = by.get(meta.sessionId) ?? { id: meta.sessionId, project: meta.project, title: '', mtime: 0 }
      cur.mtime = Math.max(cur.mtime, mtime)
      if (!meta.sub) Object.assign(cur, { project: meta.project, title: meta.title })
      by.set(meta.sessionId, cur)
    }
    return [...by.values()].sort((a, b) => b.mtime - a.mtime)
  }
  const initial = sessions()
  // A requested session that has gone away is reported as missing rather than silently swapped.
  const missing = !!wanted && !initial.some((x) => x.id === wanted)
  let selected = wanted ? (missing ? undefined : wanted) : initial[0]?.id
  const mine = (e) => e.sessionId === selected

  send('hello', { root, sessions: initial, selected, missing })
  send('backfill', selected ? backfillFor(selected, backfill) : { events: [] })

  // Keep the streamed session's files listed even when other sessions' subagents fill MAX_FILES.
  const withSelected = (list) => {
    const have = new Set(list.map((f) => f.path))
    for (const [p, t] of tracked)
      if (t.meta.sessionId === selected && !have.has(p))
        try {
          const st = fs.statSync(p)
          if (Date.now() - st.mtimeMs < ACTIVE_WINDOW_MS) list.push({ path: p, mtime: st.mtimeMs, size: st.size })
        } catch {
          /* deleted */
        }
    return list
  }
  let ticks = 0
  let listed = withSelected(activeFiles(root))
  const poll = () => {
    // Re-list the projects tree every 5 s; in between, only stat files already known.
    const relist = ++ticks % 5 === 0
    listed = relist
      ? withSelected(activeFiles(root))
      : listed.flatMap((f) => {
          try {
            const st = fs.statSync(f.path)
            return [{ path: f.path, mtime: st.mtimeMs, size: st.size }]
          } catch {
            return []
          }
        })
    let changedSessions = false
    const pending = []
    for (const f of listed) {
      let t = tracked.get(f.path)
      if (!t) {
        t = track(f)
        changedSessions = true
      }
      if (f.size < t.offset) {
        // truncated or rewritten: restart near the end
        t.offset = Math.max(0, f.size - OTHER_SESSION_BYTES)
        t.partial = t.offset > 0 && !atLineStart(f.path, t.offset)
      }
      if (f.size === t.offset) continue
      t.mtime = f.mtime
      pending.push(...readNew(t, f.size))
      if (t.meta.changed) {
        t.meta.changed = false
        changedSessions = true
      }
    }
    // Connected before any session existed? Adopt the first one that appears, sending what we
    // just read as its history (not as new calls).
    if (!selected && !wanted && changedSessions) {
      const all = sessions()
      if (all.length) {
        selected = all[0].id
        send('hello', { root, sessions: all, selected, missing: false })
        send('backfill', backfillFor(selected, pending))
        pending.length = 0
      }
    }
    const out = pending.filter(mine)
    if (out.length) send('events', out)
    if (relist) {
      const live = new Set(listed.map((f) => f.path))
      for (const p of tracked.keys())
        if (!live.has(p)) {
          tracked.delete(p) // aged out of the active window, or deleted
          changedSessions = true
        }
    }
    if (changedSessions) send('sessions', sessions())
  }
  const timer = setInterval(poll, POLL_MS)
  const keepAlive = setInterval(() => res.write(': ping\n\n'), 15000)
  req.on('close', () => {
    clearInterval(timer)
    clearInterval(keepAlive)
  })
}

export function liveTranscriptPlugin() {
  return {
    name: 'cromma-live-transcripts',
    configureServer(server) {
      server.middlewares.use('/api/live', handleLive)
    },
    configurePreviewServer(server) {
      server.middlewares.use('/api/live', handleLive)
    },
  }
}

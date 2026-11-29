// Code rot finder: scans one project folder for signs of decay (stale files, modules and
// dependencies nobody uses, copy-paste, leftover debug code, suppressed checks…) and scores
// every file. Served at /api/rot; `?session=<id>` scans that live session's working folder,
// otherwise this app's own source.
import fs from 'node:fs'
import fsp from 'node:fs/promises'
import path from 'node:path'
import { execFile } from 'node:child_process'
import { fileURLToPath } from 'node:url'
import { claudeProjectsDir } from './live.mjs'

const APP_ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')
const MAX_FILES = 4000
const MAX_FILE_BYTES = 512 * 1024
const MAX_FINDINGS = 40 // per file
const MAX_ROTTING = 300
const STALE_DAYS = 180
const DUP_LINES = 6
const DAY = 86_400_000

const SKIP_DIRS = new Set(['node_modules', '.git', 'dist', 'build', 'out', 'coverage', '.next', '.nuxt', '.svelte-kit', '.turbo', '.cache', 'vendor', 'target', '__pycache__', '.venv', 'venv'])
const CODE_EXT = new Set(['.ts', '.tsx', '.js', '.jsx', '.mjs', '.cjs', '.mts', '.cts', '.vue', '.svelte', '.py', '.rb', '.go', '.rs', '.java', '.kt', '.swift', '.c', '.h', '.cc', '.cpp', '.hpp', '.cs', '.php', '.lua', '.luau', '.sh', '.sql', '.css', '.scss', '.sass', '.less', '.html'])
// Files that can point at other files (package.json scripts, workflow yaml…) without importing them.
const REF_EXT = new Set(['.json', '.yml', '.yaml', '.toml'])
const JS = /\.[cm]?[jt]sx?$/
const TS = /\.[cm]?tsx?$/
const STYLE = /\.(?:css|scss|sass|less)$/
const IMPORTER = /\.(?:[cm]?[jt]sx?|vue|svelte|html|css|scss|sass|less)$/
const ORPHAN_CANDIDATE = /\.(?:[cm]?[jt]sx?|vue|svelte|css|scss|sass|less)$/
const ENTRY = /(?:^|\/)(?:main|index)\.[cm]?[jt]sx?$|\.config\.[cm]?[jt]s$|\.d\.[cm]?ts$|[./](?:test|spec|stories)\.[cm]?[jt]sx?$|(?:^|\/)__tests__\//
const HASH_COMMENT = /\.(?:py|rb|sh)$/
const DASH_COMMENT = /\.(?:lua|luau|sql)$/
const LOGGING_OK = /(?:^|\/)(?:server|scripts?|bin|cli|tools)(?:\/|\.[cm]?[jt]s$)/
const RESOLVE_EXT = ['', '.ts', '.tsx', '.js', '.jsx', '.mjs', '.cjs', '.mts', '.cts', '.vue', '.svelte', '.css', '.scss', '.json']

const MARKER = /(?:\/\/|\/\*|^\s*\*|#|--|<!--)\s*(TODO|FIXME|HACK|XXX)\b:?\s*(.*)/
const SUPPRESS = /(?:\/\/|\/\*|#)\s*(?:@ts-ignore|@ts-nocheck|eslint-disable|type:\s*ignore|noqa|pylint:\s*disable|nolint)/
const DEBUG = /\bconsole\.(?:log|debug|trace|dir)\(|^\s*debugger\b/
const ANY = /:\s*any\b(?![-\w])|\bas\s+any\b|<any>|\bany\[\]/
const COMMENT_LINE = /^\s*(?:\/\/|\/\*|\*|#|--)/
const CODEISH = /[;{}]\s*$|^(?:const|let|var|if|else|for|while|return|import|export|function|class|def|await|try|catch|elif|from)\b|^[\w.$[\]]+\s*(?:=|\+=|-=)\s*\S|^[\w.$]+\(.*\)[;,]?$/
const STRONG = /[;{})]\s*$|^[\w.$[\]]+\s*=\s*\S/
const QUOTED = /['"`]([^'"`\s]{1,200})['"`]/g

export const WEIGHTS = { todo: 2, fixme: 3, commented: 3, debug: 1, suppress: 2, any: 1, big: 4, huge: 8, orphan: 10, dep: 5 }

function run(cmd, args) {
  return new Promise((resolve, reject) =>
    execFile(cmd, args, { maxBuffer: 64 * 1024 * 1024, windowsHide: true }, (err, out) => (err ? reject(err) : resolve(String(out)))),
  )
}

async function listFiles(dir) {
  try {
    const out = await run('git', ['-C', dir, '-c', 'core.quotepath=off', 'ls-files', '-co', '--exclude-standard'])
    return out.split('\n').filter(Boolean)
  } catch {
    // Not a git checkout: walk it ourselves.
    const files = []
    const walk = (rel) => {
      if (files.length > MAX_FILES * 2) return
      let entries = []
      try {
        entries = fs.readdirSync(path.join(dir, rel), { withFileTypes: true })
      } catch {
        return
      }
      for (const d of entries) {
        const p = rel ? `${rel}/${d.name}` : d.name
        if (d.isDirectory()) {
          if (!SKIP_DIRS.has(d.name) && !d.name.startsWith('.')) walk(p)
        } else if (d.isFile()) files.push(p)
      }
    }
    walk('')
    return files
  }
}

/** Last commit time per file (ms), or undefined when git history isn't available. */
async function lastCommitTimes(dir) {
  try {
    const out = await run('git', ['-C', dir, '-c', 'core.quotepath=off', 'log', '-n', '4000', '--format=@@%ct', '--name-only', '--relative'])
    const times = new Map()
    let t = 0
    for (const line of out.split('\n')) {
      if (line.startsWith('@@')) t = Number(line.slice(2)) * 1000
      else if (line && !times.has(line)) times.set(line, t)
    }
    return times.size ? times : undefined
  } catch {
    return undefined
  }
}

/** Compile tsconfig/jsconfig `paths` (e.g. "@/*": ["src/*"]) into prefix rewrites. */
function aliases(dir) {
  for (const name of ['tsconfig.json', 'jsconfig.json']) {
    try {
      const raw = fs.readFileSync(path.join(dir, name), 'utf8').replace(/\/\*[\s\S]*?\*\/|^\s*\/\/.*$/gm, '').replace(/,(\s*[}\]])/g, '$1')
      const opts = JSON.parse(raw).compilerOptions ?? {}
      const base = opts.baseUrl ?? '.'
      return Object.entries(opts.paths ?? {}).flatMap(([from, to]) =>
        Array.isArray(to) && to[0] ? [{ from: from.replace(/\*$/, ''), to: path.posix.join(base, String(to[0]).replace(/\*$/, '')) }] : [],
      )
    } catch {
      /* missing or unparsable: try the next one */
    }
  }
  return []
}

function cyrb53(str) {
  let h1 = 0xdeadbeef
  let h2 = 0x41c6ce57
  for (let i = 0; i < str.length; i++) {
    const ch = str.charCodeAt(i)
    h1 = Math.imul(h1 ^ ch, 2654435761)
    h2 = Math.imul(h2 ^ ch, 1597334677)
  }
  h1 = Math.imul(h1 ^ (h1 >>> 16), 2246822507) ^ Math.imul(h2 ^ (h2 >>> 13), 3266489909)
  h2 = Math.imul(h2 ^ (h2 >>> 16), 2246822507) ^ Math.imul(h1 ^ (h1 >>> 13), 3266489909)
  return 4294967296 * (2097151 & h2) + (h1 >>> 0)
}

const clip = (s, n = 110) => (s.length > n ? s.slice(0, n - 1) + '…' : s)
const packageOf = (spec) => (spec.startsWith('@') ? spec.split('/').slice(0, 2).join('/') : spec.split('/')[0])

export async function scanRot(dir) {
  const started = Date.now()
  const all = (await listFiles(dir)).map((f) => f.replace(/\\/g, '/'))
  const wanted = all.filter((f) => {
    const ext = path.extname(f).toLowerCase()
    return (CODE_EXT.has(ext) || REF_EXT.has(ext)) && !/\.min\.|(?:^|\/)package-lock\.json$|\.lock$/.test(f) && !f.split('/').some((p) => SKIP_DIRS.has(p))
  })
  const truncated = wanted.length > MAX_FILES
  const paths = wanted.slice(0, MAX_FILES)
  const known = new Set(paths)
  const [times, texts] = await Promise.all([
    lastCommitTimes(dir),
    Promise.all(
      paths.map(async (rel) => {
        try {
          const abs = path.join(dir, rel)
          const st = await fsp.stat(abs)
          if (st.size > MAX_FILE_BYTES) return null
          const text = await fsp.readFile(abs, 'utf8')
          return text.includes('\0') ? null : { rel, text, mtime: st.mtimeMs }
        } catch {
          return null
        }
      }),
    ),
  ])
  const docs = texts.filter(Boolean)
  const alias = aliases(dir)
  const refs = new Set() // files something points at
  const usedPackages = new Set()
  let refText = ''
  const resolve = (from, spec) => {
    let base
    if (spec.startsWith('./') || spec.startsWith('../')) base = path.posix.join(path.posix.dirname(from), spec)
    else if (spec.startsWith('/')) base = spec.slice(1)
    else {
      const a = alias.find((x) => x.from && spec.startsWith(x.from))
      if (!a) return undefined
      base = path.posix.join(a.to, spec.slice(a.from.length))
    }
    base = base.replace(/[?#].*$/, '')
    const tries = RESOLVE_EXT.map((e) => base + e).concat(RESOLVE_EXT.slice(1).map((e) => `${base}/index${e}`))
    if (/\.[cm]?js$/.test(base)) tries.push(base.replace(/js$/, 'ts'), base.replace(/js$/, 'tsx'))
    return tries.find((t) => known.has(t))
  }

  const files = []
  for (const { rel, text, mtime } of docs) {
    const ext = path.extname(rel).toLowerCase()
    if (REF_EXT.has(ext) || ext === '.html') refText += '\n' + text
    if (IMPORTER.test(rel))
      for (const m of text.matchAll(QUOTED)) {
        const spec = m[1]
        const hit = resolve(rel, spec)
        if (hit && hit !== rel) refs.add(hit)
        else if (/^@?[a-z0-9][\w.-]*(?:\/[\w.-]+)*$/i.test(spec) && !spec.includes('..')) usedPackages.add(packageOf(spec))
      }
    if (!CODE_EXT.has(ext)) continue
    const lines = text.split(/\r?\n/)
    const f = { path: rel, lines: lines.length, time: times?.get(rel) ?? mtime, findings: [], score: 0, ml: [] }
    const add = (kind, line, msg, points) => {
      f.score += points
      if (f.findings.length < MAX_FINDINGS) f.findings.push({ kind, line, text: clip(msg.trim()) })
    }
    const jsLike = JS.test(rel)
    const comment = HASH_COMMENT.test(rel) ? '#' : DASH_COMMENT.test(rel) ? '--' : STYLE.test(rel) || ext === '.html' ? null : '//'
    let streak = []
    const flushRun = () => {
      if (streak.length >= 3 && streak.filter((r) => r.strong).length >= 2)
        add('commented', streak[0].n, `${streak.length} commented-out lines: ${streak[0].body}`, WEIGHTS.commented)
      streak = []
    }
    lines.forEach((raw, i) => {
      const n = i + 1
      const line = raw.trim()
      const mk = MARKER.exec(raw)
      if (mk) {
        const hard = mk[1] === 'FIXME' || mk[1] === 'HACK'
        add('todo', n, `${mk[1]}${mk[2] ? ': ' + mk[2] : ''}`, hard ? WEIGHTS.fixme : WEIGHTS.todo)
      }
      if (SUPPRESS.test(raw)) add('suppress', n, line, WEIGHTS.suppress)
      const isComment = COMMENT_LINE.test(raw)
      if (jsLike && !isComment && !LOGGING_OK.test(rel) && DEBUG.test(raw)) add('debug', n, line, WEIGHTS.debug)
      if (TS.test(rel) && !isComment && ANY.test(raw)) add('any', n, line, WEIGHTS.any)
      if (comment && line.startsWith(comment) && !line.startsWith('#!') && !mk) {
        const body = line.slice(comment.length).trim()
        if (CODEISH.test(body)) streak.push({ n, body, strong: STRONG.test(body) })
        else flushRun()
      } else flushRun()
      // Copy-paste detection works on meaningful code lines only.
      if (comment && !isComment && line.length >= 4 && !/^(?:import\b|from\b|export \{|[}\])]+[;,]?$|<\/)/.test(line)) f.ml.push({ t: line.replace(/\s+/g, ' '), n })
    })
    flushRun()
    if (lines.length >= 1000) add('big', 1, `${lines.length} lines — hard to hold in your head`, WEIGHTS.huge)
    else if (lines.length >= 500) add('big', 1, `${lines.length} lines — getting long`, WEIGHTS.big)
    files.push(f)
  }

  // ---------- copy-paste ----------
  const seen = new Map()
  const marks = new Map() // file → Map<window index, partner>
  const mark = (f, i, partner) => {
    let m = marks.get(f)
    if (!m) marks.set(f, (m = new Map()))
    if (!m.has(i)) m.set(i, partner)
  }
  for (const f of files)
    for (let i = 0; i + DUP_LINES <= f.ml.length; i++) {
      const key = cyrb53(f.ml.slice(i, i + DUP_LINES).map((x) => x.t).join('\n'))
      const first = seen.get(key)
      if (!first) seen.set(key, { f, i })
      else if (first.f !== f || i - first.i >= DUP_LINES) {
        mark(f, i, first)
        mark(first.f, first.i, { f, i })
      }
    }
  for (const [f, m] of marks) {
    const idx = [...m.keys()].sort((a, b) => a - b)
    let dupLines = 0
    for (let k = 0; k < idx.length; ) {
      let end = k
      while (end + 1 < idx.length && idx[end + 1] <= idx[end] + 1) end++
      const size = idx[end] - idx[k] + DUP_LINES
      const p = m.get(idx[k])
      const where = p.f === f ? `line ${p.f.ml[p.i].n}` : `${p.f.path}:${p.f.ml[p.i].n}`
      dupLines += size
      if (f.findings.length < MAX_FINDINGS) f.findings.push({ kind: 'dup', line: f.ml[idx[k]].n, text: `${size} lines also in ${where}` })
      k = end + 1
    }
    f.score += Math.min(12, Math.ceil(dupLines / DUP_LINES))
    f.dupLines = dupLines
  }

  // ---------- orphans and staleness ----------
  const newest = Math.max(0, ...files.map((f) => f.time))
  for (const f of files) {
    if (ORPHAN_CANDIDATE.test(f.path) && !ENTRY.test(f.path) && !refs.has(f.path) && !refText.includes(f.path)) {
      f.score += WEIGHTS.orphan
      f.findings.unshift({ kind: 'orphan', line: 1, text: 'Nothing imports or references this file' })
    }
    const idle = (newest - f.time) / DAY
    if (idle > STALE_DAYS) {
      const pts = Math.min(10, 3 + Math.floor((idle - STALE_DAYS) / 90))
      f.score += pts
      f.findings.unshift({ kind: 'stale', line: 1, text: `Untouched for ${Math.round(idle)} days while the rest of the project moved on` })
    }
  }

  // ---------- dependencies ----------
  let deps = []
  try {
    const pkg = JSON.parse(fs.readFileSync(path.join(dir, 'package.json'), 'utf8'))
    deps = Object.entries(pkg.dependencies ?? {})
      .filter(([name]) => !usedPackages.has(name) && !name.startsWith('@types/'))
      .map(([name, version]) => ({ name, version: String(version) }))
  } catch {
    /* no package.json */
  }

  const rotting = files
    .filter((f) => f.score > 0)
    .sort((a, b) => b.score - a.score || a.path.localeCompare(b.path))
    .slice(0, MAX_ROTTING)
    .map((f) => ({
      path: f.path,
      lines: f.lines,
      ageDays: Math.round((Date.now() - f.time) / DAY),
      score: f.score,
      findings: f.findings.sort((a, b) => a.line - b.line),
    }))
  const counts = {}
  for (const f of files) for (const x of f.findings) counts[x.kind] = (counts[x.kind] ?? 0) + 1
  counts.dep = deps.length
  const lines = files.reduce((a, f) => a + f.lines, 0)
  const score = files.reduce((a, f) => a + f.score, 0) + deps.length * WEIGHTS.dep
  const perKloc = score / Math.max(1, lines / 1000)
  const grade = perKloc < 8 ? 'A' : perKloc < 16 ? 'B' : perKloc < 30 ? 'C' : perKloc < 50 ? 'D' : 'F'
  return {
    name: path.basename(dir),
    dir,
    scannedAt: Date.now(),
    ms: Date.now() - started,
    git: !!times,
    truncated,
    files: files.length,
    lines,
    score,
    perKloc: Math.round(perKloc * 10) / 10,
    grade,
    counts,
    deps,
    rotting,
  }
}

/** The working folder a Claude Code session ran in, read from its transcript. */
export function sessionCwd(id) {
  if (!/^[\w-]+$/.test(id)) return undefined
  const root = claudeProjectsDir()
  let projects = []
  try {
    projects = fs.readdirSync(root)
  } catch {
    return undefined
  }
  for (const p of projects) {
    const file = path.join(root, p, `${id}.jsonl`)
    if (!fs.existsSync(file)) continue
    const fd = fs.openSync(file, 'r')
    try {
      const buf = Buffer.alloc(256 * 1024)
      const head = buf.subarray(0, fs.readSync(fd, buf, 0, buf.length, 0)).toString('utf8')
      for (const line of head.split('\n')) {
        const m = line.match(/"cwd":("(?:[^"\\]|\\.)*")/)
        if (!m) continue
        const cwd = JSON.parse(m[1])
        if (fs.statSync(cwd, { throwIfNoEntry: false })?.isDirectory()) return cwd
      }
    } finally {
      fs.closeSync(fd)
    }
  }
  return undefined
}

const inflight = new Map()

export async function handleRot(req, res) {
  const session = new URL(req.url ?? '', 'http://localhost').searchParams.get('session')
  const reply = (code, body) => {
    res.writeHead(code, { 'Content-Type': 'application/json', 'Cache-Control': 'no-store' })
    res.end(JSON.stringify(body))
  }
  const dir = session ? sessionCwd(session) : APP_ROOT
  if (!dir) return reply(404, { error: "Couldn't find that session's project folder." })
  try {
    // Two tabs asking at once share one scan.
    if (!inflight.has(dir)) inflight.set(dir, scanRot(dir).finally(() => inflight.delete(dir)))
    reply(200, await inflight.get(dir))
  } catch (err) {
    reply(500, { error: String(err?.message ?? err) })
  }
}

export function rotFinderPlugin() {
  return {
    name: 'cromma-rot-finder',
    configureServer(server) {
      server.middlewares.use('/api/rot', handleRot)
    },
    configurePreviewServer(server) {
      server.middlewares.use('/api/rot', handleRot)
    },
  }
}

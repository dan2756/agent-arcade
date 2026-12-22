// Production server: serves the built app from dist/ plus the /api/live stream and /api/rot scans.
import http from 'node:http'
import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath, pathToFileURL } from 'node:url'
import { handleLive } from './live.mjs'
import { handleRot } from './rot.mjs'

const dist = path.join(path.dirname(fileURLToPath(import.meta.url)), '..', 'dist')
const port = Number(process.env.PORT) || 4317
const types = { '.html': 'text/html', '.js': 'text/javascript', '.css': 'text/css', '.svg': 'image/svg+xml', '.woff2': 'font/woff2', '.woff': 'font/woff', '.png': 'image/png' }

/**
 * File to serve for a URL path. Stays inside `distDir`: a request like
 * `/../dist-evil/secret` must not match a sibling of dist just because
 * `startsWith(dist)` is true for `…/dist-evil`. Missing paths and bad
 * percent-encoding fall back to index.html (the app is a SPA).
 */
export function resolveStatic(distDir, pathname) {
  const root = path.resolve(distDir)
  const fallback = path.join(root, 'index.html')
  let decoded
  try {
    decoded = decodeURIComponent(pathname || '/')
  } catch {
    return fallback
  }
  if (decoded.includes('\0')) return fallback
  const rel = decoded.replace(/^[/\\]+/, '')
  if (!rel) return fallback
  const file = path.resolve(root, rel)
  if (file !== root && !file.startsWith(root + path.sep)) return fallback
  try {
    if (fs.statSync(file).isFile()) return file
  } catch {
    /* missing or unreadable */
  }
  return fallback
}

/** Write `file` to the response. A read error closes the socket instead of crashing the process. */
export function pipeStatic(res, file) {
  res.writeHead(200, { 'Content-Type': types[path.extname(file)] ?? 'application/octet-stream' })
  const stream = fs.createReadStream(file)
  stream.on('error', () => {
    if (!res.destroyed) res.destroy()
  })
  stream.pipe(res)
}

export function startServer() {
  return http
    .createServer((req, res) => {
      let url
      try {
        url = new URL(req.url ?? '/', 'http://localhost')
      } catch {
        res.writeHead(400)
        res.end()
        return
      }
      if (url.pathname === '/api/live') return handleLive(req, res)
      if (url.pathname === '/api/rot') return handleRot(req, res)
      pipeStatic(res, resolveStatic(dist, url.pathname))
    })
    .listen(port, '127.0.0.1', () => console.log(`CrommaCode on http://localhost:${port}`))
}

const entry = process.argv[1]
if (entry && import.meta.url === pathToFileURL(path.resolve(entry)).href) startServer()

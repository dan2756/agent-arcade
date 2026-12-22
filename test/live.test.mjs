import assert from 'node:assert/strict'
import fs from 'node:fs'
import http from 'node:http'
import os from 'node:os'
import path from 'node:path'
import { test } from 'node:test'
import { handleLive, summarizeInput } from '../server/live.mjs'

const BACKFILL_BYTES = 12 * 1024 * 1024

function rec(session, id, command) {
  return JSON.stringify({
    type: 'assistant',
    timestamp: '2026-01-01T00:00:00.000Z',
    sessionId: session,
    cwd: '/tmp/demo',
    message: { id, content: [{ type: 'tool_use', name: 'Bash', input: { command } }] },
  })
}

function padRecord(session, id, command, length) {
  const base = rec(session, id, command)
  if (base.length > length) throw new Error(`record longer than ${length}`)
  return rec(session, id, command + 'x'.repeat(length - base.length))
}

function collectBackfill(port, session) {
  return new Promise((resolve, reject) => {
    const req = http.get(`http://127.0.0.1:${port}/?session=${session}`, (res) => {
      let buf = ''
      res.on('data', (chunk) => {
        buf += chunk
        let i
        while ((i = buf.indexOf('\n\n')) >= 0) {
          const block = buf.slice(0, i)
          buf = buf.slice(i + 2)
          const ev = /event: (\w+)/.exec(block)?.[1]
          const data = /data: (.*)/.exec(block)?.[1]
          if (ev === 'backfill' && data) {
            clearTimeout(timer)
            req.destroy()
            resolve(JSON.parse(data))
            return
          }
        }
      })
    })
    req.on('error', (err) => {
      if (err.code !== 'ECONNRESET') reject(err)
    })
    const timer = setTimeout(() => {
      req.destroy()
      reject(new Error('timed out waiting for backfill'))
    }, 8000)
  })
}

async function withLiveServer(files, fn) {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'cromma-live-'))
  const prev = process.env.CLAUDE_CONFIG_DIR
  process.env.CLAUDE_CONFIG_DIR = root
  const proj = path.join(root, 'projects', 'demo')
  fs.mkdirSync(proj, { recursive: true })
  for (const [name, body] of Object.entries(files)) fs.writeFileSync(path.join(proj, name), body)
  const server = http.createServer((req, res) => handleLive(req, res))
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve))
  try {
    await fn(server.address().port)
  } finally {
    await new Promise((resolve, reject) => server.close((err) => (err ? reject(err) : resolve())))
    if (prev === undefined) delete process.env.CLAUDE_CONFIG_DIR
    else process.env.CLAUDE_CONFIG_DIR = prev
    fs.rmSync(root, { recursive: true, force: true })
  }
}

test('summarizes PowerShell commands and notebook paths', () => {
  assert.deepEqual(summarizeInput('PowerShell', { command: 'Get-ChildItem' }), { arg: 'Get-ChildItem' })
  assert.deepEqual(summarizeInput('NotebookRead', { notebook_path: 'nb.ipynb' }), { arg: 'nb.ipynb', file: 'nb.ipynb' })
  assert.deepEqual(summarizeInput('Bash', { command: 'git status' }), { arg: 'git status' })
})

test('backfill includes a final transcript line that has no trailing newline', async () => {
  const body = rec('no-nl', 'a', 'echo one') + '\n' + rec('no-nl', 'b', 'echo two')
  await withLiveServer({ 'no-nl.jsonl': body }, async (port) => {
    const backfill = await collectBackfill(port, 'no-nl')
    const calls = backfill.events.filter((e) => e.kind === 'call').map((e) => e.arg)
    assert.deepEqual(calls, ['echo one', 'echo two'])
  })
})

test('backfill keeps a complete line when the tail starts on a line boundary', async () => {
  const pad = rec('aligned', 'pad', 'echo PAD')
  const keep = rec('aligned', 'keep', 'echo KEEP_ME')
  const lastLen = BACKFILL_BYTES - (keep.length + 1) - 1
  const last = padRecord('aligned', 'after', 'echo AFTER', lastLen)
  const body = pad + '\n' + keep + '\n' + last + '\n'
  assert.equal(body.length - BACKFILL_BYTES, pad.length + 1)
  await withLiveServer({ 'aligned.jsonl': body }, async (port) => {
    const backfill = await collectBackfill(port, 'aligned')
    const calls = backfill.events.filter((e) => e.kind === 'call').map((e) => e.arg)
    assert.equal(calls.some((arg) => arg.includes('KEEP_ME')), true)
    assert.equal(calls.some((arg) => arg.includes('PAD')), false)
    assert.equal(calls.some((arg) => arg.startsWith('echo AFTER')), true)
  })
})

import assert from 'node:assert/strict'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { test } from 'node:test'
import { resolveStatic } from './serve.mjs'

function fixture() {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'cromma-static-'))
  const dist = path.join(root, 'dist')
  fs.mkdirSync(path.join(dist, 'assets'), { recursive: true })
  fs.writeFileSync(path.join(dist, 'index.html'), '<!doctype html>')
  fs.writeFileSync(path.join(dist, 'assets', 'app.js'), 'console.log(1)')
  fs.mkdirSync(path.join(root, 'dist-evil'))
  fs.writeFileSync(path.join(root, 'dist-evil', 'secret.txt'), 'nope')
  fs.writeFileSync(path.join(root, 'package.json'), '{"private":true}')
  return { root, dist }
}

test('serves files inside dist and falls back for the spa', () => {
  const { root, dist } = fixture()
  try {
    assert.equal(resolveStatic(dist, '/assets/app.js'), path.join(dist, 'assets', 'app.js'))
    assert.equal(resolveStatic(dist, '/'), path.join(dist, 'index.html'))
    assert.equal(resolveStatic(dist, '/missing'), path.join(dist, 'index.html'))
    assert.equal(resolveStatic(dist, '/assets'), path.join(dist, 'index.html'))
  } finally {
    fs.rmSync(root, { recursive: true, force: true })
  }
})

test('does not serve a sibling of dist or escape the root', () => {
  const { root, dist } = fixture()
  try {
    const index = path.join(dist, 'index.html')
    assert.equal(resolveStatic(dist, '/../dist-evil/secret.txt'), index)
    assert.equal(resolveStatic(dist, '/../package.json'), index)
    assert.equal(resolveStatic(dist, '/assets/../../dist-evil/secret.txt'), index)
    assert.equal(resolveStatic(dist, '/%2e%2e/dist-evil/secret.txt'), index)
    assert.equal(resolveStatic(dist, '/%'), index)
  } finally {
    fs.rmSync(root, { recursive: true, force: true })
  }
})

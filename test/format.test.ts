import assert from 'node:assert/strict'
import { test } from 'node:test'
import { ago, compact, duration, tail } from '../src/ui/format.ts'

test('compact keeps small counts exact and abbreviates the rest', () => {
  assert.equal(compact(0), '0')
  assert.equal(compact(12.4), '12')
  assert.equal(compact(1500), '1500')
  assert.equal(compact(9999), '9999')
  assert.equal(compact(10000), '10k')
  assert.equal(compact(1160000), '1.16M')
  assert.equal(compact(1100000), '1.1M')
  assert.equal(compact(1010000), '1.01M')
  assert.equal(compact(1_000_000_000), '1B')
  assert.equal(compact(1_500_000_000), '1.5B')
})

test('compact does not roll a unit over to 1000 of the same suffix', () => {
  assert.equal(compact(999949), '999.9k')
  assert.equal(compact(999950), '1M')
  assert.equal(compact(1_000_000), '1M')
  assert.equal(compact(999_994_999), '999.99M')
  assert.equal(compact(999_995_000), '1B')
})

test('ago and duration stay non-negative', () => {
  const now = 1_700_000_000_000
  assert.equal(ago(now, now), '0s ago')
  assert.equal(ago(now + 5000, now), '0s ago')
  assert.equal(ago(now - 12_000, now), '12s ago')
  assert.equal(ago(now - 3 * 60_000, now), '3m ago')
  assert.equal(ago(now - 2 * 3600_000, now), '2h ago')
  assert.equal(duration(0), '0s')
  assert.equal(duration(-50), '0s')
  assert.equal(duration(18 * 60_000 + 44_000), '18m 44s')
  assert.equal(duration((4 * 3600 + 41 * 60) * 1000), '4h 41m')
})

test('tail keeps the end of a long path', () => {
  assert.equal(tail('short', 10), 'short')
  assert.equal(tail('providers/roster.rs', 12), '…s/roster.rs')
})

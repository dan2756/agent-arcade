// Achievements are our own gamification layer on top of the reference app.
// Unlocks persist in localStorage; `check` runs after every live tool call.
import type { Engine, ToolCall } from './engine'
import { countsAsEdit } from './tools'

export interface Achievement {
  id: string
  title: string
  body: string
  /** Automatic unlock rule; game modes award the rest via engine.award(id). */
  check?: (e: Engine, call: ToolCall) => boolean
}

const count = (e: Engine, id: string) => e.stats(id).count

export const ACHIEVEMENTS: Achievement[] = [
  { id: 'warmup', title: 'Warm-up lap', body: '25 tool calls watched this session.', check: (e) => e.sessionCalls >= 25 },
  {
    id: 'unlock-brawl',
    title: 'AI Dev Brawl unlocked',
    body: '150 calls watched — agents can now fight it out.',
    check: (e) => e.sessionCalls >= 150,
  },
  {
    id: 'unlock-ladder',
    title: 'Ladder unlocked',
    body: '400 calls watched — the agent ladder is open.',
    check: (e) => e.sessionCalls >= 400,
  },
  {
    id: 'grep-goblin',
    title: 'Grep goblin',
    body: 'Five Greps in a row.',
    check: (e) => e.recentCalls(5).every((c) => c.toolId === 'GREP') && e.calls.length >= 5,
  },
  { id: 'polyglot', title: 'Polyglot', body: '12 different tools fired this session.', check: (e) => distinctLive(e) >= 12 },
  { id: 'shipwright', title: 'Shipwright', body: 'An Edit followed by a Test.', check: (e, c) => c.toolId === 'TEST' && countsAsEdit(e.recentCalls(2)[1]?.toolId ?? '', e.recentCalls(2)[1]?.name) },
  { id: 'reader', title: 'Read the manual', body: 'READ passed 1,500 calls.', check: (e) => count(e, 'READ') >= 1500 },
  { id: 'level-5', title: 'Level 5', body: 'Keep the swarm busy.', check: (e) => e.level >= 5 },
  // awarded by game modes
  { id: 'rhythm-combo-50', title: 'In the pocket', body: '50-note combo in Rhythm.' },
  { id: 'rhythm-player', title: 'Hands on', body: 'Hit a note yourself in Rhythm play mode.' },
  { id: 'chips-jackpot', title: 'Jackpot', body: 'A Chips hand scored over 2,000.' },
  { id: 'loom-bolt', title: 'Bolt of cloth', body: 'Loom wove 200 picks.' },
  { id: 'factory-shift', title: 'Full shift', body: '100 crates shipped in Factory.' },
  { id: 'rot-scan', title: 'Rot finder', body: 'Scanned a project for code rot.' },
  { id: 'rot-cleaner', title: 'Exterminator', body: 'Rot points dropped between two scans of the same project.' },
  { id: 'brawl-ko', title: 'K.O.', body: 'An agent was knocked out in AI Dev Brawl.' },
]

function distinctLive(e: Engine) {
  return new Set(e.calls.slice(-Math.min(e.sessionCalls, 800)).map((c) => c.toolId)).size
}

// Tiny Web Audio synth for optional call blips (off by default).
let ctx: AudioContext | undefined
let enabled = false
try {
  enabled = localStorage.getItem('cromma:sound') === '1'
} catch {
  /* ignore */
}

export const sound = {
  get enabled() {
    return enabled
  },
  toggle() {
    enabled = !enabled
    try {
      localStorage.setItem('cromma:sound', enabled ? '1' : '0')
    } catch {
      /* ignore */
    }
    if (enabled) {
      // toggle() runs from a click, so the context may start (or resume) here
      ctx ??= new AudioContext()
      void ctx.resume()
    }
    return enabled
  },
  /** Short pitched blip; `slot` picks the note on a pentatonic scale. */
  blip(slot: number, gain = 0.04, length = 0.09) {
    // Only play once a user gesture has started the context (browsers block autoplay audio).
    if (!enabled || !ctx || ctx.state !== 'running') return
    const scale = [0, 2, 4, 7, 9]
    const semis = scale[slot % 5] + 12 * (Math.floor(slot / 5) % 3)
    const o = ctx.createOscillator()
    const g = ctx.createGain()
    o.type = 'triangle'
    o.frequency.value = 330 * Math.pow(2, semis / 12)
    g.gain.setValueAtTime(gain, ctx.currentTime)
    g.gain.exponentialRampToValueAtTime(0.0001, ctx.currentTime + length)
    o.connect(g).connect(ctx.destination)
    o.start()
    o.stop(ctx.currentTime + length)
  },
}

// If blips were left on last time, start audio on the first click (browsers need a gesture).
window.addEventListener(
  'pointerdown',
  () => {
    if (!enabled) return
    ctx ??= new AudioContext()
    void ctx.resume()
  },
  { once: true },
)

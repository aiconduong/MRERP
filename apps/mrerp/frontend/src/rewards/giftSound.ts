// User 26/12/2026 ("thêm cả âm thanh"): the sounds of giving stars, made in the browser (Web Audio), no sound files.
// A browser plays sound only after the person has touched the page, so nothing sounds on a tab nobody clicked yet, and a
// sound that could not start in time is dropped, never played late. Off: the switch "Âm thanh quà tặng" in the gear menu.
export const SOUND_KEY = 'mrerp-gift-sound'
export const giftSoundOn = () => { try { return localStorage.getItem(SOUND_KEY) !== 'off' } catch { return true } }
export const setGiftSound = (on: boolean) => { try { localStorage.setItem(SOUND_KEY, on ? 'on' : 'off') } catch { /* private mode */ } }

let ctx: AudioContext | null = null, out: GainNode | null = null
function wake(): AudioContext | null {
  if (!giftSoundOn() || typeof AudioContext === 'undefined') return null
  if (!ctx) { ctx = new AudioContext(); out = ctx.createGain(); out.gain.value = .32; out.connect(ctx.destination) }
  if (ctx.state === 'suspended') void ctx.resume().catch(() => undefined)
  return ctx
}
if (typeof window !== 'undefined') window.addEventListener('pointerdown', () => { wake() }, { capture: true, passive: true })

/** Runs `score` now if sound may play; `at` is the time on the audio clock to count from. */
function play(score: (a: AudioContext, at: number) => void) {
  const a = wake()
  if (!a) return
  if (a.state === 'running') { score(a, a.currentTime + .02); return }
  const asked = performance.now()
  void a.resume().then(() => { if (performance.now() - asked < 400 && giftSoundOn()) score(a, a.currentTime + .02) }).catch(() => undefined)
}

function tone(a: AudioContext, at: number, from: number, o: { to?: number; len: number; type?: OscillatorType; gain?: number; attack?: number }) {
  const osc = a.createOscillator(), g = a.createGain(), peak = o.gain ?? .3
  osc.type = o.type ?? 'sine'; osc.frequency.setValueAtTime(from, at)
  if (o.to) osc.frequency.exponentialRampToValueAtTime(o.to, at + o.len)
  g.gain.setValueAtTime(.0001, at); g.gain.exponentialRampToValueAtTime(peak, at + (o.attack ?? .012)); g.gain.exponentialRampToValueAtTime(.0001, at + o.len)
  osc.connect(g).connect(out!); osc.start(at); osc.stop(at + o.len + .05)
}
let hiss: AudioBuffer | null = null
function noise(a: AudioContext, at: number, o: { len: number; gain?: number; band: number; to?: number; kind?: BiquadFilterType; q?: number }) {
  if (!hiss) { hiss = a.createBuffer(1, a.sampleRate * 2, a.sampleRate); const d = hiss.getChannelData(0); for (let i = 0; i < d.length; i++) d[i] = Math.random() * 2 - 1 }
  const src = a.createBufferSource(), f = a.createBiquadFilter(), g = a.createGain()
  src.buffer = hiss; f.type = o.kind ?? 'bandpass'; f.Q.value = o.q ?? .8; f.frequency.setValueAtTime(o.band, at)
  if (o.to) f.frequency.exponentialRampToValueAtTime(o.to, at + o.len)
  g.gain.setValueAtTime(.0001, at); g.gain.exponentialRampToValueAtTime(o.gain ?? .3, at + .008); g.gain.exponentialRampToValueAtTime(.0001, at + o.len)
  src.connect(f).connect(g).connect(out!); src.start(at, Math.random()); src.stop(at + o.len + .05)
}

const boom = (a: AudioContext, at: number, loud = 1) => { tone(a, at, 150, { to: 38, len: .7, gain: .95 * loud }); noise(a, at, { len: .55, gain: .5 * loud, band: 900, to: 90, kind: 'lowpass' }) }
const pop = (a: AudioContext, at: number, loud = 1) => {
  noise(a, at, { len: .22, gain: .34 * loud, band: 2400, to: 500 }); tone(a, at, 190, { to: 60, len: .22, gain: .3 * loud })
  for (let i = 0; i < 7; i++) noise(a, at + .12 + Math.random() * .5, { len: .03, gain: .12 * loud, band: 5200 + Math.random() * 3000, q: 4 })
}
const C = [523.25, 659.25, 783.99, 1046.5]
const fanfare = (a: AudioContext, at: number, loud = 1) => {
  C.forEach((f, i) => { tone(a, at + i * .11, f, { len: .2, type: 'sawtooth', gain: .11 * loud }); tone(a, at + i * .11, f, { len: .22, type: 'triangle', gain: .2 * loud }) })
  for (const f of [...C, 1318.5]) { tone(a, at + .46, f, { len: 1.25, type: 'triangle', gain: .14 * loud, attack: .03 }); tone(a, at + .46, f * 1.004, { len: 1.1, type: 'sawtooth', gain: .05 * loud, attack: .03 }) }
}
const chime = (a: AudioContext, at: number, f: number, loud = 1) => { tone(a, at, f, { len: .5, gain: .2 * loud }); tone(a, at, f * 2.01, { len: .3, gain: .07 * loud }) }

let lastPop = 0
export const giftSound = {
  /** The person is honoured: the opening of the scene's world, then a fanfare. Softer when it is somebody else on my screen. */
  honour: (crowd: boolean, scene = '') => play((a, t) => {
    const loud = crowd ? .7 : 1
    if (scene === 'space') { noise(a, t, { len: .6, gain: .3 * loud, band: 200, to: 6000, q: 1.2 }); tone(a, t, 90, { to: 700, len: .55, gain: .25 * loud }); boom(a, t + .12, loud * .8) }
    else if (scene === 'garden') C.forEach((f, i) => chime(a, t + i * .08, f * 2, loud))
    else if (scene === 'party') { pop(a, t, loud); pop(a, t + .09, loud) }
    else boom(a, t, loud)
    fanfare(a, t + .1, loud)
  }),
  /** A firework opens. Never more than one in 90 ms. */
  burst: (loud = 1) => { const now = performance.now(); if (now - lastPop < 90) return; lastPop = now; play((a, t) => pop(a, t, loud)) },
  /** A rocket climbs. */
  rise: () => play((a, t) => { tone(a, t, 420, { to: 1700, len: .5, gain: .05 }); noise(a, t, { len: .5, gain: .06, band: 1200, to: 4200, q: 2 }) }),
  /** I gave a gift: a rising sweep into a pop and two bright notes. */
  sent: (big: boolean) => play((a, t) => { noise(a, t, { len: .3, gain: .22, band: 500, to: 5000, q: 1.5 }); if (big) boom(a, t + .22, .8); else pop(a, t + .22, .8); chime(a, t + .3, 1318.5); chime(a, t + .42, 1760) }),
  /** A gift lane slides in. */
  lane: () => play((a, t) => { chime(a, t, 1568, .7); chime(a, t + .09, 2093, .6) }),
  /** The same giver again: one note higher each time. */
  combo: (n: number) => play((a, t) => chime(a, t, 1568 * 2 ** (Math.min(n, 9) / 12), .8)),
}

// User 26/12/2026: a sound when something new arrives, and a sound of its own for a new chat message.
// Both are made in the browser (Web Audio), so there is no sound file to load or to license.
import { useSyncExternalStore } from 'react'

export type Sound = 'notice' | 'message'
const KEY = 'erp-sound', LAST = 'erp-sound-at'
const read = (key: string) => { try { return window.localStorage.getItem(key) } catch { return null } }
const write = (key: string, value: string) => { try { window.localStorage.setItem(key, value) } catch { /* this page only */ } }

let on = read(KEY) !== '0'
const heard = new Set<() => void>()
export const soundOn = () => on
export function setSoundOn(value: boolean) { on = value; write(KEY, value ? '1' : '0'); heard.forEach(tell => tell()); if (value) play('notice', true) }
export const useSoundOn = () => useSyncExternalStore(tell => { heard.add(tell); return () => { heard.delete(tell) } }, soundOn)

let audio: AudioContext | null = null
function context(): AudioContext | null {
  if (audio) return audio
  const Make = window.AudioContext ?? (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext
  if (!Make) return null
  try { audio = new Make() } catch { return null }
  return audio
}
// A browser stays silent until the person has touched the page once.
if (typeof window !== 'undefined') {
  const wake = () => { void context()?.resume().catch(() => undefined) }
  window.addEventListener('pointerdown', wake, { passive: true })
  window.addEventListener('keydown', wake)
}

/** User 26/12/2026: half as loud again as the first version. */
const LOUDER = 1.5
/** One note: `from` Hz gliding to `to`, starting `at` seconds from now, fading out over `long` seconds. */
function note(ctx: AudioContext, kind: OscillatorType, from: number, to: number, at: number, long: number, loud: number) {
  const start = ctx.currentTime + at, tone = ctx.createOscillator(), level = ctx.createGain()
  tone.type = kind
  tone.frequency.setValueAtTime(from, start)
  if (to !== from) tone.frequency.exponentialRampToValueAtTime(to, start + long * 0.6)
  level.gain.setValueAtTime(0.0001, start)
  level.gain.exponentialRampToValueAtTime(loud * LOUDER, start + 0.012)
  level.gain.exponentialRampToValueAtTime(0.0001, start + long)
  tone.connect(level).connect(ctx.destination)
  tone.start(start); tone.stop(start + long + 0.02)
}
const tunes: Record<Sound, (ctx: AudioContext) => void> = {
  // A small bell: two clear notes going up, each ringing out.
  notice: ctx => { note(ctx, 'sine', 880, 880, 0, 0.5, 0.16); note(ctx, 'sine', 1318.5, 1318.5, 0.14, 0.7, 0.13); note(ctx, 'sine', 2637, 2637, 0.14, 0.3, 0.03) },
  // Two quick soft pops, like a drop of water.
  message: ctx => { note(ctx, 'sine', 420, 760, 0, 0.11, 0.2); note(ctx, 'sine', 560, 1040, 0.1, 0.13, 0.2) },
}

/** Plays it, unless sound is off, the browser is still silent, or another open tab has just played one. */
export function play(sound: Sound, sample = false) {
  if (!on) return
  if (!sample) {
    const now = Date.now()
    if (now - Number(read(LAST) ?? 0) < 1500) return
    write(LAST, String(now))
  }
  window.dispatchEvent(new CustomEvent('mrerp:sound', { detail: sound }))
  const ctx = context()
  if (!ctx) return
  const go = () => { try { tunes[sound](ctx) } catch { /* no sound on this device */ } }
  if (ctx.state === 'running') go()
  else void ctx.resume().then(() => { if (ctx.state === 'running') go() }).catch(() => undefined)
}

/** Remembers what was there; `fresh` says whether the new list has something the last one did not. The first list never counts. */
export function newcomers<T>() {
  let known: Map<string, T> | null = null
  return (now: Map<string, T>, more: (was: T | undefined, is: T) => boolean): boolean => {
    const before = known; known = now
    if (!before) return false
    for (const [key, is] of now) if (more(before.get(key), is)) return true
    return false
  }
}

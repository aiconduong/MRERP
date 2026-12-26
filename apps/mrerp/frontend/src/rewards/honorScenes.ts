// User 26/12/2026: the honour scene is not one gold picture played again and again. It is one of several worlds, and two
// honours in a row never use the same one: space, a garden, a city at night, a fireworks night, a party.
// Each goes off once (nothing loops) on one canvas; the card's colours follow the scene (gift-effect.css, .honor.is-<scene>).
import { giftSound } from './giftSound'

export const SCENES = ['space', 'garden', 'city', 'fireworks', 'party'] as const
export type Scene = typeof SCENES[number]
export const SCENE_NAMES: Record<Scene, string> = { space: 'Vũ trụ', garden: 'Cỏ cây', city: 'Thành phố', fireworks: 'Pháo hoa', party: 'Tiệc' }

let bag: Scene[] = [], lastScene: Scene | null = null, forced: Scene | null = null
/** Local previews only: always this scene. */
export const forceScene = (scene: Scene | null) => { forced = scene }
/** The scene of the next honour on this screen: every world comes up once, in a new order, before any comes back, and never the same twice in a row. */
export function nextScene(): Scene {
  if (forced) return forced
  if (!bag.length) {
    bag = [...SCENES]
    for (let i = bag.length - 1; i > 0; i--) { const k = Math.floor(Math.random() * (i + 1)); [bag[i], bag[k]] = [bag[k], bag[i]] }
    if (bag[bag.length - 1] === lastScene) bag.unshift(bag.pop()!)
  }
  return lastScene = bag.pop()!
}

type Shape = 'spark' | 'paper' | 'star' | 'leaf' | 'dot'
type Bit = { x: number; y: number; vx: number; vy: number; g: number; drag: number; age: number; life: number; size: number; rot: number; vr: number; shape: Shape; color: string; tail: number; sway: number }
type Rocket = { x: number; y: number; vy: number; top: number; colors: string[]; willow: boolean }
const rnd = (a: number, b: number) => a + Math.random() * (b - a), pick = <T,>(list: T[]) => list[Math.floor(Math.random() * list.length)]
const clamp = (v: number) => Math.max(0, Math.min(1, v)), ease = (v: number) => 1 - (1 - clamp(v)) ** 3
const back = (v: number) => { const x = clamp(v) - 1; return 1 + 2.4 * x * x * x + 1.4 * x * x }

const NEON = [['#22d3ee', '#cffafe'], ['#f472b6', '#fce7f3'], ['#a78bfa', '#ede9fe'], ['#4ade80', '#dcfce7'], ['#fb7185', '#ffe4e6'], ['#60a5fa', '#dbeafe']]
const FESTIVE = [...NEON, ['#f87171', '#ffffff'], ['#fb923c', '#ffedd5'], ['#e879f9', '#fae8ff']]
const CONFETTI = ['#f472b6', '#22d3ee', '#a78bfa', '#4ade80', '#fb923c', '#ffffff', '#fde047']

/** Plays `scene` on the canvas until the returned function is called. `crowd`: shorter and softer. */
export function runScene(scene: Scene, sheet: HTMLCanvasElement, o: { crowd: boolean; end: number }): () => void {
  const c = sheet.getContext('2d')!, W = innerWidth, H = innerHeight, dpr = Math.min(2, devicePixelRatio || 1)
  const cx = W / 2, cy = H * (o.crowd ? .3 : .36), unit = Math.min(W, H), loud = o.crowd ? .6 : 1, small = o.crowd ? .7 : 1
  sheet.width = W * dpr; sheet.height = H * dpr; c.scale(dpr, dpr)
  let bits: Bit[] = [], rockets: Rocket[] = [], frame = 0, last = performance.now(), t = 0
  const did = new Set<string>()
  const once = (key: string, at: number, run: () => void) => { if (t >= at && !did.has(key) && at < o.end - 1.2) { did.add(key); run() } }
  const add = (b: Partial<Bit> & Pick<Bit, 'x' | 'y'>) => { if (bits.length < 1000) bits.push({ vx: 0, vy: 0, g: 0, drag: 1, age: 0, life: 2, size: 6, rot: rnd(0, 6.283), vr: rnd(-6, 6), shape: 'spark', color: '#fff', tail: .045, sway: 0, ...b }) }
  /** A burst at a point. `ring`: every spark at one speed, so it opens as a circle. `willow`: slow, long, drooping. */
  const burst = (x: number, y: number, n: number, power: number, colors: string[], kind: 'ball' | 'ring' | 'willow' = 'ball') => {
    for (let i = 0; i < n; i++) {
      const a = i / n * 6.283 + rnd(-.05, .05), v = power * (kind === 'ring' ? rnd(.94, 1) : Math.sqrt(Math.random()))
      add(kind === 'willow'
        ? { x, y, vx: Math.cos(a) * v, vy: Math.sin(a) * v, g: 230, drag: 1.1, life: rnd(1.8, 2.9), size: rnd(1.4, 2.4), color: pick(colors), tail: .09 }
        : { x, y, vx: Math.cos(a) * v, vy: Math.sin(a) * v, g: 170, drag: 1.7, life: rnd(.9, 1.7), size: rnd(1.6, 3.2), color: pick(colors) })
    }
    for (let i = 0; i < n / 6; i++) { const a = rnd(0, 6.283), v = power * rnd(.2, .7); add({ x, y, vx: Math.cos(a) * v, vy: Math.sin(a) * v, g: 120, drag: 2.2, life: rnd(1, 2), size: rnd(3, 6), shape: 'star' }) }
  }
  const launch = (n: number, shells: string[][], from: () => [number, number] = () => [rnd(W * .1, W * .9), H + 10], willow = 0) => {
    for (let i = 0; i < n; i++) { const [x, y] = from(); rockets.push({ x, y, vy: -rnd(H * 1.5, H * 1.9) * (y / H), top: rnd(H * .08, H * .4), colors: pick(shells), willow: Math.random() < willow }) }
    giftSound.rise()
  }
  const cannon = (x: number, y: number, towards: number, n = 70) => { for (let i = 0; i < n; i++) { const a = towards + rnd(-.3, .3), v = rnd(800, 1500) * small; add({ x, y, vx: Math.cos(a) * v, vy: Math.sin(a) * v, g: 950, drag: .9, life: rnd(2, 3.2), size: rnd(5, 10), shape: 'paper', color: pick(CONFETTI) }) } }
  const fly = (plan: [number, number][], run: (n: number) => void) => plan.forEach(([at, n], i) => once('r' + i, at, () => run(n)))

  // ---------------------------------------------------------------- the five worlds: `behind` draws under the sparks
  let behind = () => {}, beat = () => {}
  if (scene === 'space') {
    const far = Math.hypot(W, H) * .62, stars = Array.from({ length: 280 }, () => ({ a: rnd(0, 6.283), r: rnd(.02, 1), z: rnd(.3, 1) }))
    const hues = ['#7df9ff', '#c4b5fd', '#ffffff', '#f0abfc', '#93c5fd']
    behind = () => { // jump to light speed, then drift
      const warp = Math.max(.03, 1 - t / 1.3), dt = 1 / 60
      c.lineCap = 'round'
      for (const s of stars) {
        s.r += dt * (.02 + warp * 1.7) * s.z * (.25 + s.r); if (s.r > 1.15) s.r = rnd(.02, .12)
        const x = cx + Math.cos(s.a) * s.r * far, y = cy + Math.sin(s.a) * s.r * far, len = 1 + warp * 90 * s.z * s.r
        c.globalAlpha = Math.min(1, s.z * (.35 + s.r)); c.strokeStyle = '#e0e7ff'; c.lineWidth = .8 + s.z * 1.4
        c.beginPath(); c.moveTo(x, y); c.lineTo(x - Math.cos(s.a) * len, y - Math.sin(s.a) * len); c.stroke()
      }
    }
    const nova = (x: number, y: number, k: number) => { burst(x, y, 150 * k, unit * .9 * k, hues); burst(x, y, 80 * k, unit * .55 * k, ['#ffffff', '#7df9ff'], 'ring'); giftSound.burst(loud) }
    const comet = () => { const left = Math.random() < .5, y = rnd(0, H * .5); add({ x: left ? -30 : W + 30, y, vx: (left ? 1 : -1) * rnd(900, 1300), vy: rnd(260, 520), drag: 0, life: 1.6, size: 3.5, color: pick(hues), tail: .32 }); giftSound.rise() }
    beat = () => {
      once('nova', .12, () => nova(cx, cy, 1.5));
      [1.1, 1.9, 2.8, 3.7, 4.6].forEach((at, i) => once('n' + i, at, () => nova(rnd(W * .12, W * .88), rnd(H * .1, H * .5), rnd(.45, .8))));
      [.7, 1.5, 2.3, 3.2, 4.2, 5].forEach((at, i) => once('c' + i, at, comet))
    }
  }
  if (scene === 'garden') {
    const greens = ['#22c55e', '#16a34a', '#4ade80', '#15803d', '#86efac'], blooms = ['#f9a8d4', '#fde047', '#ffffff', '#fb7185', '#c4b5fd', '#fdba74']
    const blades = Array.from({ length: Math.round(W / 8) }, (_, i) => ({ x: i * 8 + rnd(-4, 4), h: rnd(.06, .2) * H * small, at: rnd(.1, 1.2), lean: rnd(-1, 1), color: pick(greens), bloom: Math.random() < .2 ? pick(blooms) : '', rung: false }))
    const flyers = Array.from({ length: o.crowd ? 3 : 6 }, (_, i) => ({ left: i % 2 === 0, y: rnd(H * .12, H * .6), v: rnd(150, 260), at: rnd(.6, 2.6), phase: rnd(0, 6), color: pick(['#f472b6', '#fb923c', '#60a5fa', '#fde047', '#c084fc']) }))
    behind = () => {
      c.lineCap = 'round'; c.globalAlpha = 1
      for (const b of blades) {
        const k = ease((t - b.at) / .9); if (k <= 0) continue
        const tx = b.x + b.lean * 34 * k + Math.sin(t * 1.5 + b.x * .05) * 7 * k, ty = H - b.h * k
        c.strokeStyle = b.color; c.lineWidth = 3.2; c.beginPath(); c.moveTo(b.x, H + 2); c.quadraticCurveTo(b.x, H - b.h * k * .55, tx, ty); c.stroke()
        if (!b.bloom) continue
        const f = back((t - b.at - .75) / .4); if (f <= 0) continue
        if (!b.rung) { b.rung = true; if (Math.random() < .3) giftSound.combo(Math.floor(rnd(0, 9))) }
        c.fillStyle = b.bloom; for (let p = 0; p < 5; p++) { const a = p / 5 * 6.283 + b.x; c.beginPath(); c.arc(tx + Math.cos(a) * 7 * f, ty + Math.sin(a) * 7 * f, 5.5 * f, 0, 6.283); c.fill() }
        c.fillStyle = '#fbbf24'; c.beginPath(); c.arc(tx, ty, 3.6 * f, 0, 6.283); c.fill()
      }
      for (const b of flyers) { // butterflies cross once
        const dt = t - b.at; if (dt < 0) continue
        const x = b.left ? -30 + dt * b.v : W + 30 - dt * b.v, y = b.y + Math.sin(dt * 3 + b.phase) * 46, flap = Math.abs(Math.sin(dt * 15 + b.phase))
        c.fillStyle = b.color; c.globalAlpha = .95
        for (const side of [-1, 1]) { c.beginPath(); c.ellipse(x + side * 7 * flap, y - 3, 8 * flap + 1, 10, side * .5, 0, 6.283); c.fill(); c.beginPath(); c.ellipse(x + side * 5 * flap, y + 7, 5 * flap + 1, 6, side * .3, 0, 6.283); c.fill() }
        c.fillStyle = '#1f2937'; c.fillRect(x - 1, y - 8, 2, 18); c.globalAlpha = 1
      }
    }
    const petals = (x: number, y: number, n: number, power: number, aim?: number) => { for (let i = 0; i < n; i++) { const a = aim === undefined ? rnd(0, 6.283) : aim + rnd(-.5, .5), v = power * rnd(.25, 1); add({ x, y, vx: Math.cos(a) * v, vy: Math.sin(a) * v, g: 70, drag: 1.5, life: rnd(2.6, 4.6), size: rnd(6, 11), shape: 'leaf', color: pick(Math.random() < .55 ? greens : blooms), sway: rnd(40, 130) }) } }
    beat = () => {
      once('pop', .12, () => { petals(cx, cy, 170, unit * 1.3); burst(cx, cy, 60, unit * .6, ['#ffffff', '#bbf7d0'], 'ring'); giftSound.burst(loud * .6) })
      once('g1', 1.5, () => { for (let i = 0; i < 6; i++) petals(-20, rnd(0, H * .7), 12, 900 * small, .2) })
      once('g2', 3, () => { for (let i = 0; i < 6; i++) petals(W + 20, rnd(0, H * .7), 12, 900 * small, 2.94) })
      once('g3', 4.4, () => petals(cx, cy, 90, unit * 1.1));
      [.5, 1.4, 2.4, 3.4].forEach((at, i) => once('p' + i, at, () => { for (let k = 0; k < 36; k++) add({ x: rnd(0, W), y: H - rnd(0, H * .25), vy: -rnd(40, 150), vx: rnd(-20, 20), g: -12, drag: .3, life: rnd(2, 3.4), size: rnd(1.5, 3), shape: 'dot', color: '#fef9c3', sway: 30 }) }))
    }
  }
  if (scene === 'city') {
    type Tower = { x: number; w: number; h: number; at: number; wall: string; neon: string; lit: number[] }
    const towers: Tower[] = []
    for (let x = -10; x < W + 10;) { const w = rnd(34, 82), h = rnd(.08, .23) * H * small; towers.push({ x, w, h, at: rnd(0, .55), wall: pick(['#0b1026', '#111a3a', '#0d1530', '#141033']), neon: pick(NEON)[0], lit: Array.from({ length: 80 }, Math.random) }); x += w + rnd(-4, 10) }
    const lights = [.12, .38, .62, .88].map((p, i) => ({ x: W * p, from: (i % 2 ? 1 : -1) * 1.25, to: (i % 2 ? -1 : 1) * rnd(.1, .45) }))
    behind = () => {
      const sweep = clamp((t - .15) / 2.4), s = sweep * sweep * (3 - 2 * sweep)
      for (const l of lights) { // each searchlight swings across once and stays
        const a = -Math.PI / 2 + l.from + (l.to - l.from) * s, len = H * 1.3, spread = .075, base = H - H * .1
        const g = c.createLinearGradient(l.x, base, l.x + Math.cos(a) * len, base + Math.sin(a) * len); g.addColorStop(0, 'rgba(190, 230, 255, .34)'); g.addColorStop(1, 'rgba(190, 230, 255, 0)')
        c.globalAlpha = clamp(t / .4); c.fillStyle = g; c.beginPath(); c.moveTo(l.x, base); c.lineTo(l.x + Math.cos(a - spread) * len, base + Math.sin(a - spread) * len); c.lineTo(l.x + Math.cos(a + spread) * len, base + Math.sin(a + spread) * len); c.closePath(); c.fill()
      }
      for (const b of towers) { // the skyline shoots up, then its windows come on
        const k = back((t - b.at) / .55); if (k <= 0) continue
        const top = H - b.h * k, on = clamp((t - b.at - .35) / 1.4)
        c.globalAlpha = 1; c.fillStyle = b.wall; c.fillRect(b.x, top, b.w, b.h * k + 4)
        c.fillStyle = b.neon; c.fillRect(b.x, top, b.w, 2.5)
        c.fillStyle = '#fde68a'; c.globalAlpha = .85
        let n = 0
        for (let y = top + 10; y < H - 6; y += 14) for (let x = b.x + 6; x < b.x + b.w - 8; x += 11) if (b.lit[n++ % 80] < on * .62) c.fillRect(x, y, 5, 7)
      }
      c.globalAlpha = 1
    }
    const roof = (): [number, number] => { const b = pick(towers); return [b.x + b.w / 2, H - b.h] }
    beat = () => {
      once('boom', .12, () => { burst(cx, cy, 190, unit * 1.15, ['#22d3ee', '#f472b6', '#ffffff', '#a78bfa']); burst(cx, cy, 80, unit * .7, ['#ffffff', '#cffafe'], 'ring'); giftSound.burst(loud) })
      fly([[.75, 3], [1.25, 2], [1.8, 4], [2.6, 3], [3.4, 5], [4.3, 3]], n => launch(n, NEON, roof))
    }
  }
  if (scene === 'fireworks') {
    beat = () => {
      once('ring', .12, () => { burst(cx, cy, 120, unit * 1.2, ['#fb7185', '#ffffff'], 'ring'); burst(cx, cy, 100, unit * .85, ['#22d3ee', '#ffffff'], 'ring'); burst(cx, cy, 160, unit * .6, ['#ffffff', '#fda4af', '#a5f3fc']); giftSound.burst(loud) })
      fly([[.5, 3], [.9, 2], [1.3, 4], [1.9, 3], [2.4, 5], [3.1, 4], [3.8, 6], [4.6, 5], [5.1, 4]], n => launch(n, FESTIVE, undefined, .4))
    }
  }
  if (scene === 'party') {
    const balloons = Array.from({ length: o.crowd ? 9 : 18 }, () => ({ x: rnd(W * .04, W * .96), y: H + rnd(40, H * .9), v: rnd(150, 300), r: rnd(18, 32) * small, color: pick(CONFETTI.filter(x => x !== '#ffffff')), phase: rnd(0, 6) }))
    const ribbons = Array.from({ length: o.crowd ? 6 : 12 }, () => ({ x: rnd(0, W), y: -rnd(40, H * .8), v: rnd(170, 320), len: rnd(90, 170), color: pick(CONFETTI), phase: rnd(0, 6) }))
    behind = () => {
      const dt = 1 / 60
      c.lineCap = 'round'
      for (const r of ribbons) { // streamers fall through once
        r.y += r.v * dt; c.strokeStyle = r.color; c.lineWidth = 4; c.globalAlpha = .9; c.beginPath()
        for (let i = 0; i <= 12; i++) { const y = r.y - i / 12 * r.len, x = r.x + Math.sin(y * .045 + r.phase) * 16; if (i) c.lineTo(x, y); else c.moveTo(x, y) }
        c.stroke()
      }
      for (const b of balloons) { // balloons rise through once
        b.y -= b.v * dt; const x = b.x + Math.sin(t * 1.4 + b.phase) * 14
        c.globalAlpha = .55; c.strokeStyle = '#ffffff'; c.lineWidth = 1; c.beginPath(); c.moveTo(x, b.y + b.r * 1.2); c.quadraticCurveTo(x + 8, b.y + b.r * 2.2, x - 3, b.y + b.r * 3.4); c.stroke()
        c.globalAlpha = .96; c.fillStyle = b.color; c.beginPath(); c.ellipse(x, b.y, b.r, b.r * 1.22, 0, 0, 6.283); c.fill()
        c.globalAlpha = .45; c.fillStyle = '#ffffff'; c.beginPath(); c.ellipse(x - b.r * .35, b.y - b.r * .45, b.r * .2, b.r * .34, -.5, 0, 6.283); c.fill()
      }
      c.globalAlpha = 1
    }
    const paper = (n: number) => { for (let i = 0; i < n; i++) { const a = rnd(0, 6.283), v = unit * rnd(.4, 1.5); add({ x: cx, y: cy, vx: Math.cos(a) * v, vy: Math.sin(a) * v - 200, g: 700, drag: 1.3, life: rnd(2, 3.4), size: rnd(5, 10), shape: 'paper', color: pick(CONFETTI) }) } }
    beat = () => {
      once('c1', .12, () => { paper(180); cannon(-10, H + 10, -1.1); cannon(W + 10, H + 10, -2.04); giftSound.burst(loud) })
      once('c2', 1.1, () => { cannon(-10, H * .3, -.5, 60); cannon(W + 10, H * .3, -2.64, 60); giftSound.burst(loud * .8) })
      once('c3', 2.3, () => { paper(120); giftSound.burst(loud * .8) })
      once('c4', 3.5, () => { cannon(-10, H + 10, -1.1); cannon(W + 10, H + 10, -2.04); giftSound.burst(loud * .8) })
      once('c5', 4.6, () => { paper(140); giftSound.burst(loud * .8) })
    }
  }

  const tick = (at: number) => {
    const dt = Math.min(.1, (at - last) / 1000); last = at; t += dt
    c.clearRect(0, 0, W, H)
    behind(); beat()
    rockets = rockets.filter(r => {
      r.y += r.vy * dt; r.vy *= 1 - .9 * dt
      add({ x: r.x + rnd(-2, 2), y: r.y, vx: rnd(-20, 20), vy: rnd(40, 120), life: rnd(.25, .5), size: 2, color: r.colors[1] })
      if (r.y > r.top && r.vy < -120) return true
      const kind = Math.random()
      if (r.willow) burst(r.x, r.y, 100, unit * rnd(.4, .55), r.colors, 'willow')
      else { burst(r.x, r.y, kind < .3 ? 60 : 110, unit * rnd(.45, .75), r.colors, kind < .3 ? 'ring' : 'ball'); if (kind > .75) burst(r.x, r.y, 50, unit * .3, ['#ffffff'], 'ring') }
      giftSound.burst(loud)
      return false
    })
    bits = bits.filter(b => (b.age += dt) < b.life && b.y < H + 40 && b.x > -80 && b.x < W + 80)
    for (const b of bits) {
      const slow = 1 - Math.min(.9, b.drag * dt)
      if (b.sway) b.vx += Math.sin(b.age * 3 + b.rot) * b.sway * dt
      b.vy += b.g * dt; b.vx *= slow; b.vy *= slow; b.x += b.vx * dt; b.y += b.vy * dt; b.rot += b.vr * dt
      const left = 1 - b.age / b.life
      c.globalAlpha = Math.min(1, left * 2.2)
      if (b.shape === 'spark') { // a streak along its way; it flickers as it dies
        if (left < .35 && Math.random() < .35) continue
        c.globalCompositeOperation = 'lighter'; c.strokeStyle = b.color; c.lineWidth = b.size; c.lineCap = 'round'
        c.beginPath(); c.moveTo(b.x, b.y); c.lineTo(b.x - b.vx * b.tail, b.y - b.vy * b.tail); c.stroke(); c.globalCompositeOperation = 'source-over'
        continue
      }
      if (b.shape === 'dot') { c.globalCompositeOperation = 'lighter'; c.fillStyle = b.color; c.beginPath(); c.arc(b.x, b.y, b.size, 0, 6.283); c.fill(); c.globalCompositeOperation = 'source-over'; continue }
      c.save(); c.translate(b.x, b.y); c.rotate(b.rot); c.fillStyle = b.color; c.beginPath()
      if (b.shape === 'star') { for (let i = 0; i < 8; i++) { const r = i % 2 ? b.size * .32 : b.size, a = i * Math.PI / 4; c.lineTo(Math.cos(a) * r, Math.sin(a) * r) } c.closePath() }
      else if (b.shape === 'leaf') { c.scale(1, .35 + .65 * Math.abs(Math.cos(b.age * 5 + b.vr))); c.ellipse(0, 0, b.size, b.size * .46, 0, 0, 6.283) }
      else { c.scale(1, Math.cos(b.age * 9 + b.vr)); c.rect(-b.size * .5, -b.size * .8, b.size, b.size * 1.6) }
      c.fill(); c.restore()
    }
    c.globalAlpha = 1
    frame = requestAnimationFrame(tick)
  }
  frame = requestAnimationFrame(tick)
  return () => cancelAnimationFrame(frame)
}

import { useEffect, useRef } from 'react'
import { giftSound } from './giftSound'
import { BIG, GiftPic, giftOf } from './star-gifts'
import type { GiftKind } from './star-gifts'
import './gift-effect.css'

type Bit = { x: number; y: number; vx: number; vy: number; g: number; drag: number; age: number; life: number; size: number; rot: number; vr: number; shape: 'petal' | 'heart' | 'paper' | 'star' | 'smoke' | 'fire'; color: string }
type Pose = { x: number; y: number; s: number; r: number; o: number }
const seconds: Record<GiftKind, number> = { rose: 3.4, heart: 3.1, box: 3.6, crown: 3.5, rocket: 4.2 }
const rnd = (a: number, b: number) => a + Math.random() * (b - a), pick = <T,>(list: T[]) => list[Math.floor(Math.random() * list.length)]
const clamp = (v: number) => Math.min(1, Math.max(0, v))
const back = (t: number) => 1 + 2.4 * (t - 1) ** 3 + 1.4 * (t - 1) ** 2 // ease out, a little past the end
const paper = ['#ff4f87', '#ffc933', '#4cc3ff', '#7ee08a', '#a78bfa', '#ffffff'], gold = ['#ffe9a3', '#ffc933', '#fff7d6', '#f0a500']

function draw(c: CanvasRenderingContext2D, b: Bit) {
  const left = 1 - b.age / b.life
  c.save(); c.translate(b.x, b.y); c.rotate(b.rot); c.globalAlpha = b.shape === 'smoke' ? left * .42 : Math.min(1, left * 2.2); c.fillStyle = b.color
  const s = b.size
  c.beginPath()
  if (b.shape === 'petal') { c.scale(1, .55 + .45 * Math.sin(b.age * 3 + b.vr)); c.moveTo(0, -s); c.bezierCurveTo(s, -s * .8, s * .8, s * .7, 0, s); c.bezierCurveTo(-s * .8, s * .7, -s, -s * .8, 0, -s) }
  else if (b.shape === 'heart') { c.moveTo(0, s * .9); c.bezierCurveTo(-s * 1.5, -s * .1, -s * .75, -s * 1.15, 0, -s * .35); c.bezierCurveTo(s * .75, -s * 1.15, s * 1.5, -s * .1, 0, s * .9) }
  else if (b.shape === 'paper') { c.scale(1, Math.cos(b.age * 9 + b.vr)); c.rect(-s * .5, -s * .8, s, s * 1.6) }
  else if (b.shape === 'star') { for (let i = 0; i < 8; i++) { const r = i % 2 ? s * .32 : s, a = i * Math.PI / 4; c.lineTo(Math.cos(a) * r, Math.sin(a) * r) } c.closePath() }
  else {
    const r = b.shape === 'smoke' ? s * (1.4 + b.age * 2.2) : s * left * 1.3, soft = c.createRadialGradient(0, 0, 0, 0, 0, r)
    soft.addColorStop(0, b.color); soft.addColorStop(b.shape === 'smoke' ? .25 : .5, b.color); soft.addColorStop(1, `${b.color}00`)
    c.fillStyle = soft; c.arc(0, 0, r, 0, 7)
  }
  c.fill(); c.restore()
}

/**
 * The full-screen moment of a gift: the picture acts, particles follow, then it leaves by itself. It sits in the top layer
 * (popover), so it also covers an open dialog. A click or Escape ends it; with reduced motion the gift is only shown.
 */
export function GiftEffect({ amount, title, note, by, onDone }: { amount: number; title: string; note?: string; /** the name the giver chose to show */ by?: string; onDone: () => void }) {
  const gift = giftOf(amount), big = amount >= BIG, root = useRef<HTMLDivElement>(null), art = useRef<HTMLDivElement>(null), canvas = useRef<HTMLCanvasElement>(null)
  const done = useRef(onDone)
  useEffect(() => { done.current = onDone })
  useEffect(() => {
    const box = root.current!, pic = art.current!, sheet = canvas.current!, c = sheet.getContext('2d')!, kind = gift.kind
    box.showPopover?.()
    const key = (e: KeyboardEvent) => { if (e.key === 'Escape') { e.preventDefault(); e.stopPropagation(); done.current() } }
    window.addEventListener('keydown', key, true)
    const still = matchMedia('(prefers-reduced-motion: reduce)').matches
    if (still) { const timer = setTimeout(() => done.current(), 2600); return () => { clearTimeout(timer); window.removeEventListener('keydown', key, true) } }
    const W = innerWidth, H = innerHeight, dpr = Math.min(2, devicePixelRatio || 1), S = pic.offsetWidth, cx = W / 2, cy = H * .4, end = seconds[kind]
    sheet.width = W * dpr; sheet.height = H * dpr; c.scale(dpr, dpr)
    let bits: Bit[] = [], frame = 0, last = performance.now(), t = 0
    const fired = new Set<string>(), once = (name: string, at: number, run: () => void) => { if (t >= at && !fired.has(name)) { fired.add(name); run() } }
    const owed: Record<string, number> = {}, rate = (name: string, perSecond: number, dt: number, run: () => void) => { owed[name] = (owed[name] ?? 0) + perSecond * dt; while (owed[name] >= 1) { owed[name]--; if (bits.length < 460) run() } }
    const add = (b: Partial<Bit> & Pick<Bit, 'x' | 'y' | 'shape' | 'color'>) => bits.push({ vx: 0, vy: 0, g: 0, drag: 0, age: 0, life: 1.5, size: 8, rot: rnd(0, 6), vr: rnd(-3, 3), ...b })
    const burst = (n: number, x: number, y: number, power: number, shapes: Bit['shape'][], colors: string[]) => { for (let i = 0; i < n; i++) { const a = rnd(0, 6.283), v = power * Math.sqrt(Math.random()); add({ x, y, vx: Math.cos(a) * v, vy: Math.sin(a) * v - power * .35, g: 620, drag: 1.5, life: rnd(1.3, 2.4), size: rnd(5, 11), shape: pick(shapes), color: pick(colors) }) } }

    const act: Record<GiftKind, (dt: number) => Pose> = {
      rose(dt) {
        if (t < 2.3) rate('petal', 34, dt, () => add({ x: rnd(-40, W), y: -20, vx: rnd(10, 60), vy: rnd(130, 260), life: 4, size: rnd(7, 14), shape: 'petal', color: pick(['#ff5a76', '#e11d48', '#ff9aab', '#c4122f']) }))
        once('open', .3, () => burst(26, cx, cy, 420, ['petal'], ['#ff5a76', '#ff9aab', '#e11d48']))
        return { x: cx, y: cy, s: back(clamp(t / .55)), r: Math.sin(t * 2.2) * 7, o: 1 }
      },
      heart(dt) {
        const beat = Math.max(0, Math.sin(t * 8.5)) ** 3
        if (t > .3 && t < 2.4) rate('heart', 30, dt, () => add({ x: cx + rnd(-S * .5, S * .5), y: cy + S * .2, vx: rnd(-130, 130), vy: rnd(-420, -200), g: -40, drag: .5, life: rnd(1.4, 2.2), size: rnd(7, 17), rot: rnd(-.4, .4), vr: rnd(-.5, .5), shape: 'heart', color: pick(['#ff4f87', '#ff8fb5', '#ff2d6f', '#ffc2d6']) }))
        return { x: cx, y: cy, s: back(clamp(t / .5)) * (1 + beat * .16), r: 0, o: 1 }
      },
      box(dt) {
        const fall = clamp(t / .5), land = t > .5 ? Math.max(0, 1 - (t - .5) * 4) : 0, shake = t > .7 && t < 1.15 ? Math.sin(t * 62) * 7 : 0
        once('open', 1.15, () => { pic.classList.add('is-open'); burst(150, cx, cy - S * .1, 900, ['paper', 'paper', 'star'], paper) })
        if (t > 1.15 && t < 2.1) rate('more', 46, dt, () => add({ x: cx + rnd(-20, 20), y: cy - S * .1, vx: rnd(-220, 220), vy: rnd(-820, -480), g: 760, drag: .6, life: 2, size: rnd(5, 10), shape: pick(['paper', 'star']), color: pick(paper) }))
        return { x: cx, y: cy - (1 - fall * fall) * H * .7 - Math.abs(Math.sin(land * 3.1)) * 26, s: 1, r: shake, o: 1 }
      },
      crown(dt) {
        const down = 1 - (1 - clamp(t / .8)) ** 3
        if (t > .4 && t < 2.5) rate('gold', 44, dt, () => add({ x: rnd(0, W), y: -10, vy: rnd(160, 340), g: 120, life: 3, size: rnd(4, 10), shape: 'star', color: pick(gold) }))
        if (t > .7) rate('glint', 9, dt, () => add({ x: cx + rnd(-S * .5, S * .5), y: cy + rnd(-S * .45, S * .35), life: .6, size: rnd(9, 20), rot: 0, vr: 0, shape: 'star', color: '#ffffff' }))
        once('land', .75, () => burst(60, cx, cy, 620, ['star'], gold))
        return { x: cx, y: cy - (1 - down) * H * .6, s: .9 + .1 * back(clamp((t - .6) / .4)), r: Math.sin(t * 1.8) * 4, o: 1 }
      },
      rocket(dt) {
        const start = 1.05, p = Math.max(0, t - start), y = cy + S * .1 - 90 * p - 2100 * p * p, tail = y + S * .44
        if (y > -S) {
          rate('smoke', t < start ? 40 : 70, dt, () => add({ x: cx + rnd(-10, 10), y: tail + 8, vx: rnd(-150, 150), vy: t < start ? rnd(20, 120) : rnd(60, 220), drag: 1.6, life: rnd(1, 1.9), size: rnd(12, 24), shape: 'smoke', color: pick(['#ffffff', '#dfe6f2', '#c3cede']) }))
          rate('fire', t < start ? 50 : 130, dt, () => add({ x: cx + rnd(-9, 9), y: tail, vx: rnd(-50, 50), vy: rnd(160, 460), life: rnd(.25, .55), size: rnd(6, 14), shape: 'fire', color: pick(['#ffb020', '#ff5a1f', '#fff3b0']) }))
        }
        once('sky', start + .62, () => { burst(120, cx, H * .2, 780, ['star', 'star', 'paper'], [...gold, '#4cc3ff', '#ff4f87']) })
        once('sky2', start + .95, () => { burst(50, W * .22, H * .28, 480, ['star'], ['#4cc3ff', '#bfe9ff', '#ffffff']); burst(50, W * .78, H * .28, 480, ['star'], ['#ff4f87', '#ffc2d6', '#ffffff']) })
        return { x: cx + (t < start ? Math.sin(t * 70) * 2.6 * t : 0), y, s: back(clamp(t / .45)), r: 0, o: 1 }
      },
    }
    // User 26/12/2026 ("phải thấy tưng bừng"): every gift also gets paper cannons from both corners and fireworks overhead.
    const party = [...paper, ...gold], shell = (x: number, y: number, n: number) => { const colors = [pick(party), pick(party), '#ffffff']; for (let i = 0; i < n; i++) { const a = i / n * 6.283 + rnd(-.08, .08), v = rnd(.55, 1) * (big ? 520 : 400); add({ x, y, vx: Math.cos(a) * v, vy: Math.sin(a) * v, g: 210, drag: 1.9, life: rnd(.9, 1.6), size: rnd(3, 6.500), shape: 'star', color: pick(colors) }) } }
    const cannon = (left: boolean) => { for (let i = 0; i < (big ? 70 : 44); i++) { const a = rnd(.9, 1.35), v = rnd(700, 1250); add({ x: left ? -10 : W + 10, y: H + 10, vx: Math.cos(a) * v * (left ? 1 : -1), vy: -Math.sin(a) * v, g: 880, drag: .9, life: rnd(1.8, 3), size: rnd(5, 10), shape: pick(['paper', 'paper', 'star']), color: pick(party) }) } }
    const festive = (dt: number) => {
      once('cannon', .2, () => { cannon(true); cannon(false) })
      if (big) once('cannon2', 1.5, () => { cannon(true); cannon(false) })
      if (t > .5 && t < end - .9) rate('shell', big ? 3.2 : 1.7, dt, () => { giftSound.burst(.55); shell(rnd(W * .1, W * .9), rnd(H * .08, H * .42), big ? 34 : 24) })
    }
    giftSound.sent(big)
    const tick = (at: number) => {
      const dt = Math.min(.1, (at - last) / 1000); last = at; t += dt
      const pose = act[kind](dt), out = clamp((end - t) / .45)
      festive(dt)
      pic.style.transform = `translate(${pose.x - S / 2}px, ${pose.y - S / 2}px) scale(${Math.max(.001, pose.s)}) rotate(${pose.r}deg)`
      box.style.opacity = String(Math.min(clamp(t / .18), out))
      c.clearRect(0, 0, W, H)
      bits = bits.filter(b => (b.age += dt) < b.life && b.y < H + 60)
      for (const b of bits) { b.vy += b.g * dt; const k = Math.max(0, 1 - b.drag * dt); b.vx *= k; b.vy *= k; b.x += b.vx * dt + (b.shape === 'petal' ? Math.sin(b.age * 2.4 + b.vr) * 36 * dt : 0); b.y += b.vy * dt; b.rot += b.vr * dt; draw(c, b) }
      if (t >= end) done.current(); else frame = requestAnimationFrame(tick)
    }
    frame = requestAnimationFrame(tick)
    return () => { cancelAnimationFrame(frame); window.removeEventListener('keydown', key, true); pic.classList.remove('is-open') }
  }, [gift.kind])
  return <div ref={root} popover="manual" className={`gift-effect is-${gift.kind}${big ? ' is-big' : ''}`} data-testid="gift-effect" onClick={() => onDone()}>
    <i className="gift-rays" aria-hidden="true"/><i className="gift-flash" aria-hidden="true"/>
    <canvas ref={canvas} aria-hidden="true"/>
    <div ref={art} className="gift-act"><GiftPic gift={gift} size={240} className="size-full!"/></div>
    <div className="gift-words" role="status"><strong>{title}</strong>{note && <p>{note}</p>}<span>{amount.toLocaleString('vi-VN')} sao</span>{by && <small>{by}</small>}</div>
  </div>
}

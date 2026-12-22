import { useEffect, useRef } from 'react'
import { dialogOpen, makeWind, numberZones, pointerPush, settlePointer, trackPointer } from './effect-motion'
import './spring-effect.css'

/**
 * User 16/12/2026: "hiệu ứng mùa xuân (làm hoa anh đào rơi) - không lòe loẹt, vẫn giữ chuyên nghiệp và nhìn đơn giản".
 * Then the same day: "hơi hời hợt, cần nâng cấp thêm hiệu ứng". The petals now
 * - fall at three depths: small faint ones far away, crisp ones in the middle, a few large soft (out of focus) ones near,
 * - tumble in 3-D: a petal turns edge-on and shows its deeper-pink back as it flips,
 * - now and then a whole blossom comes down, turning slowly,
 * - ride the same gusts as the snow and drift away from the mouse,
 * and Bảng tin / Đổi thưởng get a cherry branch over their page header (spring-effect.css).
 * Still pale and sparse, never takes a click, stops in a hidden tab, one still frame for reduced motion.
 */
type Petal = { x: number; y: number; s: number; v: number; a: number; rot: number; spin: number; flip: number; flipV: number; p: number; c: number; layer: 0 | 1 | 2; vx: number; vy: number; bloom: boolean }

const rnd = (a: number, b: number) => a + Math.random() * (b - a)
// Base (towards the stalk, deeper) and tip (paler) of four cherry pinks.
const PINKS: [string, string][] = [['228,128,160', '246,196,212'], ['236,148,174', '249,206,219'], ['222,118,152', '244,186,205'], ['240,160,186', '250,214,226']]

/** One petal (or its back) painted once into a small canvas: a notched teardrop, deeper at the base, with a vein. */
function petalSprite(base: string, tip: string, back: boolean, soft: boolean) {
  const size = 64, c = document.createElement('canvas')
  c.width = c.height = size
  const g = c.getContext('2d')
  if (!g) return c
  if (soft && 'filter' in g) g.filter = 'blur(2.2px)'
  const s = size * (soft ? 0.36 : 0.44)
  g.translate(size / 2, size / 2)
  g.beginPath()
  g.moveTo(0, s)
  g.bezierCurveTo(-s * 0.98, s * 0.32, -s * 0.72, -s * 0.8, -s * 0.15, -s * 0.94)
  g.lineTo(0, -s * 0.66)
  g.lineTo(s * 0.15, -s * 0.94)
  g.bezierCurveTo(s * 0.72, -s * 0.8, s * 0.98, s * 0.32, 0, s)
  const fill = g.createLinearGradient(0, s, 0, -s)
  fill.addColorStop(0, `rgba(${base},${back ? 1 : 0.95})`)
  fill.addColorStop(0.55, `rgba(${back ? base : tip},${back ? 0.9 : 0.95})`)
  fill.addColorStop(1, `rgba(${tip},${back ? 0.85 : 1})`)
  g.fillStyle = fill
  g.fill()
  if (!soft) {
    g.beginPath(); g.moveTo(0, s * 0.85); g.quadraticCurveTo(s * 0.06, 0, 0, -s * 0.42)
    g.strokeStyle = `rgba(206,110,140,${back ? 0.35 : 0.22})`; g.lineWidth = 1.1; g.stroke()
  }
  return c
}

/** A whole blossom: five petals round a ring of stamens. */
function blossomSprite() {
  const size = 96, c = document.createElement('canvas')
  c.width = c.height = size
  const g = c.getContext('2d')
  if (!g) return c
  g.translate(size / 2, size / 2)
  const petal = petalSprite(PINKS[1][0], PINKS[1][1], false, false)
  for (let i = 0; i < 5; i++) { g.save(); g.rotate((Math.PI * 2 * i) / 5); g.drawImage(petal, -20, -44, 40, 40); g.restore() }
  g.fillStyle = 'rgba(214,96,132,.55)'
  g.beginPath(); g.arc(0, 0, 6, 0, Math.PI * 2); g.fill()
  for (let i = 0; i < 9; i++) {
    const a = (Math.PI * 2 * i) / 9, r = 11
    g.strokeStyle = 'rgba(205,92,128,.6)'; g.lineWidth = 1
    g.beginPath(); g.moveTo(0, 0); g.lineTo(Math.cos(a) * r, Math.sin(a) * r); g.stroke()
    g.fillStyle = 'rgba(240,186,92,.95)'; g.beginPath(); g.arc(Math.cos(a) * r, Math.sin(a) * r, 1.6, 0, Math.PI * 2); g.fill()
  }
  return c
}

function Petals() {
  const ref = useRef<HTMLCanvasElement>(null)
  useEffect(() => {
    const canvas = ref.current
    const ctx = canvas?.getContext('2d')
    if (!canvas || !ctx) return
    const still = window.matchMedia('(prefers-reduced-motion: reduce)').matches
    let w = 0, h = 0, frame = 0, last = 0
    let petals: Petal[] = []
    const wind = makeWind(0.28, 0.18, 2.1)
    const pointer = trackPointer()
    const zones = numberZones()
    const front = PINKS.map(([b, t]) => petalSprite(b, t, false, false))
    const back = PINKS.map(([b, t]) => petalSprite(b, t, true, false))
    const soft = PINKS.map(([b, t]) => petalSprite(b, t, false, true))
    const bloom = blossomSprite()

    const make = (y?: number): Petal => {
      const roll = Math.random(), layer: Petal['layer'] = roll < 0.4 ? 0 : roll < 0.93 ? 1 : 2
      const isBloom = layer === 1 && Math.random() < 0.035
      return { x: rnd(-40, w), y: y ?? rnd(-h, h), layer, bloom: isBloom,
        s: isBloom ? rnd(9, 12) : [rnd(3, 4.6), rnd(5.5, 8.5), rnd(12, 16)][layer],
        v: isBloom ? rnd(0.55, 0.8) : [rnd(0.25, 0.45), rnd(0.4, 0.8), rnd(0.9, 1.3)][layer],
        a: [rnd(0.35, 0.5), rnd(0.55, 0.85), rnd(0.35, 0.5)][layer],
        rot: rnd(0, Math.PI * 2), spin: rnd(-0.014, 0.014), flip: rnd(0, Math.PI * 2), flipV: rnd(0.014, 0.034), p: rnd(0, Math.PI * 2), c: Math.floor(rnd(0, PINKS.length)), vx: 0, vy: 0 }
    }

    const seed = () => {
      const dpr = Math.min(window.devicePixelRatio || 1, 2)
      w = window.innerWidth; h = window.innerHeight
      canvas.width = Math.round(w * dpr); canvas.height = Math.round(h * dpr)
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0)
      // About one petal per 30 000 px²: 14 on a phone, at most 46 on a wide screen (snow allows 170).
      const count = Math.max(14, Math.min(w > 900 ? 46 : 18, Math.round((w * h) / 30000)))
      petals = Array.from({ length: count }, () => make())
    }

    const paint = (f: Petal, dark: boolean) => {
      const turn = Math.cos(f.flip)
      ctx.save()
      ctx.translate(f.x, f.y); ctx.rotate(f.rot)
      if (f.bloom) {
        ctx.scale(0.75 + 0.25 * Math.abs(turn), 1)
        ctx.globalAlpha = f.a * (dark ? 0.75 : 0.9)
        ctx.drawImage(bloom, -f.s * 2, -f.s * 2, f.s * 4, f.s * 4)
      } else {
        // Edge-on the petal thins to a sliver; past edge-on we see its deeper back.
        ctx.scale(Math.max(0.12, Math.abs(turn)), 0.92 + 0.08 * Math.abs(Math.sin(f.flip)))
        ctx.globalAlpha = f.a * (dark ? 0.72 : 1)
        const sprite = f.layer === 2 ? soft[f.c] : turn < 0 ? back[f.c] : front[f.c]
        const d = f.s * (f.layer === 2 ? 2.8 : 2.3)
        ctx.drawImage(sprite, -d / 2, -d / 2, d, d)
      }
      ctx.restore()
    }

    const draw = (t: number) => {
      if (!still && dialogOpen()) { last = 0; if (!document.hidden) frame = window.requestAnimationFrame(draw); return }
      const dt = last ? Math.min(48, t - last) / 16.7 : 1
      last = t
      ctx.clearRect(0, 0, w, h)
      const dark = document.documentElement.dataset.theme === 'dark'
      const breeze = wind.at(t)
      settlePointer(pointer, dt)
      zones.tick(t)
      for (const f of petals) {
        if (!still) {
          const depth = f.layer + 1
          const [px, py] = pointerPush(pointer, f.x, f.y, 140, 0.6 * depth)
          f.vx = (f.vx + px) * 0.94 ** dt; f.vy = (f.vy + py) * 0.94 ** dt
          // A petal planes: it sinks fastest when flat to the fall and slides sideways as it turns.
          const plane = Math.sin(f.flip * 2)
          f.y += (f.v * (0.75 + 0.35 * Math.abs(Math.cos(f.flip))) + f.vy) * dt
          f.x += (breeze * (0.5 + depth * 0.35) + Math.sin(t * 0.0008 + f.p) * 0.4 + plane * 0.35 + f.vx) * dt
          f.rot += f.spin * dt * (1 + breeze * 0.5); f.flip += f.flipV * dt * (1 + breeze * 0.25)
          if (f.y - f.s * 2 > h || f.x - f.s * 2 > w + 60) Object.assign(f, make(-f.s * 3 - rnd(0, 80)))
          if (f.x + f.s * 2 < -100) f.x = w + f.s
        }
        if (!zones.covers(f.x, f.y, f.s)) paint(f, dark)
      }
      if (!still && !document.hidden) frame = window.requestAnimationFrame(draw)
    }

    const start = () => { window.cancelAnimationFrame(frame); last = 0; frame = window.requestAnimationFrame(draw) }
    const resize = () => { seed(); if (still) start() }
    const visible = () => { if (!document.hidden && !still) start() }
    seed(); start()
    window.addEventListener('resize', resize)
    document.addEventListener('visibilitychange', visible)
    const themed = new MutationObserver(() => { if (still) start() })
    themed.observe(document.documentElement, { attributes: true, attributeFilter: ['data-theme'] })
    return () => { window.cancelAnimationFrame(frame); pointer.stop(); zones.stop(); window.removeEventListener('resize', resize); document.removeEventListener('visibilitychange', visible); themed.disconnect() }
  }, [])
  return <canvas ref={ref} className="spring-petals" aria-hidden="true" />
}

/** Falling cherry petals, fixed over the page but click-through. */
export function SpringEffect() {
  return <div className="spring-layer" aria-hidden="true"><Petals /></div>
}

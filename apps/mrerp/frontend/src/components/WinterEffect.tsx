import { useEffect, useRef } from 'react'
import { dialogOpen, makeWind, numberZones, pointerPush, settlePointer, trackPointer } from './effect-motion'

/**
 * User 04/12/2026: "hiệu ứng mùa đông" toggled from the gear — falling snow, a photographed snowman scene behind the
 * page header (theme/winter.css) and a Christmas garland on Bảng tin's right card. It must never get in the way of
 * reading: everything here ignores the mouse, the snow stops in a hidden tab and people who ask the system for reduced
 * motion get one still frame.
 *
 * User 04/12/2026 ("hiệu ứng tuyết rơi của màn hình đăng nhập đẹp hơn"): the snow is drawn the way the sign-in screen
 * draws it (ChristmasBackdrop.tsx) — three depths as a lens sees them: far flakes fine and slow, middle flakes crisp,
 * near flakes large, soft (out of focus) and fast, with a gentle gusting wind. Inside the app there is text under the
 * snow, so it is thinner than on the sign-in photo and the near, blurry flakes are the faintest.
 */

/*
 * User 16/12/2026 ("hiệu ứng mùa đông ... hơi hời hợt, cần nâng cấp"): the flurry gets
 * - real six-armed crystals among the near flakes, turning slowly and catching the light now and then,
 * - gusts of wind every 12–26 s that sweep the whole fall sideways and die away,
 * - a hand in the air: flakes near the mouse drift away from it and follow its sweep,
 * - a frosted rim at the top corners of the screen (theme/winter.css, light pages only).
 * Still click-through, still stops in a hidden tab, still one frame for reduced motion.
 */

type Flake = { x: number; y: number; r: number; v: number; a: number; p: number; w: number; layer: 0 | 1 | 2; vx: number; vy: number; crystal: number; rot: number; spin: number; glint: number }

const rnd = (a: number, b: number) => a + Math.random() * (b - a)

/** A six-armed dendrite drawn once per theme into a small canvas, then stamped. */
function crystalSprite(dark: boolean, variant: number) {
  const size = 96, c = document.createElement('canvas')
  c.width = c.height = size
  const g = c.getContext('2d')
  if (!g) return c
  g.translate(size / 2, size / 2)
  g.lineCap = 'round'
  g.strokeStyle = dark ? 'rgba(255,255,255,.95)' : 'rgba(150,180,214,.95)'
  g.shadowColor = dark ? 'rgba(200,225,255,.9)' : 'rgba(255,255,255,.95)'
  g.shadowBlur = 6
  const arm = size * 0.42
  for (let i = 0; i < 6; i++) {
    g.save(); g.rotate((Math.PI / 3) * i)
    g.lineWidth = 3; g.beginPath(); g.moveTo(0, 0); g.lineTo(0, -arm); g.stroke()
    g.lineWidth = 2.2
    const branches = variant === 0 ? [0.38, 0.62, 0.82] : variant === 1 ? [0.5, 0.78] : [0.3, 0.55, 0.75, 0.9]
    for (const k of branches) {
      const len = arm * (variant === 2 ? 0.2 : 0.28) * (1.1 - k * 0.6)
      g.beginPath(); g.moveTo(0, -arm * k); g.lineTo(-len, -arm * k - len * 0.9); g.moveTo(0, -arm * k); g.lineTo(len, -arm * k - len * 0.9); g.stroke()
    }
    if (variant === 1) { g.beginPath(); g.arc(0, -arm, 2.6, 0, Math.PI * 2); g.fillStyle = g.strokeStyle; g.fill() }
    g.restore()
  }
  g.beginPath(); g.arc(0, 0, variant === 2 ? 4 : 3, 0, Math.PI * 2); g.fillStyle = g.strokeStyle as string; g.fill()
  return c
}

function Snowfall() {
  const ref = useRef<HTMLCanvasElement>(null)
  useEffect(() => {
    const canvas = ref.current
    const ctx = canvas?.getContext('2d')
    if (!canvas || !ctx) return
    const still = window.matchMedia('(prefers-reduced-motion: reduce)').matches
    let w = 0, h = 0, frame = 0, last = 0
    let flakes: Flake[] = []
    const wind = makeWind(0.3, 0.22, 2.4)
    const pointer = trackPointer()
    const zones = numberZones()
    const sprites: Record<string, HTMLCanvasElement[]> = {}
    const spritesFor = (dark: boolean) => (sprites[dark ? 'd' : 'l'] ??= [0, 1, 2].map(v => crystalSprite(dark, v)))

    const seed = () => {
      const dpr = Math.min(window.devicePixelRatio || 1, 2)
      w = window.innerWidth; h = window.innerHeight
      canvas.width = Math.round(w * dpr); canvas.height = Math.round(h * dpr)
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0)
      // About one flake per 9 000 px², at most 170: a flurry you can read through.
      const count = Math.min(w > 900 ? 170 : 75, Math.round((w * h) / 9000))
      flakes = Array.from({ length: count }, () => {
        const roll = Math.random(), layer: Flake['layer'] = roll < 0.55 ? 0 : roll < 0.9 ? 1 : 2
        // One flake in five of the crisp middle depth is a crystal, larger than a dot so its arms read.
        const crystal = layer === 1 && Math.random() < 0.2 ? Math.floor(rnd(0, 3)) : -1
        const r = crystal >= 0 ? rnd(5, 8.5) : layer === 0 ? rnd(0.7, 1.4) : layer === 1 ? rnd(1.6, 2.8) : rnd(3.4, 6)
        return { x: rnd(0, w), y: rnd(-h, h), r, v: [rnd(0.3, 0.6), rnd(0.7, 1.2), rnd(1.4, 2.2)][layer] * (crystal >= 0 ? 0.7 : 1),
                 a: [rnd(0.55, 0.9), rnd(0.65, 0.95), rnd(0.35, 0.6)][layer], p: rnd(0, Math.PI * 2), w: rnd(0.4, 1.4), layer,
                 vx: 0, vy: 0, crystal, rot: rnd(0, Math.PI * 2), spin: rnd(-0.01, 0.01), glint: rnd(0, 1) }
      })
    }

    const paint = (f: Flake, dark: boolean, t: number) => {
      if (f.crystal >= 0) {
        // A crystal turns slowly; now and then it tilts into the light and flashes.
        const flash = Math.max(0, Math.sin(t * 0.0011 + f.glint * 40)) ** 18
        ctx.save(); ctx.translate(f.x, f.y); ctx.rotate(f.rot)
        ctx.globalAlpha = Math.min(1, f.a * (dark ? 0.85 : 0.95) + flash * 0.4)
        const s = f.r * 2
        ctx.drawImage(spritesFor(dark)[f.crystal], -s, -s, s * 2, s * 2)
        ctx.restore(); ctx.globalAlpha = 1
        return
      }
      // Light pages are white, so a white flake would vanish: the core is a pale ice tint and the cool edge is deeper.
      const core = dark ? '255,255,255' : '222,233,246'
      const mid = dark ? '250,252,255' : '206,221,239'
      const edge = dark ? '170,184,200' : '140,166,196'
      if (f.layer === 0) {
        ctx.fillStyle = `rgba(${dark ? core : '170,192,218'},${f.a})`
      } else {
        // Out of focus: a soft disc with a faint cool edge, as on the sign-in screen.
        const g = ctx.createRadialGradient(f.x, f.y, 0, f.x, f.y, f.r)
        g.addColorStop(0, `rgba(${core},${f.a})`)
        g.addColorStop(0.55, `rgba(${mid},${f.a * 0.8})`)
        g.addColorStop(0.82, `rgba(${edge},${f.a * (dark ? 0.22 : 0.45)})`)
        g.addColorStop(1, `rgba(${edge},0)`)
        ctx.fillStyle = g
      }
      ctx.beginPath(); ctx.arc(f.x, f.y, f.r, 0, Math.PI * 2); ctx.fill()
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
      for (const f of flakes) {
        if (!still) {
          // Near flakes feel the wind and the hand more than far ones.
          const depth = f.layer + 1
          const [px, py] = pointerPush(pointer, f.x, f.y, 120, 0.55 * depth)
          f.vx = (f.vx + px) * 0.93 ** dt; f.vy = (f.vy + py) * 0.93 ** dt
          f.y += (f.v + f.vy + Math.max(0, breeze - 0.6) * 0.12 * depth) * dt
          f.x += (breeze * depth * 0.4 + Math.sin(t * 0.0012 * f.w + f.p) * 0.35 + f.vx) * dt
          f.rot += f.spin * dt * (1 + breeze * 0.4)
          if (f.y - f.r > h) { f.y = -f.r - rnd(0, 40); f.x = rnd(-60, w); f.vx = f.vy = 0 }
          if (f.x - f.r > w) f.x = -f.r
          if (f.x + f.r < -80) f.x = w + f.r
        }
        if (!zones.covers(f.x, f.y, f.r)) paint(f, dark, t)
      }
      if (!still && !document.hidden) frame = window.requestAnimationFrame(draw)
    }

    const start = () => { window.cancelAnimationFrame(frame); last = 0; frame = window.requestAnimationFrame(draw) }
    const resize = () => { seed(); if (still) start() }
    const visible = () => { if (!document.hidden && !still) start() }
    seed(); start()
    window.addEventListener('resize', resize)
    document.addEventListener('visibilitychange', visible)
    // A still frame must follow the theme too.
    const themed = new MutationObserver(() => { if (still) start() })
    themed.observe(document.documentElement, { attributes: true, attributeFilter: ['data-theme'] })
    return () => { window.cancelAnimationFrame(frame); pointer.stop(); zones.stop(); window.removeEventListener('resize', resize); document.removeEventListener('visibilitychange', visible); themed.disconnect() }
  }, [])
  return <canvas ref={ref} className="winter-snow" aria-hidden="true" />
}

/** Falling snow, fixed over the page but click-through. */
export function WinterEffect() {
  return <div className="winter-layer" aria-hidden="true"><i className="winter-frost"/><Snowfall /></div>
}

/**
 * User 04/12/2026 ("border ý tao nói là thế này", Google "website christmas border"): a Christmas garland of real
 * pine branches, a red bow, bells and baubles framing Bảng tin's right card. The pieces sit in bands added above and
 * below the card's content, so no text is covered. Shown only while the effect is on (CSS reads html[data-effect]).
 */
export function ChristmasFrame() {
  const piece = (name: string, file: string) => <img className={`xf xf--${name}`} src={`/decor/${file}.webp`} alt="" loading="lazy" decoding="async" />
  return <div className="xmas-frame" aria-hidden="true">
    {piece('pine-tl', 'pine-a')}{piece('pine-tr', 'pine-a')}{piece('pine-tm1', 'pine-c')}{piece('pine-tm2', 'pine-c')}{piece('bow', 'bow')}{piece('bells', 'bells')}{piece('bauble-t', 'bauble')}
    {piece('pine-bl', 'pine-c')}{piece('pine-br', 'pine-b')}{piece('ribbon', 'ribbon')}{piece('bauble-b', 'bauble')}
  </div>
}

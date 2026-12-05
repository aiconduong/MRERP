import { useEffect, useRef } from 'react'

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

type Flake = { x: number; y: number; r: number; v: number; a: number; p: number; w: number; layer: 0 | 1 | 2 }

const rnd = (a: number, b: number) => a + Math.random() * (b - a)

function Snowfall() {
  const ref = useRef<HTMLCanvasElement>(null)
  useEffect(() => {
    const canvas = ref.current
    const ctx = canvas?.getContext('2d')
    if (!canvas || !ctx) return
    const still = window.matchMedia('(prefers-reduced-motion: reduce)').matches
    let w = 0, h = 0, frame = 0, last = 0
    let flakes: Flake[] = []

    const seed = () => {
      const dpr = Math.min(window.devicePixelRatio || 1, 2)
      w = window.innerWidth; h = window.innerHeight
      canvas.width = Math.round(w * dpr); canvas.height = Math.round(h * dpr)
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0)
      // About one flake per 9 000 px², at most 160 (the sign-in screen allows 420): a flurry you can read through.
      const count = Math.min(w > 900 ? 160 : 70, Math.round((w * h) / 9000))
      flakes = Array.from({ length: count }, () => {
        const roll = Math.random(), layer: Flake['layer'] = roll < 0.55 ? 0 : roll < 0.9 ? 1 : 2
        const r = layer === 0 ? rnd(0.7, 1.4) : layer === 1 ? rnd(1.6, 2.8) : rnd(3.4, 6)
        return { x: rnd(0, w), y: rnd(-h, h), r, v: [rnd(0.3, 0.6), rnd(0.7, 1.2), rnd(1.4, 2.2)][layer],
                 a: [rnd(0.55, 0.9), rnd(0.65, 0.95), rnd(0.35, 0.6)][layer], p: rnd(0, Math.PI * 2), w: rnd(0.4, 1.4), layer }
      })
    }

    const paint = (f: Flake, dark: boolean) => {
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
      const dt = last ? Math.min(48, t - last) / 16.7 : 1
      last = t
      ctx.clearRect(0, 0, w, h)
      const dark = document.documentElement.dataset.theme === 'dark'
      const wind = 0.3 + 0.25 * Math.sin(t * 0.00021)
      for (const f of flakes) {
        if (!still) {
          f.y += f.v * dt
          f.x += (wind * (f.layer + 1) * 0.4 + Math.sin(t * 0.0012 * f.w + f.p) * 0.35) * dt
          if (f.y - f.r > h) { f.y = -f.r - rnd(0, 40); f.x = rnd(-30, w) }
          if (f.x - f.r > w) f.x = -f.r
        }
        paint(f, dark)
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
    return () => { window.cancelAnimationFrame(frame); window.removeEventListener('resize', resize); document.removeEventListener('visibilitychange', visible); themed.disconnect() }
  }, [])
  return <canvas ref={ref} className="winter-snow" aria-hidden="true" />
}

/** Falling snow, fixed over the page but click-through. */
export function WinterEffect() {
  return <div className="winter-layer" aria-hidden="true"><Snowfall /></div>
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

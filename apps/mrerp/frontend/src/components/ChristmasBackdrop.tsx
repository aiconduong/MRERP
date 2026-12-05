import { useEffect, useRef } from 'react'

// User 02/12/2026: a realistic Christmas sign-in screen. The tree, the snowman and the gifts are a real photograph
// (clean.css); this canvas only adds what a photograph cannot: falling snow. Three depths, as a lens sees them: far
// flakes fine and slow, near flakes large, soft and fast. Season only (1 Dec – 6 Jan); one still frame when the
// visitor asks for reduced motion; paused while the tab is hidden.
export function isChristmasSeason(now = new Date()) {
  const m = now.getMonth(), d = now.getDate()
  return m === 11 || (m === 0 && d <= 6)
}

type Flake = { x: number; y: number; r: number; v: number; a: number; p: number; w: number; layer: number }

export function ChristmasBackdrop() {
  const ref = useRef<HTMLCanvasElement>(null)
  useEffect(() => {
    const canvas = ref.current
    const ctx = canvas?.getContext('2d')
    if (!canvas || !ctx) return
    const still = window.matchMedia('(prefers-reduced-motion: reduce)').matches
    let w = 0, h = 0, frame = 0, last = 0
    let flakes: Flake[] = []
    const rnd = (a: number, b: number) => a + Math.random() * (b - a)

    function seed() {
      const dpr = Math.min(window.devicePixelRatio || 1, 2)
      const box = canvas!.getBoundingClientRect()
      w = box.width; h = box.height
      canvas!.width = Math.round(w * dpr); canvas!.height = Math.round(h * dpr)
      ctx!.setTransform(dpr, 0, 0, dpr, 0, 0)
      const count = Math.min(w > 900 ? 420 : 170, Math.round((w * h) / 4200))
      flakes = Array.from({ length: count }, () => {
        const roll = Math.random(), layer = roll < 0.5 ? 0 : roll < 0.86 ? 1 : 2
        const r = layer === 0 ? rnd(0.7, 1.4) : layer === 1 ? rnd(1.6, 2.8) : rnd(3.4, 6.2)
        return { x: rnd(0, w), y: rnd(-h, h), r, v: [rnd(0.3, 0.6), rnd(0.7, 1.2), rnd(1.4, 2.2)][layer],
                 a: [rnd(0.6, 0.95), rnd(0.75, 1), rnd(0.45, 0.75)][layer], p: rnd(0, Math.PI * 2), w: rnd(0.4, 1.4), layer }
      })
    }

    function flake(f: Flake) {
      if (f.layer === 0) {
        ctx!.fillStyle = `rgba(255,255,255,${f.a})`
      } else {
        // Out of focus: a soft disc. The faint cool edge keeps a flake readable in front of the pale office wall.
        const g = ctx!.createRadialGradient(f.x, f.y, 0, f.x, f.y, f.r)
        g.addColorStop(0, `rgba(255,255,255,${f.a})`)
        g.addColorStop(0.55, `rgba(250,252,255,${f.a * 0.8})`)
        g.addColorStop(0.82, `rgba(170,184,200,${f.a * 0.22})`)
        g.addColorStop(1, 'rgba(170,184,200,0)')
        ctx!.fillStyle = g
      }
      ctx!.beginPath(); ctx!.arc(f.x, f.y, f.r, 0, Math.PI * 2); ctx!.fill()
    }

    function draw(t: number) {
      const dt = last ? Math.min(48, t - last) / 16.7 : 1
      last = t
      ctx!.clearRect(0, 0, w, h)
      const wind = 0.3 + 0.25 * Math.sin(t * 0.00021)
      for (const f of flakes) {
        if (!still) {
          f.y += f.v * dt
          f.x += (wind * (f.layer + 1) * 0.4 + Math.sin(t * 0.0012 * f.w + f.p) * 0.35) * dt
          if (f.y - f.r > h) { f.y = -f.r - rnd(0, 40); f.x = rnd(-30, w) }
          if (f.x - f.r > w) f.x = -f.r
        }
        flake(f)
      }
      if (!still && !document.hidden) frame = requestAnimationFrame(draw)
    }

    function start() { cancelAnimationFrame(frame); last = 0; frame = requestAnimationFrame(draw) }
    seed(); start()
    const resize = new ResizeObserver(() => { seed(); if (still) start() })
    resize.observe(canvas)
    const visible = () => { if (!document.hidden && !still) start() }
    document.addEventListener('visibilitychange', visible)
    return () => { cancelAnimationFrame(frame); resize.disconnect(); document.removeEventListener('visibilitychange', visible) }
  }, [])
  return <canvas ref={ref} className="xmas-backdrop" aria-hidden="true" />
}

/**
 * Shared motion for the season effects (User 16/12/2026: "hiệu ứng mùa đông và mùa xuân hơi hời hợt, cần nâng cấp").
 * - Wind: a slow breathing base plus a gust every 12–26 s that builds, holds and dies away over ~4 s.
 * - Pointer: particles near the mouse drift away from it and follow its sweep a little, like air moved by a hand.
 *   The canvas never takes a click; the pointer is read from window (passive listeners).
 */
export type Wind = { at: (t: number) => number }

export function makeWind(base: number, swing: number, gustPower: number): Wind {
  let next = 6000 + Math.random() * 8000, gustStart = -1, gustLen = 4200, power = gustPower
  return {
    at(t: number) {
      if (gustStart < 0 && t > next) { gustStart = t; gustLen = 3200 + Math.random() * 2400; power = gustPower * (0.6 + Math.random() * 0.8) }
      let gust = 0
      if (gustStart >= 0) {
        const k = (t - gustStart) / gustLen
        if (k >= 1) { gustStart = -1; next = t + 12000 + Math.random() * 14000 }
        else gust = power * Math.sin(Math.PI * k) ** 2
      }
      return base + swing * Math.sin(t * 0.00019) + gust
    },
  }
}

export type Pointer = { x: number; y: number; vx: number; vy: number; live: number; stop: () => void }

/** Pointer position and a smoothed velocity (px per frame); `live` fades to 0 one second after the mouse rests. */
export function trackPointer(): Pointer {
  const p: Pointer = { x: -9999, y: -9999, vx: 0, vy: 0, live: 0, stop: () => undefined }
  let lastT = 0
  const move = (e: PointerEvent) => {
    if (e.pointerType === 'touch') return
    const t = performance.now(), dt = Math.max(8, t - (lastT || t - 16)) / 16.7
    if (p.x > -9000) { p.vx = p.vx * 0.6 + ((e.clientX - p.x) / dt) * 0.4; p.vy = p.vy * 0.6 + ((e.clientY - p.y) / dt) * 0.4 }
    p.x = e.clientX; p.y = e.clientY; p.live = 1; lastT = t
  }
  const leave = () => { p.x = -9999; p.y = -9999; p.live = 0 }
  window.addEventListener('pointermove', move, { passive: true })
  document.addEventListener('pointerleave', leave)
  p.stop = () => { window.removeEventListener('pointermove', move); document.removeEventListener('pointerleave', leave) }
  return p
}

/** Push applied to a particle at (x, y): away from the pointer plus a share of its sweep, fading with distance. */
export function pointerPush(p: Pointer, x: number, y: number, radius: number, strength: number): [number, number] {
  if (p.live <= 0) return [0, 0]
  const dx = x - p.x, dy = y - p.y, d2 = dx * dx + dy * dy
  if (d2 > radius * radius) return [0, 0]
  const d = Math.sqrt(d2) || 1, fall = (1 - d / radius) ** 2 * p.live * strength
  return [dx / d * fall * 1.6 + p.vx * fall * 0.18, dy / d * fall * 1.2 + p.vy * fall * 0.18]
}

/** Called once per frame: the sweep fades out so particles settle when the mouse stops. */
export function settlePointer(p: Pointer, dt: number) {
  p.vx *= 0.9 ** dt; p.vy *= 0.9 ** dt
  p.live = Math.max(0, p.live - 0.016 * dt)
}

/**
 * User 16/12/2026 ("số liệu phải luôn rõ ràng dù là giao diện, màu sắc, hiệu ứng…"): snow and petals never pass over
 * numbers. The places that hold figures (tables, ranking lists, KPI cards, target rows) are measured a few times a second
 * and on scroll; a particle inside one is simply not drawn (it keeps falling and shows again below it).
 */
const NUMBER_ZONES = 'table, [role=table], [role=grid], .rk-list, .rk-podium, .ro-goals, .ro-kpi, .stat-card, [data-numbers]'
export function numberZones() {
  let rects: DOMRect[] = [], stamp = 0
  const measure = () => {
    rects = [...document.querySelectorAll(NUMBER_ZONES)].map(el => el.getBoundingClientRect())
      .filter(r => r.width > 0 && r.height > 0 && r.bottom > 0 && r.top < window.innerHeight)
  }
  const dirty = () => { stamp = 0 }
  window.addEventListener('scroll', dirty, { passive: true, capture: true })
  window.addEventListener('resize', dirty, { passive: true })
  return {
    /** Re-measure at most every 400 ms, or right after a scroll. */
    tick(t: number) { if (!stamp || t - stamp > 400) { measure(); stamp = t } },
    covers(x: number, y: number, pad: number) {
      for (const r of rects) if (x > r.left - pad && x < r.right + pad && y > r.top - pad && y < r.bottom + pad) return true
      return false
    },
    stop() { window.removeEventListener('scroll', dirty, { capture: true }); window.removeEventListener('resize', dirty) },
  }
}

/**
 * User 18/12/2026: while a dialog is open the effect rests. Every frame drawn under a dimmed or blurred backdrop makes the
 * browser compose the whole screen again (10-20 fps without a GPU), so profiles and forms opened slowly.
 */
export const dialogOpen = () => document.querySelector('[aria-modal="true"]') !== null

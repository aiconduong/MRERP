import { useEffect, useRef } from 'react'
import { Avatar } from '../ui/kit'
import { initials } from '../chat/looks'
import { GiftPic, giftOf, vnd } from './star-gifts'
import './gift-effect.css'

type Bit = { x: number; y: number; vx: number; vy: number; g: number; age: number; life: number; size: number; rot: number; vr: number; star: boolean; color: string }
const rnd = (a: number, b: number) => a + Math.random() * (b - a), pick = <T,>(list: T[]) => list[Math.floor(Math.random() * list.length)]
const gold = ['#ffe9a3', '#ffc933', '#fff7d6', '#f0a500', '#ffffff'], LEAVES = Array.from({ length: 11 }, (_, i) => 104 + i * 13.5)

/**
 * User 26/12/2026: the person given a gift is honoured ("animation vinh danh"), not shown the gift flying. Their face in a laurel
 * wreath under two spotlights, gold falling. `crowd`: what everybody else sees of a big gift: lighter, shorter, and the page
 * under it still works. `from`: the name the giver chose to show.
 */
export function HonorEffect({ name, code, amount, perStar = 1000, from, reason, note, crowd = false, onDone }: {
  name: string; code?: string; amount: number; perStar?: number; from: string; reason?: string; note?: string; crowd?: boolean; onDone: () => void }) {
  const root = useRef<HTMLDivElement>(null), canvas = useRef<HTMLCanvasElement>(null), gift = giftOf(amount)
  const done = useRef(onDone)
  useEffect(() => { done.current = onDone })
  useEffect(() => {
    const box = root.current!, sheet = canvas.current!, c = sheet.getContext('2d')!, end = crowd ? 4.2 : 7
    box.showPopover?.()
    const key = (e: KeyboardEvent) => { if (e.key === 'Escape' && !crowd) { e.preventDefault(); e.stopPropagation(); done.current() } }
    window.addEventListener('keydown', key, true)
    const leave = setTimeout(() => box.classList.add('is-leaving'), (end - .45) * 1000), close = setTimeout(() => done.current(), end * 1000)
    const stop = () => { clearTimeout(leave); clearTimeout(close); window.removeEventListener('keydown', key, true) }
    if (matchMedia('(prefers-reduced-motion: reduce)').matches) return stop
    const W = innerWidth, H = innerHeight, dpr = Math.min(2, devicePixelRatio || 1)
    sheet.width = W * dpr; sheet.height = H * dpr; c.scale(dpr, dpr)
    let bits: Bit[] = [], frame = 0, last = performance.now(), t = 0, owed = 0, shells = 0
    const add = (b: Partial<Bit> & Pick<Bit, 'x' | 'y'>) => { if (bits.length < 420) bits.push({ vx: 0, vy: 0, g: 0, age: 0, life: 3, size: 7, rot: rnd(0, 6), vr: rnd(-4, 4), star: Math.random() < .35, color: pick(gold), ...b }) }
    const cannon = (left: boolean) => { for (let i = 0; i < 60; i++) { const a = rnd(.95, 1.4), v = rnd(700, 1300); add({ x: left ? -10 : W + 10, y: H + 10, vx: Math.cos(a) * v * (left ? 1 : -1), vy: -Math.sin(a) * v, g: 900, life: rnd(2, 3.2), size: rnd(5, 10) }) } }
    const shell = () => { const x = rnd(W * .12, W * .88), y = rnd(H * .08, H * .36); for (let i = 0; i < 30; i++) { const a = i / 30 * 6.283, v = rnd(260, 460); add({ x, y, vx: Math.cos(a) * v, vy: Math.sin(a) * v, g: 200, life: rnd(.9, 1.5), size: rnd(3, 6), star: true }) } }
    cannon(true); cannon(false)
    const tick = (at: number) => {
      const dt = Math.min(.1, (at - last) / 1000); last = at; t += dt
      if (t < end - 1.2) { owed += 26 * dt; while (owed >= 1) { owed--; add({ x: rnd(0, W), y: -12, vx: rnd(-30, 30), vy: rnd(120, 300), g: 90, life: 4, size: rnd(4, 9) }) } }
      if (t > .6 + shells * (crowd ? .7 : .55) && t < end - 1.2) { shells++; shell() }
      c.clearRect(0, 0, W, H)
      bits = bits.filter(b => (b.age += dt) < b.life && b.y < H + 40)
      for (const b of bits) {
        b.vy += b.g * dt; b.vx *= 1 - .9 * dt; b.vy *= 1 - .9 * dt; b.x += b.vx * dt; b.y += b.vy * dt; b.rot += b.vr * dt
        c.save(); c.translate(b.x, b.y); c.rotate(b.rot); c.globalAlpha = Math.min(1, (1 - b.age / b.life) * 2.2); c.fillStyle = b.color; c.beginPath()
        if (b.star) { for (let i = 0; i < 8; i++) { const r = i % 2 ? b.size * .32 : b.size, a = i * Math.PI / 4; c.lineTo(Math.cos(a) * r, Math.sin(a) * r) } c.closePath() }
        else { c.scale(1, Math.cos(b.age * 9 + b.vr)); c.rect(-b.size * .5, -b.size * .8, b.size, b.size * 1.6) }
        c.fill(); c.restore()
      }
      frame = requestAnimationFrame(tick)
    }
    frame = requestAnimationFrame(tick)
    return () => { cancelAnimationFrame(frame); stop() }
  }, [crowd])
  const branch = (flip: boolean) => <g transform={flip ? 'translate(240 0) scale(-1 1)' : undefined}>
    <path d="M118 226C62 214 26 168 26 118c0-34 16-64 42-82" fill="none" stroke="#c98a00" strokeWidth="3" strokeLinecap="round"/>
    {LEAVES.map((deg, i) => { const a = deg * Math.PI / 180, x = 120 + 99 * Math.cos(a), y = 120 + 99 * Math.sin(a)
      return <ellipse key={i} cx={x} cy={y} rx="17" ry="7" transform={`rotate(${deg + 58} ${x} ${y})`} fill={i % 2 ? '#ffc933' : '#ffe08a'} stroke="#b97700" strokeWidth=".8"/> })}
  </g>
  return <div ref={root} popover="manual" className={`honor${crowd ? ' is-crowd' : ''}`} data-testid="honor-effect" onClick={crowd ? undefined : () => onDone()}>
    <i className="honor-beam" aria-hidden="true"/><i className="honor-beam b" aria-hidden="true"/>
    <canvas ref={canvas} aria-hidden="true"/>
    <div className="honor-card" role="status">
      <div className="honor-crest"><svg viewBox="0 0 240 240" aria-hidden="true">{branch(false)}{branch(true)}</svg>
        <span className="honor-face inline-flex"><Avatar name={initials(name)} seed={code} size={132}/></span>
        <span className="honor-gift"><GiftPic gift={gift} size={64}/></span></div>
      <span className="honor-ribbon">{crowd ? 'VINH DANH' : 'BẠN ĐƯỢC VINH DANH'}</span>
      <strong>{name}</strong>
      {reason && <em>{reason}</em>}
      {note && <p>“{note}”</p>}
      <span className="honor-stars">+{amount.toLocaleString('vi-VN')} sao<small>≈ {vnd(amount, perStar)}</small></span>
      <span className="honor-from">{from} tặng {gift.name}</span>
    </div>
  </div>
}

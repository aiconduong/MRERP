import { useEffect, useRef, useState } from 'react'
import { Avatar } from '../ui/kit'
import { initials } from '../chat/looks'
import { giftSound } from './giftSound'
import { nextScene, runScene } from './honorScenes'
import type { Scene } from './honorScenes'
import { GiftPic, giftOf } from './star-gifts'
import './gift-effect.css'

/**
 * User 26/12/2026: the person given a gift is honoured ("animation vinh danh"), not shown the gift flying. The scene is one of
 * several designer-made scenes (honorScenes.ts: a gold badge, a cup, two crowns, with fireworks and confetti), never the same twice in a row, goes off once
 * and has sound. No money on this screen: stars only. `crowd`: what everybody else sees of a big gift: shorter, softer, and
 * the page under it still works. `from`: the name the giver chose to show.
 */
export function HonorEffect({ name, code, amount, from, reason, note, crowd = false, onDone }: {
  name: string; code?: string; amount: number; from: string; reason?: string; note?: string; crowd?: boolean; onDone: () => void }) {
  const root = useRef<HTMLDivElement>(null), sky = useRef<HTMLDivElement>(null), paper = useRef<HTMLDivElement>(null), badge = useRef<HTMLDivElement>(null), gift = giftOf(amount)
  const [scene] = useState<Scene>(nextScene)
  const done = useRef(onDone)
  useEffect(() => { done.current = onDone })
  useEffect(() => {
    const box = root.current!, end = crowd ? 4.6 : 7
    box.showPopover?.()
    const key = (e: KeyboardEvent) => { if (e.key === 'Escape' && !crowd) { e.preventDefault(); e.stopPropagation(); done.current() } }
    window.addEventListener('keydown', key, true)
    const leave = setTimeout(() => box.classList.add('is-leaving'), (end - .45) * 1000), close = setTimeout(() => done.current(), end * 1000)
    giftSound.honour(crowd, scene)
    const stop = matchMedia('(prefers-reduced-motion: reduce)').matches ? () => {} : runScene(scene, { badge: badge.current!, sky: sky.current!, paper: paper.current! }, { crowd, end })
    return () => { stop(); clearTimeout(leave); clearTimeout(close); window.removeEventListener('keydown', key, true) }
  }, [crowd, scene])
  return <div ref={root} popover="manual" className={`honor is-${scene}${crowd ? ' is-crowd' : ''}`} data-scene={scene} data-testid="honor-effect" onClick={crowd ? undefined : () => onDone()}>
    <div ref={sky} className="honor-sky" aria-hidden="true"/>
    <i className="honor-ring" aria-hidden="true"/><i className="honor-ring b" aria-hidden="true"/><i className="honor-flash" aria-hidden="true"/>
    <div ref={paper} className="honor-paper" aria-hidden="true"/>
    <div className="honor-card" role="status">
      <div ref={badge} className="honor-badge" aria-hidden="true"/>
      <div className="honor-who"><span className="honor-face inline-flex"><Avatar name={initials(name)} seed={code} size={64}/></span>
        <span className="honor-gift"><GiftPic gift={gift} size={48}/></span></div>
      <span className="honor-ribbon">{crowd ? 'VINH DANH' : 'BẠN ĐƯỢC VINH DANH'}</span>
      <strong>{name}</strong>
      {reason && <em>{reason}</em>}
      {note && <p>“{note}”</p>}
      <span className="honor-stars">+{amount.toLocaleString('vi-VN')} sao</span>
      <span className="honor-from">{from} tặng {gift.name}</span>
    </div>
  </div>
}

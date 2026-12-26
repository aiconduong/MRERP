import { useEffect, useLayoutEffect, useRef, useState } from 'react'
import { request } from '../api'
import { Avatar } from '../ui/kit'
import { initials } from '../chat/looks'
import { HonorEffect } from './HonorEffect'
import { giftSound } from './giftSound'
import { BIG, GiftPic, giftOf } from './star-gifts'
import './gift-effect.css'

/** `from_name`: what the giver chose to show: their name, a nickname, or "Ẩn danh". `mine`: I gave it or it is for me, so my own screen already plays it. */
export type StreamItem = { uuid: string; kind: 'gift' | 'redeem'; from_name: string; to_name: string; to_code: string; amount: number; reason?: string; note?: string; title?: string; at: string; mine?: boolean }
type Lane = StreamItem & { combo: number; until: number; out?: boolean }
const STAY = 5200, LANES = 3

/**
 * User 26/12/2026: gifts show on every screen like a TikTok live room. Each gift slides in as a lane at the bottom left; the same
 * giver and receiver again within the lane's time counts up a combo. A big gift also honours the person for everyone.
 */
export function GiftStream({ items }: { items: StreamItem[] }) {
  const [lanes, setLanes] = useState<Lane[]>([]), [honours, setHonours] = useState<StreamItem[]>([]), [left, setLeft] = useState(20)
  const seen = useRef(new Set<string>()), queue = useRef<StreamItem[]>([])
  useLayoutEffect(() => { // the lanes stand over the page, not over the menu
    const place = () => { const main = document.querySelector('main'); setLeft(Math.max(12, (main?.getBoundingClientRect().left ?? 0) + 16)) }
    place(); window.addEventListener('resize', place)
    return () => window.removeEventListener('resize', place)
  }, [])
  useEffect(() => {
    const fresh = items.filter(x => !seen.current.has(x.uuid))
    for (const x of fresh) seen.current.add(x.uuid)
    queue.current.push(...fresh.filter(x => !x.mine))
    const big = fresh.filter(x => x.kind === 'gift' && !x.mine && x.amount >= BIG)
    if (big.length) setHonours(list => [...list, ...big])
  }, [items])
  useEffect(() => {
    const timer = window.setInterval(() => setLanes(list => {
      const now = Date.now()
      let next = list.filter(l => !l.out || l.until + 450 > now).map(l => !l.out && l.until < now ? { ...l, out: true } : l)
      while (queue.current.length) {
        const x = queue.current[0], same = next.find(l => !l.out && l.kind === 'gift' && x.kind === 'gift' && l.from_name === x.from_name && l.to_code === x.to_code)
        if (same) { queue.current.shift(); giftSound.combo(same.combo + 1); next = next.map(l => l === same ? { ...l, amount: l.amount + x.amount, combo: l.combo + 1, until: now + STAY } : l); continue }
        if (next.filter(l => !l.out).length >= LANES) break
        queue.current.shift(); if (!(x.kind === 'gift' && x.amount >= BIG)) giftSound.lane() // a big gift sounds with its honour scene
        next = [...next, { ...x, combo: 1, until: now + STAY }]
      }
      return next.length || list.length ? next : list
    }), 350)
    return () => window.clearInterval(timer)
  }, [])
  const honour = honours[0]
  return <>
    {lanes.length > 0 && <div className="gift-lanes" style={{ left }} role="log" aria-label="Quà vừa tặng">
      {lanes.map(l => { const gift = giftOf(l.amount)
        return <div key={l.uuid} className={`gift-lane${l.kind === 'redeem' ? ' is-redeem' : ''}${l.out ? ' is-out' : ''}`}>
          <span className="inline-flex shrink-0 rounded-full ring-2 ring-white/80"><Avatar name={initials(l.to_name)} seed={l.to_code} size={42}/></span>
          {l.kind === 'redeem' ? <span className="gift-lane-text"><b>{l.to_name}</b><span>vừa đổi {l.title} · {l.amount.toLocaleString('vi-VN')} sao</span></span>
            : <span className="gift-lane-text"><b>{l.from_name} tặng {l.to_name}</b><span>{gift.name} · {l.amount.toLocaleString('vi-VN')} sao{l.reason ? ` · ${l.reason}` : ''}</span></span>}
          {l.kind === 'gift' && <span className="gift-lane-pic"><GiftPic gift={gift} size={58}/>{l.combo > 1 && <i key={l.combo} className="gift-lane-combo">x{l.combo}</i>}</span>}
        </div> })}
    </div>}
    {honour && <HonorEffect key={honour.uuid} crowd name={honour.to_name} code={honour.to_code} amount={honour.amount} from={honour.from_name} reason={honour.reason} note={honour.note} onDone={() => setHonours(list => list.slice(1))}/>}
  </>
}

const POKE = 'mrerp:gift-stream'
/** Ask now, not at the next turn: the bell just told of a gift. */
export const pokeGiftStream = () => window.dispatchEvent(new Event(POKE))

/** The stream on real data: what happened since this screen opened, asked every 8 seconds while the ERP is on screen. */
export function MyGiftStream() {
  const [items, setItems] = useState<StreamItem[]>([]), after = useRef(new Date().toISOString())
  useEffect(() => {
    let live = true, asking = false
    const load = () => {
      if (document.hidden || asking) return
      asking = true
      request<StreamItem[]>(`/api/v1/rewards/stream/?after=${encodeURIComponent(after.current)}`).then(list => { if (!live || !list.length) return; after.current = list.reduce((m, x) => x.at > m ? x.at : m, after.current); setItems(list) }).catch(() => {}).finally(() => { asking = false })
    }
    const timer = window.setInterval(load, 8000)
    document.addEventListener('visibilitychange', load); window.addEventListener(POKE, load)
    return () => { live = false; window.clearInterval(timer); document.removeEventListener('visibilitychange', load); window.removeEventListener(POKE, load) }
  }, [])
  return <GiftStream items={items}/>
}

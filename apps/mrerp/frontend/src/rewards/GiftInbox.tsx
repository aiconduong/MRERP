import { useEffect, useRef, useState } from 'react'
import { api, request } from '../api'
import { Button } from '../ui/kit'
import { GiftArt, GiftPic, giftOf } from './star-gifts'
import { HonorEffect } from './HonorEffect'

/** `from_name`: the name the giver chose to show; nothing when they stay unnamed. */
export type WaitingGift = { uuid: string; amount: number; message: string; from_name?: string; reason?: string }
export type Me = { name: string; code?: string }
const UNNAMED = 'Một người ẩn danh'

const IN_A_ROW = 3

/**
 * User 25/12/2026: a gift plays by itself as soon as it reaches an open ERP, like TikTok. After a long absence only the first
 * few play one after another; the rest wait in the corner card. `onOpened` runs when a gift starts. User 26/12/2026: what
 * plays is the person being honoured (HonorEffect), with the name the giver chose.
 */
export function GiftInbox({ gifts, me, onOpened, onSeeAll }: { gifts: WaitingGift[]; me: Me; onOpened: (gift: WaitingGift) => void; onSeeAll: () => void }) {
  const [playing, setPlaying] = useState<WaitingGift | null>(null), [hidden, setHidden] = useState(false), [opened, setOpened] = useState<WaitingGift | null>(null)
  const row = useRef(0), next = gifts[0], shown = opened ?? next
  const play = (gift: WaitingGift) => { setHidden(false); setOpened(null); setPlaying(gift); onOpened(gift) }
  useEffect(() => {
    if (playing) return
    if (!next) { row.current = 0; return }
    if (row.current >= IN_A_ROW) return
    const start = () => { if (document.hidden) return; row.current++; play(next) }
    start()
    document.addEventListener('visibilitychange', start)
    return () => document.removeEventListener('visibilitychange', start)
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [playing, next?.uuid])
  // Nothing left to open: the card says what came, then leaves.
  useEffect(() => {
    if (!opened || next) return
    const timer = window.setTimeout(() => setOpened(null), 12000)
    return () => window.clearTimeout(timer)
  }, [opened, next])
  if (playing) return <HonorEffect key={playing.uuid} name={me.name} code={me.code} amount={playing.amount} from={playing.from_name || UNNAMED} reason={playing.reason} note={playing.message} onDone={() => { setOpened(playing); setPlaying(null) }}/>
  if (!shown || hidden) return null
  return <section aria-label="Quà của bạn" className="tw fixed right-5 bottom-5 z-50 w-[min(340px,calc(100vw-24px))] animate-pop-in rounded-2xl border border-line bg-surface p-4 shadow-pop max-lg:right-3 max-lg:bottom-[calc(76px+env(safe-area-inset-bottom))]">
    <button type="button" aria-label="Để sau" className="absolute top-2 right-2 grid size-9 cursor-pointer place-items-center rounded-full! text-xl leading-none text-ink-3 hover:bg-surface-2" onClick={() => setHidden(true)}>×</button>
    <div className="flex items-center gap-3 pr-8">
      <span className="shrink-0">{opened ? <GiftPic gift={giftOf(opened.amount)} size={60}/> : <GiftArt kind="box" size={60} className="gift-inbox-art"/>}</span>
      <div className="min-w-0"><p className="text-[15px] font-semibold text-ink">{opened ? `${giftOf(opened.amount).name} · +${opened.amount} sao` : gifts.length > 1 ? `Bạn có ${gifts.length} món quà` : 'Bạn có một món quà'}</p>
        {opened && <p className="text-[13px] text-ink-3">{opened.from_name || UNNAMED} tặng</p>}
        {opened?.message && <p className="mt-0.5 line-clamp-3 text-[13.5px] [overflow-wrap:anywhere] text-ink-2">{opened.message}</p>}</div>
    </div>
    <div className="mt-3 flex justify-end gap-2">{opened && <Button size="sm" variant="ghost" onClick={onSeeAll}>Xem tủ quà</Button>}
      {next && <Button size="sm" variant="primary" icon="rewards" onClick={() => play(next)}>{opened ? `Mở tiếp (${gifts.length})` : 'Mở quà'}</Button>}</div>
  </section>
}

/** The inbox on real data: asks every 10 seconds while the ERP is on screen, and at once when the bell learns of a new gift (`signal`). */
export function MyGiftInbox({ signal, me, onSeeAll }: { signal: string; me: Me; onSeeAll: () => void }) {
  const [gifts, setGifts] = useState<WaitingGift[]>([])
  const started = useRef(new Set<string>()) // an answer already on its way must not play a gift twice
  useEffect(() => {
    let live = true, asking = false
    const load = () => {
      if (document.hidden || asking) return
      asking = true
      request<WaitingGift[]>('/api/v1/rewards/waiting-gifts/').then(list => { if (live) setGifts(list.filter(g => !started.current.has(g.uuid))) }).catch(() => {}).finally(() => { asking = false })
    }
    load()
    const timer = window.setInterval(load, 10000)
    document.addEventListener('visibilitychange', load)
    return () => { live = false; window.clearInterval(timer); document.removeEventListener('visibilitychange', load) }
  }, [signal])
  return <GiftInbox gifts={gifts} me={me} onSeeAll={onSeeAll} onOpened={gift => {
    started.current.add(gift.uuid)
    setGifts(list => list.filter(x => x.uuid !== gift.uuid))
    api.readNotification(gift.uuid).then(() => window.dispatchEvent(new Event('mrerp:notifications-changed'))).catch(() => {})
  }}/>
}

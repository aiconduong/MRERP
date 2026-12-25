import { useEffect, useState } from 'react'
import { api, request } from '../api'
import { Button } from '../ui/kit'
import { GiftArt, giftOf } from './star-gifts'
import { GiftEffect } from './GiftEffect'

export type WaitingGift = { uuid: string; amount: number; message: string }

/** Gifts that came while the person was away: they wait in the corner and play only when opened. Never says who gave them. */
export function GiftInbox({ gifts, onOpened, onSeeAll }: { gifts: WaitingGift[]; onOpened: (gift: WaitingGift) => void; onSeeAll: () => void }) {
  const [playing, setPlaying] = useState<WaitingGift | null>(null), [hidden, setHidden] = useState(false), [opened, setOpened] = useState<WaitingGift | null>(null)
  const next = gifts[0], shown = opened ?? next
  if (playing) return <GiftEffect amount={playing.amount} title={`Bạn được tặng ${giftOf(playing.amount).name}`} note={playing.message} onDone={() => { setOpened(playing); onOpened(playing); setPlaying(null) }}/>
  if (!shown || hidden) return null
  return <section aria-label="Quà của bạn" className="tw fixed right-5 bottom-5 z-50 w-[min(340px,calc(100vw-24px))] animate-pop-in rounded-2xl border border-line bg-surface p-4 shadow-pop max-lg:right-3 max-lg:bottom-[calc(76px+env(safe-area-inset-bottom))]">
    <button type="button" aria-label="Để sau" className="absolute top-2 right-2 grid size-9 cursor-pointer place-items-center rounded-full! text-xl leading-none text-ink-3 hover:bg-surface-2" onClick={() => setHidden(true)}>×</button>
    <div className="flex items-center gap-3 pr-8">
      <span className="shrink-0"><GiftArt kind={opened ? giftOf(opened.amount).kind : 'box'} size={60} className={opened ? '' : 'gift-inbox-art'}/></span>
      <div className="min-w-0"><p className="text-[15px] font-semibold text-ink">{opened ? `${giftOf(opened.amount).name} · +${opened.amount} sao` : gifts.length > 1 ? `Bạn có ${gifts.length} món quà` : 'Bạn có một món quà'}</p>
        {opened?.message && <p className="mt-0.5 line-clamp-3 text-[13.5px] [overflow-wrap:anywhere] text-ink-2">{opened.message}</p>}</div>
    </div>
    <div className="mt-3 flex justify-end gap-2">{opened && <Button size="sm" variant="ghost" onClick={onSeeAll}>Xem tủ quà</Button>}
      {next && <Button size="sm" variant="primary" icon="rewards" onClick={() => { setOpened(null); setPlaying(next) }}>{opened ? `Mở tiếp (${gifts.length})` : 'Mở quà'}</Button>}</div>
  </section>
}

/** The inbox on real data. `signal` lists the unread gift notifications the bell knows about: it changes, the gifts reload. */
export function MyGiftInbox({ signal, onSeeAll }: { signal: string; onSeeAll: () => void }) {
  const [gifts, setGifts] = useState<WaitingGift[]>([])
  useEffect(() => {
    let live = true
    if (signal) request<WaitingGift[]>('/api/v1/rewards/waiting-gifts/').then(list => { if (live) setGifts(list) }).catch(() => {}) // the bell still has them
    else setGifts([])
    return () => { live = false }
  }, [signal])
  return <GiftInbox gifts={gifts} onSeeAll={onSeeAll} onOpened={gift => {
    setGifts(list => list.filter(x => x.uuid !== gift.uuid))
    api.readNotification(gift.uuid).then(() => window.dispatchEvent(new Event('mrerp:notifications-changed'))).catch(() => {})
  }}/>
}

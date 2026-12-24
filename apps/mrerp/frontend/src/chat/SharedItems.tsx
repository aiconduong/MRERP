// ADR-0201: what was sent in this conversation before: photos, files, links. Newest first, a page at a time.
import { useEffect, useState } from 'react'
import { AppIcon } from '../components/AppIcon'
import { Button, EmptyState, Segmented, Skeleton } from '../ui/kit'
import { Modal, ModalHeader } from '../taskboard/shared'
import { chatApi, type ChatMessage, type Conversation, type SharedItem, type SharedKind } from './api'
import { PhotoViewer } from './PhotoViewer'

const KINDS: [SharedKind, string][] = [['media', 'Ảnh'], ['file', 'Tệp'], ['link', 'Link']]
const EMPTY: Record<SharedKind, string> = { media: 'Chưa có ảnh nào', file: 'Chưa có tệp nào', link: 'Chưa có link nào' }
const sizeText = (n: number) => n >= 1048576 ? `${(n / 1048576).toFixed(1)} MB` : `${Math.max(1, Math.round(n / 1024))} KB`
const date = (iso: string) => new Date(iso).toLocaleDateString('vi-VN', { day: '2-digit', month: '2-digit', year: 'numeric' })
const host = (url: string) => { try { return new URL(url).hostname.replace(/^www\./, '') } catch { return url } }
const asMessage = (x: SharedItem): ChatMessage => ({ id: x.message, sender: { code: '', name: x.sender }, mine: false, text: '', at: x.at, reply_to: null, files: [], edited: false, recalled: false, can_recall: false, sticker: '', forwarded: false, reactions: [], system: false, mentions: [] } as ChatMessage)

export function SharedItems({ c, onClose }: { c: Conversation; onClose: () => void }) {
  const [kind, setKind] = useState<SharedKind>('media')
  const [page, setPage] = useState<{ kind: SharedKind; items: SharedItem[]; more: boolean; next: number | null } | null>(null)
  const [failed, setFailed] = useState(false)
  const [busy, setBusy] = useState(false)
  const [photo, setPhoto] = useState(-1)
  useEffect(() => {
    let live = true
    setFailed(false)
    chatApi.shared(c.id, kind).then(r => { if (live) setPage({ kind, items: r.items, more: r.has_more, next: r.next }) }).catch(() => { if (live) setFailed(true) })
    return () => { live = false }
  }, [c.id, kind])
  const shown = page?.kind === kind ? page : null
  async function more() {
    if (!shown || busy) return
    setBusy(true)
    await chatApi.shared(c.id, kind, shown.next).then(r => setPage(was => was && was.kind === kind ? { kind, items: [...was.items, ...r.items], more: r.has_more, next: r.next } : was)).catch(() => setFailed(true))
    setBusy(false)
  }
  if (photo >= 0 && shown?.items[photo]) return <PhotoViewer photos={shown.items.map(x => ({ file: { name: x.name, kind: 'image' as const, url: x.url, size: x.size, expired: false }, message: asMessage(x) }))} at={photo} when={date} onStep={setPhoto} onClose={() => setPhoto(-1)} />
  return <Modal onClose={onClose} className="max-w-lg">
    <ModalHeader title="Ảnh, tệp và link" subtitle={c.name} onClose={onClose} />
    <div className="px-5 pt-4"><Segmented label="Loại đã gửi" value={kind} options={KINDS} onChange={setKind} /></div>
    <div className="min-h-64 overflow-y-auto px-5 py-4">
      {failed ? <EmptyState icon="comment" title="Không tải được" description="Thử mở lại sau ít phút." />
        : !shown ? <div className="grid grid-cols-3 gap-1.5">{[0, 1, 2].map(i => <Skeleton key={i} className="aspect-square w-full" />)}</div>
        : !shown.items.length ? <EmptyState icon={kind === 'media' ? 'image' : kind === 'file' ? 'paperclip' : 'external'} title={EMPTY[kind]} />
        : kind === 'media' ? <ul className="m-0 grid list-none grid-cols-3 gap-1.5 p-0 sm:grid-cols-4">{shown.items.map((x, i) => <li key={x.url}><button type="button" aria-label={`Xem ảnh ${x.name}`} title={`${x.sender} · ${date(x.at)}`} onClick={() => setPhoto(i)} className="block aspect-square w-full cursor-zoom-in overflow-hidden rounded-lg! border-0 bg-surface-2 p-0 focus-visible:shadow-ring focus-visible:outline-none"><img src={x.url} alt={x.name} loading="lazy" className="size-full object-cover" /></button></li>)}</ul>
        : <ul className="m-0 grid list-none gap-1 p-0">{shown.items.map(x => <li key={`${x.message}:${x.url}`}><a href={x.url} {...(kind === 'file' ? { download: x.name } : { target: '_blank', rel: 'noopener noreferrer' })} className="flex items-center gap-3 rounded-lg px-2 py-2 no-underline transition-colors hover:bg-surface-2 focus-visible:shadow-ring focus-visible:outline-none">
            <span className="grid size-10 shrink-0 place-items-center rounded-lg bg-surface-2 text-ink-2"><AppIcon name={kind === 'file' ? 'paperclip' : 'external'} size={18} /></span>
            <span className="grid min-w-0 flex-1 grid-cols-[minmax(0,1fr)]"><b className="truncate text-sm font-medium text-ink">{kind === 'file' ? x.name : host(x.url)}</b>
              <small className="truncate text-xs text-ink-3">{kind === 'file' ? `${sizeText(x.size)} · ` : `${x.url} · `}{x.sender} · {date(x.at)}</small></span></a></li>)}</ul>}
      {shown?.more && <p className="mt-3 text-center"><Button size="sm" variant="ghost" busy={busy} onClick={more}>Xem thêm</Button></p>}
    </div>
  </Modal>
}

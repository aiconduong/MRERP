import { useEffect, useState } from 'react'
import { createPortal } from 'react-dom'
import type { FeedAttachment } from '../types'
import { AppIcon } from '../components/AppIcon'
import { cx } from '../ui/tw'

// User 09/12/2026: a photo attached to a Bảng tin post shows in the post itself, like a Facebook newsfeed, instead of
// a file chip to download. The image comes from the same protected download link (same audience check on the server);
// other files keep their chip. SVG stays a file: only raster photos are drawn.
const PHOTO = new Set(['image/jpeg', 'image/png', 'image/webp', 'image/gif'])
export const isPhoto = (file: { content_type?: string; type?: string; name?: string; original_name?: string }) =>
  PHOTO.has((file.content_type ?? file.type ?? '').toLowerCase()) || (!file.content_type && !file.type && /\.(jpe?g|png|webp|gif)$/i.test(file.original_name ?? file.name ?? ''))

/** Facebook-style layouts: 1 wide, 2 side by side, 3 = one tall + two, 4 = 2×2, 5 = 2 on top + 3 below. */
export function PostImages({ images, onOpen }: { images: FeedAttachment[]; /** opens the caller's own viewer instead */ onOpen?: (index: number) => void }) {
  const [open, show] = useState<number | null>(null)
  const setOpen = (index: number | null) => { if (onOpen && index !== null) onOpen(index); else show(index) }
  const n = images.length
  if (!n) return null
  const tile = (file: FeedAttachment, i: number, className: string, more = 0) => <button key={file.uuid} type="button" onClick={() => setOpen(i)} aria-label={`Xem ảnh ${file.original_name}`}
    className={cx('group/img relative block min-h-0 cursor-zoom-in overflow-hidden bg-surface-2 p-0 outline-none focus-visible:ring-2 focus-visible:ring-primary focus-visible:ring-inset', className)}>
    <img src={file.download_url} alt={file.original_name} loading="lazy" decoding="async" className="size-full object-cover transition-[filter] group-hover/img:brightness-95"/>
    {more > 0 && <span className="absolute inset-0 grid place-items-center bg-black/45 text-2xl font-semibold text-white">+{more}</span>}
  </button>
  // User 24/12/2026: one photo keeps its own shape and the frame hugs it, so a square or tall photo has no empty bands.
  return <div className={cx('mt-2.5 overflow-hidden rounded-xl border border-line', n === 1 ? 'w-fit max-w-full' : 'max-w-[560px]')}>
    {n === 1 ? <button type="button" onClick={() => setOpen(0)} aria-label={`Xem ảnh ${images[0].original_name}`} className="block max-w-full cursor-zoom-in bg-surface-2 p-0 outline-none focus-visible:ring-2 focus-visible:ring-primary focus-visible:ring-inset">
        <img src={images[0].download_url} alt={images[0].original_name} loading="lazy" decoding="async" className="block h-auto max-h-[420px] w-auto max-w-full"/>
      </button>
      : n === 2 ? <div className="grid aspect-[2/1] grid-cols-2 gap-0.5">{images.map((f, i) => tile(f, i, ''))}</div>
      : n === 3 ? <div className="grid aspect-[3/2] grid-cols-[2fr_1fr] grid-rows-2 gap-0.5">{tile(images[0], 0, 'row-span-2')}{tile(images[1], 1, '')}{tile(images[2], 2, '')}</div>
      : n === 4 ? <div className="grid aspect-square max-h-[560px] w-full grid-cols-2 grid-rows-2 gap-0.5">{images.map((f, i) => tile(f, i, ''))}</div>
      : <div className="grid gap-0.5"><div className="grid aspect-[2/1] grid-cols-2 gap-0.5">{images.slice(0, 2).map((f, i) => tile(f, i, ''))}</div>
          <div className="grid aspect-[3/1] grid-cols-3 gap-0.5">{images.slice(2, 5).map((f, i) => tile(f, i + 2, '', i === 2 ? n - 5 : 0))}</div></div>}
    {open != null && <Viewer images={images} start={open} onClose={() => setOpen(null)}/>}
  </div>
}

export function Viewer({ images, start, onClose }: { images: FeedAttachment[]; start: number; onClose: () => void }) {
  const [at, setAt] = useState(start)
  const many = images.length > 1
  const go = (step: number) => setAt((i) => (i + step + images.length) % images.length)
  useEffect(() => {
    const key = (e: KeyboardEvent) => { if (e.key === 'Escape') onClose(); else if (e.key === 'ArrowRight') go(1); else if (e.key === 'ArrowLeft') go(-1) }
    const overflow = document.body.style.overflow
    document.body.style.overflow = 'hidden'; window.addEventListener('keydown', key)
    return () => { document.body.style.overflow = overflow; window.removeEventListener('keydown', key) }
    // eslint-disable-next-line react-hooks/exhaustive-deps -- go only moves the index
  }, [onClose])
  const file = images[at]
  const round = 'grid size-10 cursor-pointer place-items-center rounded-full! bg-white/12 text-white transition-colors hover:bg-white/25'
  return createPortal(<div role="dialog" aria-modal="true" aria-label={`Ảnh ${at + 1}/${images.length}`} className="fixed inset-0 z-[1000] grid grid-rows-[auto_minmax(0,1fr)] bg-black/90" onClick={onClose}>
    <div className="flex items-center gap-3 px-4 py-3 text-[13px] text-white/85" onClick={(e) => e.stopPropagation()}>
      <span className="min-w-0 truncate">{file.original_name}</span>{many && <span className="tabular-nums text-white/60">{at + 1}/{images.length}</span>}
      <a href={file.download_url} className={cx(round, 'ml-auto')} aria-label="Tải ảnh về"><AppIcon name="download" size={18}/></a>
      <button type="button" className={round} aria-label="Đóng" autoFocus onClick={onClose}><AppIcon name="close" size={18}/></button>
    </div>
    {/* The one row and column must be capped (minmax(0,1fr)): an auto row grows to the photo's own height, max-h-full then
        means "as tall as the photo" and a big photo ran past the bottom of the screen (user 22/12/2026). */}
    <div className="relative grid min-h-0 grid-cols-[minmax(0,1fr)] grid-rows-[minmax(0,1fr)] place-items-center overflow-hidden px-14 pb-6 max-[600px]:px-2">
      <img src={file.download_url} alt={file.original_name} className="max-h-full max-w-full rounded-md object-contain shadow-2xl" onClick={(e) => e.stopPropagation()}/>
      {many && <><button type="button" className={cx(round, 'absolute left-3 top-1/2 -translate-y-1/2')} aria-label="Ảnh trước" onClick={(e) => { e.stopPropagation(); go(-1) }}><Arrow left/></button>
        <button type="button" className={cx(round, 'absolute right-3 top-1/2 -translate-y-1/2')} aria-label="Ảnh sau" onClick={(e) => { e.stopPropagation(); go(1) }}><Arrow/></button></>}
    </div>
  </div>, document.body)
}

const Arrow = ({ left = false }: { left?: boolean }) => <svg viewBox="0 0 24 24" className="size-5" fill="none" stroke="currentColor" strokeWidth={2} strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><path d={left ? 'm15 5-7 7 7 7' : 'm9 5 7 7-7 7'}/></svg>

/** Thumbnail of a photo picked in the composer, before it is posted (a local preview, nothing is uploaded yet). */
export function LocalThumb({ file }: { file: File }) {
  const [url, setUrl] = useState('')
  useEffect(() => { const u = URL.createObjectURL(file); setUrl(u); return () => URL.revokeObjectURL(u) }, [file])
  return url ? <img src={url} alt="" className="size-[22px] flex-none rounded object-cover"/> : null
}

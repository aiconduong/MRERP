import { useEffect, useRef, useState } from 'react'
import { Overlay } from '../calendar/ui'
import { AppIcon } from '../components/AppIcon'
import { Avatar, Button, Notice } from '../ui/kit'
import { avatarApi, useAvatarPhoto } from '../ui/avatarPhotos'
import { cx } from '../ui/tw'
import { fileProblem, photoQuality, type Quality, RULES, SIDE, sizeProblem, TYPES } from './avatarRules'

const FRAME = 260 // px of the crop frame on screen
type Crop = { zoom: number; x: number; y: number } // x, y = centre of the crop, in photo pixels

/** Keeps the crop square inside the photo. */
function fit(image: HTMLImageElement, crop: Crop): Crop {
  const half = Math.min(image.naturalWidth, image.naturalHeight) / crop.zoom / 2
  const clamp = (value: number, size: number) => Math.min(size - half, Math.max(half, value))
  return { zoom: crop.zoom, x: clamp(crop.x, image.naturalWidth), y: clamp(crop.y, image.naturalHeight) }
}

/** Pick, crop to a circle, check, save. The browser redraws the photo, so its size is fixed and camera data is dropped. */
export function AvatarEditor({ uuid, initials, onClose, onDone }: { uuid: string; initials: string; onClose: () => void; onDone: (message: string) => void }) {
  const current = useAvatarPhoto(uuid)
  const input = useRef<HTMLInputElement>(null)
  const canvas = useRef<HTMLCanvasElement>(null)
  const drag = useRef<{ id: number; x: number; y: number } | null>(null)
  const [image, setImage] = useState<HTMLImageElement | null>(null)
  const [crop, setCrop] = useState<Crop>({ zoom: 1, x: 0, y: 0 })
  const [preview, setPreview] = useState('')
  const [quality, setQuality] = useState<Quality | null>(null)
  const [error, setError] = useState('')
  const [busy, setBusy] = useState(false)

  const short = image ? Math.min(image.naturalWidth, image.naturalHeight) : 0
  const maxZoom = image ? Math.min(4, short / SIDE) : 1 // never crops below SIDE px, so the avatar is never enlarged

  async function pick(file?: File) {
    if (!file) return
    setError('')
    const problem = fileProblem(file)
    if (problem) { setError(problem); return }
    const url = URL.createObjectURL(file)
    try {
      const next = new Image()
      next.src = url
      await next.decode()
      const small = sizeProblem(next.naturalWidth, next.naturalHeight)
      if (small) { setError(small); return }
      setImage(next)
      // Faces sit in the upper part of a portrait photo.
      setCrop(fit(next, { zoom: 1, x: next.naturalWidth / 2, y: next.naturalHeight * 0.4 }))
    } catch { setError('Không mở được ảnh này.') } finally { URL.revokeObjectURL(url) }
  }

  useEffect(() => {
    const context = canvas.current?.getContext('2d', { willReadFrequently: true })
    if (!image || !context) return
    const size = Math.min(image.naturalWidth, image.naturalHeight) / crop.zoom
    context.imageSmoothingQuality = 'high'
    context.fillStyle = '#fff'
    context.fillRect(0, 0, SIDE, SIDE)
    context.drawImage(image, crop.x - size / 2, crop.y - size / 2, size, size, 0, 0, SIDE, SIDE)
    // Checking and drawing the small previews waits for the hand to rest.
    const timer = window.setTimeout(() => {
      setQuality(photoQuality(context.getImageData(0, 0, SIDE, SIDE).data, SIDE))
      setPreview(canvas.current!.toDataURL('image/jpeg', 0.8))
    }, 120)
    return () => window.clearTimeout(timer)
  }, [image, crop])

  const move = (dx: number, dy: number) => { if (image) setCrop((c) => { const scale = short / c.zoom / FRAME; return fit(image, { ...c, x: c.x - dx * scale, y: c.y - dy * scale }) }) }
  const zoomTo = (zoom: number) => { if (image) setCrop((c) => fit(image, { ...c, zoom: Math.min(maxZoom, Math.max(1, zoom)) })) }

  async function run(action: () => Promise<void>, message: string) {
    setBusy(true); setError('')
    try { await action(); onDone(message) }
    catch (reason) { setError(reason instanceof Error ? reason.message : 'Không lưu được ảnh.'); setBusy(false) }
  }
  const save = () => run(async () => {
    const photo = await new Promise<Blob | null>((done) => canvas.current!.toBlob(done, 'image/jpeg', 0.88))
    if (!photo) throw new Error('Trình duyệt không xuất được ảnh.')
    await avatarApi.save(photo)
  }, 'Đã đổi ảnh đại diện.')

  return <Overlay label="Đổi ảnh đại diện" onClose={onClose} busy={busy} className="max-h-[calc(100dvh-24px)] max-w-[560px]">
    <header className="flex items-center justify-between border-b border-line px-5 py-3.5"><h2 className="text-base font-semibold text-ink">Đổi ảnh đại diện</h2>
      <button type="button" aria-label="Đóng" disabled={busy} className="grid size-8 cursor-pointer place-items-center rounded-lg text-ink-3 hover:bg-surface-2 hover:text-ink" onClick={onClose}><AppIcon name="close" size={16}/></button></header>
    <div className="grid gap-4 overflow-y-auto p-5">
      {error && <Notice tone="danger">{error}</Notice>}
      <input ref={input} type="file" className="sr-only" tabIndex={-1} aria-label="Chọn ảnh đại diện" accept={TYPES.join(',')} onChange={(event) => { void pick(event.target.files?.[0]); event.target.value = '' }}/>
      <div className="grid justify-items-center gap-5 sm:grid-cols-[260px_minmax(0,1fr)] sm:justify-items-stretch">
        <div className="grid w-[260px] gap-3">
          <div className={cx('relative size-[260px] overflow-hidden rounded-xl bg-surface-2 outline-none focus-visible:shadow-ring', image && 'cursor-grab touch-none active:cursor-grabbing')}
            {...(image ? { tabIndex: 0, role: 'group', 'aria-label': 'Khung cắt ảnh: kéo hoặc dùng phím mũi tên để dời ảnh' } : {})}
            onPointerDown={(event) => { if (!image) return; drag.current = { id: event.pointerId, x: event.clientX, y: event.clientY }; event.currentTarget.setPointerCapture(event.pointerId) }}
            onPointerMove={(event) => { const d = drag.current; if (d?.id !== event.pointerId) return; move(event.clientX - d.x, event.clientY - d.y); drag.current = { ...d, x: event.clientX, y: event.clientY } }}
            onPointerUp={() => { drag.current = null }} onPointerCancel={() => { drag.current = null }}
            onKeyDown={(event) => { const step = { ArrowLeft: [-8, 0], ArrowRight: [8, 0], ArrowUp: [0, -8], ArrowDown: [0, 8] }[event.key]; if (step && image) { event.preventDefault(); move(step[0], step[1]) } }}
            onDragOver={(event) => event.preventDefault()} onDrop={(event) => { event.preventDefault(); void pick(event.dataTransfer.files[0]) }}>
            <canvas ref={canvas} width={SIDE} height={SIDE} className={cx('size-full', !image && 'hidden')}/>
            {image ? <span aria-hidden="true" className="pointer-events-none absolute inset-0 rounded-full shadow-[0_0_0_200px_rgb(0_0_0/.5)] ring-2 ring-white"/>
              : <button type="button" className="grid size-full cursor-pointer place-items-center content-center gap-3 text-sm font-medium text-ink-2 hover:text-ink" onClick={() => input.current?.click()}><Avatar name={initials} seed={uuid} size={120}/>Chọn hoặc thả ảnh vào đây</button>}
          </div>
          {image && <label className="flex items-center gap-2 text-[13px] text-ink-2">Phóng to<input type="range" className="flex-1 cursor-pointer accent-(--color-primary)" min={1} max={Math.max(1.001, maxZoom)} step={0.01} value={crop.zoom} disabled={maxZoom <= 1.01} onChange={(event) => zoomTo(Number(event.target.value))}/></label>}
        </div>
        <div className="grid w-full content-start gap-4">
          {image && preview && <div className="grid gap-2"><div className="flex items-center gap-3" aria-label="Xem trước">{[72, 40, 24].map((size) => <img key={size} src={preview} alt="" className="rounded-full" style={{ width: size, height: size }}/>)}</div>
            {quality && <p role="status" className={cx('text-[13px] font-medium', { ok: 'text-success', warn: 'text-warning', stop: 'text-danger' }[quality.level])}>{quality.text}</p>}</div>}
          <div className="grid gap-1.5"><h3 className="text-[13px] font-semibold text-ink">Quy định</h3><ul className="m-0 grid list-disc gap-1.5 pl-4 text-[13px] text-ink-2">{RULES.map((rule) => <li key={rule}>{rule}</li>)}</ul></div>
        </div>
      </div>
    </div>
    <footer className="flex flex-wrap items-center justify-end gap-2 border-t border-line px-5 py-3.5">
      {current && !image && <Button variant="ghost" className="mr-auto" busy={busy} onClick={() => run(avatarApi.remove, 'Đã gỡ ảnh đại diện.')}>Gỡ ảnh</Button>}
      {image ? <><Button disabled={busy} onClick={() => input.current?.click()}>Chọn ảnh khác</Button><Button variant="primary" busy={busy} disabled={!quality || quality.level === 'stop'} onClick={save}>Lưu ảnh</Button></>
        : <Button variant="primary" disabled={busy} onClick={() => input.current?.click()}>Chọn ảnh</Button>}
    </footer>
  </Overlay>
}

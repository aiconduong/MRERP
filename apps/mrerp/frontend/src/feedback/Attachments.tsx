import { useCallback, useEffect, useRef, useState, type ReactNode } from 'react'
import { AppIcon } from '../components/AppIcon'
import { useEscapeLayer } from '../taskboard/shared'
import { Button, toast } from '../ui/kit'
import type { Attachment } from './api'

const MAX_IMAGES = 5
const MAX_BYTES = 5 * 1024 * 1024
const ALLOWED_MIME = new Set(['image/png', 'image/jpeg', 'image/webp', 'image/gif'])
const ALLOWED_EXT = /\.(png|jpe?g|webp|gif)$/i

export type PendingImage = { id: string; file: File; url: string }

export function useImageAttachments() {
  const [items, setItems] = useState<PendingImage[]>([])
  const itemsRef = useRef(items)
  itemsRef.current = items

  useEffect(() => () => {
    for (const item of itemsRef.current) URL.revokeObjectURL(item.url)
  }, [])

  const addFiles = useCallback((fileList: FileList | File[]) => {
    const incoming = Array.from(fileList)
    if (!incoming.length) return
    const added: PendingImage[] = []
    let count = itemsRef.current.length

    for (const file of incoming) {
      const okType = ALLOWED_MIME.has(file.type.toLowerCase()) || ALLOWED_EXT.test(file.name)
      if (!okType) {
        toast('Chỉ hỗ trợ ảnh PNG, JPG, JPEG, WebP, GIF', 'danger')
        continue
      }
      if (file.size <= 0 || file.size > MAX_BYTES) {
        toast(`Ảnh "${file.name}" vượt quá 5 MB`, 'danger')
        continue
      }
      if (count >= MAX_IMAGES) {
        toast('Tối đa 5 ảnh mỗi lần gửi', 'danger')
        break
      }
      count++
      added.push({ id: crypto.randomUUID(), file, url: URL.createObjectURL(file) })
    }

    if (added.length) setItems((prev) => [...prev, ...added])
  }, [])

  const remove = useCallback((id: string) => {
    setItems((prev) => {
      const target = prev.find((x) => x.id === id)
      if (target) URL.revokeObjectURL(target.url)
      return prev.filter((x) => x.id !== id)
    })
  }, [])

  const clear = useCallback(() => {
    setItems((prev) => {
      for (const item of prev) URL.revokeObjectURL(item.url)
      return []
    })
  }, [])

  const onPaste = useCallback((e: React.ClipboardEvent) => {
    if (e.clipboardData?.getData('text/plain')) return
    const files = Array.from(e.clipboardData?.files ?? []).filter((f) => f.type.startsWith('image/'))
    if (!files.length) return
    e.preventDefault()
    addFiles(files)
  }, [addFiles])

  return {
    items,
    files: items.map((x) => x.file),
    addFiles,
    remove,
    clear,
    onPaste,
  }
}

export function ImagePicker({
  items,
  onAdd,
  onRemove,
  disabled,
  action,
}: {
  items: PendingImage[]
  onAdd: (files: FileList | File[]) => void
  onRemove: (id: string) => void
  disabled?: boolean
  action?: ReactNode
}) {
  const inputRef = useRef<HTMLInputElement>(null)

  const previews = items.length > 0 && (
    <div className={`flex flex-wrap gap-2${action ? ' px-1.5 sm:px-2' : ''}`}>
      {items.map((item) => (
        <div key={item.id} className="relative size-16 overflow-hidden rounded-lg border border-line bg-surface-2">
          <img src={item.url} alt={item.file.name} className="size-full object-cover"/>
          <button
            type="button"
            aria-label={`Xóa ảnh ${item.file.name}`}
            disabled={disabled}
            onClick={() => onRemove(item.id)}
            className="absolute top-0.5 right-0.5 grid size-5 cursor-pointer place-items-center rounded-full! bg-black/70 text-[11px] leading-none text-white hover:bg-black disabled:opacity-50"
          >
            ✕
          </button>
        </div>
      ))}
    </div>
  )

  return (
    <div className="grid gap-2">
      <input
        ref={inputRef}
        type="file"
        accept="image/png,image/jpeg,image/webp,image/gif"
        multiple
        className="hidden"
        onChange={(e) => {
          if (e.target.files?.length) onAdd(e.target.files)
          e.target.value = ''
        }}
      />
      {action ? (
        <>
          {previews}
          <div className="flex items-center gap-2">
            <Button
              size="sm"
              variant="ghost"
              icon="paperclip"
              square
              aria-label="Thêm ảnh"
              title="Thêm ảnh (Ctrl+V để dán, tối đa 5 ảnh, 5 MB)"
              disabled={disabled}
              onClick={() => inputRef.current?.click()}
            />
            <div className="ml-auto shrink-0">{action}</div>
          </div>
        </>
      ) : (
        <>
          <div className="flex flex-wrap items-center gap-2">
            <Button size="xs" variant="secondary" icon="paperclip" disabled={disabled} onClick={() => inputRef.current?.click()}>
              Thêm ảnh
            </Button>
            <span className="text-[11px] text-ink-3">Dán ảnh bằng Ctrl+V · tối đa 5 ảnh, mỗi ảnh 5 MB</span>
          </div>
          {previews}
        </>
      )}
    </div>
  )
}

export function AttachmentGrid({ attachments, onOpen, large = false }: { attachments: Attachment[]; onOpen: (att: Attachment) => void; large?: boolean }) {
  if (!attachments.length) return null
  if (large) {
    return (
      <div className="mt-2 grid gap-2.5">
        {attachments.map((att) => (
          <button
            key={att.uuid}
            type="button"
            onClick={() => onOpen(att)}
            className="block w-full cursor-pointer overflow-hidden rounded-lg border border-line bg-surface-2 transition-opacity hover:opacity-90 focus-visible:shadow-ring focus-visible:outline-none"
          >
            <img src={att.url} alt={att.name} className="mx-auto max-h-[480px] w-full object-contain"/>
          </button>
        ))}
      </div>
    )
  }
  return (
    <div className="mt-3 flex flex-wrap gap-2">
      {attachments.map((att) => (
        <button
          key={att.uuid}
          type="button"
          onClick={() => onOpen(att)}
          className="size-20 cursor-pointer overflow-hidden rounded-lg border border-line bg-surface-2 transition-opacity hover:opacity-85 focus-visible:shadow-ring focus-visible:outline-none"
        >
          <img src={att.url} alt={att.name} className="size-full object-cover"/>
        </button>
      ))}
    </div>
  )
}

function LightboxView({ attachment, onClose }: { attachment: Attachment; onClose: () => void }) {
  useEscapeLayer(onClose)
  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-label={attachment.name}
      onClick={(e) => { if (e.target === e.currentTarget) onClose() }}
      className="tw fixed inset-0 z-[100] flex items-center justify-center bg-black/90 p-4 sm:p-12"
    >
      <button
        type="button"
        autoFocus
        aria-label="Đóng"
        onClick={onClose}
        className="absolute top-3 right-3 grid size-10 cursor-pointer place-items-center rounded-full! bg-white/10 text-white transition-colors hover:bg-white/20 focus-visible:shadow-ring focus-visible:outline-none"
      >
        <AppIcon name="close"/>
      </button>
      <img src={attachment.url} alt={attachment.name} className="max-h-full max-w-full object-contain select-none"/>
    </div>
  )
}

export function ImageLightbox({ attachment, onClose }: { attachment: Attachment | null; onClose: () => void }) {
  if (!attachment) return null
  return <LightboxView attachment={attachment} onClose={onClose}/>
}

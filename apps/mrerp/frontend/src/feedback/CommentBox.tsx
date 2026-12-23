import { forwardRef, useEffect, useImperativeHandle, useLayoutEffect, useRef, useState } from 'react'
import { Button } from '../ui/kit'
import { surface } from '../ui/kit'
import { cx } from '../ui/tw'
import { ImagePicker, useImageAttachments } from './Attachments'

export type CommentBoxProps = {
  triggerId: string
  onSubmit: (body: string, files: File[]) => Promise<boolean>
  placeholder: string
  autoFocus?: boolean
  onDismiss?: () => void
}

export const CommentBox = forwardRef<HTMLTextAreaElement, CommentBoxProps>(function CommentBox(
  { triggerId, onSubmit, placeholder, autoFocus = false, onDismiss },
  ref,
) {
  const [text, setText] = useState('')
  const [focused, setFocused] = useState(autoFocus)
  const [busy, setBusy] = useState(false)
  const inputRef = useRef<HTMLTextAreaElement>(null)
  const boxRef = useRef<HTMLFormElement>(null)
  const images = useImageAttachments()
  const emptyRef = useRef(true)
  const focusedRef = useRef(autoFocus)
  const onDismissRef = useRef(onDismiss)
  const pointerActiveRef = useRef(false)
  const updateFocused = (next: boolean) => {
    focusedRef.current = next
    setFocused(next)
  }

  useImperativeHandle(ref, () => inputRef.current!, [])

  const expanded = focused || text.trim().length > 0 || images.items.length > 0

  useEffect(() => {
    emptyRef.current = !text.trim() && images.items.length === 0
  }, [text, images.items.length])

  useEffect(() => {
    onDismissRef.current = onDismiss
  }, [onDismiss])

  useLayoutEffect(() => {
    const el = inputRef.current
    if (!el) return
    el.style.height = 'auto'
    el.style.height = `${el.scrollHeight}px`
  }, [text, expanded])

  useEffect(() => {
    let timer = 0
    let pointerResetTimer = 0
    const onPointerDown = () => {
      clearTimeout(pointerResetTimer)
      pointerActiveRef.current = true
    }
    const resetPointer = () => {
      clearTimeout(pointerResetTimer)
      pointerResetTimer = window.setTimeout(() => { pointerActiveRef.current = false }, 0)
    }
    const onPointerUp = (e: PointerEvent) => {
      resetPointer()
      const path = e.composedPath()
      if (path.some((n) => n === boxRef.current || (n instanceof Element && n.getAttribute('data-comment-trigger') === triggerId))) return
      clearTimeout(timer)
      timer = window.setTimeout(() => {
        if (boxRef.current?.contains(document.activeElement)) (document.activeElement as HTMLElement).blur()
        updateFocused(false)
        if (emptyRef.current) onDismissRef.current?.()
      }, 0)
    }
    document.addEventListener('pointerdown', onPointerDown, true)
    document.addEventListener('pointerup', onPointerUp)
    document.addEventListener('pointercancel', resetPointer)
    return () => {
      clearTimeout(timer)
      clearTimeout(pointerResetTimer)
      document.removeEventListener('pointerdown', onPointerDown, true)
      document.removeEventListener('pointerup', onPointerUp)
      document.removeEventListener('pointercancel', resetPointer)
    }
  }, [triggerId])

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault()
    const body = text.trim()
    if ((!body && images.items.length === 0) || busy) return
    setBusy(true)
    try {
      const ok = await onSubmit(body, images.files)
      if (ok) {
        setText('')
        images.clear()
        if (focusedRef.current) inputRef.current?.focus()
      }
    } finally {
      setBusy(false)
    }
  }

  return (
    <form
      ref={boxRef}
      onSubmit={handleSubmit}
      onFocus={() => updateFocused(true)}
      onBlur={(e) => {
        if (pointerActiveRef.current) return
        if (e.relatedTarget && !boxRef.current?.contains(e.relatedTarget as Node)) {
          updateFocused(false)
          if (emptyRef.current) onDismissRef.current?.()
        }
      }}
      className={cx(surface, 'overflow-hidden transition-[border-color,box-shadow] focus-within:border-primary focus-within:shadow-ring')}
    >
      <textarea
        ref={inputRef}
        rows={1}
        autoFocus={autoFocus}
        className={cx('block w-full min-h-[44px] max-h-[40dvh] resize-none rounded-none! border-0! bg-transparent! px-3 text-sm text-ink outline-none! placeholder:text-ink-3 read-only:text-ink-3 sm:px-4', expanded ? 'pt-2.5 pb-1' : 'py-2.5')}
        maxLength={5000}
        value={text}
        onChange={(e) => setText(e.target.value)}
        onPaste={(e) => {
          if (busy) {
            if (e.clipboardData?.files?.length) e.preventDefault()
            return
          }
          images.onPaste(e)
        }}
        onKeyDown={(e) => {
          if (e.key !== 'Enter' || e.shiftKey || e.nativeEvent.isComposing) return
          if (window.matchMedia('(pointer: coarse)').matches) return
          e.preventDefault()
          e.currentTarget.form?.requestSubmit()
        }}
        placeholder={placeholder}
        readOnly={busy}
      />
      {expanded && (
        <div className="px-1.5 pb-1.5 sm:px-2">
          <ImagePicker
            items={images.items}
            onAdd={images.addFiles}
            onRemove={images.remove}
            disabled={busy}
            action={<Button type="submit" variant="ghost" size="sm" square icon="send" aria-label="Bình luận" title="Gửi bình luận" className="text-primary! disabled:text-ink-3!" busy={busy} disabled={(!text.trim() && images.items.length === 0) || busy}/>}
          />
        </div>
      )}
    </form>
  )
})

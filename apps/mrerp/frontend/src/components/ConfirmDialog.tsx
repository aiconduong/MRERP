import { useEffect, useRef, type ReactNode } from 'react'
import { createPortal } from 'react-dom'
import { AppIcon } from './AppIcon'
import { buttonClass } from '../ui/kit'

// User 03/12/2026: "làm lại ô thông báo pop up của việc xác nhận xóa" — an in-app dialog instead of the browser's
// "mrecom.vn cho biết" box. Esc or a click outside cancels; focus starts on "Hủy" so Enter never deletes by accident.
export function ConfirmDialog({ title, message, confirmLabel, busy = false, onConfirm, onCancel, icon = 'trash', busyLabel = 'Đang xóa…', tone = 'danger', portal = true }: {
  title: string
  message: ReactNode
  confirmLabel: string
  busy?: boolean
  onConfirm: () => void
  onCancel: () => void
  icon?: 'trash' | 'shield' | 'calendar'
  busyLabel?: string
  tone?: 'danger' | 'primary'
  portal?: boolean
}) {
  const cancel = useRef<HTMLButtonElement>(null)
  useEffect(() => {
    cancel.current?.focus()
    const onKey = (event: KeyboardEvent) => {
      if (event.key !== 'Escape') return
      event.preventDefault()
      event.stopPropagation()
      if (!busy) onCancel()
    }
    window.addEventListener('keydown', onKey, true)
    return () => window.removeEventListener('keydown', onKey, true)
  }, [busy, onCancel])
  const body = <div className="tw fixed inset-0 z-[1000] grid place-items-center bg-ink/40 p-4 backdrop-blur-[2px] max-sm:items-end" onMouseDown={(event) => { if (event.target === event.currentTarget && !busy) onCancel() }}>
    <div className="w-full max-w-[400px] animate-pop-in rounded-2xl border border-line bg-surface p-6 text-ink shadow-pop" role="alertdialog" aria-modal="true" aria-labelledby="cfm-title" aria-describedby="cfm-text">
      <span className={`mb-4 grid size-10 place-items-center rounded-full ring-8 ${tone === 'primary' ? 'bg-primary-transparent text-primary ring-primary-transparent/50' : 'bg-danger-transparent text-danger ring-danger-transparent/50'}`} aria-hidden="true"><AppIcon name={icon} size={18}/></span>
      <h2 id="cfm-title" className="mb-1.5 text-base font-semibold text-ink">{title}</h2>
      <p id="cfm-text" className="text-sm leading-relaxed text-ink-2">{message}</p>
      <div className="mt-6 flex justify-end gap-2 max-sm:grid max-sm:grid-cols-2">
        <button ref={cancel} type="button" className={buttonClass('secondary')} disabled={busy} onClick={onCancel}>Hủy</button>
        <button type="button" className={buttonClass(tone)} disabled={busy} aria-busy={busy || undefined} onClick={onConfirm}>{busy ? busyLabel : confirmLabel}</button>
      </div>
    </div>
  </div>
  return portal ? createPortal(body, document.body) : body
}

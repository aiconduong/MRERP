import { useEffect, useRef } from 'react'
import { AppIcon } from './AppIcon'
import './ConfirmDialog.css'

// User 03/12/2026: "làm lại ô thông báo pop up của việc xác nhận xóa" — an in-app dialog instead of the browser's
// "mrecom.vn cho biết" box. Esc or a click outside cancels; focus starts on "Hủy" so Enter never deletes by accident.
export function ConfirmDialog({ title, message, confirmLabel, busy = false, onConfirm, onCancel }: {
  title: string
  message: string
  confirmLabel: string
  busy?: boolean
  onConfirm: () => void
  onCancel: () => void
}) {
  const cancel = useRef<HTMLButtonElement>(null)
  useEffect(() => {
    cancel.current?.focus()
    const onKey = (event: KeyboardEvent) => { if (event.key === 'Escape') onCancel() }
    document.addEventListener('keydown', onKey)
    return () => document.removeEventListener('keydown', onKey)
  }, [onCancel])
  return <div className="cfm" onMouseDown={(event) => { if (event.target === event.currentTarget && !busy) onCancel() }}>
    <div className="cfm__box" role="alertdialog" aria-modal="true" aria-labelledby="cfm-title" aria-describedby="cfm-text">
      <span className="cfm__icon" aria-hidden="true"><AppIcon name="trash"/></span>
      <h2 id="cfm-title">{title}</h2>
      <p id="cfm-text">{message}</p>
      <div className="cfm__acts">
        <button ref={cancel} type="button" className="cfm__cancel" disabled={busy} onClick={onCancel}>Hủy</button>
        <button type="button" className="cfm__danger" disabled={busy} onClick={onConfirm}>{busy ? 'Đang xóa…' : confirmLabel}</button>
      </div>
    </div>
  </div>
}

import { useEffect, useRef } from 'react'
import type { ReactNode } from 'react'

export function RewardDialog({ title, busy = false, onClose, children }: { title: string; busy?: boolean; onClose: () => void; children: ReactNode }) {
  const ref = useRef<HTMLDialogElement>(null)
  useEffect(() => {
    const opener = document.activeElement as HTMLElement | null
    const dialog = ref.current!
    dialog.showModal()
    // showModal focuses the first button (Đóng); a field marked data-dialog-focus wins.
    dialog.querySelector<HTMLElement>('[data-dialog-focus]')?.focus()
    const overflow = document.body.style.overflow
    document.body.style.overflow = 'hidden'
    return () => { dialog.close(); document.body.style.overflow = overflow; opener?.focus() }
  }, [])
  return <dialog ref={ref} className="reward-dialog" aria-labelledby="reward-dialog-title" onCancel={event => { event.preventDefault(); if (!busy) onClose() }}>
    <header><h3 id="reward-dialog-title">{title}</h3><button type="button" className="secondary-button" disabled={busy} onClick={onClose}>Đóng</button></header>
    <div className="reward-dialog-body">{children}</div>
  </dialog>
}

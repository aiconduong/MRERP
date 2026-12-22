import { useEffect, useRef } from 'react'
import type { ReactNode } from 'react'
import { Button } from '../ui/kit'

// Native modal <dialog> (focus trap, Escape, top layer) dressed in the kit: ink backdrop, rounded surface, pop-in.
// The e2e suites find it as dialog.reward-dialog and close it with its "Đóng" button.
export function RewardDialog({ title, busy = false, size = 'md', onClose, children }: { title: string; busy?: boolean; size?: 'sm' | 'md'; onClose: () => void; children: ReactNode }) {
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
  return <dialog ref={ref} aria-labelledby="reward-dialog-title" onCancel={event => { event.preventDefault(); if (!busy) onClose() }}
    className={`reward-dialog tw m-auto max-h-[calc(100dvh-48px)] ${size === 'sm' ? 'w-[min(460px,calc(100vw-32px))]' : 'w-[min(820px,calc(100vw-32px))]'} animate-pop-in overflow-auto overscroll-contain rounded-2xl border border-line bg-surface p-0 text-ink shadow-pop backdrop:bg-ink/40 backdrop:backdrop-blur-[2px]`}>
    <header className="sticky top-0 z-[2] flex items-center justify-between gap-4 border-b border-line bg-surface/95 px-6 py-4 backdrop-blur max-sm:px-4">
      <h3 id="reward-dialog-title" className="text-[17px] font-semibold text-ink">{title}</h3>
      <Button size="sm" icon="close" disabled={busy} onClick={onClose}>Đóng</Button>
    </header>
    <div className="grid gap-4 px-6 pt-4 pb-6 max-sm:px-4 max-sm:pb-4 [&>section>h3:first-child]:hidden">{children}</div>
  </dialog>
}

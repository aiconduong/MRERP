import {useEffect,useRef,type ReactNode} from 'react'
import {AppIcon} from '../components/AppIcon'
import {cx} from '../ui/tw'
import {kitRoot} from './ops-ui'

/**
 * Modal used across CRM (orders, connections, reports). The frame is the kit's: a right side sheet, or a centred
 * window when `wide`, or a small centred box when `small` (a one-field edit). Its body stays a legacy block (.crm-legacy) unless the caller passes `kit` (`'auto'` also gives plain elements the kit defaults of ops-base.css), so screens that are
 * not rewritten yet keep their own CSS inside. The class `order-overlay` stays for the legacy rules that target
 * content inside it (e.g. the import heading it hides).
 */
export function OrderOverlay({title,onClose,children,wide=false,small=false,kit=false}:{title:string;onClose:()=>void;children:ReactNode;wide?:boolean;small?:boolean;kit?:boolean|'auto'}){
  const ref=useRef<HTMLDialogElement>(null)
  useEffect(()=>{const opener=document.activeElement as HTMLElement;ref.current?.showModal();return()=>{ref.current?.close();opener?.focus()}},[])
  return <dialog ref={ref} aria-label={title} {...kitRoot} onCancel={e=>{e.preventDefault();onClose()}}
    className={cx('tw order-overlay fixed m-0 flex-col overflow-hidden border border-line bg-surface p-0 text-ink shadow-pop open:flex backdrop:bg-ink/40! backdrop:backdrop-blur-[1px]',
      small?'inset-0 m-auto h-fit max-h-[92dvh] w-[400px] max-w-[calc(100%-24px)] animate-pop-in rounded-2xl'
      :wide?'order-overlay-wide inset-0 m-auto h-auto max-h-[92dvh] w-[1000px] max-w-[calc(100%-24px)] animate-pop-in rounded-2xl'
        :'inset-y-0 right-0 left-auto h-dvh max-h-dvh w-[560px] max-w-full animate-slide-in rounded-l-2xl max-sm:rounded-none')}>
    <header className="flex shrink-0 items-center justify-between gap-4 border-b border-line px-6 py-4 max-sm:px-4">
      <h2 className="min-w-0 text-[17px] leading-snug font-semibold text-ink [overflow-wrap:anywhere]">{title}</h2>
      <button type="button" onClick={onClose} aria-label="Đóng" className="grid size-8 shrink-0 cursor-pointer place-items-center rounded-ctl text-ink-3 transition-colors hover:bg-surface-2 hover:text-ink focus-visible:shadow-ring focus-visible:outline-none"><AppIcon name="close" size={16}/></button>
    </header>
    <div className={cx('min-h-0 flex-1 overflow-auto',!kit&&'crm-legacy',kit==='auto'&&'kit-auto')}>{children}</div>
  </dialog>
}

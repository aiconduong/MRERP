import {useEffect,useRef,type ReactNode} from 'react'
export function OrderOverlay({title,onClose,children,wide=false}:{title:string;onClose:()=>void;children:ReactNode;wide?:boolean}){
  const ref=useRef<HTMLDialogElement>(null)
  useEffect(()=>{const opener=document.activeElement as HTMLElement;ref.current?.showModal();return()=>{ref.current?.close();opener?.focus()}},[])
  return <dialog ref={ref} aria-label={title} className={`order-overlay ${wide?'order-overlay-wide':''}`} onCancel={e=>{e.preventDefault();onClose()}}><header><h2>{title}</h2><button onClick={onClose} aria-label="Đóng">✕</button></header>{children}</dialog>
}

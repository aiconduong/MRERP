import { useEffect, useRef, useState } from 'react'
import { AppIcon } from './AppIcon'

type Product = { key: string; label: string; note: string; href: string; icon: 'building' | 'chart' | 'kanban' | 'shield'; current?: boolean }

/** User 02/12/2026 (phương án A): the products of MR ECOM sit in one switcher at the top of the menu, not a row of links. */
export function ProductSwitcher({ assets, onHome }: { assets: boolean; onHome: () => void }) {
  const [open, setOpen] = useState(false)
  const root = useRef<HTMLDivElement>(null)
  const trigger = useRef<HTMLButtonElement>(null)
  const products: Product[] = [
    { key: 'erp', label: 'ERP', note: 'Nhân sự, việc, yêu cầu', href: '/', icon: 'building', current: true },
    { key: 'crm', label: 'CRM', note: 'Đơn hàng, quảng cáo', href: '/crm', icon: 'chart' },
    { key: 'kanban', label: 'Kanban', note: 'Bảng việc theo cột', href: 'https://trello.mrecomapp.click/mrekanban/', icon: 'kanban' },
    ...(assets ? [{ key: 'assets', label: 'Tài sản', note: 'Tài khoản và tài nguyên', href: 'https://www.mrecomapp.click/', icon: 'shield' as const }] : []),
  ]
  useEffect(() => {
    if (!open) return
    const away = (event: PointerEvent) => { if (!root.current?.contains(event.target as Node)) setOpen(false) }
    const key = (event: KeyboardEvent) => { if (event.key === 'Escape') { setOpen(false); trigger.current?.focus() } }
    document.addEventListener('pointerdown', away)
    document.addEventListener('keydown', key)
    return () => { document.removeEventListener('pointerdown', away); document.removeEventListener('keydown', key) }
  }, [open])
  return <div ref={root} className={`ps ${open ? 'ps--open' : ''}`}>
    <button ref={trigger} type="button" className="product-brand ps-trigger" aria-expanded={open} aria-controls="erp-products" aria-label="MR ECOM · ERP. Chuyển sản phẩm" onClick={() => setOpen(v => !v)}>
      <img src="/brand/mr-ecom-logo.png" alt="" />
      <span className="ps-name"><strong>MR ECOM</strong><small>ERP</small></span>
      <AppIcon name="selector" size={16}/>
    </button>
    {open && <nav id="erp-products" className="ps-menu" aria-label="Hệ sinh thái MR ECOM">
      {products.map(p => p.current
        ? <a key={p.key} href={p.href} className="ps-item ps-item--current" aria-current="page" onClick={e => { e.preventDefault(); setOpen(false); onHome() }}><AppIcon name={p.icon}/><span><b>{p.label}</b><small>{p.note}</small></span><AppIcon name="check" size={16}/></a>
        : <a key={p.key} href={p.href} className="ps-item" target="_blank" rel="noopener noreferrer" aria-label={`${p.label} (mở tab mới)`} onClick={() => setOpen(false)}><AppIcon name={p.icon}/><span><b>{p.label}</b><small>{p.note}</small></span><AppIcon name="external" size={14}/></a>)}
    </nav>}
  </div>
}

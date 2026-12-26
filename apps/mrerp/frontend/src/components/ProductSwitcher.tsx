import { useEffect, useRef, useState } from 'react'
import { AppIcon } from './AppIcon'
import { menuItem, popover } from '../settings/ui'
import { cx } from '../ui/tw'
import { toast } from '../ui/kit'
import { CRM_LOCKED, crmPause } from '../crm/pause'

type Product = { key: string; label: string; note: string; href: string; icon: 'building' | 'chart' | 'kanban' | 'shield'; current?: boolean; locked?: boolean; here?: boolean }
/** ADR 20261226: with single sign-on the server gives the addresses and the products open in this tab. */
type Links = { kanban?: string; assets?: string }

/** User 02/12/2026 (phương án A): the products of MR ECOM sit in one switcher at the top of the menu, not a row of links. */
/** User 26/12/2026 ("chuyển đổi qua lại cần là thanh ngang", bản cuối 16/12): the products also sit in one row under the
 *  logo. ERP and CRM change in this tab; Trello and Tài sản live at their own addresses and open beside. */
export function ProductBar({ current, assets, kanban, links, onHome }: { current: 'erp' | 'crm'; assets: boolean; kanban: boolean; links?: Links; onHome?: () => void }) {
  const [crmLocked, setCrmLocked] = useState(false)
  useEffect(() => {
    if (current === 'crm') return
    let live = true
    crmPause().then(state => { if (live) setCrmLocked(state.blocked) }).catch(() => { /* older backend: CRM is open */ })
    return () => { live = false }
  }, [current])
  const items = [
    { key: 'erp', label: 'ERP', href: '/' }, { key: 'crm', label: 'CRM', href: '/crm' },
    ...(kanban ? [{ key: 'kanban', label: 'Trello', href: links?.kanban ?? 'https://trello.mrecomapp.click/mrekanban/', out: !links?.kanban }] : []),
    ...(assets ? [{ key: 'assets', label: 'Tài sản', href: links?.assets ?? 'https://www.mrecomapp.click/', out: !links?.assets }] : []),
  ] as { key: string; label: string; href: string; out?: boolean }[]
  return <nav className="dx-products" aria-label="Sản phẩm MR ECOM">
    {items.map(p => p.key === current
      ? <a key={p.key} href={p.href} aria-current="page" onClick={e => { if (onHome) { e.preventDefault(); onHome() } }}>{p.label}</a>
      : p.key === 'crm' && crmLocked
        ? <button key={p.key} type="button" aria-disabled="true" aria-label="CRM · tạm khóa" onClick={() => toast(CRM_LOCKED, 'danger')}>{p.label}<AppIcon name="lock" size={12}/></button>
        : <a key={p.key} href={p.href} {...(p.out ? { target: '_blank', rel: 'noopener noreferrer', 'aria-label': `${p.label} (mở tab mới)` } : {})}>{p.label}</a>)}
  </nav>
}

export function ProductSwitcher({ assets, kanban, links, onHome }: { assets: boolean; kanban: boolean; links?: Links; onHome: () => void }) {
  const [open, setOpen] = useState(false)
  const [crmLocked, setCrmLocked] = useState(false)
  const root = useRef<HTMLDivElement>(null)
  const trigger = useRef<HTMLButtonElement>(null)
  const products: Product[] = [
    { key: 'erp', label: 'ERP', note: 'Nhân sự, việc, yêu cầu', href: '/', icon: 'building', current: true },
    { key: 'crm', label: 'CRM', note: crmLocked ? 'Tạm khóa' : 'Đơn hàng, quảng cáo', href: '/crm', icon: 'chart', locked: crmLocked },
    // User 18/12/2026: Trello is for Leader and Test; the server decides through the session's product entitlements.
    ...(kanban ? [{ key: 'kanban', label: 'Trello', note: 'Bảng việc theo cột', href: links?.kanban ?? 'https://trello.mrecomapp.click/mrekanban/', here: !!links?.kanban, icon: 'kanban' as const }] : []),
    ...(assets ? [{ key: 'assets', label: 'Tài sản', note: 'Tài khoản và tài nguyên', href: links?.assets ?? 'https://www.mrecomapp.click/', here: !!links?.assets, icon: 'shield' as const }] : []),
  ]
  // ADR-0166: asked again each time the menu opens, so a pause or a reopening shows at once. Opening /crm directly is refused by the server.
  useEffect(() => {
    let live = true
    crmPause().then(state => { if (live) setCrmLocked(state.blocked) }).catch(() => { /* older backend: CRM is open */ })
    return () => { live = false }
  }, [open])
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
    {/* trigger keeps the classes theme/dreams-shell.css styles; the menu is the kit's popover */}
    {open && <nav id="erp-products" className={cx(popover, 'top-[calc(100%+6px)] left-0 w-[248px] p-1.5')} aria-label="Hệ sinh thái MR ECOM">
      <p className="px-2.5 pt-1 pb-1.5 text-[11px] font-semibold tracking-[0.06em] text-ink-3 uppercase" aria-hidden="true">Sản phẩm MR ECOM</p>
      {products.map(p => {
        const body = <><span className={cx('grid size-8 shrink-0 place-items-center rounded-lg ring-1 ring-inset', p.current ? 'bg-primary-transparent text-primary ring-primary/20' : 'bg-surface-2 text-ink-2 ring-line')}><AppIcon name={p.icon} size={16}/></span><span className="grid min-w-0 flex-1 leading-tight"><b className={cx('text-sm font-semibold', p.current ? 'text-primary' : 'text-ink')}>{p.label}</b><small className="truncate text-xs font-normal text-ink-3">{p.note}</small></span></>
        if (p.locked) return <button key={p.key} type="button" className={cx(menuItem, 'w-full cursor-not-allowed text-left')} aria-disabled="true" aria-label={`${p.label} · tạm khóa`} onClick={() => toast(CRM_LOCKED, 'danger')}><span className="contents *:opacity-45">{body}</span><span className="text-ink-3"><AppIcon name="lock" size={14}/></span></button>
        return p.current
          ? <a key={p.key} href={p.href} className={cx(menuItem, 'bg-primary-transparent/60')} aria-current="page" onClick={e => { e.preventDefault(); setOpen(false); onHome() }}>{body}<span className="text-primary"><AppIcon name="check" size={16}/></span></a>
          : <a key={p.key} href={p.href} className={cx(menuItem, 'group')} {...(p.here ? {} : { target: '_blank', rel: 'noopener noreferrer', 'aria-label': `${p.label} (mở tab mới)` })} onClick={() => setOpen(false)}>{body}{!p.here && <span className="text-ink-3 opacity-60 transition-opacity group-hover:opacity-100"><AppIcon name="external" size={14}/></span>}</a>
      })}
    </nav>}
  </div>
}

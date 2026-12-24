import { useEffect, useRef, useState } from 'react'
import { AppIcon } from './AppIcon'
import { menuItem, popover } from '../settings/ui'
import { cx } from '../ui/tw'
import { useAvatarPhoto } from '../ui/avatarPhotos'

// First and last word, as the rest of the app shows people ("Hà Linh" -> "HL").
const initials = (name?: string) => { const words = (name || 'MR').trim().split(/\s+/); return ((words[0]?.[0] ?? '') + (words.length > 1 ? words[words.length - 1][0] : words[0]?.[1] ?? '')).toUpperCase() }

/** User 03/12/2026: the avatar opens "Hồ sơ của tôi", "Cài đặt cá nhân" and "Đăng xuất" (the gear keeps only the theme). */
export function UserMenu({ uuid, name, code, onOpenWall, onOpenProfile, onOpenSettings, onLogout }: { uuid?: string; name?: string; code?: string; /** ADR-0195: my own wall */ onOpenWall?: () => void; onOpenProfile: () => void; onOpenSettings: () => void; onLogout: () => void }) {
  const wrapperRef = useRef<HTMLDivElement>(null)
  const [open, setOpen] = useState(false)
  const photo = useAvatarPhoto(uuid)
  const face = photo ? <img src={photo} alt="" className="size-full rounded-full object-cover"/> : initials(name)
  useEffect(() => {
    function dismiss(event: MouseEvent) { if (!wrapperRef.current?.contains(event.target as Node)) setOpen(false) }
    function escape(event: KeyboardEvent) { if (event.key === 'Escape') setOpen(false) }
    document.addEventListener('mousedown', dismiss)
    document.addEventListener('keydown', escape)
    return () => { document.removeEventListener('mousedown', dismiss); document.removeEventListener('keydown', escape) }
  }, [])

  return <div className="settings-menu user-menu" ref={wrapperRef}>
    <button className="product-user" aria-label={`Tài khoản của ${name ?? ''}`.trim()} aria-expanded={open} aria-controls="user-popover" onClick={() => setOpen(v => !v)}>
      <span className="avatar">{face}</span>
      <span><strong>{name}</strong><small>{code}</small></span>
      <AppIcon name="selector" size={16}/>
    </button>
    {/* the shell (theme/dreams-shell.css) styles the trigger; the menu is the kit's popover, opening upward from the foot of the menu */}
    {open && <section id="user-popover" className={cx(popover, 'bottom-[calc(100%+6px)] left-0 grid w-[236px] gap-0.5 p-1.5')} role="menu" aria-label="Menu tài khoản">
      <div className="flex items-center gap-2.5 px-2.5 pt-1.5 pb-2.5" aria-hidden="true">
        <span className="grid size-8 shrink-0 place-items-center rounded-full bg-primary text-xs font-semibold text-white">{face}</span>
        <span className="grid min-w-0 leading-tight"><b className="truncate text-sm font-semibold text-ink">{name}</b><small className="truncate text-xs text-ink-3">{code}</small></span>
      </div>
      <hr className="mx-1 mb-1 border-0 border-t border-line"/>
      {onOpenWall && <button role="menuitem" className={menuItem} onClick={() => { setOpen(false); onOpenWall() }}><span className="text-ink-3"><AppIcon name="feed" size={16}/></span><span><strong className="font-medium">Trang cá nhân</strong></span></button>}
      <button role="menuitem" className={menuItem} onClick={() => { setOpen(false); onOpenProfile() }}><span className="text-ink-3"><AppIcon name="profile" size={16}/></span><span><strong className="font-medium">Hồ sơ của tôi</strong></span></button>
      <button role="menuitem" className={menuItem} onClick={() => { setOpen(false); onOpenSettings() }}><span className="text-ink-3"><AppIcon name="settings" size={16}/></span><span><strong className="font-medium">Cài đặt cá nhân</strong></span></button>
      <hr className="mx-1 my-1 border-0 border-t border-line"/>
      <button role="menuitem" className={cx(menuItem, 'text-danger! hover:bg-danger-transparent!')} onClick={() => { setOpen(false); onLogout() }}><AppIcon name="logout" size={16}/><span><strong className="font-medium">Đăng xuất</strong></span></button>
    </section>}
  </div>
}

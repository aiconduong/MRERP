import { useEffect, useRef, useState } from 'react'
import { AppIcon } from './AppIcon'

// First and last word, as the rest of the app shows people ("Hà Linh" -> "HL").
const initials = (name?: string) => { const words = (name || 'MR').trim().split(/\s+/); return ((words[0]?.[0] ?? '') + (words.length > 1 ? words[words.length - 1][0] : words[0]?.[1] ?? '')).toUpperCase() }

/** User 03/12/2026: the avatar opens "Hồ sơ của tôi", "Cài đặt cá nhân" and "Đăng xuất" (the gear keeps only the theme). */
export function UserMenu({ name, code, onOpenProfile, onOpenSettings, onLogout }: { name?: string; code?: string; onOpenProfile: () => void; onOpenSettings: () => void; onLogout: () => void }) {
  const wrapperRef = useRef<HTMLDivElement>(null)
  const [open, setOpen] = useState(false)
  useEffect(() => {
    function dismiss(event: MouseEvent) { if (!wrapperRef.current?.contains(event.target as Node)) setOpen(false) }
    function escape(event: KeyboardEvent) { if (event.key === 'Escape') setOpen(false) }
    document.addEventListener('mousedown', dismiss)
    document.addEventListener('keydown', escape)
    return () => { document.removeEventListener('mousedown', dismiss); document.removeEventListener('keydown', escape) }
  }, [])

  return <div className="settings-menu user-menu" ref={wrapperRef}>
    <button className="product-user" aria-label={`Tài khoản của ${name ?? ''}`.trim()} aria-expanded={open} aria-controls="user-popover" onClick={() => setOpen(v => !v)}>
      <span className="avatar">{initials(name)}</span>
      <span><strong>{name}</strong><small>{code}</small></span>
      <AppIcon name="selector" size={16}/>
    </button>
    {open && <section id="user-popover" className="chrome-popover settings-popover" role="menu" aria-label="Menu tài khoản">
      <button role="menuitem" className="settings-open" onClick={() => { setOpen(false); onOpenProfile() }}><AppIcon name="profile" /><span><strong>Hồ sơ của tôi</strong></span></button>
      <button role="menuitem" className="settings-open" onClick={() => { setOpen(false); onOpenSettings() }}><AppIcon name="settings" /><span><strong>Cài đặt cá nhân</strong></span></button>
      <button role="menuitem" className="settings-logout" onClick={() => { setOpen(false); onLogout() }}><AppIcon name="logout" /><span><strong>Đăng xuất</strong></span></button>
    </section>}
  </div>
}

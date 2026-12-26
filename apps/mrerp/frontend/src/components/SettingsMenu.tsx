import { useEffect, useRef, useState, type KeyboardEvent as ReactKeyboardEvent, type ReactNode } from 'react'
import { giftSoundOn, setGiftSound } from '../rewards/giftSound'
import { AppIcon } from './AppIcon'
import type { Effect } from './effect'
import { popover, SwitchTrack, switchInput } from '../settings/ui'
import { cx } from '../ui/tw'
import { setSoundOn, useSoundOn } from '../sound/sound'
import { MODE_CHOICES, PALETTE_CHOICES, UI_CHOICES, setMode, setPalette, setUi, useAppearance } from '../theme/appearance'

export type { Theme } from '../theme/appearance'

/** User 03/12/2026: the gear keeps only the look; "Hồ sơ của tôi" and "Đăng xuất" moved to the avatar (UserMenu).
 * User 04/12/2026: a switch turns the winter decoration on or off.
 * User 16/12/2026 (bộ giao diện bàn giao, ảnh mẫu): Giao diện Basic / Invenza / Nexora, Sáng / Tối / Theo hệ thống,
 * Màu gốc / Vàng đen / Xanh biển, and a second season, spring. One season at a time. */
const toggleRow = 'theme-toggle relative grid! grid-cols-[auto_1fr_auto]! items-center gap-3! rounded-lg! border-0! px-2.5! py-2! text-ink! transition-colors duration-150 hover:bg-surface-2 has-[:focus-visible]:bg-surface-2'
const toggleIcon = 'grid size-8 place-items-center rounded-lg bg-surface-2 text-ink-2 ring-1 ring-line ring-inset'
const label = 'px-1 text-[11px] font-semibold tracking-[0.06em] text-ink-3 uppercase'

/** Arrow keys move between the buttons of one group. */
function arrows(event: ReactKeyboardEvent<HTMLDivElement>) {
  if (!['ArrowLeft', 'ArrowRight', 'ArrowUp', 'ArrowDown'].includes(event.key)) return
  const buttons = [...event.currentTarget.querySelectorAll<HTMLButtonElement>('button')]
  const at = buttons.indexOf(document.activeElement as HTMLButtonElement)
  if (at < 0) return
  event.preventDefault()
  const step = event.key === 'ArrowLeft' || event.key === 'ArrowUp' ? -1 : 1
  buttons[(at + step + buttons.length) % buttons.length].focus()
}
function Group({ name, children, className }: { name: string; children: ReactNode; className?: string }) {
  return <div className="grid min-w-0 gap-1.5"><span className={label}>{name}</span><div role="group" aria-label={name} className={className} onKeyDown={arrows}>{children}</div></div>
}

export function SettingsMenu({ effect, onEffectChange }: { theme?: unknown; onThemeChange?: unknown; effect?: Effect; onEffectChange?: (effect: Effect) => void }) {
  const wrapperRef = useRef<HTMLDivElement>(null)
  const [open, setOpen] = useState(false)
  const look = useAppearance(), notify = useSoundOn()
  const [sound, setSound] = useState(giftSoundOn)
  useEffect(() => {
    function dismiss(event: MouseEvent) { if (!wrapperRef.current?.contains(event.target as Node)) setOpen(false) }
    function escape(event: KeyboardEvent) { if (event.key === 'Escape') setOpen(false) }
    document.addEventListener('mousedown', dismiss)
    document.addEventListener('keydown', escape)
    return () => { document.removeEventListener('mousedown', dismiss); document.removeEventListener('keydown', escape) }
  }, [])
  const own = UI_CHOICES.find(c => c.value === look.ui)!.swatch[0]
  const choice = 'cursor-pointer border border-line bg-surface text-ink transition-[background-color,border-color,box-shadow,scale] duration-150 hover:border-line-2 hover:bg-surface-2 active:scale-[.97] aria-pressed:border-primary aria-pressed:shadow-[0_0_0_1px_var(--color-primary)] focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-primary motion-reduce:transition-none motion-reduce:active:scale-100'
  const season = (value: Exclude<Effect, 'off'>, icon: 'snow' | 'blossom', name: string) => <label className={toggleRow}>
    <span className={toggleIcon}><AppIcon name={icon} size={16}/></span>
    <span className="grid! min-w-0 gap-0!"><strong className="text-sm! font-medium! text-ink">{name}</strong><small className="text-xs! text-ink-3!">{effect === value ? 'Đang bật' : 'Đang tắt'}</small></span>
    <input className={switchInput} type="checkbox" checked={effect === value} onChange={(event) => onEffectChange?.(event.target.checked ? value : 'off')}/><SwitchTrack/>
  </label>

  return <div className="settings-menu" ref={wrapperRef}>
    <button className="chrome-icon-button" aria-label="Cài đặt" aria-expanded={open} aria-controls="settings-popover" onClick={() => setOpen((value) => !value)}><AppIcon name="settings" size={20} />{/* Nexora / Invenza show the mode by name, as in the handover (theme/skins.css) */}<span className="dx-mode" aria-hidden="true"><AppIcon name={look.theme === 'dark' ? 'moon' : 'sun'} size={16}/>{MODE_CHOICES.find(c => c.value === look.mode)?.label}<AppIcon name="chevronDown" size={14}/></span></button>
    {/* `.theme-toggle` stays on the season rows: the e2e suites click them. Legacy rules are unlayered, hence the `!` utilities. */}
    {open && <section id="settings-popover" className={cx(popover, 'settings-popover top-[calc(100%+8px)] right-0 w-[356px]! max-sm:fixed! max-sm:inset-x-2 max-sm:top-16 max-sm:max-h-[calc(100dvh-80px)] max-sm:w-auto! max-sm:overflow-y-auto')} role="dialog" aria-label="Cài đặt hệ thống">
      <header className="flex items-baseline justify-between gap-3 border-b border-line px-4 py-3"><strong className="text-sm font-semibold text-ink">Cài đặt</strong><span className="ml-auto pl-3 text-xs text-ink-3">Lưu trên trình duyệt này</span></header>
      <div className="grid gap-4 p-3">
        <Group name="Giao diện" className="grid grid-cols-3 gap-2">
          {UI_CHOICES.map(c => <button key={c.value} type="button" aria-pressed={look.ui === c.value} onClick={() => setUi(c.value)} className={cx(choice, 'grid gap-1.5 rounded-lg p-1.5 text-left')}>
            <span aria-hidden="true" className="grid h-11 grid-cols-[14px_1fr] overflow-hidden rounded-md ring-1 ring-black/10 ring-inset" style={{ background: c.swatch[2] }}>
              <i className="block border-r border-black/5" style={{ background: c.swatch[1] }}/>
              <span className="grid content-start gap-1 p-1.5"><i className="block h-1.5 w-3/4 rounded-full" style={{ background: c.swatch[0] }}/><i className="block h-1 w-1/2 rounded-full bg-black/10"/><i className="block h-1 w-2/3 rounded-full bg-black/10"/></span>
            </span>
            <span className="px-0.5 text-[12.5px] font-medium">{c.label}</span>
          </button>)}
        </Group>
        <Group name="Sáng tối" className="grid grid-cols-3 gap-1 rounded-lg bg-surface-2 p-1 ring-1 ring-line ring-inset">
          {MODE_CHOICES.map(c => <button key={c.value} type="button" aria-pressed={look.mode === c.value} onClick={() => setMode(c.value)} className="inline-flex h-8 cursor-pointer items-center justify-center gap-1.5 rounded-md border-0 bg-transparent px-1.5 text-[12.5px] font-medium whitespace-nowrap text-ink-2 transition-[background-color,color,box-shadow,scale] duration-150 hover:text-ink active:scale-[.97] aria-pressed:bg-surface aria-pressed:text-ink aria-pressed:shadow-xs aria-pressed:ring-1 aria-pressed:ring-line focus-visible:outline-2 focus-visible:outline-offset-1 focus-visible:outline-primary motion-reduce:active:scale-100">
            <AppIcon name={c.value === 'light' ? 'sun' : c.value === 'dark' ? 'moon' : 'monitor'} size={14}/>{c.label}
          </button>)}
        </Group>
        <Group name="Màu" className="grid grid-cols-3 gap-2">
          {PALETTE_CHOICES.map(c => { const [a, b] = c.value === 'goc' ? [own, look.ui === 'nex' ? '#E4E4E7' : '#FFFFFF'] : c.swatch
            return <button key={c.value} type="button" aria-pressed={look.palette === c.value} onClick={() => setPalette(c.value)} className={cx(choice, 'inline-flex h-9 items-center gap-2 rounded-lg px-2 text-[12.5px] font-medium whitespace-nowrap')}>
              <span aria-hidden="true" className="inline-block size-4 flex-none rounded-full ring-1 ring-black/10" style={{ background: `linear-gradient(135deg, ${a} 50%, ${b} 50%)` }}/>{c.label}
            </button> })}
        </Group>
        <div className="grid gap-0.5 border-t border-line pt-2">{onEffectChange && <>{season('winter', 'snow', 'Hiệu ứng mùa đông')}{season('spring', 'blossom', 'Hiệu ứng mùa xuân')}</>}{/* User 26/12/2026: a sound for news and for a new message (sound/sound.ts). */}<label className={toggleRow}>
          <span className={toggleIcon}><AppIcon name="bell" size={16}/></span>
          <span className="grid! min-w-0 gap-0!"><strong className="text-sm! font-medium! text-ink">Âm thanh thông báo</strong><small className="text-xs! text-ink-3!">{notify ? 'Đang bật' : 'Đang tắt'}</small></span>
          <input className={switchInput} type="checkbox" checked={notify} onChange={(event) => setSoundOn(event.target.checked)}/><SwitchTrack/>
        </label>{/* User 26/12/2026: the sounds of giving stars can be switched off on this browser. */}<label className={toggleRow}>
          <span className={toggleIcon}><AppIcon name="bell" size={16}/></span>
          <span className="grid! min-w-0 gap-0!"><strong className="text-sm! font-medium! text-ink">Âm thanh quà tặng</strong><small className="text-xs! text-ink-3!">{sound ? 'Đang bật' : 'Đang tắt'}</small></span>
          <input className={switchInput} type="checkbox" checked={sound} onChange={(event) => { setGiftSound(event.target.checked); setSound(event.target.checked) }}/><SwitchTrack/>
        </label></div>
      </div>
    </section>}
  </div>
}

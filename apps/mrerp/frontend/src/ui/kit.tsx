import { Children, Fragment, forwardRef, isValidElement, useEffect, useState, type ButtonHTMLAttributes, type InputHTMLAttributes, type ReactNode, type Ref } from 'react'
import { createPortal } from 'react-dom'
import { AppIcon } from '../components/AppIcon'
import { cx } from './tw'
import { useAvatarPhoto } from './avatarPhotos'
import { Dropdown, type DropdownEntry } from './select'

/**
 * One kit for every rewritten screen (local Dreams + Tailwind branch). Depth, ink and lines come from the semantic
 * tokens in theme/tailwind.css (canvas → surface → surface-2, ink/ink-2/ink-3, line/line-2), so a screen never picks a
 * hex. Accessible names and roles stay what the e2e suites expect; only the look changes.
 */

export type IconName = Parameters<typeof AppIcon>[0]['name']

/* ── Buttons ─────────────────────────────────────────────────────────────────────────────────────────────── */
const base = 'relative inline-flex shrink-0 cursor-pointer items-center justify-center gap-1.5 rounded-ctl! border font-medium whitespace-nowrap select-none transition-[background,border-color,color,box-shadow] duration-150 disabled:cursor-not-allowed disabled:opacity-50 focus-visible:shadow-ring focus-visible:outline-none active:enabled:translate-y-px'
const variants = {
  primary: 'border-primary bg-primary text-white shadow-xs hover:enabled:border-primary-hover hover:enabled:bg-primary-hover',
  dark: 'border-ink bg-ink text-white shadow-xs hover:enabled:bg-ink/90 dark:border-ink dark:bg-ink dark:text-canvas',
  secondary: 'border-line-2 bg-surface text-ink shadow-xs hover:enabled:bg-surface-2 hover:enabled:border-line-2',
  ghost: 'border-transparent bg-transparent text-ink-2 hover:enabled:bg-surface-2 hover:enabled:text-ink',
  danger: 'border-danger bg-danger text-white shadow-xs hover:enabled:bg-danger-hover',
  'danger-soft': 'border-danger/25 bg-surface text-danger shadow-xs hover:enabled:bg-danger-transparent',
}
const sizes = { xs: 'h-7 px-2 text-xs', sm: 'h-8 px-2.5 text-[13px]', md: 'h-9 px-3.5 text-sm', lg: 'h-10 px-4 text-sm' }
export type ButtonVariant = keyof typeof variants
export const buttonClass = (variant: ButtonVariant = 'secondary', size: keyof typeof sizes = 'md', square = false) =>
  cx(base, variants[variant], square ? { xs: 'size-7', sm: 'size-8', md: 'size-9', lg: 'size-10' }[size] : sizes[size])

type ButtonProps = ButtonHTMLAttributes<HTMLButtonElement> & { variant?: ButtonVariant; size?: keyof typeof sizes; icon?: IconName; trailing?: IconName; square?: boolean; busy?: boolean }
export const Button = forwardRef<HTMLButtonElement, ButtonProps>(function Button({ variant, size = 'md', icon, trailing, square, busy, className, children, type = 'button', disabled, ...rest }, ref) {
  const iconSize = size === 'xs' ? 14 : size === 'sm' ? 15 : 16
  return <button ref={ref} type={type} disabled={disabled || busy} aria-busy={busy || undefined} className={cx(buttonClass(variant, size, square), className)} {...rest}>
    {busy ? <Spinner size={iconSize}/> : icon && <AppIcon name={icon} size={iconSize}/>}
    {children}
    {trailing && <span className="-mr-0.5 opacity-60"><AppIcon name={trailing} size={iconSize}/></span>}
  </button>
})

export function Spinner({ size = 16 }: { size?: number }) {
  return <svg width={size} height={size} viewBox="0 0 24 24" className="animate-spin" aria-hidden="true"><circle cx="12" cy="12" r="9" fill="none" stroke="currentColor" strokeOpacity=".2" strokeWidth="3"/><path d="M21 12a9 9 0 0 0-9-9" fill="none" stroke="currentColor" strokeWidth="3" strokeLinecap="round"/></svg>
}

/* ── Surfaces ────────────────────────────────────────────────────────────────────────────────────────────── */
export const surface = 'rounded-card border border-line bg-surface shadow-card'

export function Card({ title, description, actions, children, className, bodyClassName, flush, as: Tag = 'section', ...aria }: { title?: ReactNode; description?: ReactNode; actions?: ReactNode; children?: ReactNode; className?: string; bodyClassName?: string; flush?: boolean; as?: 'section' | 'div' | 'article'; 'aria-label'?: string }) {
  return <Tag className={cx(surface, 'min-w-0', className)} {...aria}>
    {(title || actions) && <header className="flex flex-wrap items-start justify-between gap-3 border-b border-line px-5 py-3.5">
      <div className="grid min-w-0 gap-0.5">{title && <h2 className="text-[15px] font-semibold text-ink">{title}</h2>}{description && <p className="text-[13px] text-ink-3">{description}</p>}</div>
      {actions && <div className="flex flex-wrap items-center gap-2">{actions}</div>}
    </header>}
    <div className={cx(!flush && 'p-5', bodyClassName)}>{children}</div>
  </Tag>
}

export function PageHeader({ title, description, crumbs, actions, children }: { title: ReactNode; description?: ReactNode; crumbs?: string[]; actions?: ReactNode; children?: ReactNode }) {
  return <header className="flex flex-wrap items-end justify-between gap-x-6 gap-y-3">
    <div className="grid min-w-0 gap-1">
      {crumbs && <nav aria-label="Đường dẫn" className="dx-crumbs max-md:hidden flex items-center gap-1 text-xs text-ink-3">{crumbs.map((item, index) => <span key={item} className="inline-flex items-center gap-1">{index > 0 && <AppIcon name="chevronRight" size={12}/>}{item}</span>)}</nav>}
      <h1 className="text-[22px] leading-tight font-semibold tracking-[-0.01em] text-ink max-md:sr-only">{title}</h1>
      {description && <p className="text-sm text-ink-2">{description}</p>}
      {children}
    </div>
    {actions && <div className="flex flex-wrap items-center gap-2">{actions}</div>}
  </header>
}

/* ── Stat card: an icon, a big tabular number, a share bar and a hint. A button when it filters. ─────────────── */
const toneSoft: Record<string, string> = {
  primary: 'bg-primary-transparent text-primary', success: 'bg-success-transparent text-success', warning: 'bg-warning-transparent text-warning',
  info: 'bg-info-transparent text-info', danger: 'bg-danger-transparent text-danger', neutral: 'bg-surface-2 text-ink-2', purple: 'bg-purple-transparent text-purple',
}
const toneBar: Record<string, string> = { primary: 'bg-primary', success: 'bg-success', warning: 'bg-warning', info: 'bg-info', danger: 'bg-danger', neutral: 'bg-ink-3', purple: 'bg-purple' }

export function StatCard({ icon, label, srLabel, value, hint, tone = 'primary', share, active, onClick, loading }: { icon: IconName; label: string; srLabel?: string; value: number | string; hint?: ReactNode; tone?: string; share?: number; active?: boolean; onClick?: () => void; loading?: boolean }) {
  const body = <>
    <span className="flex items-center justify-between gap-2">
      <span className="text-[13px] font-medium text-ink-2">{label}</span>
      <span className={cx('grid size-8 place-items-center rounded-lg max-sm:size-7', toneSoft[tone])}><AppIcon name={icon} size={16}/></span>
    </span>
    {/* value first in the accessible name, as the old KPI chips ("22 hồ sơ") */}
    <span className="flex items-baseline gap-1.5"><b className="text-[26px] max-sm:text-[22px] leading-none font-semibold tracking-tight text-ink tabular-nums">{loading ? <Skeleton className="inline-block h-6 w-10 align-middle"/> : value}</b>{srLabel && <span className="sr-only">{srLabel}</span>}</span>
    {share !== undefined && <span className="h-1.5 overflow-hidden rounded-full bg-surface-2" aria-hidden="true"><span className={cx('block h-full rounded-full transition-[width] duration-500', toneBar[tone])} style={{ width: `${Math.round(Math.max(0, Math.min(1, share)) * 100)}%` }}/></span>}
    {hint && <span className="text-xs text-ink-3 max-sm:line-clamp-2">{hint}</span>}
  </>
  const shell = cx(surface, 'grid min-w-0 content-start gap-2.5 p-4 text-left max-sm:gap-1.5 max-sm:p-3')
  if (!onClick) return <div className={shell}>{body}</div>
  return <button type="button" aria-pressed={!!active} onClick={onClick} className={cx(shell, 'cursor-pointer transition-[border-color,box-shadow,transform] duration-150 hover:-translate-y-px hover:border-line-2 focus-visible:shadow-ring focus-visible:outline-none', active && 'border-primary! ring-1 ring-primary')}>{body}</button>
}

/* ── Badges & avatars ────────────────────────────────────────────────────────────────────────────────────── */
const badgeTones: Record<string, [string, string]> = {
  official: ['bg-success-transparent text-success', 'bg-success'], active: ['bg-success-transparent text-success', 'bg-success'],
  probation: ['bg-warning-transparent text-warning', 'bg-warning'], paused: ['bg-info-transparent text-info', 'bg-info'],
  terminated: ['bg-danger-transparent text-danger', 'bg-danger'], locked: ['bg-danger-transparent text-danger', 'bg-danger'],
  primary: ['bg-primary-transparent text-primary', 'bg-primary'], neutral: ['bg-surface-2 text-ink-2 ring-1 ring-inset ring-line', 'bg-ink-3'],
}
export function Badge({ tone = 'neutral', dot = true, children, className }: { tone?: string; dot?: boolean; children: ReactNode; className?: string }) {
  const [shell, bullet] = badgeTones[tone] ?? badgeTones.neutral
  return <span className={cx('inline-flex h-[22px] w-max items-center gap-1.5 rounded-full px-2 text-xs font-medium whitespace-nowrap', shell, className)}>{dot && <span className={cx('size-1.5 rounded-full', bullet)} aria-hidden="true"/>}{children}</span>
}

const avatarHues = [['#E0F2F1', '#0F766E'], ['#E0EAFF', '#3538CD'], ['#FCE7F6', '#C11574'], ['#FEF0C7', '#B54708'], ['#D1FADF', '#027A48'], ['#F4EBFF', '#6941C6'], ['#FFE4E8', '#C01048'], ['#E0F2FE', '#026AA2']]
/** The [soft, strong] colour pair a person's initials avatar uses; the wall's cover takes the same pair. */
export const avatarTone = (seed: string) => hue(seed)
function hue(seed: string) { let h = 0; for (const ch of seed) h = (h * 31 + ch.charCodeAt(0)) >>> 0; return avatarHues[h % avatarHues.length] }
/** Initials, or the person's photo when `seed` is their uuid or staff code and they set one (ADR-0179). */
export function Avatar({ name, seed, size = 32, ring }: { name: string; seed?: string; size?: number; ring?: boolean }) {
  const [bg, fg] = hue(seed || name)
  const photo = useAvatarPhoto(seed)
  const [broken, setBroken] = useState('')
  if (photo && photo !== broken) return <img src={photo} alt="" aria-hidden="true" decoding="async" draggable={false} onError={() => setBroken(photo)} className={cx('inline-block shrink-0 rounded-full align-top bg-surface-2 object-cover', ring && 'ring-2 ring-surface')} style={{ width: size, height: size }}/>
  return <span aria-hidden="true" className={cx('inline-grid shrink-0 place-items-center rounded-full bg-(--av-bg) font-semibold text-(--av-fg) dark:bg-[color-mix(in_srgb,var(--av-fg)_28%,transparent)] dark:text-[color-mix(in_srgb,var(--av-fg)_40%,white)]', ring && 'ring-2 ring-surface')} style={{ width: size, height: size, fontSize: Math.round(size * 0.36), ['--av-bg' as string]: bg, ['--av-fg' as string]: fg }}>{name}</span>
}
export function AvatarStack({ people, max = 4 }: { people: { name: string; seed: string }[]; max?: number }) {
  const shown = people.slice(0, max)
  return <span className="inline-flex items-center -space-x-1.5" aria-hidden="true">{shown.map((person) => <Avatar key={person.seed} name={person.name} seed={person.seed} size={22} ring/>)}{people.length > max && <span className="inline-grid size-[22px] place-items-center rounded-full bg-surface-2 text-[10px] font-semibold text-ink-2 ring-2 ring-surface">+{people.length - max}</span>}</span>
}

/* ── Inputs ──────────────────────────────────────────────────────────────────────────────────────────────── */
export const control = 'h-9 w-full rounded-ctl! border border-line-2! bg-surface px-3 text-sm text-ink shadow-xs outline-none! placeholder:text-ink-3 transition-[border-color,box-shadow] duration-150 focus:border-primary! focus:shadow-ring disabled:bg-surface-2 disabled:text-ink-3'

export const SearchField = forwardRef<HTMLInputElement, InputHTMLAttributes<HTMLInputElement> & { shortcut?: string; wrapperClassName?: string }>(function SearchField({ shortcut, wrapperClassName, className, ...rest }, ref) {
  return <label className={cx('relative block', wrapperClassName)}>
    <span className="pointer-events-none absolute top-1/2 left-3 -translate-y-1/2 text-ink-3"><AppIcon name="search" size={16}/></span>
    <input ref={ref} type="search" className={cx(control, 'pl-9', shortcut && 'pr-9', className)} {...rest}/>
    {shortcut && <kbd className="pointer-events-none absolute top-1/2 right-2 -translate-y-1/2 rounded border border-line bg-surface-2 px-1.5 font-sans text-[11px] text-ink-3">{shortcut}</kbd>}
  </label>
})

function selectOptions(children: ReactNode, disabled = false): DropdownEntry<string>[] {
  return Children.toArray(children).flatMap<DropdownEntry<string>>(child => {
    if (!isValidElement<{ children?: ReactNode; value?: string | number; disabled?: boolean; label?: string }>(child)) return []
    if (child.type === Fragment) return selectOptions(child.props.children, disabled)
    if (child.type === 'optgroup') {
      const entries = selectOptions(child.props.children, disabled || child.props.disabled)
      return [{ label: child.props.label ?? '', options: entries.flatMap(entry => 'options' in entry ? entry.options : [entry]) }]
    }
    if (child.type !== 'option') return []
    const label = Children.toArray(child.props.children).join('').replace(/\s+/g, ' ').trim()
    return [[String(child.props.value ?? label), label, disabled || child.props.disabled]]
  })
}

export function Select({ value, onChange, children, ...rest }: {
  value: string | number
  onChange: (event: { target: { value: string }; currentTarget: { value: string } }) => void
  children: ReactNode
  className?: string
  wrapperClassName?: string
  disabled?: boolean
  required?: boolean
  ref?: Ref<HTMLButtonElement>
  title?: string
  id?: string
  'aria-label'?: string
  onCloseAutoFocus?: (event: Event) => void
}) {
  const options = selectOptions(children)
  return <Dropdown {...rest} options={options}
    value={String(value)}
    fallbackToFirst
    onValueChange={value => {
      const target = { value }
      onChange({ target, currentTarget: target })
    }}/>
}

/* ── Segmented tabs ──────────────────────────────────────────────────────────────────────────────────────── */
export function Segmented<T extends string>({ value, options, onChange, label }: { value: T; options: readonly (readonly [T, string, IconName?])[]; onChange: (value: T) => void; label: string }) {
  return <div role="tablist" aria-label={label} className="inline-flex h-9 items-center gap-0.5 rounded-ctl border border-line bg-surface-2 p-0.5">
    {options.map(([key, text, icon]) => <button key={key} role="tab" type="button" aria-selected={value === key} onClick={() => onChange(key)} className={cx('inline-flex h-full cursor-pointer items-center gap-1.5 rounded-md! px-3 text-[13px] font-medium transition-colors duration-150', value === key ? 'bg-surface text-ink shadow-xs ring-1 ring-line' : 'text-ink-2 hover:text-ink')}>{icon && <AppIcon name={icon} size={15}/>}{text}</button>)}
  </div>
}

/* ── Loading, empty and feedback ─────────────────────────────────────────────────────────────────────────── */
export function Skeleton({ className }: { className?: string }) {
  return <span aria-hidden="true" className={cx('block animate-shimmer rounded bg-[linear-gradient(90deg,var(--color-surface-2)_0%,var(--color-line)_50%,var(--color-surface-2)_100%)] bg-[length:800px_100%]', className)}/>
}

export function EmptyState({ icon = 'search', title, description, action }: { icon?: IconName; title: string; description?: ReactNode; action?: ReactNode }) {
  return <div className="grid justify-items-center gap-2 px-6 py-14 text-center">
    <span className="mb-1 grid size-12 place-items-center rounded-full bg-surface-2 text-ink-3 ring-8 ring-surface-2/50"><AppIcon name={icon} size={22}/></span>
    <p className="text-sm font-semibold text-ink">{title}</p>
    {description && <p className="max-w-sm text-[13px] text-ink-3">{description}</p>}
    {action && <div className="mt-2">{action}</div>}
  </div>
}

export function Notice({ tone = 'danger', children, onClose }: { tone?: 'danger' | 'success' | 'warning' | 'info'; children: ReactNode; onClose?: () => void }) {
  const tones = { danger: 'border-danger/20 bg-danger-transparent text-danger', success: 'border-success/20 bg-success-transparent text-success', warning: 'border-warning/25 bg-warning-transparent text-warning', info: 'border-info/20 bg-info-transparent text-info' }
  return <div role={tone === 'danger' ? 'alert' : 'status'} className={cx('flex items-start gap-2 rounded-ctl border px-3.5 py-2.5 text-sm', tones[tone])}>
    <span className="mt-0.5"><AppIcon name={tone === 'success' ? 'check' : 'bell'} size={16}/></span><div className="min-w-0 flex-1">{children}</div>
    {onClose && <button type="button" aria-label="Đóng thông báo" className="cursor-pointer opacity-70 hover:opacity-100" onClick={onClose}><AppIcon name="close" size={14}/></button>}
  </div>
}

/* Toasts: a tiny global queue, so a screen can say "đã lưu" without a blocking window.alert. */
type Toast = { id: number; text: string; tone: 'success' | 'danger' | 'info' }
let toasts: Toast[] = []
const listeners = new Set<(items: Toast[]) => void>()
export function toast(text: string, tone: Toast['tone'] = 'success') {
  const item = { id: Date.now() + Math.random(), text, tone }
  toasts = [...toasts, item]; listeners.forEach((fn) => fn(toasts))
  window.setTimeout(() => { toasts = toasts.filter((entry) => entry.id !== item.id); listeners.forEach((fn) => fn(toasts)) }, 4200)
}
export function Toaster() {
  const [items, setItems] = useState<Toast[]>(toasts)
  useEffect(() => { listeners.add(setItems); return () => { listeners.delete(setItems) } }, [])
  // Portal to <body>: the Toaster sits in the blurred top bar, and that blur makes "fixed" stick to the bar.
  return createPortal(<div className="tw-toast pointer-events-none fixed right-4 bottom-4 z-[120] grid w-[min(360px,calc(100vw-32px))] gap-2" role="status" aria-live="polite">
    {items.map((item) => <div key={item.id} className="pointer-events-auto flex animate-pop-in items-start gap-2.5 rounded-xl border border-line bg-surface px-4 py-3 text-sm text-ink shadow-pop" style={{ fontFamily: 'var(--font)' }}>
      <span className={cx('mt-0.5 grid size-5 shrink-0 place-items-center rounded-full text-white', item.tone === 'success' ? 'bg-success' : item.tone === 'danger' ? 'bg-danger' : 'bg-info')}><AppIcon name={item.tone === 'danger' ? 'close' : 'check'} size={12}/></span>
      <span className="min-w-0">{item.text}</span>
    </div>)}
  </div>, document.body)
}

/* ── Table pieces: sticky header, sortable columns ───────────────────────────────────────────────────────── */
export type Sort<K extends string> = { key: K; dir: 'asc' | 'desc' } | null
export function SortHeader<K extends string>({ label, column, sort, onSort, className }: { label: string; column: K; sort: Sort<K>; onSort: (next: Sort<K>) => void; className?: string }) {
  const active = sort?.key === column
  const next: Sort<K> = !active ? { key: column, dir: 'asc' } : sort.dir === 'asc' ? { key: column, dir: 'desc' } : null
  return <th scope="col" aria-sort={active ? (sort.dir === 'asc' ? 'ascending' : 'descending') : 'none'} className={cx(th, className)}>
    <button type="button" onClick={() => onSort(next)} className={cx('inline-flex cursor-pointer items-center gap-1 hover:text-ink', active && 'text-ink')}>{label}
      <span className={cx('transition-transform', active ? 'opacity-100' : 'opacity-30', active && sort.dir === 'desc' && 'rotate-180')}><svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.4" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><path d="m6 15 6-6 6 6"/></svg></span>
    </button>
  </th>
}
export const th = 'sticky top-0 z-[1] h-10 border-b border-line bg-surface-2 px-4 text-left text-xs font-medium whitespace-nowrap text-ink-2'
export const td = 'h-[52px] border-b border-line px-4 align-middle text-sm text-ink-2'

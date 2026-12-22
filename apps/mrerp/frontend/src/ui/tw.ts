/**
 * Dreams ERP template building blocks (local branch only): the class strings every rewritten screen shares, copied
 * from the template's markup (employees.html, employee-details.html). Screens wrap their root in `tw` so the old
 * global element rules leave them alone (theme/tailwind.css).
 */
export const cx = (...parts: (string | false | null | undefined)[]) => parts.filter(Boolean).join(' ')

// Retuned to the kit's semantic tokens (ui/kit.tsx) so every screen still using these strings gets the same depth.
const btnBase = 'inline-flex shrink-0 cursor-pointer items-center justify-center gap-1.5 rounded-[8px]! border font-medium whitespace-nowrap select-none transition-[background,border-color,color,box-shadow] duration-150 disabled:cursor-not-allowed disabled:opacity-50 focus-visible:shadow-ring focus-visible:outline-none active:enabled:translate-y-px'
export const btn = {
  dark: cx(btnBase, 'h-9 px-3.5 text-sm border-ink bg-ink text-white shadow-xs hover:enabled:bg-ink/90'),
  primary: cx(btnBase, 'h-9 px-3.5 text-sm border-primary bg-primary text-white shadow-xs hover:enabled:border-primary-hover hover:enabled:bg-primary-hover'),
  light: cx(btnBase, 'h-9 px-3.5 text-sm border-line-2 bg-surface text-ink shadow-xs hover:enabled:bg-surface-2'),
  danger: cx(btnBase, 'h-9 px-3.5 text-sm border-danger bg-danger text-white shadow-xs hover:enabled:bg-danger-hover'),
  sm: cx(btnBase, 'h-8 px-2.5 text-[13px] border-line-2 bg-surface text-ink shadow-xs hover:enabled:bg-surface-2'),
  icon: cx(btnBase, 'size-8 border-line bg-surface text-ink-3 hover:enabled:bg-surface-2 hover:enabled:text-ink'),
  link: 'inline-flex cursor-pointer items-center gap-1 border-0 bg-transparent p-0 text-sm font-medium text-primary hover:underline disabled:cursor-not-allowed disabled:opacity-50',
}

const ctl = 'rounded-[8px]! border border-line-2! bg-surface text-ink shadow-xs outline-none! transition-[border-color,box-shadow] duration-150 focus:border-primary! focus:shadow-ring disabled:bg-surface-2 disabled:text-ink-3'
export const field = {
  label: 'grid gap-1.5 text-[13px] font-medium text-ink',
  input: cx(ctl, 'h-9 w-full px-3 text-sm placeholder:text-ink-3 read-only:bg-surface-2'),
  select: cx(ctl, 'h-9 min-w-0 cursor-pointer px-2.5 text-sm'),
  textarea: cx(ctl, 'min-h-20 w-full px-3 py-2 text-sm placeholder:text-ink-3'),
  hint: 'text-xs font-normal text-ink-3',
}

export const card = 'rounded-[12px] border border-line bg-surface shadow-card'

const badgeTone: Record<string, string> = {
  official: 'bg-success-transparent text-success', active: 'bg-success-transparent text-success',
  probation: 'bg-warning-transparent text-warning', paused: 'bg-info-transparent text-info',
  terminated: 'bg-danger-transparent text-danger', locked: 'bg-danger-transparent text-danger',
  neutral: 'bg-surface-2 text-ink-2 ring-1 ring-inset ring-line',
}
export const badge = (tone = 'neutral') => cx('inline-flex h-[22px] w-max items-center rounded-full px-2 text-xs font-medium whitespace-nowrap', badgeTone[tone] ?? badgeTone.neutral)

export const alert = {
  error: 'rounded-[8px] border border-danger/20 bg-danger-transparent px-3.5 py-2.5 text-sm text-danger',
  success: 'rounded-[8px] border border-success/20 bg-success-transparent px-3.5 py-2.5 text-sm text-success',
}

/** circle with initials in place of the template's photo avatars */
export const avatar = (size: 'sm' | 'md' | 'lg' = 'sm', lead = false) => cx('inline-grid shrink-0 place-items-center rounded-full font-semibold',
  size === 'sm' ? 'size-8 text-xs' : size === 'md' ? 'size-10 text-sm' : 'size-16 text-lg',
  lead ? 'bg-primary text-white' : 'bg-primary-transparent text-primary')

// Filters that carry their number (user, 24/12/2026): each one counts exactly what the list shows when it is picked.
import type { CSSProperties, ReactNode } from 'react'
import { surface } from './kit'
import { cx } from './tw'

type Option<K extends string> = { key: K; label: string; count: number }
type Props<K extends string, O> = { label: string; options: O[]; value: K; loading?: boolean; onPick: (key: K) => void }
const num = (n: number, loading?: boolean) => loading ? '–' : n.toLocaleString('vi-VN')
const slide = 'flex min-w-0 overflow-x-auto [scrollbar-width:none]'

/** The big numbers above a list. */
export function FilterCards<K extends string>({ label, options, value, loading, onPick }: Props<K, Option<K> & { unit?: string; tone?: string }>) {
  return <div role="group" aria-label={label} style={{ '--n': options.length } as CSSProperties} className={cx(surface, 'grid grid-cols-[repeat(var(--n),minmax(0,1fr))] gap-px overflow-hidden bg-line! max-md:grid-cols-2')}>
    {options.map(o => { const on = o.key === value
      return <button key={o.key} type="button" aria-pressed={on} onClick={() => onPick(o.key)}
        className={cx('grid min-w-0 cursor-pointer content-start border-0 px-5 py-4 text-left transition-[background-color,box-shadow] duration-150 focus-visible:relative focus-visible:shadow-[inset_0_0_0_2px_var(--color-primary)] focus-visible:outline-none max-md:last:odd:col-span-2 max-sm:px-4',
          on ? 'bg-[color-mix(in_srgb,var(--color-primary)_9%,var(--color-surface))] shadow-[inset_0_-3px_0_var(--color-primary)]' : 'bg-surface hover:bg-surface-2')}>
        <span className={cx('truncate text-[12.5px] font-medium', on ? 'text-primary' : 'text-ink-3')}>{o.label}</span>
        <span className="mt-1 flex items-baseline gap-1.5"><b className={cx('text-[24px] leading-none font-semibold tabular-nums', o.count && o.tone ? o.tone : 'text-ink')}>{num(o.count, loading)}</b>{o.unit && <span className="text-[13px] text-ink-3">{o.unit}</span>}</span>
      </button> })}
  </div>
}

/** The main split of a table, underlined on its top edge. */
export function FilterTabs<K extends string>({ label, options, value, loading, onPick }: Props<K, Option<K>>) {
  return <div role="group" aria-label={label} className={cx(slide, 'gap-6 px-5 max-sm:gap-5 max-sm:px-4')}>
    {options.map(o => { const on = o.key === value
      return <button key={o.key} type="button" aria-pressed={on} onClick={() => onPick(o.key)}
        className={cx('inline-flex h-12 shrink-0 cursor-pointer items-center gap-2 border-0 bg-transparent p-0 text-[13.5px] whitespace-nowrap transition-[color,box-shadow] duration-150 focus-visible:rounded-md focus-visible:shadow-ring focus-visible:outline-none',
          on ? 'font-semibold text-ink shadow-[inset_0_-2px_0_var(--color-primary)]' : 'font-medium text-ink-3 hover:text-ink')}>
        {o.label}<span className={cx('min-w-5 rounded-full px-1.5 py-0.5 text-center text-[11.5px] leading-4 font-semibold tabular-nums', on ? 'bg-primary-transparent text-primary' : 'bg-surface-2 text-ink-3')}>{num(o.count, loading)}</span>
      </button> })}
  </div>
}

/** An extra choice on top of the tabs: pressing a picked chip clears it. */
export function FilterChips<K extends string>({ label, options, value, loading, onPick, none }: Props<K, Option<K> & { icon?: ReactNode }> & { none: K }) {
  return <div role="group" aria-label={label} className={cx(slide, 'gap-2')}>
    {options.map(o => { const on = o.key === value
      return <button key={o.key} type="button" aria-pressed={on} onClick={() => onPick(on ? none : o.key)}
        className={cx('inline-flex h-9 shrink-0 cursor-pointer items-center gap-2 rounded-full! border px-3 text-[13px] font-medium whitespace-nowrap transition-colors duration-150 focus-visible:shadow-ring focus-visible:outline-none',
          on ? 'border-primary bg-primary-transparent text-primary' : 'border-line bg-surface text-ink-2 hover:border-line-2 hover:bg-surface-2')}>
        {o.icon}{o.label}<span className={cx('tabular-nums', on ? 'text-primary' : 'text-ink-3')}>{num(o.count, loading)}</span>
      </button> })}
  </div>
}

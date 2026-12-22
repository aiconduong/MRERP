// User 18/12/2026: who is Ads Google, Ads Facebook or Tester, as cards; pressing one filters
// it, together with the status cards above.
import { SourceLogo } from '../components/PlatformIcons'
import { AppIcon } from '../components/AppIcon'
import { Skeleton, surface } from '../ui/kit'
import { cx } from '../ui/tw'
import type { Employee } from '../types'

export type Job = '' | 'google' | 'facebook' | 'test' | 'other'
const JOBS: Record<string, Job> = { 'Ads Google': 'google', 'Ads Facebook': 'facebook', Test: 'test' }
/** ADR-0168: someone on Ads + Test is on both cards. */
export const jobsOf = (e: Employee): Job[] => [...new Set([e.job_title, e.second_job_title].filter(Boolean).map(title => JOBS[title!] ?? 'other'))].concat(e.job_title ? [] : ['other'])
const CARDS = [['google', 'Ads Google', '#EA4335'], ['facebook', 'Ads Facebook', '#1877F2'], ['test', 'Tester', '#7A5AF8'], ['other', 'Vị trí khác', '#98A2B3']] as const
export function JobCards({ people, loading, value, onPick }: { people: Employee[]; loading: boolean; value: Job; onPick: (next: Job) => void }) {
  return <div className="-mt-1 grid grid-cols-4 gap-4 max-xl:grid-cols-2 max-sm:gap-2.5" role="group" aria-label="Lọc theo vị trí">
    {CARDS.map(([key, label, color]) => {
      const mine = people.filter(e => jobsOf(e).includes(key)), by = new Map<string, number>()
      mine.forEach(e => { const k = key === 'other' ? e.job_title || 'Chưa có vị trí' : e.team_name || 'Chưa có Team'; by.set(k, (by.get(k) ?? 0) + 1) })
      const parts = [...by].sort((a, b) => b[1] - a[1]), on = value === key
      return <button key={key} type="button" aria-pressed={on} onClick={() => onPick(on ? '' : key)} className={cx(surface, 'grid min-w-0 cursor-pointer content-start gap-2.5 p-4 text-left transition-[border-color,box-shadow,transform] duration-150 hover:-translate-y-px hover:border-line-2 focus-visible:shadow-ring focus-visible:outline-none max-sm:gap-1.5 max-sm:p-3', on && 'border-primary! ring-1 ring-primary')}>
        <span className="flex items-center justify-between gap-2"><span className="text-[13px] font-medium text-ink-2">{label}</span>
          {key === 'google' || key === 'facebook' ? <SourceLogo kind={key} size={32}/> : <span className="grid size-8 place-items-center rounded-lg" style={{ background: color + '1F', color }}><AppIcon name={key === 'test' ? 'zoom' : 'people'} size={16}/></span>}</span>
        <b className="text-[26px] leading-none font-semibold tracking-tight text-ink tabular-nums max-sm:text-[22px]">{loading ? <Skeleton className="inline-block h-6 w-10"/> : mine.length}</b>
        <span className="h-1.5 overflow-hidden rounded-full bg-surface-2" aria-hidden="true"><span className="block h-full rounded-full transition-[width] duration-500" style={{ width: `${people.length ? mine.length / people.length * 100 : 0}%`, background: color }}/></span>
        <span className="truncate text-xs text-ink-3 tabular-nums" title={parts.map(([n, c]) => `${n} ${c}`).join(' · ')}>{loading ? ' ' : parts.map(([n, c]) => `${n} ${c}`).join(' · ')}</span>
      </button>
    })}
  </div>
}

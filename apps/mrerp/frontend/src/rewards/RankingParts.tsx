import type { ReactNode } from 'react'
import { initials } from './ranking-utils'
import { cx } from '../ui/tw'
import { useAvatarPhoto } from '../ui/avatarPhotos'
import { Avatar, buttonClass, Spinner, th } from '../ui/kit'

/** User 04/12/2026: the ranking tabs share the Bảng tin look — a podium for the top three above the full table. */

export function RankAvatar({ name, seed, size = 'sm' }: { name: string; seed?: string; size?: 'sm' | 'lg' }) {
  return <Avatar name={initials(name)} seed={seed || name} size={size === 'lg' ? 52 : 32}/>
}

/** The photo fills the medal ring; `key` is the person's uuid. */
function PodiumFace({ uuid, name }: { uuid: string; name: string }) {
  const photo = useAvatarPhoto(uuid)
  return photo ? <img src={photo} alt="" className="size-full rounded-full object-cover"/> : <>{initials(name)}</>
}

export type PodiumEntry = { key: string; rank: number; name: string; team: string; value: ReactNode; label: string; mine: boolean; sub?: ReactNode }

/** Gold, silver, bronze: the medal ring, the stand and the row medal share these (User 16/12/2026, mẫu 8). */
export const MEDAL = ['#E0A800', '#9AA4B2', '#C07A45']

/**
 * User 16/12/2026 ("nâng cấp giao diện xếp hạng như ảnh 1", mockup 20 · Hướng 8): a podium stage — the winner in the
 * middle on the tallest stand, second on the left, third on the right, each avatar ringed in its medal colour. The DOM
 * keeps rank order (1 · 2 · 3) for screen readers; the grid only places them 2 · 1 · 3.
 */
export function Podium({ entries, title }: { entries: PodiumEntry[]; title: string }) {
  if (!entries.length) return null
  const slot = (place: number) => place === 0 ? 'col-start-2' : place === 1 ? 'col-start-1' : 'col-start-3'
  return <ol className="rk-podium m-0 grid list-none grid-cols-3 items-end gap-4 rounded-card border border-line bg-[radial-gradient(ellipse_at_50%_100%,color-mix(in_srgb,var(--color-primary)_10%,transparent),transparent_70%)] px-[10%] pt-8 pb-0 max-[900px]:px-4 max-[760px]:gap-2 max-[760px]:pt-5" aria-label={title}>
    {entries.slice(0, 3).map((entry, place) => {
      const color = MEDAL[place]
      return <li key={entry.key} className={cx('row-start-1 grid min-w-0 justify-items-center gap-1.5 text-center', slot(place))} aria-label={`Hạng ${entry.rank}: ${entry.name}`}>
        <span className={cx('relative grid place-items-center rounded-full bg-surface font-semibold text-ink', place === 0 ? 'size-[72px] text-[20px] max-[760px]:size-14 max-[760px]:text-[16px]' : 'size-14 text-[16px] max-[760px]:size-11 max-[760px]:text-[13px]')}
          style={{ boxShadow: `0 0 0 3px ${color}, 0 6px 16px color-mix(in srgb, ${color} 30%, transparent)` }}>
          <PodiumFace uuid={entry.key} name={entry.name}/>
          <i className="absolute -bottom-1.5 grid size-5 place-items-center rounded-full text-[11px] font-bold text-white not-italic" style={{ background: color }}>{entry.rank}</i>
        </span>
        <strong className="mt-1 flex w-full min-w-0 items-center justify-center gap-1.5 text-[13.5px] font-semibold text-ink max-[760px]:text-[12px]"><span className="truncate">{entry.name}</span>{entry.mine && <em className="flex-none rounded-full bg-primary px-1.5 text-[10px] leading-[1.6] font-semibold text-(--on-primary,#fff) not-italic">Bạn</em>}</strong>
        <span className="w-full truncate text-[11.5px] text-ink-3">{entry.team}</span>
        <b className="text-[16px] font-semibold text-ink tabular-nums max-[760px]:text-[12.5px]">{entry.value}</b>
        {entry.sub && <small className="-mt-1 text-[11px] text-ink-3 tabular-nums">{entry.sub}</small>}
        <span aria-hidden="true" className={cx('rk-stand mt-1 grid w-full place-items-start justify-center rounded-t-xl pt-2 text-[28px] font-bold text-white/90 max-[760px]:text-[20px]', place === 0 ? 'h-[120px] max-[760px]:h-[84px]' : place === 1 ? 'h-[86px] max-[760px]:h-[60px]' : 'h-[64px] max-[760px]:h-[44px]')}
          style={{ background: `linear-gradient(180deg, ${color}, color-mix(in srgb, ${color} 55%, var(--color-surface)))` }}>{entry.rank}</span>
      </li>
    })}
  </ol>
}

/** Row medal for the top three, a plain number below. */
export function RankMedal({ rank }: { rank: number | null }) {
  if (rank && rank <= 3) return <svg viewBox="0 0 24 28" className="h-7 w-6 flex-none" role="img" aria-label={`Hạng ${rank}`}><path d="M6 0h4l3 8-4 2zM18 0h-4l-3 8 4 2z" fill={MEDAL[rank - 1]} opacity={.6}/><circle cx={12} cy={17} r={9} fill={MEDAL[rank - 1]}/><text x={12} y={21} textAnchor="middle" fontSize={11} fontWeight={700} fill="#fff">{rank}</text></svg>
  return <b className="w-6 text-center text-[13px] font-semibold text-ink-3 tabular-nums">{rank ?? '—'}</b>
}

/** Bar for the distance to #1: 0..1 of the leader. */
export function GapBar({ share, lead }: { share: number; lead: boolean }) {
  return <i className="relative block h-2 flex-1 overflow-hidden rounded-full bg-surface-2"><i className={cx('absolute inset-y-0 left-0 rounded-full', lead ? 'bg-primary' : 'bg-primary/55')} style={{ width: `${Math.max(2, Math.min(1, share) * 100)}%` }}/></i>
}

/** Segmented "Xếp theo" control of the ranking boards. */
export function MetricTabs<K extends string>({ value, options, onChange }: { value: K; options: [K, string][]; onChange: (key: K) => void }) {
  return <div className="flex max-w-full gap-1 overflow-x-auto rounded-full bg-surface-2 p-1 [scrollbar-width:none]" role="group" aria-label="Xếp theo">
    {options.map(([key, label]) => <button key={key} type="button" aria-pressed={value === key} onClick={() => onChange(key)}
      className={cx('h-8 flex-none cursor-pointer rounded-full px-3.5 text-[12.5px] font-medium whitespace-nowrap transition-colors', value === key ? 'bg-ink text-surface' : 'text-ink-2 hover:text-ink')}>{label}</button>)}
  </div>
}

export function RankBadge({ rank }: { rank: number | null }) {
  const tone = rank === 1 ? 'bg-warning-transparent text-warning ring-warning/30' : rank === 2 ? 'bg-surface-2 text-ink-2 ring-line-2' : rank === 3 ? 'bg-orange-transparent text-orange ring-orange/25' : 'bg-surface text-ink-3 ring-line'
  return <span className={cx('inline-grid h-7 min-w-7 place-items-center rounded-full px-1.5 text-[13px] font-semibold tabular-nums ring-1 ring-inset', tone)}>{rank ?? '—'}</span>
}

export function RefreshButton({ busy, onClick }: { busy: boolean; onClick: () => void }) {
  return <button type="button" className={cx(buttonClass('secondary', 'md'), 'ml-auto max-md:ml-0')} onClick={onClick} disabled={busy}>
    {busy ? <Spinner size={16}/> : <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" aria-hidden="true"><path d="M20 11a8 8 0 1 0-2.3 5.7M20 4v7h-7"/></svg>}Làm mới
  </button>
}

/* class strings shared by the Ads and Test boards */
export const rankTh = cx(th, 'h-9 text-[11px] tracking-[0.04em] uppercase')
export const rankTd = 'h-14 border-b border-line px-4 align-middle text-[13px] text-ink-2 tabular-nums'
export const rankField = 'grid gap-1 text-[11px] font-semibold tracking-[0.04em] text-ink-3 uppercase'
export const rankTable = 'max-h-[70vh] max-w-full overflow-auto rounded-card border border-line focus-visible:shadow-ring focus-visible:outline-none!'

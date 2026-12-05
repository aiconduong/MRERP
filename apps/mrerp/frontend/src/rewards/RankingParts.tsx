import type { ReactNode } from 'react'
import { initials } from './ranking-utils'

/** User 04/12/2026: the ranking tabs share the Bảng tin look — a podium for the top three above the full table. */

export function RankAvatar({ name, size = 'sm' }: { name: string; size?: 'sm' | 'lg' }) {
  return <span className={`rk-avatar rk-avatar--${size}`} aria-hidden="true">{initials(name)}</span>
}

export type PodiumEntry = { key: string; rank: number; name: string; team: string; value: ReactNode; label: string; mine: boolean }

/** In rank order in the DOM; CSS shows 2 · 1 · 3 side by side and stacks 1 · 2 · 3 on a phone. */
export function Podium({ entries, title }: { entries: PodiumEntry[]; title: string }) {
  if (!entries.length) return null
  return <ol className="rk-podium" aria-label={title}>
    {entries.map(entry => <li key={entry.key} className={`rk-podium__card rk-podium__card--${Math.min(entry.rank, 3)}${entry.mine ? ' is-mine' : ''}`}>
      <span className="rk-podium__rank">{entry.rank}</span>
      <RankAvatar name={entry.name} size="lg" />
      <strong className="rk-podium__name">{entry.name}{entry.mine && <em>Bạn</em>}</strong>
      <span className="rk-podium__team">{entry.team}</span>
      <span className="rk-podium__value"><b>{entry.value}</b><small>{entry.label}</small></span>
    </li>)}
  </ol>
}

export function RankBadge({ rank }: { rank: number | null }) {
  return <span className={`rk-badge${rank !== null && rank <= 3 ? ` rk-badge--${rank}` : ''}`}>{rank ?? '—'}</span>
}

export function RefreshButton({ busy, onClick }: { busy: boolean; onClick: () => void }) {
  return <button type="button" className="rk-refresh" onClick={onClick} disabled={busy}>
    <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" aria-hidden="true"><path d="M20 11a8 8 0 1 0-2.3 5.7M20 4v7h-7"/></svg>Làm mới
  </button>
}

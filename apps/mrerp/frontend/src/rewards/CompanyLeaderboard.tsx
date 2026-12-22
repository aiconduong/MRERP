import { useState } from 'react'
import { AdsLeaderboard } from './AdsLeaderboard'
import { TestLeaderboard } from './TestLeaderboard'
import { rankField } from './RankingParts'
import { cx } from '../ui/tw'
import { control, surface } from '../ui/kit'

// User 18/12/2026: the Test board is hidden on prod (kept in code, back with SHOW_TEST).
const SHOW_TEST = false

export function CompanyLeaderboard({ viewer, limit = 15 }: { viewer?: string; limit?: number }) {
  const [kind, setKind] = useState('ads')
  // One month for both boards, so switching Ads ↔ Test keeps the month being looked at.
  const [month, setMonth] = useState(() => new Date().toLocaleDateString('sv-SE').slice(0, 7))
  const seg = (key: string, label: string) => <button type="button" aria-pressed={kind === key} onClick={() => setKind(key)}
    className={cx('h-full min-w-16 cursor-pointer rounded-md! px-3.5 text-[13px] font-medium transition-colors', kind === key ? 'bg-surface text-ink shadow-xs ring-1 ring-line' : 'text-ink-2 hover:text-ink')}>{label}</button>
  return <div className={cx('rk grid min-w-0 gap-4 p-5 max-md:p-4', surface)}>
    <header className="flex flex-wrap items-end justify-end gap-x-6 gap-y-3">
      <div className="flex flex-wrap items-end gap-2.5">
        {SHOW_TEST && <div className="inline-flex h-9 items-center gap-0.5 rounded-ctl border border-line bg-surface-2 p-0.5" role="group" aria-label="Loại bảng xếp hạng">{seg('ads', 'Ads')}{seg('test', 'Test')}</div>}
        <label className={rankField}>Tháng<input aria-label="Tháng" type="month" required value={month} onChange={e => setMonth(e.target.value)} className={cx(control, 'w-40 normal-case tracking-normal tabular-nums')}/></label>
      </div>
    </header>
    {kind === 'ads' || !SHOW_TEST ? <AdsLeaderboard viewer={viewer} month={month} limit={limit} /> : <TestLeaderboard viewer={viewer} month={month} limit={limit} />}
  </div>
}

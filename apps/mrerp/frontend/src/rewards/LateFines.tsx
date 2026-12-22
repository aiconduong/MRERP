// User 19/12/2026: late fines of a month go straight into "Quỹ trà sữa", and only that fund, on the 1st of the next month.
// Late 1 and 2 are free, late 3 is 80.000đ, each next one doubles, up to late 10. The server counts; this only shows.
// The fund's card carries one line (LateFineLine); the list of people opens from it (LateFines).
import { useEffect, useState } from 'react'
import { request } from '../api'
import { AppIcon } from '../components/AppIcon'
import { Badge, Notice, Skeleton, control, td, th } from '../ui/kit'
import { cx } from '../ui/tw'
import { vnd } from './StarWallets'

type Row = { uuid: string; employee_code: string; display_name: string; team_name: string | null; late: number; fine: number }
/** fund_uuid = the fund the fines go into; null while there is no "Quỹ trà sữa". */
export type LateFineMonth = { month: string; start: string; fund_uuid: string | null; fund_name: string | null; posted_at: string | null; post_on: string; total: number; ladder: { nth: number; fine: number }[]; people: Row[] }

const ddmm = (iso: string) => `${iso.slice(8, 10)}/${iso.slice(5, 7)}`
const thisMonth = () => new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Ho_Chi_Minh', year: 'numeric', month: '2-digit' }).format(new Date()).slice(0, 7)
export const loadLateFines = (month = thisMonth()) => request<LateFineMonth>(`/api/v1/rewards/funds/late-fines/?month=${month}`)

/** One line on the fund's card: this month's fines so far. */
export function LateFineLine({ now, onOpen }: { now: LateFineMonth; onOpen: () => void }) {
  return <button type="button" onClick={onOpen} className="mt-3 flex w-full cursor-pointer items-center justify-between gap-2 rounded-ctl! border border-line bg-surface-2 px-3 py-2 text-left text-[13px] hover:border-line-2 focus-visible:shadow-ring focus-visible:outline-none!">
    <span className="min-w-0"><span className="block text-ink-2">Phạt đi muộn tháng {Number(now.month.slice(5))}</span><span className="block text-xs text-ink-3 tabular-nums">{now.people.length} người · cộng ngày {ddmm(now.post_on)}</span></span>
    <span className="flex shrink-0 items-center gap-1 font-semibold text-ink tabular-nums">+{vnd(now.total)}<AppIcon name="chevronRight" size={14}/></span>
  </button>
}

export function LateFines({ first }: { first: LateFineMonth }) {
  const [month, setMonth] = useState(first.month), [data, setData] = useState<LateFineMonth | null>(first), [failed, setFailed] = useState('')
  useEffect(() => {
    if (month === first.month) { setData(first); setFailed(''); return }
    let live = true
    setData(null); setFailed('')
    loadLateFines(month).then(d => { if (live) setData(d) }).catch(e => { if (live) setFailed(e instanceof Error ? e.message : 'Không tải được tiền phạt.') })
    return () => { live = false }
  }, [month, first])
  const num = 'text-right tabular-nums'
  return <div className="late-fines grid min-w-0 gap-4">
    <div className="flex flex-wrap items-center justify-between gap-2">
      <input type="month" className={cx(control, 'w-40! shrink-0')} aria-label="Tháng phạt đi muộn" data-dialog-focus min={first.start} max={thisMonth()} value={month} onChange={e => e.target.value && setMonth(e.target.value)}/>
      {data && (data.posted_at ? <Badge tone="active">Đã cộng vào quỹ {ddmm(data.posted_at)}</Badge> : <Badge tone="probation">Cộng vào quỹ ngày {ddmm(data.post_on)}</Badge>)}
    </div>
    {failed ? <Notice>{failed}</Notice> : !data ? <Skeleton className="h-40 rounded-card"/> : <>
      <ul className="m-0 flex list-none flex-wrap gap-1.5 p-0" aria-label="Mức phạt">
        <li className="rounded-full border border-line bg-surface-2 px-2.5 py-1 text-xs text-ink-3">Lần 1–{data.ladder[0].nth - 1} <strong className="font-semibold text-ink-2">0đ</strong></li>
        {data.ladder.map(s => <li key={s.nth} className="rounded-full border border-line bg-surface-2 px-2.5 py-1 text-xs text-ink-3 tabular-nums">Lần {s.nth} <strong className="font-semibold text-ink">{vnd(s.fine)}</strong></li>)}
      </ul>
      {!data.people.length ? <p className="m-0 rounded-card border border-dashed border-line-2 py-8 text-center text-sm text-ink-3">Không ai bị phạt.</p>
        : <div className="max-h-[50vh] overflow-auto rounded-card border border-line"><table className="w-full border-collapse">
          <thead><tr><th className={th}>Nhân sự</th><th className={th}>Team</th><th className={cx(th, 'text-right!')}>Số lần muộn</th><th className={cx(th, 'text-right!')}>Tiền phạt</th></tr></thead>
          <tbody>{data.people.map(p => <tr key={p.uuid}>
            <td className={td}><span className="font-medium text-ink">{p.display_name}</span> <small className="text-xs text-ink-3">{p.employee_code}</small></td>
            <td className={td}>{p.team_name ?? '—'}</td><td className={cx(td, num)}>{p.late}</td><td className={cx(td, num, 'font-semibold text-ink')}>{vnd(p.fine)}</td></tr>)}
            <tr><td className={cx(td, 'border-b-0 font-semibold text-ink')} colSpan={3}>Tổng</td><td className={cx(td, num, 'border-b-0 font-semibold text-ink')}>{vnd(data.total)}</td></tr>
          </tbody></table></div>}
    </>}
  </div>
}

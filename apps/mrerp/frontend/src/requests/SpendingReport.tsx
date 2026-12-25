import { useEffect, useState } from 'react'
import type { ReactNode } from 'react'
import { api } from '../api'
import type { ApprovalTotals, ApprovalWeek } from '../types'
import { EmptyState, Notice, Segmented, buttonClass, control, surface, td, th } from '../ui/kit'
import { cx } from '../ui/tw'
import { dayMonth, errorText, localToday, money } from './format'
import { ListSkeleton } from './ui'

const GROUPS = [['by_requester', 'Theo người'], ['by_kind', 'Theo loại'], ['by_beneficiary', 'Theo Team thụ hưởng']] as const
type Group = (typeof GROUPS)[number][0]
const HEAD: Record<Group, string> = { by_requester: 'Người tạo', by_kind: 'Loại', by_beneficiary: 'Team thụ hưởng' }
const right = 'text-right whitespace-nowrap tabular-nums'
const table = 'w-full border-separate border-spacing-0'
const field = 'grid gap-1 text-[13px] font-medium text-ink-2'

/** The answer to the newest question only: a slow earlier one never replaces it. */
function useReport<T>(ask: () => Promise<T>, key: string | null) {
  const [state, setState] = useState<{ key: string; data?: T; error?: string } | null>(null)
  useEffect(() => {
    if (key === null) return
    let live = true
    ask().then(data => live && setState({ key, data }), reason => live && setState({ key, error: errorText(reason, 'Không tải được báo cáo chi.') }))
    return () => { live = false }
    // eslint-disable-next-line react-hooks/exhaustive-deps -- `key` stands for the question
  }, [key])
  return state?.key === key ? state : null
}

function Shell({ controls, total, children }: { controls: ReactNode; total: number | null; children: ReactNode }) {
  return <div className={cx(surface, 'min-w-0 overflow-hidden')}>
    <div className="flex flex-wrap items-end justify-between gap-3 border-b border-line px-5 py-4 max-sm:px-4">{controls}
      <p className="grid gap-0.5 text-right max-sm:w-full max-sm:text-left"><span className="text-[13px] text-ink-3">Đã chi</span>
        <strong className="text-[22px] leading-tight font-semibold text-ink tabular-nums">{total === null ? '…' : money(total)}</strong></p></div>
    {children}
  </div>
}

/** ADR-0211: what the purchases of one month cost, three ways. */
export function MonthTotals() {
  const [month, setMonth] = useState(() => localToday().slice(0, 7))
  const [group, setGroup] = useState<Group>('by_requester')
  const valid = /^\d{4}-\d{2}$/.test(month)
  const report = useReport<ApprovalTotals>(() => api.approvalTotals(month), valid ? month : null)
  const data = report?.data, rows = data?.[group] ?? []
  return <Shell total={data?.total ?? null} controls={<label className={field}>Tháng<input className={control} type="month" value={month} onChange={e => setMonth(e.target.value)}/></label>}>
    <div className="overflow-x-auto border-b border-line px-5 py-3 whitespace-nowrap max-sm:px-4 [&_button]:shrink-0"><Segmented label="Cách xem" value={group} options={GROUPS} onChange={setGroup}/></div>
    {report?.error ? <div className="p-4"><Notice>{report.error}</Notice></div> : !valid ? <EmptyState icon="calendar" title="Chọn tháng"/> : !data ? <ListSkeleton rows={4}/>
      : !rows.length ? <EmptyState icon="coins" title="Chưa có khoản chi nào trong tháng này"/>
      : <div className="overflow-x-auto"><table className={cx(table, 'min-w-[560px]')}>
        <thead><tr><th scope="col" className={cx(th, 'pl-5')}>{HEAD[group]}</th>{['Số đơn', 'Tổng chi', 'Chi trước', 'Bill lệch'].map(h => <th key={h} scope="col" className={cx(th, 'text-right last:pr-5')}>{h}</th>)}</tr></thead>
        <tbody>{rows.map(r => <tr key={r.key}><td className={cx(td, 'pl-5 font-medium text-ink')}>{r.label}</td><td className={cx(td, right)}>{r.count}</td>
          <td className={cx(td, right, 'font-semibold text-ink')}>{money(r.total)}</td><td className={cx(td, right, r.prepaid > 0 && 'font-semibold text-ink')}>{r.prepaid}</td>
          <td className={cx(td, right, 'pr-5', r.mismatched > 0 && 'font-semibold text-ink')}>{r.mismatched}</td></tr>)}</tbody>
      </table></div>}
  </Shell>
}

/** ADR-0211: every purchase paid in one week, Monday to Sunday, and the same list as an Excel file. */
export function WeekSpending() {
  const [picked, setPicked] = useState<string | null>(null)
  // The server picks the last finished week first. Browsers without a week picker give a text box: wait for a whole week.
  const valid = picked === null || /^\d{4}-W\d{2}$/.test(picked)
  const report = useReport<ApprovalWeek>(() => api.approvalWeek(picked ?? ''), valid ? picked ?? '' : null)
  const data = report?.data
  return <Shell total={data?.total ?? null} controls={<div className="flex flex-wrap items-end gap-2">
    <label className={field}>Tuần<input className={control} type="week" placeholder="2026-W52" value={picked ?? data?.week ?? ''} onChange={e => setPicked(e.target.value)}/></label>
    {data && data.results.length > 0 && <a className={buttonClass('primary')} href={`/api/v1/approvals/report/week.xlsx?week=${data.week}`}>Tải Excel</a>}</div>}>
    {data && <p className="border-b border-line bg-surface-2/60 px-5 py-2 text-[13px] text-ink-3 tabular-nums max-sm:px-4">Thứ Hai {dayMonth(data.from)} đến Chủ nhật {dayMonth(data.to)}, tính theo ngày chi · {data.results.length} khoản</p>}
    {report?.error ? <div className="p-4"><Notice>{report.error}</Notice></div> : !valid ? <EmptyState icon="calendar" title="Chọn tuần"/> : !data ? <ListSkeleton rows={4}/>
      : !data.results.length ? <EmptyState icon="coins" title="Tuần này không có khoản chi nào"/>
      : <div className="overflow-x-auto"><table className={cx(table, 'min-w-[860px]')}>
        <thead><tr>{['Ngày', 'Mã', 'Loại', 'Người tạo', 'Team', 'Quỹ', 'VAT', 'Đã chi'].map(h => <th key={h} scope="col" className={cx(th, 'first:pl-5 last:pr-5 last:text-right')}>{h}</th>)}</tr></thead>
        <tbody>{data.results.map(r => <tr key={r.uuid}><td className={cx(td, 'pl-5 tabular-nums')}>{dayMonth(r.date).slice(0, 5)}</td><td className={cx(td, 'font-mono text-xs whitespace-nowrap')}>{r.code}</td>
          <td className={td}>{r.kind_label}</td><td className={cx(td, 'font-medium text-ink')}>{r.requester}</td><td className={td}>{r.team ?? '—'}</td><td className={td}>{r.fund ?? '—'}</td>
          <td className={td}>{r.has_vat === null ? 'Chưa ghi' : r.has_vat ? 'Có' : 'Không'}</td><td className={cx(td, right, 'pr-5 font-semibold text-ink')}>{money(r.amount)}</td></tr>)}</tbody>
        <tfoot><tr><th scope="row" colSpan={7} className="h-12 px-5 text-left text-sm font-semibold text-ink">Tổng</th><td className={cx(right, 'h-12 px-4 pr-5 text-sm font-semibold text-ink')}>{money(data.total)}</td></tr></tfoot>
      </table></div>}
  </Shell>
}

import type { ApprovalRequest } from '../types'
import { EmptyState, td, th } from '../ui/kit'
import { cx } from '../ui/tw'
import { due, money, statusText, typeLine } from './format'
import { LevelBadge, StatusBadge, dueTone } from './ui'

const WEEKDAY = ['Chủ nhật', 'Thứ 2', 'Thứ 3', 'Thứ 4', 'Thứ 5', 'Thứ 6', 'Thứ 7']

/** The request table: sticky header, one row per request (Enter/Space opens it), optional day separators. */
export function RequestLedger({ rows, selected, onSelect, groupByDay = false, empty }: {
  rows: ApprovalRequest[]; selected: string | null; onSelect: (uuid: string) => void; groupByDay?: boolean; empty: { title: string; text: string }
}) {
  if (!rows.length) return <EmptyState icon="requests" title={empty.title} description={empty.text}/>
  return <table className="w-full min-w-[640px] border-separate border-spacing-0">
    <thead><tr>
      <th scope="col" className={cx(th, 'pl-5')}>Yêu cầu</th><th scope="col" className={th}>Trạng thái</th><th scope="col" className={th}>Ngày cần</th>
      <th scope="col" className={cx(th, 'text-right')}>Số tiền</th><th scope="col" className={cx(th, 'pr-5 max-sm:hidden')}>Mức độ</th>
    </tr></thead>
    <tbody>
      {rows.map((item, index) => {
        const sent = new Date(item.sent_at)
        const key = sent.toDateString()
        const header = groupByDay && (index === 0 || new Date(rows[index - 1].sent_at).toDateString() !== key)
        const d = due(item)
        const picked = item.uuid === selected
        return [
          header && <tr key={`d-${key}`}><td colSpan={5} className="border-b border-line bg-surface-2/60 px-5 py-1.5 text-xs font-medium text-ink-3">{WEEKDAY[sent.getDay()]}, <span className="tabular-nums">{sent.toLocaleDateString('vi-VN')}</span></td></tr>,
          <tr key={item.uuid} aria-selected={picked} tabIndex={0}
            className={cx('group cursor-pointer outline-none transition-colors duration-100 focus-visible:bg-surface-2', picked ? 'bg-primary-transparent' : 'hover:bg-surface-2')}
            onClick={() => onSelect(item.uuid)} onKeyDown={event => { if (event.key === 'Enter' || event.key === ' ') { event.preventDefault(); onSelect(item.uuid) } }}>
            <td className={cx(td, 'relative h-auto py-3 pl-5')}>
              {picked && <span className="absolute inset-y-0 left-0 w-0.5 bg-primary" aria-hidden="true"/>}
              <strong className="block max-w-[420px] truncate text-sm font-semibold text-ink">{item.title}</strong>
              <small className="block max-w-[420px] truncate text-xs text-ink-3"><span className="font-mono">{item.code}</span> · {typeLine(item)} · {item.requester.name}</small>
            </td>
            <td className={td}><StatusBadge status={item.status}>{statusText(item)}</StatusBadge></td>
            <td className={cx(td, 'whitespace-nowrap tabular-nums', dueTone(d.tone))}>{d.text}</td>
            <td className={cx(td, 'text-right font-semibold whitespace-nowrap text-ink tabular-nums')}>{item.amount ? money(item.amount) : <span className="font-normal text-ink-3">—</span>}</td>
            <td className={cx(td, 'pr-5 max-sm:hidden')}>{item.level && <LevelBadge level={item.level}/>}</td>
          </tr>,
        ]
      })}
    </tbody>
  </table>
}

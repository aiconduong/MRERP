import type { ApprovalRequest } from '../types'
import { due, levelLabel, money, statusText, statusTone, typeLine } from './format'

const WEEKDAY = ['Chủ nhật', 'Thứ 2', 'Thứ 3', 'Thứ 4', 'Thứ 5', 'Thứ 6', 'Thứ 7']

export function RequestLedger({ rows, selected, onSelect, groupByDay = false, empty }: {
  rows: ApprovalRequest[]; selected: string | null; onSelect: (uuid: string) => void; groupByDay?: boolean; empty: { title: string; text: string }
}) {
  if (!rows.length) return <div className="rq-empty"><strong>{empty.title}</strong><p>{empty.text}</p></div>
  return <table className="rq-table">
    <thead><tr><th>Yêu cầu</th><th>Trạng thái</th><th>Ngày cần</th><th className="rq-amt">Số tiền</th><th className="rq-hide-s">Mức độ</th></tr></thead>
    <tbody>
      {rows.map((item, index) => {
        const sent = new Date(item.sent_at)
        const key = sent.toDateString()
        const header = groupByDay && (index === 0 || new Date(rows[index - 1].sent_at).toDateString() !== key)
        const d = due(item)
        return [
          header && <tr key={`d-${key}`} className="rq-day"><td colSpan={5}>{WEEKDAY[sent.getDay()]}, {sent.toLocaleDateString('vi-VN')}</td></tr>,
          <tr key={item.uuid} className="rq-row" aria-selected={item.uuid === selected} tabIndex={0}
            onClick={() => onSelect(item.uuid)} onKeyDown={event => { if (event.key === 'Enter' || event.key === ' ') { event.preventDefault(); onSelect(item.uuid) } }}>
            <td className="rq-t"><strong>{item.title}</strong><small>{item.code} · {typeLine(item)} · {item.requester.name}</small></td>
            <td><span className={`rq-st ${statusTone(item)}`}>{statusText(item)}</span></td>
            <td><span className={`rq-due ${d.tone}`}>{d.text}</span></td>
            <td className="rq-amt">{item.amount ? money(item.amount) : <span className="rq-muted">—</span>}</td>
            <td className="rq-hide-s">{item.level && <span className={`rq-chip ${item.level}`}>{levelLabel(item.level)}</span>}</td>
          </tr>,
        ]
      })}
    </tbody>
  </table>
}

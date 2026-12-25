import { useEffect, useState } from 'react'
import { api } from '../api'
import { ConfirmDialog } from '../components/ConfirmDialog'
import type { ApprovalRecurring } from '../types'
import { Button, EmptyState, Notice, surface, td, th } from '../ui/kit'
import { cx } from '../ui/tw'
import { dayMonth, errorText, money } from './format'
import { ListSkeleton } from './ui'

/** ADR-0210: purchases approved once that the app makes again every period. The server says who sees and who may stop each. */
export function RecurringList() {
  const [rows, setRows] = useState<ApprovalRecurring[] | null>(null)
  const [asking, setAsking] = useState<ApprovalRecurring | null>(null)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  useEffect(() => {
    api.approvalRecurring().then(data => setRows(data.results)).catch(reason => { setRows([]); setError(errorText(reason, 'Không tải được khoản định kỳ.')) })
  }, [])

  async function stop(item: ApprovalRecurring) {
    setBusy(true)
    setError('')
    try {
      await api.stopApprovalRecurring(item.uuid)
      setRows(list => list?.filter(r => r.uuid !== item.uuid) ?? null)
    } catch (reason) {
      setError(errorText(reason))
    } finally {
      setBusy(false)
      setAsking(null)
    }
  }

  return <div className="grid gap-4">
    {error && <Notice onClose={() => setError('')}>{error}</Notice>}
    <div className={cx(surface, 'min-w-0 overflow-x-auto')}>
      {!rows ? <ListSkeleton rows={3}/> : !rows.length ? !error && <EmptyState icon="calendar" title="Chưa có khoản định kỳ" description=""/>
        : <table className="w-full min-w-[640px] border-separate border-spacing-0">
          <thead><tr>
            <th scope="col" className={cx(th, 'pl-5')}>Khoản</th><th scope="col" className={th}>Chu kỳ</th><th scope="col" className={cx(th, 'text-right')}>Số tiền</th>
            <th scope="col" className={th}>Kỳ tới</th><th scope="col" className={th}>Người tạo</th><th scope="col" className={cx(th, 'pr-5')}><span className="sr-only">Dừng</span></th>
          </tr></thead>
          <tbody>{rows.map(item => <tr key={item.uuid}>
            <td className={cx(td, 'pl-5')}><strong className="block max-w-[420px] truncate font-semibold text-ink">{item.title}</strong></td>
            <td className={td}>{item.period === 'year' ? 'Năm' : 'Tháng'}</td>
            <td className={cx(td, 'text-right font-semibold whitespace-nowrap text-ink tabular-nums')}>{money(item.amount)}</td>
            <td className={cx(td, 'whitespace-nowrap tabular-nums')}>{item.period === 'year' ? dayMonth(item.next_due) : dayMonth(item.next_due).slice(0, 5)}</td>
            <td className={td}>{item.requester.name}</td>
            <td className={cx(td, 'pr-5 text-right')}>{item.can_stop && <Button size="sm" variant="danger-soft" aria-label={`Dừng ${item.title}`} onClick={() => setAsking(item)}>Dừng</Button>}</td>
          </tr>)}</tbody>
        </table>}
    </div>
    {asking && <ConfirmDialog title="Dừng khoản này?" message="Đơn đã tạo vẫn giữ." confirmLabel="Dừng" busyLabel="Đang dừng…" icon="shield" busy={busy} onCancel={() => setAsking(null)} onConfirm={() => void stop(asking)}/>}
  </div>
}

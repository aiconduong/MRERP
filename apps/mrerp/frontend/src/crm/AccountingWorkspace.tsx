import type { ReactNode } from 'react'
import { money, dateLabel, type CRMContext, type CRMRecord } from './crm-api'
import { Badge, Button, EmptyState, PageHeader, SearchField, Select, Skeleton, StatCard, surface } from '../ui/kit'
import { cx } from '../ui/tw'
import { control } from '../ui/kit'
import { kitRoot, denseTh, denseTd, num, linkButton } from './ops-ui'

type Filters = { search: string; from: string; to: string; team: string; employee: string; source: string; product: string; status: string; ordering: string }

/**
 * Đối soát COD on the kit (local Dreams + Tailwind branch). Same data, filters, labels and actions as the shared CRM
 * ledger it replaces; only the look changes. The table stays dense: sticky header, tabular money, status badges.
 */
export function AccountingWorkspace({ context, filters, filter, reset, rows, count, page, setPage, loading, canWrite, onImport, onOpenRow, exportHref, history }: {
  context: CRMContext; filters: Filters; filter: (key: keyof Filters, value: string) => void; reset: () => void
  rows: CRMRecord[]; count: number; page: number; setPage: (update: (page: number) => number) => void
  loading: boolean; canWrite: boolean; onImport: () => void; onOpenRow: (row: CRMRecord, trigger?: HTMLElement) => void
  exportHref: string; history: ReactNode
}) {
  const pending = rows.filter((row) => !row.confirmed_at).length
  const received = rows.reduce((sum, row) => sum + (Number(row.received) || 0), 0)
  const filtered = Object.entries(filters).some(([key, value]) => key !== 'ordering' && value)
  const pages = Math.ceil(count / 50)
  return <section className="tw grid gap-5 pb-12" {...kitRoot}>
    <PageHeader title="Đối soát COD"
      actions={canWrite ? <Button variant="primary" icon="upload" onClick={onImport}>Nhập Excel</Button> : undefined}/>

    <div className="grid grid-cols-3 gap-4 max-lg:grid-cols-1 max-sm:gap-2.5">
      <StatCard icon="receipt" label="Bản ghi" tone="primary" loading={loading} value={count} hint={`Trang ${page}${pages > 1 ? ` / ${pages}` : ''}`}/>
      <StatCard icon="bell" label="Cần kiểm tra" tone="warning" loading={loading} value={pending} hint="Trong trang đang xem"/>
      <StatCard icon="coins" label="Thực chuyển" tone="success" loading={loading} value={money(String(received))} hint="Tổng của trang đang xem"/>
    </div>

    <div className={cx(surface, 'min-w-0 overflow-hidden')}>
      <section className="flex flex-wrap items-end gap-3 border-b border-line px-4 py-3" id="crm-order-filters" aria-label="Bộ lọc CRM">
        <label className="grid min-w-56 flex-1 gap-1.5 text-[13px] font-medium text-ink">Tìm kiếm<SearchField type="search" value={filters.search} placeholder="Mã đơn, sản phẩm, vận đơn…" onChange={(event) => filter('search', event.target.value)}/></label>
        <label className="grid gap-1.5 text-[13px] font-medium text-ink">Từ ngày<input className={cx(control, 'w-40')} type="date" value={filters.from} onChange={(event) => filter('from', event.target.value)}/></label>
        <label className="grid gap-1.5 text-[13px] font-medium text-ink">Đến ngày<input className={cx(control, 'w-40')} type="date" value={filters.to} onChange={(event) => filter('to', event.target.value)}/></label>
        <label className="grid gap-1.5 text-[13px] font-medium text-ink">Team<Select value={filters.team} onChange={(event) => filter('team', event.target.value)} className="w-44"><option value="">Tất cả được xem</option>{context.teams.map((team) => <option key={team.uuid} value={team.uuid}>{team.name}</option>)}</Select></label>
        <label className="grid gap-1.5 text-[13px] font-medium text-ink">Đối soát<Select value={filters.status} onChange={(event) => filter('status', event.target.value)} className="w-40"><option value="">Tất cả</option><option value="pending">Cần kiểm tra</option><option value="confirmed">Đã xác nhận</option></Select></label>
        <Button variant="ghost" icon="returned" onClick={reset}>Đặt lại</Button>
      </section>

      <div className="flex flex-wrap items-center justify-between gap-3 border-b border-line px-4 py-2.5">
        <strong className="text-[13px] font-semibold text-ink tabular-nums">{count} bản ghi</strong>
        <div className="flex items-center gap-2">
          <Select aria-label="Sắp xếp" value={filters.ordering} onChange={(event) => filter('ordering', event.target.value)} className="h-8 text-[13px]"><option value="-date">Ngày mới nhất</option><option value="date">Ngày cũ nhất</option><option value="code">Mã A–Z</option><option value="-code">Mã Z–A</option></Select>
          <a className="inline-flex h-8 items-center gap-1.5 rounded-ctl border border-line-2 bg-surface px-2.5 text-[13px] font-medium text-ink no-underline shadow-xs hover:bg-surface-2" href={exportHref}>Xuất Excel</a>
        </div>
      </div>

      {loading ? <div role="status" aria-label="Đang tải dữ liệu…" className="grid gap-3 p-4">{Array.from({ length: 6 }, (_, index) => <Skeleton key={index} className="h-9"/>)}</div>
        : rows.length ? <div className="max-h-[calc(100vh-360px)] min-h-60 overflow-auto max-md:max-h-none" role="region" aria-label="Bảng dữ liệu CRM, cuộn để xem thêm" tabIndex={0}>
          <table className="w-full min-w-[760px] border-separate border-spacing-0">
            <caption className="sr-only">Đối soát COD</caption>
            <thead><tr><th className={denseTh}>Mã / Ngày</th><th className={denseTh}>Vận đơn / Kho vận</th><th className={denseTh}>Kỳ / Đơn khớp</th><th className={cx(denseTh, 'text-right')}>Thực chuyển</th><th className={denseTh}>Đối soát</th></tr></thead>
            <tbody>{rows.map((row) => <tr key={row.uuid} className="cursor-pointer transition-colors hover:bg-surface-2" onClick={() => onOpenRow(row)}>
              <td className={denseTd}><button className={linkButton} aria-label={`Xem ${row.code}`} onClick={(event) => { event.stopPropagation(); onOpenRow(row, event.currentTarget) }}>{row.code}</button><small className="block text-xs text-ink-3">{dateLabel(row.date)}</small></td>
              <td className={denseTd}><span className="text-ink">{row.waybill}</span><small className="block text-xs text-ink-3">{row.carrier}</small></td>
              <td className={denseTd}><span className="text-ink">{row.period}</span><small className="block text-xs text-ink-3">{row.order_code || 'Chưa xác nhận khớp'}</small></td>
              <td className={cx(denseTd, num, 'font-medium text-ink')}>{money(row.received)}</td>
              <td className={denseTd}><Badge tone={row.confirmed_at ? 'official' : 'probation'}>{row.status}</Badge></td>
            </tr>)}</tbody>
          </table>
        </div>
        : <div className="empty"><EmptyState icon="coins" title={filtered ? 'Không có kết quả phù hợp' : 'Chưa có dữ liệu'}
            description={canWrite ? 'Tải mẫu và nhập Excel.' : 'Dữ liệu trong phạm vi của bạn sẽ xuất hiện sau khi người phụ trách nhập và phân công.'}
            action={canWrite ? <Button size="sm" variant="primary" icon="upload" onClick={onImport}>Nhập Excel đầu tiên</Button> : undefined}/></div>}

      {count > 50 && <div className="flex items-center justify-between gap-3 border-t border-line px-4 py-2.5 text-[13px] text-ink-2"><span className="tabular-nums">Trang {page} / {pages}</span><div className="flex gap-2"><Button size="sm" disabled={page <= 1} onClick={() => setPage((value) => value - 1)}>Trước</Button><Button size="sm" disabled={page * 50 >= count} onClick={() => setPage((value) => value + 1)}>Sau</Button></div></div>}
    </div>
    {history && <div className="crm-legacy">{history}</div>}
  </section>
}

import { useState } from 'react'
import { useRanking } from './useRanking'
import { MetricTabs, Podium, RankAvatar, RankMedal, RefreshButton } from './RankingParts'
import { matchesSearch, tierGap, tierLabel } from './ranking-utils'
import { cx } from '../ui/tw'
import { Badge, Button, EmptyState, Notice, Skeleton } from '../ui/kit'

// ADR-0160: the server sends 100M tiers (sales_tier, ad_cost_tier, profit_tier), never exact money, and ranks each tab.
type Row = { employee_uuid: string; employee_code: string; display_name: string; rank: number | null; has_sales: boolean; sales_tier: string | null; ad_cost_tier: string | null; profit_tier: string | null; loss: boolean; ratio: string | null; complete: boolean; teams: { team_uuid: string; team_name: string; sales_tier: string | null; ad_cost_tier: string | null }[] }
type Metric = 'sales' | 'profit' | 'ratio'
const pct = (v: number) => `${v.toLocaleString('vi-VN', { maximumFractionDigits: 2 })}%`
const tierOf = (t: string | null) => t === null ? null : Number(t)
const METRICS: Record<Metric, { label: string; sort: string; of: (r: Row) => number | null; show: (r: Row) => string; asc?: boolean; gap: (d: number) => string }> = {
  sales: { label: 'Doanh số', sort: 'revenue', of: r => tierOf(r.sales_tier), show: r => tierLabel(r.sales_tier), gap: tierGap },
  profit: { label: 'Doanh số − CPQC', sort: 'profit', of: r => r.loss ? -1 : tierOf(r.profit_tier), show: r => tierLabel(r.profit_tier, { loss: r.loss }), gap: tierGap },
  ratio: { label: '%CPQC tốt nhất', sort: 'ratio', of: r => r.ratio === null ? null : Number(r.ratio), show: r => r.ratio === null ? '—' : pct(Number(r.ratio)), asc: true, gap: d => d <= 0 ? 'Bằng #1' : `+${d.toLocaleString('vi-VN', { maximumFractionDigits: 2 })} điểm` },
}
const grid = 'grid grid-cols-[48px_minmax(170px,1.2fr)_130px_120px_84px] items-center gap-3 max-[900px]:grid-cols-[40px_minmax(0,1fr)_auto] max-[900px]:gap-2'

// Bảng tin's "Top doanh số" (ADR-0135) is the first three rows of this board: Ads · API trực tiếp · by revenue.
export function AdsLeaderboard({ viewer, month, limit = 15 }: { viewer?: string; month: string; limit?: number }) {
  // User 18/12/2026: no source picker, search or %CPQC tốt nhất on prod; the board always reads API trực tiếp.
  const source = 'facebook_sheet'
  const search = ''
  const [metric, setMetric] = useState<Metric>('sales')
  const M = METRICS[metric]
  const sort = M.sort
  const { data, error, status, busy, refresh } = useRanking<{ results: Row[] }>(
    month ? `/api/v1/crm/rewards-leaderboard/?${new URLSearchParams({ month, report_source: source, sort })}` : null,
    month && source === 'facebook_sheet' ? `/api/v1/rewards/ranking-snapshot/?${new URLSearchParams({ month, kind: 'ads', sort })}` : null,
  )
  const rows = data?.results
  const teamOf = (row: Row) => row.teams.map(team => team.team_name).join(', ')
  // Only people with sales take a place (as before); the server's order is kept, places renumbered without the rest.
  const ordered = (rows ?? []).filter(row => row.rank !== null && row.has_sales && M.of(row) !== null).sort((a, b) => a.rank! - b.rank!)
  const place = new Map<string, number>()
  ordered.forEach((row, i) => place.set(row.employee_uuid, i > 0 && row.rank === ordered[i - 1].rank ? place.get(ordered[i - 1].employee_uuid)! : i + 1))
  const shown = ordered.slice(0, limit).filter(row => matchesSearch(search, row.display_name, row.employee_code, teamOf(row)))
  return <section className="rk-board grid min-w-0 gap-4">
    <div className="flex flex-wrap items-end gap-2.5 border-t border-line pt-4">
      <MetricTabs value={metric} onChange={setMetric} options={(Object.keys(METRICS) as Metric[]).filter(k => k !== 'ratio').map(k => [k, METRICS[k].label])}/>
      <RefreshButton busy={busy} onClick={refresh} />
    </div>
    {error && <Notice><span className="flex flex-wrap items-center justify-between gap-2">{error}<Button size="xs" variant="danger-soft" onClick={refresh} disabled={busy}>Thử lại</Button></span></Notice>}
    {status && <p className="inline-flex items-center gap-2 text-[13px] text-ink-3" role="status"><span className="size-1.5 animate-pulse rounded-full bg-info"/>{status}</p>}
    {!month ? <EmptyState icon="calendar" title="Chọn tháng để xem bảng Ads."/> : !rows ? (error ? null : <div className="grid gap-3" role="status"><span className="sr-only">Đang tải bảng Ads…</span><Skeleton className="h-64 rounded-card"/><Skeleton className="h-64 rounded-card"/></div>) : !rows.length ? <EmptyState icon="chart" title="Chưa có dữ liệu Ads trong tháng này."/> : <>
      {!search && <Podium title={`Top 3 · ${M.label}`} entries={ordered.slice(0, 3).map(row => ({ key: row.employee_uuid, rank: place.get(row.employee_uuid)!, name: row.display_name, team: teamOf(row), value: M.show(row), label: M.label, mine: row.employee_uuid === viewer, sub: metric === 'ratio' ? `Doanh số ${tierLabel(row.sales_tier)}` : `%CPQC ${row.ratio === null ? '—' : pct(Number(row.ratio))}` }))} />}
      <div className="rk-list overflow-hidden rounded-card border border-line bg-surface" role="region" aria-label="Bảng xếp hạng Ads toàn công ty">
        <div className={cx(grid, 'border-b border-line bg-surface-2 px-4 py-2 text-[11.5px] font-medium text-ink-3')} aria-hidden="true">
          <span>Hạng</span><span>Nhân sự</span><span className="text-right">{M.label}</span><span className="text-right max-[900px]:hidden">{metric === 'ratio' ? 'Doanh số' : 'CPQC'}</span><span className="text-right max-[900px]:hidden">{metric === 'ratio' ? 'CPQC' : '%CPQC'}</span>
        </div>
        <ol className="m-0 list-none p-0">{shown.map(row => {
          const mine = row.employee_uuid === viewer, rank = place.get(row.employee_uuid) ?? null
          return <li key={row.employee_uuid} className={cx(grid, 'border-b border-line px-4 py-2.5 transition-colors last:border-b-0 hover:bg-surface-2', rank !== null && rank <= 3 && 'bg-[color-mix(in_srgb,var(--color-primary)_3%,var(--color-surface))]', mine && 'is-mine bg-primary-transparent hover:bg-primary-transparent')}>
            <span className="flex items-center"><RankMedal rank={rank}/></span>
            <span className="flex min-w-0 items-center gap-2.5">
              <span className="max-sm:hidden"><RankAvatar name={row.display_name} seed={row.employee_uuid}/></span>
              <span className="grid min-w-0 leading-tight"><span className="flex min-w-0 items-center gap-1.5"><b className="truncate text-[13px] font-semibold text-ink">{row.display_name}</b>{mine && <Badge tone="primary" dot={false}>Bạn</Badge>}</span>
                <small className="truncate text-[11px] text-ink-3"><span className="font-mono">{row.employee_code}</span> · {teamOf(row) || '—'}{!row.complete && ' · Tạm tính'}</small></span>
            </span>
            <b className="text-right text-[13px] font-semibold text-ink tabular-nums">{M.show(row)}</b>
            <span className="text-right text-[13px] text-ink-2 tabular-nums max-[900px]:hidden">{metric === 'ratio' ? tierLabel(row.sales_tier) : tierLabel(row.ad_cost_tier, { sales: false })}</span>
            <span className="text-right text-[13px] text-ink-2 tabular-nums max-[900px]:hidden">{metric === 'ratio' ? tierLabel(row.ad_cost_tier, { sales: false }) : row.ratio === null ? '—' : pct(Number(row.ratio))}</span>
          </li>
        })}</ol>
        <p className="m-0 border-t border-line bg-surface-2 px-4 py-2 text-[12px] text-ink-3">Hiển thị top {limit}</p>
        {!shown.length && <EmptyState title={`Không có ai khớp “${search}”.`} description="Thử tên, mã nhân sự hoặc Team khác."/>}
      </div>
    </>}
  </section>
}

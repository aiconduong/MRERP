import { useState } from 'react'
import { useRanking } from './useRanking'
import { Podium, RankAvatar, RankMedal, RefreshButton, rankField } from './RankingParts'
import { matchesSearch, money } from './ranking-utils'
import { cx } from '../ui/tw'
import { Badge, Button, EmptyState, Notice, SearchField, Skeleton } from '../ui/kit'

type Row = { employee_uuid: string; employee_code: string; display_name: string; rank: number; win_count: number; test_cost?: number | null; cost_per_win?: number | null; teams: { team_uuid: string; team_name: string; win_count: number }[] }
type Ranking = { results: Row[]; configured: boolean; pending_count: number; total_wins: number; updated_at: string }
const grid = 'grid grid-cols-[48px_minmax(170px,1.2fr)_90px_130px_130px] items-center gap-3 max-[900px]:grid-cols-[40px_minmax(0,1fr)_auto_auto] max-[900px]:gap-2'

/**
 * User 16/12/2026: "làm thêm cả bảng test (lấy dữ liệu từ trello của công ty, phân hạng dựa trên mã win, nếu cùng mã win
 * thì phân dựa trên chi phí thấp)". The server ranks (ADR-0048 + cost per win code); this screen only shows the order.
 */
export function TestLeaderboard({ viewer, month, limit = 15 }: { viewer?: string; month: string; limit?: number }) {
  const [search, setSearch] = useState('')
  const { data, error, status, busy, refresh } = useRanking<Ranking>(
    month ? `/api/v1/rewards/test-leaderboard/?${new URLSearchParams({ month })}` : null,
    month ? `/api/v1/rewards/ranking-snapshot/?${new URLSearchParams({ month, kind: 'test' })}` : null,
  )
  const teamOf = (row: Row) => row.teams.map(team => team.team_name).join(', ')
  const rows = data?.results ?? []
  const shown = rows.slice(0, limit).filter(row => matchesSearch(search, row.display_name, row.employee_code, teamOf(row)))
  const perWin = (row: Row) => row.cost_per_win === null || row.cost_per_win === undefined ? '—' : money(row.cost_per_win)
  return <section className="rk-board test-leaderboard grid min-w-0 gap-4">
    <div className="flex flex-wrap items-end gap-2.5 border-t border-line pt-4">
      <div className={cx(rankField, 'min-w-0 flex-[1_1_220px] md:max-w-xs')}><span aria-hidden="true">Tìm</span><SearchField aria-label="Tìm" value={search} placeholder="Nhân sự hoặc Team" onChange={e => setSearch(e.target.value)} className="normal-case tracking-normal"/></div>
      <RefreshButton busy={busy} onClick={refresh} />
    </div>
    {error && <Notice><span className="flex flex-wrap items-center justify-between gap-2">{error}<Button size="xs" variant="danger-soft" onClick={refresh} disabled={busy}>Thử lại</Button></span></Notice>}
    {status && <p className="inline-flex items-center gap-2 text-[13px] text-ink-3" role="status"><span className="size-1.5 animate-pulse rounded-full bg-info"/>{status}</p>}
    {!month ? <EmptyState icon="calendar" title="Chọn tháng để xem bảng Test."/> : !data ? (error ? null : <div className="grid gap-3" role="status"><span className="sr-only">Đang tải bảng Test…</span><Skeleton className="h-64 rounded-card"/></div>) : <>
      {data.pending_count > 0 && <p className="inline-flex h-7 items-center gap-1.5 justify-self-start rounded-full bg-warning-transparent px-3 text-[13px] font-semibold text-warning ring-1 ring-warning/20 ring-inset" role="status">Cần xác nhận: {data.pending_count} mã</p>}
      {!data.configured ? <EmptyState icon="kanban" title="Chưa cấu hình bảng Trello cho tháng này."/> : !rows.length ? <EmptyState icon="goal" title="Chưa có mã win đã xác nhận."/> : <>
        {!search && <Podium title="Top 3 mã win" entries={rows.slice(0, 3).map(row => ({ key: row.employee_uuid, rank: row.rank, name: row.display_name, team: teamOf(row), value: `${row.win_count} mã win`, label: 'Mã win', mine: row.employee_uuid === viewer, sub: `${perWin(row)} / mã` }))} />}
        <div className="rk-list overflow-hidden rounded-card border border-line bg-surface" role="region" aria-label="Bảng xếp hạng Test toàn công ty">
          <div className={cx(grid, 'border-b border-line bg-surface-2 px-4 py-2 text-[11.5px] font-medium text-ink-3')} aria-hidden="true">
            <span>Hạng</span><span>Nhân sự</span><span className="text-right">Mã win</span><span className="text-right" title="Cùng số mã win thì chi phí mỗi mã thấp hơn xếp trên">Chi phí / mã</span><span className="text-right max-[900px]:hidden">Chi phí test</span>
          </div>
          <ol className="m-0 list-none p-0">{shown.map(row => {
            const mine = row.employee_uuid === viewer
            return <li key={row.employee_uuid} className={cx(grid, 'border-b border-line px-4 py-2.5 transition-colors last:border-b-0 hover:bg-surface-2', row.rank <= 3 && 'bg-[color-mix(in_srgb,var(--color-primary)_3%,var(--color-surface))]', mine && 'is-mine bg-primary-transparent hover:bg-primary-transparent')}>
              <span className="flex items-center"><RankMedal rank={row.rank}/></span>
              <span className="flex min-w-0 items-center gap-2.5">
                <span className="max-sm:hidden"><RankAvatar name={row.display_name} seed={row.employee_uuid}/></span>
                <span className="grid min-w-0 leading-tight"><span className="flex min-w-0 items-center gap-1.5"><b className="truncate text-[13px] font-semibold text-ink">{row.display_name}</b>{mine && <Badge tone="primary" dot={false}>Bạn</Badge>}</span>
                  <small className="truncate text-[11px] text-ink-3"><span className="font-mono">{row.employee_code}</span> · {row.teams.map(team => `${team.team_name}${row.teams.length > 1 ? ` (${team.win_count})` : ''}`).join(', ')}</small></span>
              </span>
              <b className="text-right text-[13px] font-semibold text-ink tabular-nums">{row.win_count}</b>
              <span className="text-right text-[13px] text-ink-2 tabular-nums">{perWin(row)}</span>
              <span className="text-right text-[13px] text-ink-2 tabular-nums max-[900px]:hidden">{row.test_cost === null || row.test_cost === undefined ? '—' : money(row.test_cost)}</span>
            </li>
          })}</ol>
          <p className="m-0 border-t border-line bg-surface-2 px-4 py-2 text-[12px] text-ink-3">Hiển thị top {limit}</p>
          <p className="m-0 flex justify-between gap-3 border-t border-line bg-surface-2 px-4 py-2.5 text-[12.5px] font-semibold text-ink-2"><span>Tổng mã win</span><span className="text-ink tabular-nums">{data.total_wins}</span></p>
          {!shown.length && <EmptyState title={`Không có ai khớp “${search}”.`} description="Thử tên, mã nhân sự hoặc Team khác."/>}
        </div>
      </>}
    </>}
  </section>
}

import { useState } from 'react'
import { useRanking } from './useRanking'
import { Podium, RankAvatar, RankBadge, RefreshButton } from './RankingParts'
import { matchesSearch } from './ranking-utils'

type Row = { employee_uuid: string; employee_code: string; display_name: string; rank: number; win_count: number; teams: { team_uuid: string; team_name: string; win_count: number }[] }
type Ranking = { results: Row[]; configured: boolean; pending_count: number; total_wins: number; updated_at: string }

export function TestLeaderboard({ viewer, month }: { viewer?: string; month: string }) {
  const [search, setSearch] = useState('')
  const { data, error, status, busy, refresh } = useRanking<Ranking>(
    month ? `/api/v1/rewards/test-leaderboard/?${new URLSearchParams({ month })}` : null,
    month ? `/api/v1/rewards/ranking-snapshot/?${new URLSearchParams({ month, kind: 'test' })}` : null,
  )
  const teamOf = (row: Row) => row.teams.map(team => team.team_name).join(', ')
  const shown = (data?.results ?? []).filter(row => matchesSearch(search, row.display_name, row.employee_code, teamOf(row)))
  return <section className="rk-board test-leaderboard">
    <div className="rk-controls">
      <label className="rk-field rk-field--search">Tìm<input type="search" value={search} placeholder="Nhân sự hoặc Team" onChange={e => setSearch(e.target.value)} /></label>
      <RefreshButton busy={busy} onClick={refresh} />
    </div>
    {error && <p className="alert alert--error" role="alert">{error}<button onClick={refresh} disabled={busy}>Thử lại</button></p>}
    {status && <p className="rk-status" role="status">{status}</p>}
    {!month ? <p className="rk-empty">Chọn tháng để xem bảng Test.</p> : !data ? (error ? null : <p className="rk-empty" role="status">Đang tải bảng Test…</p>) : <>
      {data.pending_count > 0 && <p className="rk-note" role="status">Cần xác nhận: {data.pending_count} mã</p>}
      {!data.configured ? <p className="rk-empty">Chưa cấu hình bảng Kanban cho tháng này.</p> : !data.results.length ? <p className="rk-empty">Chưa có mã win đã xác nhận.</p> : <>
        {!search && <Podium title="Top 3 mã win" entries={data.results.slice(0, 3).map(row => ({ key: row.employee_uuid, rank: row.rank, name: row.display_name, team: teamOf(row), value: row.win_count, label: 'Mã win', mine: row.employee_uuid === viewer }))} />}
        <div className="rk-table ranking-table-wrap" role="region" aria-label="Bảng xếp hạng Test toàn công ty" tabIndex={0}><table><thead><tr><th>Hạng</th><th>Nhân sự</th><th>Team</th><th>Mã win</th></tr></thead><tbody>{shown.map(row => <tr key={row.employee_uuid} className={row.employee_uuid === viewer ? 'is-mine' : undefined}><td><RankBadge rank={row.rank} /></td><th scope="row"><span className="rk-person"><RankAvatar name={row.display_name} /><span>{row.display_name}<small>{row.employee_code}</small></span></span></th><td>{row.teams.map((team, index) => <span key={team.team_uuid}>{team.team_name}{row.teams.length > 1 && ` (${team.win_count})`}{index < row.teams.length - 1 ? ', ' : ''}</span>)}</td><td>{row.win_count}</td></tr>)}</tbody><tfoot><tr><th colSpan={3}>Tổng</th><td>{data.total_wins}</td></tr></tfoot></table>
          {!shown.length && <p className="rk-empty">Không có ai khớp “{search}”.</p>}</div>
      </>}
    </>}
  </section>
}

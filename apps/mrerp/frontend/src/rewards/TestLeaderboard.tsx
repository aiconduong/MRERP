import { useState } from 'react'
import { useRanking } from './useRanking'

type Row = { employee_uuid: string; employee_code: string; display_name: string; rank: number; win_count: number; teams: { team_uuid: string; team_name: string; win_count: number }[] }
type Ranking = { results: Row[]; configured: boolean; pending_count: number; total_wins: number; updated_at: string }

export function TestLeaderboard() {
  const [month, setMonth] = useState(() => new Date().toLocaleDateString('sv-SE').slice(0, 7))
  const { data, error, status, busy, refresh } = useRanking<Ranking>(
    month ? `/api/v1/rewards/test-leaderboard/?${new URLSearchParams({ month })}` : null,
    month ? `/api/v1/rewards/ranking-snapshot/?${new URLSearchParams({ month, kind: 'test' })}` : null,
  )
  return <section className="ads-leaderboard test-leaderboard">
    <div className="ranking-toolbar"><h3>Test · Toàn công ty</h3><label>Tháng<input aria-label="Tháng" type="month" required value={month} onChange={e => setMonth(e.target.value)} /></label><button className="secondary-button" onClick={refresh} disabled={busy}>Làm mới</button></div>
    {error && <p className="alert alert--error" role="alert">{error}<button onClick={refresh} disabled={busy}>Thử lại</button></p>}
    {status && <p role="status">{status}</p>}
    {!month ? <p>Chọn tháng để xem bảng Test.</p> : !data ? (error ? null : <p role="status">Đang tải bảng Test…</p>) : <>
      {data.pending_count > 0 && <p role="status">Cần xác nhận: {data.pending_count} mã</p>}
      {!data.configured ? <p>Chưa cấu hình bảng Kanban cho tháng này.</p> : !data.results.length ? <p>Chưa có mã win đã xác nhận.</p> : <div className="ranking-table-wrap" role="region" aria-label="Bảng xếp hạng Test toàn công ty" tabIndex={0}><table><thead><tr><th>Hạng</th><th>Nhân sự</th><th>Team</th><th>Mã win</th></tr></thead><tbody>{data.results.map(row => <tr key={row.employee_uuid}><td>{row.rank}</td><th scope="row">{row.display_name}<small>{row.employee_code}</small></th><td>{row.teams.map((team, index) => <span key={team.team_uuid}>{team.team_name}{row.teams.length > 1 && ` (${team.win_count})`}{index < row.teams.length - 1 ? ', ' : ''}</span>)}</td><td>{row.win_count}</td></tr>)}</tbody><tfoot><tr><th colSpan={3}>Tổng</th><td>{data.total_wins}</td></tr></tfoot></table></div>}
    </>}
  </section>
}

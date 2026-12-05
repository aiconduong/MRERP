import { useState } from 'react'
import { useRanking } from './useRanking'
import { Podium, RankAvatar, RankBadge, RefreshButton } from './RankingParts'
import { matchesSearch, money } from './ranking-utils'

type Row = { employee_uuid: string; employee_code: string; display_name: string; rank: number | null; sales: string | null; ad_cost: string | null; profit: string | null; ratio: string | null; complete: boolean; teams: { team_uuid: string; team_name: string; sales: string | null; ad_cost: string | null }[] }

// Bảng tin's "Top doanh số" (ADR-0135) is the first three rows of this board: Ads · API trực tiếp · by revenue.
export function AdsLeaderboard({ viewer, month }: { viewer?: string; month: string }) {
  const [source, setSource] = useState('facebook_sheet')
  const [search, setSearch] = useState('')
  const sort = 'revenue'
  const { data, error, status, busy, refresh } = useRanking<{ results: Row[] }>(
    month ? `/api/v1/crm/rewards-leaderboard/?${new URLSearchParams({ month, report_source: source, sort })}` : null,
    month && source === 'facebook_sheet' ? `/api/v1/rewards/ranking-snapshot/?${new URLSearchParams({ month, kind: 'ads', sort })}` : null,
  )
  const rows = data?.results
  const teamOf = (row: Row) => row.teams.map(team => team.team_name).join(', ')
  const ranked = (rows ?? []).filter(row => row.rank !== null && row.sales !== null && Number(row.sales) > 0)
  const top = Math.max(1, ...ranked.map(row => Number(row.sales)))
  const shown = (rows ?? []).filter(row => matchesSearch(search, row.display_name, row.employee_code, teamOf(row)))
  return <section className="rk-board">
    <div className="rk-controls">
      <label className="rk-field">Nguồn<select aria-label="Nguồn" value={source} onChange={e => setSource(e.target.value)}><option value="facebook_sheet">API trực tiếp</option><option value="sheet">Sheet đã xác nhận</option></select></label>
      <label className="rk-field rk-field--search">Tìm<input type="search" value={search} placeholder="Nhân sự hoặc Team" onChange={e => setSearch(e.target.value)} /></label>
      <RefreshButton busy={busy} onClick={refresh} />
    </div>
    {error && <p className="alert alert--error" role="alert">{error}<button onClick={refresh} disabled={busy}>Thử lại</button></p>}
    {status && <p className="rk-status" role="status">{status}</p>}
    {!month ? <p className="rk-empty">Chọn tháng để xem bảng Ads.</p> : !rows ? (error ? null : <p className="rk-empty" role="status">Đang tải bảng Ads…</p>) : !rows.length ? <p className="rk-empty">Chưa có dữ liệu Ads trong tháng này.</p> : <>
      {!search && <Podium title="Top 3 doanh số" entries={ranked.slice(0, 3).map(row => ({ key: row.employee_uuid, rank: row.rank!, name: row.display_name, team: teamOf(row), value: money(row.sales), label: 'Doanh số', mine: row.employee_uuid === viewer }))} />}
      <div className="rk-table ranking-table-wrap" role="region" aria-label="Bảng xếp hạng Ads toàn công ty" tabIndex={0}>
        <table><thead><tr><th>Hạng</th><th>Nhân sự</th><th>Team</th><th>Doanh số</th><th>CPQC</th><th>Doanh số − CPQC</th><th>%CPQC</th></tr></thead>
          <tbody>{shown.map(row => <tr key={row.employee_uuid} className={row.employee_uuid === viewer ? 'is-mine' : undefined}>
            <td><RankBadge rank={row.rank} /></td>
            <th scope="row"><span className="rk-person"><RankAvatar name={row.display_name} /><span>{row.display_name}<small>{row.employee_code}{!row.complete && ' · Tạm tính'}</small></span></span></th>
            <td>{row.teams.length === 1 ? row.teams[0].team_name : <details><summary>{teamOf(row)}</summary>{row.teams.map(team => <p key={team.team_uuid}>{team.team_name}: {money(team.sales)} / {money(team.ad_cost)}</p>)}</details>}</td>
            <td className="rk-sales">{money(row.sales)}{row.sales !== null && Number(row.sales) > 0 && <i aria-hidden="true" style={{ width: `${Math.max(4, Number(row.sales) / top * 100)}%` }} />}</td>
            <td>{money(row.ad_cost)}</td><td>{money(row.profit)}</td>
            <td>{row.ratio === null ? '—' : `${Number(row.ratio).toLocaleString('vi-VN', { maximumFractionDigits: 2 })}%`}</td>
          </tr>)}</tbody></table>
        {!shown.length && <p className="rk-empty">Không có ai khớp “{search}”.</p>}
      </div>
    </>}
  </section>
}

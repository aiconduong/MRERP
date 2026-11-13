import { useState } from 'react'
import { useRanking } from './useRanking'

type Row = { employee_uuid: string; employee_code: string; display_name: string; rank: number | null; sales: string | null; ad_cost: string | null; profit: string | null; ratio: string | null; complete: boolean; teams: { team_uuid: string; team_name: string; sales: string | null; ad_cost: string | null }[] }
const money = (value: string | null) => value === null ? '—' : Number(value).toLocaleString('vi-VN', { maximumFractionDigits: 0 })

export function AdsLeaderboard() {
  const [month, setMonth] = useState(() => new Date().toLocaleDateString('sv-SE').slice(0, 7))
  const [source, setSource] = useState('facebook_sheet')
  const sort = 'revenue'
  const { data, error, status, busy, refresh } = useRanking<{ results: Row[] }>(
    month ? `/api/v1/crm/rewards-leaderboard/?${new URLSearchParams({ month, report_source: source, sort })}` : null,
    month && source === 'facebook_sheet' ? `/api/v1/rewards/ranking-snapshot/?${new URLSearchParams({ month, kind: 'ads', sort })}` : null,
  )
  const rows = data?.results
  return <section className="ads-leaderboard">
    <div className="ranking-toolbar"><h3>Ads · Toàn công ty</h3><label>Tháng<input aria-label="Tháng" type="month" required value={month} onChange={e => setMonth(e.target.value)} /></label><label>Nguồn<select aria-label="Nguồn" value={source} onChange={e => setSource(e.target.value)}><option value="sheet">Sheet đã xác nhận</option><option value="facebook_sheet">API trực tiếp</option></select></label><button className="secondary-button" onClick={refresh} disabled={busy}>Làm mới</button></div>
    {error && <p className="alert alert--error" role="alert">{error}<button onClick={refresh} disabled={busy}>Thử lại</button></p>}
    {status && <p role="status">{status}</p>}
    {!month ? <p>Chọn tháng để xem bảng Ads.</p> : !rows ? (error ? null : <p role="status">Đang tải bảng Ads…</p>) : !rows.length ? <p>Chưa có dữ liệu Ads trong tháng này.</p> : <div className="ranking-table-wrap" role="region" aria-label="Bảng xếp hạng Ads toàn công ty" tabIndex={0}><table><thead><tr><th>Hạng</th><th>Nhân sự</th><th>Team</th><th>Doanh số</th><th>CPQC</th><th>Doanh số − CPQC</th><th>%CPQC</th></tr></thead><tbody>{rows.map(row => <tr key={row.employee_uuid}><td>{row.rank ?? '—'}</td><th scope="row">{row.display_name}<small>{row.employee_code}{!row.complete && ' · Tạm tính'}</small></th><td>{row.teams.length === 1 ? row.teams[0].team_name : <details><summary>{row.teams.map(team => team.team_name).join(', ')}</summary>{row.teams.map(team => <p key={team.team_uuid}>{team.team_name}: {money(team.sales)} / {money(team.ad_cost)}</p>)}</details>}</td><td>{money(row.sales)}</td><td>{money(row.ad_cost)}</td><td>{money(row.profit)}</td><td>{row.ratio === null ? '—' : `${Number(row.ratio).toLocaleString('vi-VN', { maximumFractionDigits: 2 })}%`}</td></tr>)}</tbody></table></div>}
  </section>
}

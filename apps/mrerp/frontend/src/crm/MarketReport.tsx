import { useEffect, useState } from 'react'
import { request } from '../api'
import type { CRMContext, Report } from './crm-api'
import { CRMAdsLedger } from './CRMAdsLedger'
import { MARKETS, availableMarkets, marketReport, marketTeams, mixedTeams, teamMarket } from './report-markets'
import './report-markets.css'

/** Market buttons before the Team picker (ADR-0087). Hidden when the viewer reads one market only. */
export function ReportMarket({ context, market, onChange }: { context: CRMContext; market: string; onChange: (code: string) => void }) {
  const markets = availableMarkets(context)
  if (markets.length < 2) return null
  return <div className="report-market" role="group" aria-label="Thị trường">{markets.map(m => <button key={m.code} type="button" aria-pressed={m.code === market} onClick={() => onChange(m.code)}>{m.name}<small>{marketTeams(context, m.code).length} Team · {m.currency}</small></button>)}</div>
}

/** Team picker limited to the chosen market, with "Tất cả Team" when the market has several. */
export function ReportMarketTeam({ context, market, team, onChange }: { context: CRMContext; market: string; team: string; onChange: (team: string) => void }) {
  const teams = market ? marketTeams(context, market) : context.teams
  return <select className="report-quick-team" aria-label="Team" title="Chuyển Team" value={team} onChange={e => onChange(e.target.value)}>
    {market && teams.length > 1 ? <option value="">Tất cả Team · {teams.length}</option> : !market && <option value="">Chọn Team</option>}
    {teams.map(t => <option key={t.uuid} value={t.uuid}>{t.name}</option>)}
    {team && !teams.some(t => t.uuid === team) && <option value={team}>{context.teams.find(t => t.uuid === team)?.name ?? 'Team đã chọn'}</option>}
  </select>
}

/** The market a URL points at: explicit market=, else the selected Team's market. */
export const currentMarket = (context: CRMContext, params: URLSearchParams) => params.get('market') || teamMarket(context, params.get('team') || '')

/**
 * "Tất cả Team" of one market: each Team's own report (cached and scoped by the server, as when the
 * Team is opened alone), summed into one ledger whose rows are Teams. A Team name opens that Team.
 */
export function MarketReport({ context, market, from, to, refresh, onTeam }: { context: CRMContext; market: string; from: string; to: string; refresh: number; onTeam: (team: string) => void }) {
  const info = MARKETS.find(m => m.code === market)
  const teams = marketTeams(context, market)
  const people = context.performance_employees ?? context.employees
  const [report, setReport] = useState<Report | null>(null), [error, setError] = useState(''), [loading, setLoading] = useState(true)
  const key = teams.map(t => t.uuid).join(',')
  useEffect(() => {
    const controller = new AbortController(); let live = true
    setLoading(true); setError('')
    const ids = key ? key.split(',') : []
    Promise.all(ids.map(team => request<Report>(`/api/v1/crm/reports/?${new URLSearchParams({ tab: 'sales', report_source: 'facebook_sheet', team, from, to })}`, { signal: controller.signal })))
      .then(reports => { if (live) setReport(marketReport(ids.map(uuid => ({ uuid, name: context.teams.find(t => t.uuid === uuid)?.name ?? 'Team', size: people.filter(p => p.team_uuid === uuid).length })), reports)) })
      .catch(e => { if (live && !controller.signal.aborted) setError(e instanceof Error ? e.message : 'Không tải được báo cáo thị trường.') })
      .finally(() => { if (live) setLoading(false) })
    return () => { live = false; controller.abort() }
  }, [key, from, to, refresh, context, people])
  if (!info) return null
  const mixed = mixedTeams(context)
  return <div className="report-market-view">
    <p className="crm-sales-source report-market-state"><b>{info.name}</b> · {teams.length} Team · Doanh số {info.currency} quy VND theo tỷ giá tháng của từng Team · Bấm tên Team để xem từng nhân sự</p>
    {!!mixed.length && <p className="crm-error report-market-mixed" role="status">{mixed.map(t => t.name).join(', ')} có nhân sự thuộc nhiều thị trường nên chưa xếp vào thị trường nào. Nhờ HR sửa thị trường trong hồ sơ nhân sự.</p>}
    {error && <div className="crm-error" role="alert"><p>{error}</p></div>}
    {loading && !report ? <div className="empty" role="status">Đang tải báo cáo thị trường…</div> : report && <>
      {loading && <small className="report-refresh-status" role="status">Đang cập nhật…</small>}
      <CRMAdsLedger compact report={report} context={context} from={from} to={to} sample={false} onEmployee={onTeam} density="compact" groupLabel="Team"/>
    </>}
  </div>
}

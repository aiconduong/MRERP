import { useEffect, useState } from 'react'
import { request } from '../api'
import { Select } from '../ui/kit'
import type { CRMContext, Report } from './crm-api'
import { CRMAdsLedger } from './CRMAdsLedger'
import { availableMarkets, marketReport, marketTeams, mixedTeams, teamMarket } from './report-markets'
import './report-markets.css'
import { ReportError, ReportSkeleton, kit } from './report-ui'
import { inUnit, teamChoices, teamOf } from './team-units'

/** ADR-0092: the market's blocks: one per Ads unit of a split Team, one per other Team (never "Cả Team" twice). */
export const marketBlocks = (context: CRMContext, market: string) =>
  teamChoices(context, marketTeams(context, market)).filter(c => c.unit || !(context.teams.find(t => t.uuid === c.team)?.units ?? []).length)

/** Market buttons before the Team picker (ADR-0087). Hidden when the viewer reads one market only. */
export function ReportMarket({ context, market, onChange }: { context: CRMContext; market: string; onChange: (code: string) => void }) {
  const markets = availableMarkets(context)
  if (markets.length < 2) return null
  return <div className="report-market" role="group" aria-label="Thị trường">{markets.map(m => <button key={m.code} type="button" aria-pressed={m.code === market} onClick={() => onChange(m.code)}>{m.name}<small>{marketTeams(context, m.code).length} Team · {m.currency}</small></button>)}</div>
}

/** Team picker limited to the chosen market, with "Tất cả Team" when the market has several. */
export function ReportMarketTeam({ context, market, team, onChange }: { context: CRMContext; market: string; team: string; onChange: (team: string) => void }) {
  const choices = teamChoices(context, market ? marketTeams(context, market) : context.teams)
  const blocks = market ? marketBlocks(context, market).length : 0
  return <Select wrapperClassName="min-w-[96px] max-[700px]:min-w-[75px]" className="report-quick-team shadow-none!" aria-label="Team" title="Chuyển Team" value={team} onChange={e => onChange(e.target.value)}>
    {market && blocks > 1 ? <option value="">Tất cả Team · {blocks}</option> : !market && <option value="">Chọn Team</option>}
    {choices.map(c => <option key={c.value} value={c.value}>{c.label}</option>)}
    {team && !choices.some(c => c.value === team) && <option value={team}>{context.teams.find(t => t.uuid === teamOf(team))?.name ?? 'Team đã chọn'}</option>}
  </Select>
}

/** The market a URL points at: explicit market=, else the selected Team's market. */
export const currentMarket = (context: CRMContext, params: URLSearchParams) => params.get('market') || teamMarket(context, params.get('team') || '')

/**
 * "Tất cả Team" of one market: each Team's own report (cached and scoped by the server, as when the
 * Team is opened alone), summed into one ledger whose rows are Teams. A Team name opens that Team.
 */
export function MarketReport({ context, market, from, to, refresh, onTeam }: { context: CRMContext; market: string; from: string; to: string; refresh: number; onTeam: (team: string) => void }) {
  const info = availableMarkets(context).find(m => m.code === market)
  const blocks = marketBlocks(context, market)
  const people = context.performance_employees ?? context.employees
  const [report, setReport] = useState<Report | null>(null), [error, setError] = useState(''), [loading, setLoading] = useState(true)
  const key = blocks.map(b => b.value).join(',')
  useEffect(() => {
    const controller = new AbortController(); let live = true
    setLoading(true); setError('')
    const ids = key ? key.split(',') : []
    Promise.all(ids.map(team => request<Report>(`/api/v1/crm/reports/?${new URLSearchParams({ tab: 'sales', report_source: 'facebook_sheet', team, from, to })}`, { signal: controller.signal })))
      .then(reports => { if (live) setReport(marketReport(ids.map(value => { const block = blocks.find(b => b.value === value); return { uuid: value, name: block?.label ?? 'Team', size: people.filter(p => p.team_uuid === teamOf(value) && inUnit(p, block?.unit ?? '')).length } }), reports)) })
      .catch(e => { if (live && !controller.signal.aborted) setError(e instanceof Error ? e.message : 'Không tải được báo cáo thị trường.') })
      .finally(() => { if (live) setLoading(false) })
    return () => { live = false; controller.abort() }
  }, [key, from, to, refresh, context, people])
  if (!info) return null
  const mixed = mixedTeams(context)
  return <div {...kit} className="report-market-view tw relative flex min-h-0 min-w-0 flex-1 flex-col">
    <p className="crm-sales-source report-market-state mt-0.5 mb-1 text-[11px] text-ink-3"><b className="font-semibold text-ink">{info.name}</b> · {blocks.length} Team · Doanh số {info.currency ? `${info.currency} ` : ''}quy VND theo tỷ giá tháng của từng Team · Bấm tên Team để xem từng nhân sự</p>
    {!!mixed.length && <p className="report-market-mixed my-1 rounded-md border border-warning/30 bg-warning-transparent px-2.5 py-1.5 text-[12px] text-ink" role="status">{mixed.map(t => t.name).join(', ')} có nhân sự thuộc nhiều thị trường nên chưa xếp vào thị trường nào. Nhờ HR sửa thị trường trong hồ sơ nhân sự.</p>}
    {error && <ReportError className="my-1"><p>{error}</p></ReportError>}
    {loading && !report ? <ReportSkeleton label="Đang tải báo cáo thị trường…"/> : report && <>
      {loading && <small className="report-refresh-status pointer-events-none absolute right-2 bottom-[34px] z-[15] max-w-[calc(100%-16px)] rounded-md border border-line bg-surface px-2.5 py-2 text-[12px] text-ink-2 shadow-pop" role="status">Đang cập nhật…</small>}
      <CRMAdsLedger compact report={report} context={context} from={from} to={to} sample={false} onEmployee={onTeam} density="compact" groupLabel="Team"/>
    </>}
  </div>
}

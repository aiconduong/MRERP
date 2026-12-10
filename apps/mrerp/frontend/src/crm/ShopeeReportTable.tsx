import { Fragment, useEffect, useState } from 'react'
import { request } from '../api'

/** ADR-0149: the Shopee block of the cost report — one row per person holding a shop, days on demand. */
type Day = { employee_uuid: string | null; date: string; ad_cost: string; count: number; value: string | null; cpqc: string | null; complete: boolean }
type Report = { people: { employee_uuid: string | null; name: string; employee_code: string }[]; daily: Day[]; issues: string[]; definitions: string }
const vnd = (v: string | number | null | undefined) => v == null ? '—' : Math.round(Number(v)).toLocaleString('vi-VN')
const dm = (d: string) => `${d.slice(8, 10)}/${d.slice(5, 7)}`

export function ShopeeReportTable({ team, from, to }: { team: string; from: string; to: string }) {
  const [has, setHas] = useState(false), [report, setReport] = useState<Report | null>(null), [error, setError] = useState(''), [open, setOpen] = useState<Set<string>>(() => new Set())
  useEffect(() => {
    const c = new AbortController()
    request<{ teams: { team: string }[] }>('/api/v1/crm/shopee/sources/', { signal: c.signal }).then(r => setHas((r?.teams ?? []).some(t => t.team === team))).catch(() => setHas(false))
    return () => c.abort()
  }, [team])
  useEffect(() => {
    if (!has || !team) { setReport(null); return }
    const c = new AbortController(); setError('')
    request<Report>(`/api/v1/crm/shopee/report/?${new URLSearchParams({ team, ...(from ? { from } : {}), ...(to ? { to } : {}) })}`, { signal: c.signal })
      .then(setReport).catch(e => { if (!c.signal.aborted) setError(e instanceof Error ? e.message : 'Chưa tải được số Shopee.') })
    return () => c.abort()
  }, [has, team, from, to])
  if (!has) return null
  const key = (id: string | null) => id ?? 'none'
  const total = (id: string | null) => {
    const days = report?.daily.filter(d => d.employee_uuid === id) ?? []
    const cost = days.reduce((s, d) => s + Number(d.ad_cost || 0), 0), orders = days.reduce((s, d) => s + d.count, 0), value = days.reduce((s, d) => s + Number(d.value || 0), 0)
    return { cost, orders, value, cpqc: orders ? cost / orders : null, days }
  }
  return <section className="mb-3 rounded-card border border-line bg-surface p-3 shadow-card" aria-label="Shopee">
    <header className="mb-2 flex items-center justify-between gap-3"><strong className="text-[14px] font-semibold text-ink">Shopee · theo shop của nhân sự</strong><span className="text-[12px] text-ink-3">Đơn vị: VND</span></header>
    {error && <p role="alert" className="crm-error">{error}</p>}
    {!report && !error && <p role="status" className="text-[12px] text-ink-3">Đang tải số Shopee…</p>}
    {report && <>
      {report.issues.map(i => <p key={i} className="mb-1.5 rounded-lg border border-warning/30 bg-warning-transparent px-3 py-2 text-[12px] text-ink" role="status">{i}</p>)}
      {!report.people.length ? <p className="text-[12px] text-ink-3">Chưa có số Shopee trong khoảng ngày này.</p> :
      <div className="table-wrap"><table className="cx-table"><thead><tr><th>Nhân sự</th><th className="lp-num">Chi phí QC</th><th className="lp-num">Đơn</th><th className="lp-num">Doanh số</th><th className="lp-num">CPQC</th></tr></thead>
        <tbody>{report.people.map(p => { const t = total(p.employee_uuid), k = key(p.employee_uuid), expanded = open.has(k); return <Fragment key={k}>
          <tr><td><button className="wc-link" aria-expanded={expanded} onClick={() => setOpen(s => { const n = new Set(s); if (n.has(k)) n.delete(k); else n.add(k); return n })}>{p.name}</button>{p.employee_code && <small> · {p.employee_code}</small>}</td><td className="lp-num">{vnd(t.cost)}</td><td className="lp-num">{t.orders}</td><td className="lp-num">{vnd(t.value)}</td><td className="lp-num">{vnd(t.cpqc)}</td></tr>
          {expanded && t.days.map(d => <tr key={d.date} className="text-ink-2"><td className="pl-6">{dm(d.date)}{!d.complete && <small> · thiếu tỷ giá</small>}</td><td className="lp-num">{vnd(d.ad_cost)}</td><td className="lp-num">{d.count}</td><td className="lp-num">{vnd(d.value)}</td><td className="lp-num">{vnd(d.cpqc)}</td></tr>)}
        </Fragment> })}</tbody></table></div>}
      <p className="mt-2 text-[11px] text-ink-3">{report.definitions}</p>
    </>}
  </section>
}

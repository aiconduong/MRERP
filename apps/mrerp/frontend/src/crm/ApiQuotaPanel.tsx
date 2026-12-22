// ADR-0144: "Hạn mức API" tab inside Cấu hình kết nối → Team → CPQC. Read-only; refreshes every minute while open.
import { useEffect, useState } from 'react'
import { request } from '../api'
import { Badge, Skeleton } from '../ui/kit'
import './api-quota.css'

type Status = 'normal' | 'slowed' | 'throttled' | 'unknown'
type Shared = { measured_at: string | null; sampled_at: string | null; fresh: boolean; app: number | null; business: number | null; ad_account: number | null; interval: number | null; wait_until: string | null; status: Status }
type Account = { uuid: string; platform: 'facebook' | 'google'; name: string; usage: number | null; last_read: string | null; data_through: string | null; state: 'ok' | 'waiting' | 'deferred' | 'permission' | 'limited'; deferred_until: string | null }
export type Quota = { team: string; shared: Shared; series: { at: string; usage: number | null; interval: number | null }[]; accounts: Account[] }

export const quotaPath = '/api/v1/crm/reports/api-quota/'
const VN = { timeZone: 'Asia/Ho_Chi_Minh' } as const
const hm = (v: string | null) => v ? new Date(v).toLocaleTimeString('vi-VN', { ...VN, hour: '2-digit', minute: '2-digit' }) : '—'
const when = (v: string | null) => {
  if (!v) return '—'
  const d = new Date(v), today = new Date().toLocaleDateString('vi-VN', VN) === d.toLocaleDateString('vi-VN', VN)
  return today ? hm(v) : `${hm(v)} ${d.toLocaleDateString('en-GB', { ...VN, day: '2-digit', month: '2-digit' })}`
}
const dm = (v: string | null) => v ? `${v.slice(8, 10)}/${v.slice(5, 7)}` : '—'
const zone = (v: number) => v >= 90 ? 'neg' : v >= 60 ? 'warn' : 'pos'
const pace = (v: number) => v >= 90 ? 60 : v >= 80 ? 30 : v >= 60 ? 15 : 5
export const quotaTone = (s: Status | undefined) => s === 'throttled' ? 'neg' : s === 'slowed' ? 'warn' : s === 'normal' ? 'pos' : 'muted'
const STATE: Record<Account['state'], [string, string]> = { ok: ['Đã cập nhật', 'active'], waiting: ['Đang chờ lượt', 'probation'], deferred: ['Hoãn', 'locked'], permission: ['Lỗi quyền', 'probation'], limited: ['Bị giới hạn', 'probation'] }

function Meter({ label, hint, value }: { label: string; hint: string; value: number | null }) {
  return <div className="aq-meter-row">
    <div className="aq-meter-label"><b>{label}</b><small>{hint}</small></div>
    <div className="aq-meter" role="meter" aria-label={label} aria-valuemin={0} aria-valuemax={100} aria-valuenow={value ?? undefined}>
      {value !== null && <i className={`aq-fill aq-${zone(value)}`} style={{ width: `${Math.min(100, value)}%` }}/>}
      {[60, 80, 90].map(t => <span key={t} className="aq-tick" style={{ left: `${t}%` }}/>)}
    </div>
    <span className={value === null ? 'aq-pct aq-muted' : `aq-pct aq-t-${zone(value)}`}>{value === null ? '—' : `${value}%`}</span>
  </div>
}

function Chart({ series }: { series: Quota['series'] }) {
  const [at, setAt] = useState<number | null>(null)
  if (!series.length) return <p className="aq-muted aq-note">Chưa có số đo trong 24 giờ qua.</p>
  const W = 720, H = 160, last = series.length - 1 || 1
  const x = (i: number) => i / last * W, y = (v: number) => H - Math.min(100, v) / 100 * H
  const runs: string[] = []
  let cur: string[] = []
  series.forEach((p, i) => { if (p.usage === null) { if (cur.length) runs.push(cur.join(' ')); cur = [] } else cur.push(`${x(i).toFixed(1)},${y(p.usage).toFixed(1)}`) })
  if (cur.length) runs.push(cur.join(' '))
  const known = series.filter(p => p.usage !== null)
  const peak = known.length ? known.reduce((a, b) => (b.usage! > a.usage! ? b : a)) : null
  const read = at !== null ? series[at] : null
  return <figure className="aq-chart">
    <figcaption><b>24 giờ qua</b>{peak && <span>Mức dùng Facebook cao nhất mỗi 10 phút · cao nhất {peak.usage}% lúc {hm(peak.at)}</span>}</figcaption>
    <div className="aq-plot" onPointerLeave={() => setAt(null)} onPointerMove={e => { const r = e.currentTarget.getBoundingClientRect(); setAt(Math.max(0, Math.min(last, Math.round((e.clientX - r.left) / r.width * last)))) }}>
      <svg viewBox={`0 0 ${W} ${H}`} preserveAspectRatio="none" role="img" aria-label={peak ? `Mức dùng Facebook 24 giờ qua, cao nhất ${peak.usage}% lúc ${hm(peak.at)}` : 'Mức dùng Facebook 24 giờ qua'}>
        <rect x="0" y={y(100)} width={W} height={y(90) - y(100)} className="aq-band-neg"/>
        <rect x="0" y={y(90)} width={W} height={y(60) - y(90)} className="aq-band-warn"/>
        {[60, 80, 90].map(t => <line key={t} x1="0" x2={W} y1={y(t)} y2={y(t)} className="aq-thr" vectorEffect="non-scaling-stroke"/>)}
        {runs.map((p, i) => <polyline key={i} points={p} className="aq-line" vectorEffect="non-scaling-stroke"/>)}
        {at !== null && <line x1={x(at)} x2={x(at)} y1="0" y2={H} className="aq-cross" vectorEffect="non-scaling-stroke"/>}
      </svg>
      <div className="aq-yax" aria-hidden="true"><span style={{ top: '10%' }}>90%</span><span style={{ top: '20%' }}>80%</span><span style={{ top: '40%' }}>60%</span></div>
      {read && <div className="aq-readout" style={{ left: `${at! / last * 100}%` }}>{hm(read.at)} · {read.usage === null ? 'chưa đo' : `${read.usage}% · mỗi ${read.interval ?? pace(read.usage)} giây`}</div>}
    </div>
    <div className="aq-xax" aria-hidden="true"><span>{hm(series[0].at)}</span><span>{hm(series[Math.floor(last / 2)].at)}</span><span>{hm(series[last].at)}</span></div>
  </figure>
}

export function ApiQuotaPanel({ team, onStatus }: { team: string; onStatus?: (s: Status) => void }) {
  const [data, setData] = useState<Quota | null>(null), [error, setError] = useState('')
  useEffect(() => {
    let active = true
    const c = new AbortController()
    const load = () => request<Quota>(`${quotaPath}?${new URLSearchParams({ team })}`, { signal: c.signal })
      .then(r => { if (active) { setData(r); setError(''); onStatus?.(r.shared.status) } })
      .catch(() => { if (active && !c.signal.aborted) setError('Chưa tải được hạn mức API. Sẽ tự thử lại sau 1 phút.') })
    setData(null); void load()
    const timer = window.setInterval(() => { if (document.visibilityState === 'visible') void load() }, 60_000)
    return () => { active = false; c.abort(); clearInterval(timer) }
  }, [team]) // eslint-disable-line react-hooks/exhaustive-deps -- onStatus only reports outward
  if (!data) return error ? <p role="alert" className="aq-note">{error}</p> : <div role="status" className="aq-loading"><span className="sr-only">Đang tải hạn mức API…</span><Skeleton className="h-16 w-full"/><Skeleton className="h-16 w-full"/></div>
  const s = data.shared, fb = data.accounts.filter(a => a.platform === 'facebook').length, gg = data.accounts.length - fb
  const unknown = s.status === 'unknown'
  return <section className="aq" aria-labelledby="aq-title">
    <header className="aq-head"><div><h2 id="aq-title">Hạn mức API</h2><small>{unknown && s.measured_at ? `Chưa đo được · số cuối lúc ${when(s.measured_at)}` : `Đo lúc ${when(s.measured_at)}`} · tự làm mới mỗi phút</small></div></header>
    {error && <p role="status" className="aq-note">{error}</p>}
    <section aria-labelledby="aq-acc">
      <h3 id="aq-acc">Tài khoản quảng cáo của Team<small>{fb} Facebook{gg ? ` · ${gg} Google` : ''}</small></h3>
      {!data.accounts.length ? <p className="aq-muted aq-note">Team chưa có tài khoản quảng cáo đang đọc.</p> :
        <div className="aq-table" tabIndex={0} role="region" aria-label="Tài khoản của Team"><table>
          <thead><tr><th scope="col">Tài khoản</th><th scope="col">Hạn mức riêng</th><th scope="col">Đọc gần nhất</th><th scope="col">Có số đến</th><th scope="col">Trạng thái</th></tr></thead>
          <tbody>{data.accounts.map(a => <tr key={a.uuid}>
            <th scope="row">{a.name}<small>{a.platform === 'google' ? 'Google' : 'Facebook'}</small></th>
            <td data-label="Hạn mức riêng">{a.usage === null ? <span className="aq-muted">{a.platform === 'google' ? 'Google không báo %' : 'Chưa đo'}</span> : <span className="aq-mini"><i className="aq-meter"><i className={`aq-fill aq-${zone(a.usage)}`} style={{ width: `${Math.min(100, a.usage)}%` }}/></i><b className={`aq-t-${zone(a.usage)}`}>{a.usage}%</b></span>}</td>
            <td data-label="Đọc gần nhất">{when(a.last_read)}</td><td data-label="Có số đến">{dm(a.data_through)}</td>
            <td data-label="Trạng thái"><Badge tone={STATE[a.state][1]}>{a.state === 'deferred' && a.deferred_until ? `Hoãn đến ${hm(a.deferred_until)}` : STATE[a.state][0]}</Badge></td></tr>)}</tbody>
        </table></div>}
    </section>
    <details className="aq-shared" open={s.status === 'throttled'}>
      <summary>Hạn mức chung cả công ty <span>App {s.app ?? '—'}% · BM {s.business ?? '—'}% · đọc mỗi {unknown || s.interval === null ? '—' : s.interval} giây</span></summary>
      <div className="aq-cols">
        <div className={unknown ? 'aq-dim' : undefined}>
          <Meter label="App" hint="Hạn mức gọi API của app CRM" value={s.app}/>
          <Meter label="BM" hint="Hạn mức của Business Manager" value={s.business}/>
          <h4>Nhịp đọc</h4>
          <ol className="aq-ladder">{([[5, 'dưới 60%'], [15, '60–79%'], [30, '80–89%'], [60, 'từ 90% / Meta bắt chờ']] as [number, string][]).map(([sec, label]) => <li key={sec} aria-current={!unknown && sec === s.interval ? 'step' : undefined}><b>{sec} giây</b><small>{label}</small></li>)}</ol>
          {s.wait_until && Date.parse(s.wait_until) > Date.now() && <p className="aq-wait">Meta bắt chờ đến <b>{hm(s.wait_until)}</b></p>}
        </div>
        <Chart series={data.series}/>
      </div>
    </details>
  </section>
}

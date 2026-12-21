// LOCAL PREVIEW ONLY (07/12/2026, ADR-0144 draft): not part of the app build, not committed.
// Real CRM shell + Báo cáo chi phí tabs, with a new "Hạn mức API" tab filled with sample numbers.
import { StrictMode, useMemo, useState } from 'react'
import { createRoot } from 'react-dom/client'
import '../../src/index.css'
import '../../src/App.css'
import '../../src/crm/crm.css'
import '../../src/crm/crm-app.css'
import '../../src/crm/crm-live.css'
import '../../src/crm/webcake-workspace.css'
import '../../src/crm/connections/connections.css'
import '../../src/theme/clean.css'
import '../../src/theme/shell.css'
import { SettingsMenu } from '../../src/components/SettingsMenu'
import { UserMenu } from '../../src/components/UserMenu'
import { SourceLogo } from '../../src/components/PlatformIcons'
import { SourceTiles, type Tile } from '../../src/crm/connections/ConnectionTiles'
import './han-muc-api.css'

type Role = 'ceo' | 'leader' | 'accountant' | 'ads'
type Case = 'normal' | 'slow' | 'choked' | 'unknown'
const ROLES: [Role, string, string][] = [['ceo', 'CEO', 'CEO'], ['leader', 'Leader Thái Lan', 'Leader'], ['accountant', 'Kế toán', 'Kế toán'], ['ads', 'Nhân sự Ads', 'Ads']]
const CASES: [Case, string][] = [['normal', 'Bình thường'], ['slow', 'Đang giãn nhịp'], ['choked', 'Bị bóp'], ['unknown', 'Chưa đo được']]

// Reader rule (facebook-reader pacer): highest usage decides the pause between Meta calls.
const pace = (v: number) => v >= 90 ? 60 : v >= 80 ? 30 : v >= 60 ? 15 : 5
const zone = (v: number) => v >= 90 ? 'neg' : v >= 60 ? 'warn' : 'pos'
const NOW_MIN = 16 * 60 + 12 // 16:12, sample "now"
const hhmm = (m: number) => `${String(Math.floor(((m % 1440) + 1440) % 1440 / 60)).padStart(2, '0')}:${String(((m % 60) + 60) % 60).padStart(2, '0')}`

type Usage = { app: number; bm: number; account: number; accounts: number; waitUntil?: number }
const USAGE: Record<Case, Usage> = {
  normal: { app: 23, bm: 1, account: 18, accounts: 41 },
  slow: { app: 62, bm: 1, account: 34, accounts: 41 },
  choked: { app: 93, bm: 2, account: 47, accounts: 41, waitUntil: NOW_MIN + 28 },
  unknown: { app: 58, bm: 1, account: 31, accounts: 41 },
}

// 24 h of 10-minute samples (max of app / BM / account), deterministic.
function series(c: Case): (number | null)[] {
  let s = 11
  const rnd = () => (s = (s * 9301 + 49297) % 233280) / 233280
  return Array.from({ length: 145 }, (_, i) => {
    const h = i / 6 // hours ago reversed below
    const t = 24 - h
    let v = 18 + 10 * Math.sin(i / 9) + rnd() * 6
    if (c !== 'normal') v += t < 4 ? 40 - t * 4 : t < 7 ? 22 : 0
    if (c === 'slow' && t < 2.2 && t > 1.6) v += 9
    if (c === 'choked') v += t < 0.6 ? 22 : t < 1.5 ? 12 : 0
    if (c === 'unknown' && t < 0.55) return null
    // The newest samples land on the current reading shown above, so the chart and the meters agree.
    const target = Math.max(USAGE[c].app, USAGE[c].bm, USAGE[c].account)
    if (i >= 140) v = target - (144 - i) * (c === 'choked' ? 1 : 2)
    return Math.max(2, Math.min(99, Math.round(v)))
  })
}

type Acc = { name: string; usage: number | null; last: string; through: string; state: 'ok' | 'wait' | 'deferred' | 'perm' }
type Team = { id: string; name: string; fbMissing: string[]; ggMissing: string[]; waiting: number; deferred: number; eta: string; fb: Acc[]; gg: Acc[] }
// Per-Team sample: what the CPQC of this Team suffers from right now.
function teamsFor(c: Case): Team[] {
  const slow = c !== 'normal', choked = c === 'choked', unknown = c === 'unknown'
  const st = (busy: boolean, def = false): Acc['state'] => !slow ? 'ok' : def && choked ? 'deferred' : busy ? 'wait' : 'ok'
  const u = (v: number) => unknown ? null : v
  const last = (late: boolean) => !slow || !late ? '16:0' + (c === 'normal' ? '9' : '2') : choked ? '14:51' : '15:20'
  return [
    { id: 'thai', name: 'Thái Lan', waiting: !slow ? 0 : choked ? 6 : 4, deferred: !slow ? 0 : choked ? 3 : 1, eta: choked ? 'sau 16:40, ~1 giờ' : '~45 phút',
      fbMissing: !slow ? [] : ['06/12', '07/12'], ggMissing: [],
      fb: [['THAI 01', 31], ['THAI 02', 86], ['THAI 03', 22], ['THAI 05', 47], ['THAI 07', 64], ['THAI 08', 12]].map(([name, v], i) => ({ name: String(name), usage: u(slow ? Number(v) : Math.round(Number(v) / 3)), last: last(i === 1 || i === 4), through: slow && (i === 1 || i === 4) ? '05/12' : '07/12', state: st(i === 1 || i === 4, i === 1) })),
      gg: [] },
    { id: 'trend', name: 'Trend Ads', waiting: slow ? 3 : 0, deferred: choked ? 1 : 0, eta: choked ? 'sau 16:40, ~35 phút' : '~30 phút',
      fbMissing: slow ? ['07/12'] : [], ggMissing: ['07/12'],
      fb: [['TREND 01', 18], ['TREND 02', 52], ['TREND 04', 9]].map(([name, v], i) => ({ name: String(name), usage: u(slow ? Number(v) : Math.round(Number(v) / 3)), last: last(i === 1), through: slow && i === 1 ? '06/12' : '07/12', state: st(i === 1, i === 1) })),
      gg: [{ name: 'MCC Trend', usage: null, last: '16:05', through: '07/12', state: 'ok' }, { name: 'GG Trend 03', usage: null, last: '—', through: '06/12', state: 'perm' }, { name: 'GG Trend 05', usage: null, last: '—', through: '06/12', state: 'perm' }] },
    { id: 'edu', name: 'EDU', waiting: slow ? 2 : 0, deferred: choked ? 2 : 0, eta: choked ? 'sau 16:40, ~25 phút' : '~20 phút',
      fbMissing: slow ? ['07/12'] : [], ggMissing: [],
      fb: [['EDU 01', 28], ['EDU 02', 41], ['EDU 04', 15]].map(([name, v], i) => ({ name: String(name), usage: u(slow ? Number(v) : Math.round(Number(v) / 3)), last: last(i === 1), through: slow && i === 1 ? '06/12' : '07/12', state: st(i === 1, i === 1) })),
      gg: [] },
    { id: 'malay', name: 'Malaysia', waiting: 0, deferred: 0, eta: '', fbMissing: [], ggMissing: [],
      fb: [['MY 01', 8], ['MY 02', 11]].map(([name, v]) => ({ name: String(name), usage: u(Number(v)), last: last(false), through: '07/12', state: 'ok' as const })), gg: [] },
  ]
}

function Meter({ label, hint, value }: { label: string; hint: string; value: number }) {
  return <div className="hq-meter-row">
    <div className="hq-meter-label"><b>{label}</b><small>{hint}</small></div>
    <div className="hq-meter" role="meter" aria-label={label} aria-valuemin={0} aria-valuemax={100} aria-valuenow={value}>
      <i className={`hq-fill hq-${zone(value)}`} style={{ width: `${value}%` }}/>
      {[60, 80, 90].map(t => <span key={t} className="hq-tick" style={{ left: `${t}%` }}/>)}
    </div>
    <span className={`hq-pct hq-t-${zone(value)}`}>{value}%</span>
  </div>
}

function Chart({ data, stale }: { data: (number | null)[]; stale: boolean }) {
  const [at, setAt] = useState<number | null>(null)
  const W = 720, H = 180, n = data.length - 1
  const x = (i: number) => i / n * W, y = (v: number) => H - v / 100 * H
  const runs: string[] = []
  let cur: string[] = []
  data.forEach((v, i) => { if (v == null) { if (cur.length) runs.push(cur.join(' ')); cur = [] } else cur.push(`${x(i).toFixed(1)},${y(v).toFixed(1)}`) })
  if (cur.length) runs.push(cur.join(' '))
  const known = data.filter((v): v is number => v != null)
  const peak = Math.max(...known), peakAt = data.indexOf(peak)
  const minuteOf = (i: number) => NOW_MIN - (n - i) * 10
  const read = at != null ? data[at] : null
  return <figure className="hq-chart">
    <figcaption><b>24 giờ qua</b><span>Mức dùng Facebook cao nhất, mỗi 10 phút. Cao nhất {peak}% lúc {hhmm(minuteOf(peakAt))}.</span></figcaption>
    <div className="hq-plot" onPointerLeave={() => setAt(null)} onPointerMove={e => { const r = e.currentTarget.getBoundingClientRect(); setAt(Math.max(0, Math.min(n, Math.round((e.clientX - r.left) / r.width * n)))) }}>
      <svg viewBox={`0 0 ${W} ${H}`} preserveAspectRatio="none" role="img" aria-label={`Mức dùng Facebook 24 giờ qua, cao nhất ${peak}% lúc ${hhmm(minuteOf(peakAt))}`}>
        <rect x="0" y={y(100)} width={W} height={y(90) - y(100)} className="hq-band-neg"/>
        <rect x="0" y={y(90)} width={W} height={y(60) - y(90)} className="hq-band-warn"/>
        {[60, 80, 90].map(t => <line key={t} x1="0" x2={W} y1={y(t)} y2={y(t)} className="hq-thr" vectorEffect="non-scaling-stroke"/>)}
        {runs.map((p, i) => <polyline key={i} points={p} className="hq-line" vectorEffect="non-scaling-stroke"/>)}
        {at != null && <line x1={x(at)} x2={x(at)} y1="0" y2={H} className="hq-cross" vectorEffect="non-scaling-stroke"/>}
      </svg>
      <div className="hq-yax" aria-hidden="true"><span style={{ top: `${100 - 90}%` }}>90% bóp</span><span style={{ top: `${100 - 80}%` }}>80%</span><span style={{ top: `${100 - 60}%` }}>60% giãn</span></div>
      {at != null && <div className="hq-readout" style={{ left: `${at / n * 100}%` }}>{hhmm(minuteOf(at))} · {read == null ? 'chưa đo được' : <>{read}% · đọc mỗi {pace(read)} giây</>}</div>}
      {stale && <div className="hq-gap" style={{ left: `${(n - 3) / n * 100}%` }}>chưa đo</div>}
    </div>
    <div className="hq-xax" aria-hidden="true">{[24, 18, 12, 6, 0].map(h => <span key={h}>{h === 24 ? 'hôm qua ' : h === 0 ? 'bây giờ ' : ''}{hhmm(NOW_MIN - h * 60)}</span>)}</div>
    <div className="hq-pace-strip" aria-label="Nhịp đọc theo giờ">{data.map((v, i) => <i key={i} className={v == null ? 'hq-p-none' : `hq-p-${pace(v)}`} title={`${hhmm(minuteOf(i))} · ${v == null ? 'chưa đo' : `mỗi ${pace(v)} giây`}`}/>)}</div>
    <p className="hq-legend"><span><i className="hq-p-5"/>5 giây</span><span><i className="hq-p-15"/>15 giây</span><span><i className="hq-p-30"/>30 giây</span><span><i className="hq-p-60"/>60 giây</span><span><i className="hq-p-none"/>chưa đo</span></p>
  </figure>
}

const STATE: Record<Acc['state'], [string, string]> = { ok: ['Đã cập nhật', 'pos'], wait: ['Đang chờ lượt', 'warn'], deferred: ['Hoãn đến 16:40', 'neg'], perm: ['Lỗi quyền', 'warn'] }

function TeamQuota({ team, c }: { team: Team; c: Case }) {
  const u = USAGE[c], top = Math.max(u.app, u.bm, u.account), interval = c === 'choked' ? 60 : pace(top)
  const data = useMemo(() => series(c), [c])
  const unknown = c === 'unknown'
  const busiest = team.fb.filter(a => a.usage != null).sort((a, b) => b.usage! - a.usage!)[0]
  const perm = team.gg.filter(a => a.state === 'perm')
  // Problems of this Team, most urgent first; each says what happens and whether anyone must act.
  const problems: { tone: string; title: string; text: string; act?: string }[] = []
  if (team.fbMissing.length) problems.push({ tone: c === 'choked' ? 'neg' : 'warn', title: `CPQC Facebook chưa có ngày ${team.fbMissing.join(', ')}`,
    text: unknown ? 'Chưa đo được hạn mức nên chưa ước tính được giờ bù.' : `${team.waiting} lượt đọc của Team đang chờ${team.deferred ? `, ${team.deferred} lượt bị hoãn` : ''}. ${c === 'choked' ? `Meta bắt chờ đến ${hhmm(u.waitUntil!)}; sau đó tự bù` : 'Tự bù'}, dự kiến xong ${team.eta}.`, act: 'Không cần làm gì.' })
  if (busiest && busiest.usage! >= 60) problems.push({ tone: zone(busiest.usage!), title: `Tài khoản ${busiest.name} dùng ${busiest.usage}% hạn mức riêng`,
    text: `Meta giới hạn theo từng tài khoản. Tài khoản này đọc chậm hơn các tài khoản khác của Team; số liệu đang có đến ${busiest.through}.`, act: 'Không cần làm gì; giảm dần khi tài khoản bớt bị gọi.' })
  if (perm.length) problems.push({ tone: 'warn', title: `${perm.length} tài khoản Google lỗi quyền`, text: `${perm.map(a => a.name).join(', ')} chưa cho CRM đọc nên thiếu CPQC Google từ ${team.ggMissing.join(', ') || '06/12'}. Không phải do hạn mức.`, act: 'Cấp lại quyền đọc ở Cấu hình kết nối → Google Ads.' })
  if (!unknown && top >= 60) problems.push({ tone: zone(top), title: c === 'choked' ? 'Facebook đang bị bóp cả công ty' : 'Facebook đang giãn nhịp cả công ty',
    text: `App CRM đã dùng ${u.app}% hạn mức chung, bộ đọc gọi Meta mỗi ${interval} giây (bình thường 5 giây). Mọi Team đều về chậm hơn.` })
  if (unknown) problems.push({ tone: 'muted', title: 'Chưa đo được hạn mức Facebook', text: 'Bộ đọc Facebook không trả số từ 15:40. Bảng CPQC vẫn dùng số đã có.' })
  const worst = problems[0]?.tone ?? 'pos'
  const todo = problems.filter(p => p.act && !p.act.startsWith('Không cần'))
  return <section className="hq hq-in-cx" aria-labelledby="hq-title">
    <header><div><strong id="hq-title">Hạn mức API · {team.name}</strong><small className="hq-sub">Đo lúc {unknown ? '15:40' : '16:12'} · tự làm mới mỗi phút</small></div></header>

    <section aria-labelledby="hq-acc">
      <h2 id="hq-acc">Tài khoản quảng cáo của Team<small>{team.fb.length} Facebook{team.gg.length ? ` · ${team.gg.length} Google` : ''}</small></h2>
      <div className="table-wrap hq-impact" tabIndex={0} role="region" aria-label="Tài khoản của Team">
        <table>
          <thead><tr><th scope="col">Tài khoản</th><th scope="col">Hạn mức riêng</th><th scope="col">Đọc gần nhất</th><th scope="col">Có số đến</th><th scope="col">Trạng thái</th></tr></thead>
          <tbody>{[...team.fb.map(a => ({ ...a, src: 'Facebook' })), ...team.gg.map(a => ({ ...a, src: 'Google' }))].map(a => <tr key={a.name}>
            <th scope="row">{a.name}<small className="hq-src">{a.src}</small></th>
            <td data-label="Hạn mức riêng">{a.usage == null ? <span className="hq-ok">{a.src === 'Google' ? 'Google không báo %' : 'Chưa đo'}</span> : <span className="hq-mini"><i className="hq-meter"><i className={`hq-fill hq-${zone(a.usage)}`} style={{ width: `${a.usage}%` }}/></i><b className={`hq-t-${zone(a.usage)}`}>{a.usage}%</b></span>}</td>
            <td data-label="Đọc gần nhất">{a.last}</td><td data-label="Có số đến">{a.through}</td>
            <td data-label="Trạng thái"><span className={`hq-pill hq-pill-${STATE[a.state][1]}`}>{STATE[a.state][0]}</span></td></tr>)}</tbody>
        </table>
      </div>
    </section>

    <details className="hq-shared" open={c === 'choked'}>
      <summary>Hạn mức chung cả công ty <span>App {u.app}% · BM {u.bm}% · đọc mỗi {unknown ? '—' : interval} giây</span></summary>
      <div className="hq-cols">
        <div className={unknown ? 'hq-dim' : undefined}>
          <Meter label="App" hint="Hạn mức gọi API của app CRM" value={u.app}/>
          <Meter label="BM" hint="Hạn mức của Business Manager" value={u.bm}/>
          <h3>Nhịp đọc</h3>
          <ol className="hq-ladder">{([[5, 'dưới 60%'], [15, '60–79%'], [30, '80–89%'], [60, 'từ 90% / Meta bắt chờ']] as [number, string][]).map(([s, when]) => <li key={s} aria-current={!unknown && s === interval ? 'step' : undefined}><b>{s} giây</b><small>{when}</small></li>)}</ol>
          {c === 'choked' && <p className="hq-wait">Mở lại dự kiến <b>{hhmm(u.waitUntil!)}</b> · còn 28 phút</p>}
        </div>
        <Chart data={data} stale={unknown}/>
      </div>
    </details>
  </section>
}

const costTiles: Tile[] = [
  { id: 'facebook', kind: 'facebook', name: 'Facebook Ads', hint: 'Qua BM · token chỉ đọc', state: 'ok', status: 'Đang đọc' },
  { id: 'google', kind: 'google', name: 'Google Ads', hint: 'Qua MCC · khóa chỉ đọc', state: 'ok', status: 'Đã kết nối' },
  { id: 'tiktok_ads', kind: 'tiktok', name: 'TikTok Ads', hint: 'Qua Business Center', state: 'soon', status: 'Sắp có' },
  { id: 'shopee_ads', kind: 'shopee', name: 'Shopee Ads', hint: 'Chủ shop ủy quyền', state: 'soon', status: 'Sắp có' },
]

function Mockup() {
  const [role, setRole] = useState<Role>('ceo')
  const [c, setCase] = useState<Case>('slow')
  const [sub, setSub] = useState<'sources' | 'quota'>('quota')
  const all = teamsFor(c)
  const [teamId, setTeam] = useState('thai')
  const visible = role === 'leader' ? all.filter(t => t.id === 'thai') : all
  const team = visible.find(t => t.id === teamId) ?? visible[0]
  const allowed = role !== 'ads'
  const me = ROLES.find(r => r[0] === role)!
  const dotOf = (t: Team) => c === 'choked' ? 'neg' : c === 'unknown' ? 'muted' : t.fbMissing.length || t.gg.some(a => a.state === 'perm') ? 'warn' : 'pos'
  const current = allowed ? sub : 'sources'
  return <>
    <div className="mk-banner" role="note">
      <b>XEM THỬ TRÊN LOCAL</b> — màn thật, số giả.
      <span className="mk-roles" role="group" aria-label="Xem như">{ROLES.map(([r, , short]) => <button key={r} aria-pressed={role === r} onClick={() => setRole(r)}>{short}</button>)}</span>
      <span className="mk-roles" role="group" aria-label="Tình huống">{CASES.map(([k, label]) => <button key={k} aria-pressed={c === k} onClick={() => setCase(k)}>{label}</button>)}</span>
    </div>
    <div className="crm-app crm-live">
      <div className="crm-frame">
        <header className="product-bar"><a className="brand" href="#"><img src="/brand/mr-ecom-logo.png" alt=""/><strong>MRECRM</strong></a><a className="erp-return" href="#">Về MRERP</a><div className="crm-account"><SettingsMenu theme="light" onThemeChange={() => undefined}/><UserMenu name={me[1]} code={me[2]} onOpenProfile={() => undefined} onOpenSettings={() => undefined} onLogout={() => undefined}/></div></header>
        <div className="shell">
          <aside className="sidebar"><nav aria-label="Chức năng CRM">
            <a href="#">Quản lý đơn hàng</a><a href="#">Quảng cáo</a><a href="#">Báo cáo chi phí</a><a href="#" className="selected" aria-current="page">Cấu hình kết nối</a>{role !== 'ads' && <a href="#">Đối soát COD</a>}
          </nav></aside>
          <main>
            <section className="wc-workspace cx-workspace">
              <nav className="cx-teams" aria-label="Chọn Team">
                {visible.map(t => <button key={t.id} className="cx-team" aria-current={t.id === team.id} onClick={() => setTeam(t.id)}><span className="cx-team-text"><strong>{t.name}</strong><small className="cx-team-src"><SourceLogo kind="facebook" size={14}/>{t.fb.length} TK{t.gg.length > 0 && <> · <SourceLogo kind="google" size={14}/>{t.gg.length} TK</>}</small></span></button>)}
              </nav>
              <div className="cx-main">
                <header className="cx-head"><div><h1>{team.name}</h1><p>{team.fb.length + team.gg.length} tài khoản quảng cáo</p></div><div className="cx-switch" role="group" aria-label="Cấu hình Team"><button aria-pressed={false}>Doanh số</button><button aria-pressed>CPQC</button>{role !== 'ads' && <button aria-pressed={false}>Sheet</button>}</div></header>
                {allowed && <nav className="hq-subtabs" aria-label="CPQC">
                  <button aria-pressed={current === 'sources'} onClick={() => setSub('sources')}>Nguồn CPQC</button>
                  <button aria-pressed={current === 'quota'} onClick={() => setSub('quota')}><i className={`hq-dot hq-s-${dotOf(team)}`} aria-hidden="true"/>Hạn mức API</button>
                </nav>}
                {current === 'quota' ? <TeamQuota team={team} c={c}/> : <>
                  <SourceTiles label="Nguồn CPQC" tiles={costTiles} selected="facebook" onSelect={() => undefined}/>
                  <p className="hq-placeholder">Phần nguồn Facebook Ads / Google Ads giữ nguyên như hiện tại.{!allowed && <><br/><b>Nhân sự Ads không thấy tab Hạn mức API.</b></>}</p>
                </>}
              </div>
            </section>
          </main>
        </div>
      </div>
    </div>
  </>
}

document.documentElement.dataset.theme = 'light'
createRoot(document.getElementById('root')!).render(<StrictMode><Mockup/></StrictMode>)

// LOCAL PREVIEW ONLY (04/12/2026, ADR-0139 draft): not part of the app build, not committed.
// Renders the real CRM shell and Cấu hình kết nối styles with sample data so the new "Page theo nhân sự" screen
// can be judged next to the screens that already exist.
import { Fragment, StrictMode, useMemo, useState } from 'react'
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
import { SourceLogo } from '../../src/components/PlatformIcons'
import { SourcePanel, SourceTiles, type Tile } from '../../src/crm/connections/ConnectionTiles'
import { SettingsMenu } from '../../src/components/SettingsMenu'
import { StaffPagesPanel } from '../../src/crm/StaffPagesPanel'
import { UserMenu } from '../../src/components/UserMenu'
import './page-theo-nhan-su.css'

type Kind = 'webcake' | 'ladipage'
type Row = { id: number; who: string; kind: Kind; link: string; orders: number; sales: number; last: string; active: boolean; manual: boolean }

const NAMES = ['Đỗ Hoàng Việt', 'Lý Thị Kiem Luyến', 'Lường Tiến Học', 'Bùi Quang Hoàng Anh', 'Lê Văn Vinh']
const COUNTS = [38, 36, 14, 9, 6]
const HOSTS = ['besttrend.asia', 'kitchenjapan.asia', 'homely.asia', 'homepana.top', 'thaimall.shop']
const PATHS = ['kem-nghe', 'dao-gom', 'vacuum-bag', 'tile-pen', 'serum', 'gang-tay', 'chao', 'noi-chien', 'may-xay', 'tham-lau', 'den-ngu', 'binh-giu-nhiet', 'ke-bep', 'goi-om', 'bot-giat']
const ME = 'Lường Tiến Học'
let seed = 7
const rnd = () => (seed = (seed * 9301 + 49297) % 233280) / 233280
function sample(): Row[] {
  const rows: Row[] = []
  let id = 1
  NAMES.forEach((who, i) => {
    for (let k = 0; k < COUNTS[i]; k++) {
      const orders = Math.floor(rnd() * 60)
      rows.push({ id: id++, who, kind: rnd() < .7 ? 'webcake' : 'ladipage', link: `${HOSTS[Math.floor(rnd() * 5)]}/${PATHS[Math.floor(rnd() * 15)]}${k > 14 ? '-' + k : ''}`,
        orders, sales: orders * Math.round(380 + rnd() * 120), last: orders ? `0${1 + Math.floor(rnd() * 4)}/12 ${10 + Math.floor(rnd() * 12)}:${String(Math.floor(rnd() * 60)).padStart(2, '0')}` : '—',
        active: orders > 0, manual: k % 9 === 8 })
    }
  })
  rows.push({ id: id++, who: '', kind: 'webcake', link: 'thaimall.shop/promo', orders: 0, sales: 0, last: '—', active: false, manual: false })
  return rows
}
const money = (n: number) => n.toLocaleString('vi-VN')
const NONE = 'Chưa có đơn · chia đơn theo mã Ads'

const salesTiles: Tile[] = [
  { id: 'webcake', kind: 'webcake', name: 'Webcake', hint: 'Đơn từ landing page', state: 'ok', status: '104 page' },
  { id: 'ladipage', kind: 'ladipage', name: 'LadiPage', hint: 'Đơn từ landing page', state: 'ok', status: '40 page' },
  { id: 'shopee_shop', kind: 'shopee', name: 'Shopee shop', hint: 'Đơn và doanh thu sàn', state: 'soon', status: 'Sắp có' },
  { id: 'tiktok_shop', kind: 'tiktok', name: 'TikTok Shop', hint: 'Đơn và doanh thu sàn', state: 'soon', status: 'Sắp có' },
]

// In-memory stand-in for /api/v1/crm/webcake/manage/staff-pages/ (same shape and rules as crm_domain/staff_pages.py).
const API = '/api/v1/crm/webcake/manage/staff-pages/'
const TEAM = '00000000-0000-4000-8000-000000000001'
const UUIDS = NAMES.map((_, i) => `00000000-0000-4000-8000-00000000010${i}`)
let mockRole: 'leader' | 'staff' = 'leader'
type ApiPage = { key: string; kind: Kind; name: string; link: string; people: string[]; holder: string | null; staff_page: string | null; manual: boolean
  stats: Record<string, { orders: number; sales: string | null }>; last_order_at: string | null; state: 'active' | 'quiet' | 'none' }
const store: ApiPage[] = (() => {
  const byKey = new Map<string, ApiPage>()
  for (const r of sample()) {
    const key = r.link, who = r.who ? UUIDS[NAMES.indexOf(r.who)] : ''
    const p = byKey.get(key) ?? { key, kind: r.kind, name: '', link: 'https://' + key, people: [], holder: null, staff_page: null, manual: false, stats: {},
      last_order_at: r.orders ? new Date(Date.now() - (r.active ? 3600e3 : 5 * 86400e3)).toISOString() : null, state: r.orders ? 'active' : 'none' }
    if (who) { if (!p.people.includes(who)) p.people.push(who); p.stats[who] = { orders: r.orders, sales: r.orders ? String(r.sales * 640) : null } }
    if (r.manual && who && !p.holder) { p.holder = who; p.staff_page = crypto.randomUUID(); p.manual = true }
    byKey.set(key, p)
  }
  return [...byKey.values()]
})()
const ME_UUID = UUIDS[NAMES.indexOf(ME)]
function view() {
  const manager = mockRole === 'leader'
  const people = NAMES.map((n, i) => ({ uuid: UUIDS[i], name: n, code: n.split(' ').pop()!.toUpperCase() })).filter(p => manager || p.uuid === ME_UUID)
  const ids = new Set(people.map(p => p.uuid))
  const pages = store.filter(p => p.people.some(x => ids.has(x)) || (manager && !p.people.length)).map(p => ({ ...p, people: p.people.filter(x => ids.has(x)),
    stats: Object.fromEntries(Object.entries(p.stats).filter(([k]) => ids.has(k))) }))
  return { month: '2026-12', can_manage: manager, me: manager ? '' : ME_UUID, people, pages }
}
const keyOf = (link: string) => link.trim().replace(/^https?:\/\//, '').replace(/^www\./, '').replace(/[?#].*$/, '').replace(/\/+$/, '').toLowerCase()
const reply = (status: number, body: object) => new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } })
const realFetch = window.fetch.bind(window)
window.fetch = async (input, init) => {
  const url = typeof input === 'string' ? input : input instanceof URL ? input.href : input.url
  if (!url.startsWith(API)) return realFetch(input, init)
  await new Promise(r => setTimeout(r, 250))
  const method = (init?.method ?? 'GET').toUpperCase()
  if (method === 'GET') return reply(200, view())
  const b = JSON.parse(String(init?.body ?? '{}'))
  const manager = mockRole === 'leader'
  if (!manager && b.employee && b.employee !== ME_UUID) return reply(403, { detail: 'Nhân sự không thuộc phạm vi được sửa.' })
  if (method === 'POST' || method === 'PATCH') {
    const key = keyOf(b.link ?? '')
    if (!/^[a-z0-9-]+(\.[a-z0-9-]+)+/.test(key)) return reply(400, { errors: { link: ['Dán link page, ví dụ ten-mien.com/duong-dan.'] } })
    const current = method === 'PATCH' ? store.find(p => p.staff_page === b.uuid) : undefined
    const holder = method === 'PATCH' ? (b.employee ?? current?.holder) : b.employee
    const taken = store.find(p => p.key === key && p.holder && p.holder !== holder && p !== current)
    if (taken) return reply(400, { errors: { link: [`Page này đang do ${NAMES[UUIDS.indexOf(taken.holder!)]} giữ. Nhờ Leader chuyển.`] } })
    if (current) { const old = current.holder; current.people = current.people.filter(x => x !== old || current.stats[x]); current.holder = null; current.staff_page = null; current.manual = false }
    let p = store.find(x => x.key === key)
    if (!p) { p = { key, kind: b.kind, name: '', link: 'https://' + key, people: [], holder: null, staff_page: null, manual: false, stats: {}, last_order_at: null, state: 'none' }; store.unshift(p) }
    Object.assign(p, { holder, staff_page: crypto.randomUUID(), manual: true, kind: b.kind })
    if (!p.people.includes(holder)) p.people.push(holder)
    return reply(method === 'POST' ? 201 : 200, view())
  }
  if (method === 'DELETE') {
    const p = store.find(x => x.key === b.key)
    if (p) { p.people = p.people.filter(x => x !== b.employee); if (p.holder === b.employee) { p.holder = null; p.staff_page = null; p.manual = false } }
    return reply(200, view())
  }
  return reply(405, {})
}

function Mockup() {
  const [role, setRole] = useState<'leader' | 'staff'>('leader')
  const [panel, setPanel] = useState<{ person: string | null } | null>({ person: UUIDS[0] })
  const [revision, setRevision] = useState(0)
  const people = role === 'staff' ? [ME] : [...NAMES, '']
  const rows = useMemo(sample, [])
  const switchRole = (r: 'leader' | 'staff') => { mockRole = r; setRole(r); setRevision(v => v + 1) }
  return <>
    <div className="mk-banner" role="note">
      <b>XEM THỬ TRÊN LOCAL</b> — màn thật, dữ liệu giả.
      <span className="mk-roles" role="group" aria-label="Xem như"><button aria-pressed={role === 'leader'} onClick={() => switchRole('leader')}>Leader/CEO xem</button><button aria-pressed={role === 'staff'} onClick={() => switchRole('staff')}>Nhân sự xem</button></span>
    </div>
    <div className="crm-app crm-live">
      <div className="crm-frame">
        <header className="product-bar"><a className="brand" href="#"><img src="/brand/mr-ecom-logo.png" alt=""/><strong>MRECRM</strong></a><a className="erp-return" href="#">Về MRERP</a><div className="crm-account"><SettingsMenu theme="light" onThemeChange={() => undefined}/><UserMenu name={role === 'staff' ? ME : 'Leader Thái Lan'} code={role === 'staff' ? 'Ads' : 'Leader'} onOpenProfile={() => undefined} onOpenSettings={() => undefined} onLogout={() => undefined}/></div></header>
        <div className="shell">
          <aside className="sidebar"><nav aria-label="Chức năng CRM">
            <a href="#">Quản lý đơn hàng</a><a href="#">Quảng cáo</a><a href="#">Báo cáo chi phí</a><a href="#" className="selected" aria-current="page">Cấu hình kết nối</a>{role === 'leader' && <a href="#">Đối soát COD</a>}
          </nav></aside>
          <main>
            <section className="wc-workspace cx-workspace">
              <nav className="cx-teams" aria-label="Chọn Team">
                <button className="cx-team cx-team-all"><span className="cx-team-text"><strong>Tất cả Team</strong><small>6 Team · cấu hình API</small></span></button>
                {[['Thái Lan', 104, 40], ['Malaysia', 0, 22], ['Trend', 31, 12], ['EDU', 18, 0]].map(([name, w, l]) => <button key={name} className="cx-team" aria-current={name === 'Thái Lan'}><span className="cx-team-text"><strong>{name}</strong>{Number(w) > 0 && <small className="cx-team-src"><SourceLogo kind="webcake" size={14}/>{w} page</small>}{Number(l) > 0 && <small className="cx-team-src"><SourceLogo kind="ladipage" size={14}/>{l} page</small>}</span></button>)}
              </nav>
              <div className="cx-main">
                <header className="cx-head"><div><h1>Thái Lan</h1><p>144 page · workspace Webcake: <b>mre-thai</b></p></div><div className="cx-switch" role="group" aria-label="Cấu hình Team"><button aria-pressed>Doanh số</button><button aria-pressed={false}>CPQC</button>{role === 'leader' && <button aria-pressed={false}>Sheet</button>}</div></header>
                <SourceTiles label="Nguồn doanh số" tiles={salesTiles} selected="webcake" onSelect={() => undefined}/>
                {panel
                  ? <StaffPagesPanel key={revision} team={TEAM} person={role === 'staff' ? ME_UUID : panel.person} onBack={() => setPanel(null)}/>
                  : <SourcePanel kind="webcake" title="Webcake" subtitle="104 page · 3 page khóa Team · đơn gần nhất 04/12 16:42" actions={<>{role === 'leader' && <button>Cấu hình API</button>}<button className="crm-primary">Kiểm tra page</button></>}>
                      <div className="table-wrap"><table className="wc-tree"><thead><tr><th>Page</th><th>Nhân sự có đơn</th><th className="lp-num">Đơn hôm nay</th><th className="lp-num">Doanh số hôm nay</th><th>Lần cuối nhận đơn</th><th>Trạng thái</th></tr></thead>
                        <tbody><tr className="wc-api-row"><th colSpan={6} scope="rowgroup"><div className="wc-api-head"><button className="wc-toggle" aria-expanded>API Team Thái Lan</button><span className="wc-muted">{people.length} nhân sự · 104 page</span></div></th></tr>
                          {people.map(name => { const pages = rows.filter(r => r.who === name); return <Fragment key={name || 'none'}><tr className="wc-person-row"><th colSpan={6} scope="rowgroup">{name || NONE}<span className="wc-muted"> · {pages.length} page</span><button className="wc-link wc-staff-pages" onClick={() => setPanel({ person: name ? UUIDS[NAMES.indexOf(name)] : '' })}>Xem page →</button></th></tr>
                            {pages.slice(0, 2).map(p => <tr key={p.id} className="wc-page-row"><td><strong>{p.link.split('/')[1]}</strong><a href="#">{p.link}</a></td><td>{name ? <span className="wc-person">{name} · {p.orders} đơn</span> : 'Chưa có đơn'}</td><td className="lp-num">{Math.min(p.orders, 4)}</td><td className="lp-num">{money(Math.min(p.orders, 4) * 450)}</td><td>{p.last}</td><td><span className={`wc-state ${p.active ? 'active' : 'attention'}`}>{p.active ? 'Đang nhận đơn' : 'Im lặng'}</span></td></tr>)}
                            <tr><td colSpan={6} className="wc-muted">… {Math.max(0, pages.length - 2)} page nữa</td></tr></Fragment> })}
                        </tbody></table></div>
                    </SourcePanel>}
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

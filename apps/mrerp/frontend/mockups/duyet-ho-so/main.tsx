// LOCAL PREVIEW ONLY (26/12/2026): the profile lock and Nhân sự → Duyệt hồ sơ in the real shell. Made-up people, one in-memory store.
import { StrictMode } from 'react'
import { createRoot } from 'react-dom/client'
import App from '../../src/App'
import '../../src/index.css'
import '../../src/App.css'
import '../../src/hr-demo.css'
import '../../src/theme/clean.css'
import '../../src/theme/shell.css'
import '../../src/theme/winter.css'
import '../../src/theme/tailwind.css'
import '../../src/theme/dreams-shell.css'
import '../../src/theme/dreams-skin.css'
import '../../src/theme/skins.css'
import '../../src/theme/appearance'
const qrPic = 'data:image/svg+xml;utf8,' + encodeURIComponent(`<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 21 21" shape-rendering="crispEdges"><rect width="21" height="21" fill="#fff"/>${Array.from({ length: 441 }, (_, i) => { const x = i % 21, y = (i - x) / 21, eye = (a: number, b: number) => x >= a && x < a + 7 && y >= b && y < b + 7, ring = (a: number, b: number) => { const d = Math.max(Math.abs(x - a - 3), Math.abs(y - b - 3)); return d !== 2 }; const on = eye(0, 0) ? ring(0, 0) : eye(14, 0) ? ring(14, 0) : eye(0, 14) ? ring(0, 14) : (x * 7 + y * 13 + x * y) % 5 < 2; return on ? `<rect x="${x}" y="${y}" width="1" height="1"/>` : '' }).join('')}</svg>`)
type P = { uuid: string; employee_code: string; display_name: string; team_name: string; date_of_birth: string | null; phone: string; email: string; address: string; bank_name: string; bank_account: string; bank_qr_url: string | null; confirmed_at: string | null; approved_at: string | null; approved_by: string; return_note: string }
const day = (n: number) => new Date(Date.now() - n * 864e5).toISOString()
const full = (n: number, name: string, team: string, more: Partial<P> = {}): P => ({ uuid: `u${n}`, employee_code: `DEMO${String(n).padStart(3, '0')}`, display_name: name, team_name: team, date_of_birth: `199${n % 10}-0${n % 9 + 1}-1${n % 10}`, phone: `0900 000 0${String(n).padStart(2, '0')}`, email: `demo${n}@example.com`, address: 'Số 1 đường Mẫu, Hà Nội', bank_name: 'Vietcombank', bank_account: `00000000${n}`, bank_qr_url: qrPic, confirmed_at: day(1), approved_at: null, approved_by: '', return_note: '', ...more })
const people: P[] = [
  full(1, 'Trần Minh An', 'Education', { date_of_birth: null, email: '', bank_name: '', bank_account: '', bank_qr_url: null, confirmed_at: null }),
  full(2, 'Lê Thu Bình', 'Education'), full(3, 'Phạm Quốc Cường', 'Trend'), full(4, 'Đỗ Hải Yến', 'Malaysia', { confirmed_at: day(0) }), full(5, 'Vũ Đức Long', 'Trend', { bank_qr_url: null, confirmed_at: null }),
  full(6, 'Ngô Bảo Trâm', 'Thái Lan', { confirmed_at: null, return_note: 'Ảnh QR bị mờ, tải lại giúp em' }), full(7, 'Bùi Gia Huy', 'Education', { approved_at: day(0), approved_by: 'Nguyễn Thu Hà' }), full(9, 'Nguyễn Thu Hà', 'BackOffice', { approved_at: day(0), approved_by: 'Đặng Mai Chi' }), full(10, 'Đặng Mai Chi', 'BackOffice', { approved_at: day(0), approved_by: 'Nguyễn Thu Hà' }),
]
const keys = ['display_name', 'date_of_birth', 'phone', 'email', 'address', 'bank_name', 'bank_account', 'bank_qr_url'] as const
let who = window.name === 'hr' ? 'u10' : 'u1'
const kept = (() => { try { return JSON.parse(sessionStorage.getItem('mau') ?? '') as P[] } catch { return null } })()
if (kept) people.splice(0, people.length, ...kept)
const keep = () => { try { sessionStorage.setItem('mau', JSON.stringify(people)) } catch { /* this page only */ } }
const at = (id: string) => people.find(p => p.uuid === id)!
const row = (p: P) => { const missing = keys.filter(k => !p[k]); return { ...p, missing, state: p.approved_at ? 'approved' : p.confirmed_at && !missing.length ? 'waiting' : 'filling' } }
const emp = (p: P) => ({ ...p, employment_status: 'official', employment_status_label: 'Chính thức', rank: 'staff', job_title: p.team_name === 'BackOffice' ? 'HCNS' : 'Ads Facebook', team: `t-${p.team_name}`, version: 1, has_account: true, account_active: true, profile_confirmed_at: p.confirmed_at, profile_return_note: p.return_note, profile_approvers: ['Nguyễn Thu Hà', 'Đặng Mai Chi'], joined_on: '2025-03-01' })
const J = (data: unknown, status = 200) => new Response(JSON.stringify(data), { status, headers: { 'content-type': 'application/json' } })
const real = window.fetch.bind(window)
window.fetch = async (input, init) => {
  const url = typeof input === 'string' ? input : input instanceof URL ? input.href : input.url
  if (/^(data|blob):/.test(url)) return real(input, init)
  const p = new URL(url, 'http://x').pathname, me = at(who), hr = me.team_name === 'BackOffice', method = init?.method ?? 'GET'
  const form = init?.body instanceof FormData ? init.body : null, body = !form && typeof init?.body === 'string' ? JSON.parse(init.body) : {}
  if (p.endsWith('/auth/session/')) return J({ authenticated: true, auth_method: 'native', username: who, employee_uuid: who, employee_code: me.employee_code, display_name: me.display_name, rank: 'staff', capabilities: ['people_domain.view_employee', ...(hr ? ['people_domain.view_hr_detail', 'people_domain.change_employee', 'people_domain.add_employee', 'people_domain.import_export_employee'] : [])], product_entitlements: ['mrerp'], csrf_token: 'x', csrf_cookie_name: 'csrftoken', profile_confirmed: !!me.confirmed_at, profile_ready: !!me.approved_at, approves_profiles: hr })
  if (p.endsWith('/employees/me/bank-qr/')) { const file = form?.get('file'); me.bank_qr_url = method === 'DELETE' ? null : file instanceof File ? await new Promise<string>(done => { const r = new FileReader(); r.onload = () => done(String(r.result)); r.readAsDataURL(file) }) : qrPic; keep(); return J(emp(me)) }
  if (p.endsWith('/employees/me/confirm/')) { Object.assign(me, Object.fromEntries(keys.filter(k => k in body).map(k => [k, body[k]])), { confirmed_at: new Date().toISOString(), return_note: '' }); keep(); return J(emp(me)) }
  if (p.endsWith('/employees/me/')) return J(emp(me))
  if (p.includes('/profile-approvals/')) {
    const back = /profile-approvals\/(\w+)\/return/.exec(p)
    if (back) Object.assign(at(back[1]), { confirmed_at: null, return_note: body.note }); else if (method === 'POST') for (const id of body.uuids) Object.assign(at(id), { approved_at: new Date().toISOString(), approved_by: me.display_name })
    keep(); return J(people.map(row))
  }
  if (p.endsWith('/people/teams/')) { const list = [...new Set(people.map(x => x.team_name))].map(name => ({ uuid: `t-${name}`, code: name, name, is_active: true })); return J({ count: list.length, next: null, previous: null, results: list }) }
  if (p.endsWith('/people/employees/')) return J({ count: people.length, next: null, previous: null, results: people.map(emp) })
  if (/\/people\/employees\/u\d+\/$/.test(p)) return J(emp(at(p.split('/').at(-2)!)))
  if (p.endsWith('/feed/highlights/')) return J({ birthdays: [], newcomers: people.slice(1, 3).map(x => ({ employee_uuid: x.uuid, display_name: x.display_name, job_title: 'Ads Facebook', team_name: x.team_name })), stars: [] })
  if (p.endsWith('/feed/audience-options/')) return J({ teams: [], employees: [], my_team: null })
  if (p.includes('/leaders/') || p.includes('/chat/') || p.includes('/taskboard/') || p.includes('/avatars')) return J([])
  return J({ count: 0, next: null, previous: null, results: [] })
}
;(window as unknown as { __tab: string }).__tab = who === 'u10' ? 'people' : 'feed'
createRoot(document.getElementById('root')!).render(<StrictMode><App/></StrictMode>)
// The only thing that is not the app: whose screen this is.
const bar = document.createElement('div')
bar.style.cssText = 'position:fixed;left:50%;top:0;transform:translateX(-50%);white-space:nowrap;z-index:9999;display:flex;gap:2px;padding:2px 3px;border-radius:0 0 10px 10px;background:#111827;font:600 12px system-ui;box-shadow:0 6px 20px #0004'
for (const [key, text] of [['staff', 'Nhân sự'], ['hr', 'HCNS'], ['again', 'Làm lại']]) { const b = document.createElement('button'), on = key === (who === 'u10' ? 'hr' : 'staff'); b.textContent = text; b.style.cssText = `border:0;border-radius:7px;padding:3px 9px;cursor:pointer;background:${on ? '#fff' : 'transparent'};color:${on ? '#111827' : '#d1d5db'}`; b.onclick = () => { if (key === 'again') { sessionStorage.removeItem('mau'); window.name = '' } else window.name = key; location.reload() }; bar.append(b) }
document.body.append(bar)
if (!at(who).approved_at) document.getElementById('root')!.style.paddingTop = '22px'

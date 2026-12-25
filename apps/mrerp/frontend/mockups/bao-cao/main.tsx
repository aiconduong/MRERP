// LOCAL PREVIEW ONLY (25/12/2026): the new Báo cáo Ads screen in the real ERP shell, with made-up people and an in-memory
// server. What you do stays until the page is reloaded. Not deployed.
import { StrictMode } from 'react'
import { createRoot } from 'react-dom/client'
import '../../src/index.css'
import App from '../../src/App'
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
try { localStorage.setItem('mrerp-effect', 'off') } catch { /* private mode */ }

const uid = (n: number) => `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`
type P = { id: string; full_name: string; username: string; position: string }
const people: P[] = [['Trần Minh An', 'Ads Facebook'], ['Đỗ Hải Dương', 'Leader'], ['Lê Thu Bình', 'Ads Google'], ['Phạm Quốc Cường', 'Tester'], ['Ngô Thanh Giang', 'HCNS'], ['Vũ Thị Hà', 'Kế toán'], ['Nguyễn Văn Sếp', 'CEO']].map(([full_name, position], i) => ({ id: uid(900 + i), full_name, username: `MRE0${10 + i}`, position }))
const [ME, LEADER, BINH, , , , BOSS] = people
const day = (back: number) => new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Ho_Chi_Minh' }).format(new Date(Date.now() - back * 86400000))
const at = (date: string, hhmm: string) => new Date(`${date}T${hhmm}:00+07:00`).toISOString()
const shot = (label: string, tone: string) => 'data:image/svg+xml,' + encodeURIComponent(`<svg xmlns="http://www.w3.org/2000/svg" width="720" height="380"><rect width="720" height="380" fill="#fff"/><rect width="720" height="54" fill="${tone}"/><text x="24" y="35" font-family="sans-serif" font-size="20" fill="#fff">${label}</text>${[0, 1, 2, 3, 4].map(i => `<rect x="24" y="${82 + i * 54}" width="${420 + (i * 97) % 240}" height="14" rx="7" fill="#E4E7EC"/><rect x="24" y="${104 + i * 54}" width="${180 + (i * 61) % 200}" height="10" rx="5" fill="#F2F4F7"/>`).join('')}</svg>`)
type Pic = { uuid: string; url: string }
type Sent = { text: string; pictures: Pic[]; sent_at: string }
let pn = 0, also: P[] = []
const seen: Record<string, Record<string, string>> = {}, drafts: Record<string, { text: string; pictures: Pic[] }> = {}, mine: Record<string, Sent> = {}
const off = new Set([day(4)])
const weekend = (d: string) => [0, 6].includes(new Date(`${d}T00:00:00Z`).getUTCDay())
for (const back of [1, 2, 3, 5, 6, 7, 8]) { const d = day(back); if (weekend(d) || off.has(d) || back === 3) continue
  mine[d] = { text: `Camp A chi ${(1.8 + back / 10).toFixed(1)} triệu ra ${11 + back} đơn. Camp B tắt 2 nhóm quảng cáo lỗ.`, pictures: [{ uuid: uid(++pn), url: shot('Ads Manager · ' + d.slice(8) + '/' + d.slice(5, 7), '#175CD3') }], sent_at: at(d, back === 6 ? '18:40' : '17:3' + back) }
  seen[d] = { [LEADER.id]: at(d, '17:52') } }
const due = (d: string) => at(d, '18:00')
const state = (d: string) => off.has(d) ? 'off' : weekend(d) ? 'none' : mine[d] ? (mine[d].sent_at > due(d) ? 'late' : 'sent') : d < day(0) || new Date().toISOString() > due(d) ? 'missing' : 'due'
const to = (d: string) => [{ ...LEADER, fixed: true, seen_at: seen[d]?.[LEADER.id] ?? null }, ...also.map(x => ({ ...x, fixed: false, seen_at: seen[d]?.[x.id] ?? null }))]
const desk = (d: string) => { const draft = drafts[d] ??= { text: '', pictures: [] }
  return { kind: 'ads', date: d, state: state(d), due_at: due(d), sent_at: mine[d]?.sent_at ?? null, leader: LEADER, also, recipients: to(d), text: draft.text, pictures: draft.pictures, report: mine[d] ?? null,
    history: Array.from({ length: 21 }, (_, i) => day(i + 1)).map(x => ({ date: x, state: state(x) })) } }
// Bình picked me at her "Gửi cho", so her reports reach me.
const inbox = (d: string) => weekend(d) || d === day(2) ? [] : [{ person: BINH, state: 'sent', asked: true, sent_at: at(d, '16:5' + (+d.slice(9) % 6)), reminded_at: null,
  report: { text: 'Google Search: chi 1,2 triệu, 9 đơn. Từ khóa "khóa học online" đang rẻ, mai tăng thầu.', pictures: [{ uuid: uid(700 + +d.slice(8)), url: shot('Google Ads · ' + d.slice(8) + '/' + d.slice(5, 7), '#067647') }], sent_at: at(d, '16:5' + (+d.slice(9) % 6)) } }]
  .filter(r => r.sent_at <= new Date().toISOString())

const J = (b: unknown, status = 200) => new Response(JSON.stringify(b), { status, headers: { 'content-type': 'application/json' } })
const real = window.fetch.bind(window)
window.fetch = async (input, init) => {
  const raw = typeof input === 'string' ? input : input instanceof URL ? input.href : input.url
  const url = new URL(raw, location.href), p = url.pathname.replace(/^\/[A-Za-z]:/, '')
  if (!p.startsWith('/api/')) return real(input, init)
  await new Promise(r => setTimeout(r, 60))
  const method = (init?.method ?? 'GET').toUpperCase(), form = init?.body instanceof FormData ? init.body : null
  const b = (() => { try { return JSON.parse(String(init?.body ?? '{}')) } catch { return {} } })()
  if (p === '/api/v1/auth/session/') return J({ authenticated: true, auth_method: 'native', username: ME.username, employee_uuid: ME.id, employee_code: ME.username, display_name: ME.full_name, rank: 'staff', capabilities: ['feed_domain.add_post'], product_entitlements: ['mrerp'], csrf_token: 'x', csrf_cookie_name: 'csrftoken', profile_confirmed: true })
  const R = '/api/v1/reports/'
  if (p.startsWith(R)) { const r = p.slice(R.length), d = url.searchParams.get('date') ?? day(0)
    if (r === 'due/') return J({ count: mine[day(0)] ? 0 : 1, owes: true, leads: false, reads: false, kinds: ['ads'], team_kinds: [], optional: true })
    if (r === 'role/' && method === 'PUT') { (drafts[d] ??= { text: '', pictures: [] }).text = b.text; return J(desk(d)) }
    if (r === 'role/') return J(desk(d))
    if (r === 'role/pictures/') { for (const f of form!.getAll('files') as File[]) (drafts[d] ??= { text: '', pictures: [] }).pictures.push({ uuid: uid(++pn), url: URL.createObjectURL(f) }); return J(desk(d)) }
    if (r.startsWith('role/pictures/')) return J({ ok: true })
    if (r === 'role/send/') { mine[d] = { text: b.text, pictures: (drafts[d]?.pictures ?? []).concat(mine[d]?.pictures ?? []).filter(x => b.pictures.includes(x.uuid)), sent_at: new Date().toISOString() }; drafts[d] = { text: '', pictures: [] }; delete seen[d]
      setTimeout(() => { (seen[d] ??= {})[LEADER.id] = new Date().toISOString() }, 8000); return J(desk(d)) }
    if (r === 'role/also/') { also = (b.ids as string[]).map(id => people.find(x => x.id === id)!); return J(desk(d)) }
    if (r === 'role/team/') return J({ due_at: due(d), rows: inbox(d) })
    return J({}) }
  if (p.includes('/taskboard/people')) return J(people.filter(x => x !== ME))
  if (p.includes('/taskboard/') || p.includes('/avatars')) return J(p.includes('/avatars') ? { photos: [], removed_reason: '' } : [])
  return J({ count: 0, next: null, previous: null, results: [] })
}
void BOSS
;(window as unknown as { __tab?: string }).__tab = 'reports'
createRoot(document.getElementById('root')!).render(<StrictMode><App /></StrictMode>)

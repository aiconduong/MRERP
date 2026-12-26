// LOCAL PREVIEW ONLY (26/12/2026): Tin nhắn đợt 1 in the real ERP shell. Made-up people, one in-memory store that answers back.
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

const banner = (a: string, b: string, words: string) => 'data:image/svg+xml;utf8,' + encodeURIComponent(`<svg xmlns="http://www.w3.org/2000/svg" width="764" height="400"><defs><linearGradient id="g" x1="0" y1="0" x2="1" y2="1"><stop stop-color="${a}"/><stop offset="1" stop-color="${b}"/></linearGradient></defs><rect width="100%" height="100%" fill="url(#g)"/><circle cx="620" cy="110" r="210" fill="#fff" opacity=".12"/><text x="50%" y="54%" text-anchor="middle" font-family="sans-serif" font-weight="800" font-size="52" fill="#fff">${words}</text></svg>`)
type L = { url: string; title: string; site: string; image: string; description: string }
type M = { id: number; conv: string; from: string; text: string; at: string; reply: number | null; recalled: boolean; felt: Record<string, string>; link: L | null; mentions: string[] }
const ME = 'DEMO001', MIN = 60000
const P: Record<string, { name: string; title: string; seen: number | null }> = { // seen: minutes since they were last in the app; null = in it now
  DEMO001: { name: 'Trần Minh An', title: 'Ads Facebook', seen: null }, DEMO002: { name: 'Lê Thu Bình', title: 'Leader Education', seen: null }, DEMO003: { name: 'Phạm Quốc Cường', title: 'Ads Google', seen: 12 },
  DEMO004: { name: 'Đỗ Hải Yến', title: 'HCNS', seen: 190 }, DEMO005: { name: 'Vũ Đức Long', title: 'Tester', seen: null }, DEMO006: { name: 'Ngô Bảo Trâm', title: 'Kế toán', seen: null },
}
const ago = (min: number) => new Date(Date.now() - min * MIN).toISOString()
const who = (code: string) => ({ code, name: P[code].name, title: P[code].title, working: true, nick: '', online: P[code].seen === null, last_seen: P[code].seen === null ? null : ago(P[code].seen!) })
const linkOf = (text: string): L | null => { const url = /https?:\/\/[^\s]+/.exec(text)?.[0]; if (!url) return null; const site = new URL(url).hostname.replace(/^www\./, '')
  return url.includes('ke-hoach') ? { url, site, title: 'Kế hoạch quảng cáo Tết 2027 · Team Education', description: 'Ngân sách, lịch lên camp và mục tiêu doanh số từng tuần.', image: banner('#1d4ed8', '#7c3aed', 'Kế hoạch Tết 2027') }
    : { url, site, title: `Trang trên ${site}`, description: 'Tiêu đề và ảnh do máy chủ đọc từ trang này.', image: banner('#0f766e', '#65a30d', site) } }
let seq = 0, rev = 0
const all: M[] = []
const msg = (conv: string, from: string, min: number, text: string, more: Partial<M> = {}) => { const m: M = { id: ++seq, conv, from, text, at: ago(min), reply: null, recalled: false, felt: {}, link: linkOf(text), mentions: [], ...more }; all.push(m); rev++; return m }
type C = { id: string; kind: 'direct' | 'group'; name: string; people: string[]; pins: number[]; upto: Record<string, number>; typing: string[]; unread: number; look: { color: string; wallpaper: string; font: string } }
const convs: C[] = [
  { id: 'd1', kind: 'direct', name: '', people: [ME, 'DEMO002'], pins: [], upto: {}, typing: [], unread: 0, look: { color: '', wallpaper: '', font: '' } },
  { id: 'd2', kind: 'direct', name: '', people: [ME, 'DEMO003'], pins: [], upto: {}, typing: [], unread: 0, look: { color: '', wallpaper: '', font: '' } },
  { id: 'd3', kind: 'direct', name: '', people: [ME, 'DEMO004'], pins: [], upto: {}, typing: [], unread: 0, look: { color: '', wallpaper: '', font: '' } },
  { id: 'g1', kind: 'group', name: 'Team Education', people: Object.keys(P), pins: [], upto: {}, typing: [], unread: 0, look: { color: 'violet', wallpaper: '', font: '' } },
]
const C = (id: string) => convs.find(c => c.id === id)!
// d1: with the Leader, who is in the app now
msg('d1', 'DEMO002', 1500, 'An ơi, mai họp Team lúc 9 giờ nhé.')
msg('d1', ME, 1495, 'Dạ chị, em chuẩn bị số tuần này luôn.')
msg('d1', 'DEMO002', 62, 'Chị gửi kế hoạch Tết, em xem trước: https://docs.mrecom.vn/ke-hoach-tet-2027')
msg('d1', ME, 58, 'Em xem rồi, phần ngân sách tuần 2 em nghĩ nên tăng thêm.')
msg('d1', 'DEMO002', 55, 'Ok, em ghi vào báo cáo tuần để chị duyệt.')
C('d1').upto.DEMO002 = msg('d1', ME, 9, 'Em gửi báo cáo trong chiều nay ạ.').id
// d2: with someone who left the app 12 minutes ago: my newest one is only "sent"
msg('d2', 'DEMO003', 200, 'Camp Google tuần này ông chạy mấy nhóm?')
C('d2').upto.DEMO003 = msg('d2', ME, 190, '3 nhóm, 2 nhóm đang ra đơn tốt.').id
msg('d2', ME, 4, 'Tí họp xong ông gửi tôi file từ khóa nhé.')
// d3
C('d3').upto.DEMO004 = msg('d3', ME, 2900, 'Chị ơi em xin đến muộn 20 phút sáng mai ạ.').id
msg('d3', 'DEMO004', 2890, 'Ok em, nhớ gửi đơn trên app.')
// g1: a group with pinned messages and people who stopped reading at different places
const rule = msg('g1', 'DEMO002', 4300, 'Quy định Team: báo cáo ngày gửi trước 18:00, báo cáo tuần gửi trước 17:00 thứ Sáu.')
msg('g1', 'DEMO005', 4290, 'Dạ rõ ạ.')
const meet = msg('g1', 'DEMO002', 130, 'Lịch họp Team tuần này: 9:00 thứ Hai, phòng họp tầng 3.')
msg('g1', 'DEMO003', 120, 'Anh em nhớ cập nhật số trước khi họp nhé.')
C('g1').upto.DEMO004 = msg('g1', 'DEMO006', 95, 'Kế toán cần hóa đơn quảng cáo tháng 12 trước ngày 28 ạ.').id
msg('g1', ME, 90, 'Em gửi hóa đơn Facebook rồi nha chị Trâm.', { felt: { DEMO006: '❤️', DEMO002: '👍' } })
C('g1').upto.DEMO006 = C('g1').upto.DEMO003 = msg('g1', 'DEMO005', 40, 'Mã test mới đang win, mai em báo cáo chi tiết.').id
C('g1').upto.DEMO002 = C('g1').upto.DEMO005 = msg('g1', ME, 22, 'Tuyệt, họp xong mình xem báo cáo của Long luôn.').id
C('g1').pins = [meet.id, rule.id]
for (const c of convs) c.upto[ME] = all.filter(m => m.conv === c.id).at(-1)!.id

const fold = (s: string) => s.normalize('NFD').replace(/[\u0300-\u036f]/g, '').replace(/đ/g, 'd').replace(/Đ/g, 'D').toLowerCase()
const of = (id: string) => all.filter(m => m.conv === id)
const gist = (m: M) => m.recalled ? 'Tin nhắn đã thu hồi' : m.text
const view = (m: M): unknown => { const q = all.find(x => x.id === m.reply), c = C(m.conv)
  return { id: m.id, sender: who(m.from), mine: m.from === ME, text: m.recalled ? '' : m.text, at: m.at, edited: false, recalled: m.recalled, can_recall: m.from === ME && !m.recalled, sticker: '', forwarded: false, system: false, files: [], link: m.recalled ? null : m.link, pinned: c.pins.includes(m.id),
    mentions: m.mentions.map(code => ({ code, name: P[code].name, me: code === ME })), reply_to: q ? { id: q.id, name: q.from === ME ? 'Bạn' : P[q.from].name, text: gist(q) } : null,
    reactions: [...new Set(Object.values(m.felt))].map(emoji => ({ emoji, count: Object.values(m.felt).filter(x => x === emoji).length, mine: m.felt[ME] === emoji, names: Object.keys(m.felt).filter(k => m.felt[k] === emoji).map(k => P[k].name) })) } }
const conv = (c: C): unknown => { const last = of(c.id).at(-1)!, peer = c.kind === 'direct' ? who(c.people.find(x => x !== ME)!) : null
  return { id: c.id, kind: c.kind, name: peer?.name ?? c.name, peer, members_count: c.people.length, muted: false, unread: c.unread, mentioned: false, hidden: false, team_name: '', role: 'member', can_manage: false, can_edit: true, can_invite: true, can_nick: true, can_style: true, can_leave: true, can_tag_all: true, logo: '', ...c.look,
    stamp: String(rev), last: { text: gist(last), at: last.at, sender: P[last.from].name.split(' ').at(-1), mine: last.from === ME },
    typing: c.typing.map(who), can_pin: true, online: c.kind === 'group' ? c.people.filter(x => x !== ME && P[x].seen === null).length : 0,
    pins: c.pins.map(id => all.find(m => m.id === id)!).filter(m => !m.recalled).map(m => ({ id: m.id, name: m.from === ME ? 'Bạn' : P[m.from].name, text: m.text })) } }
const order = () => [...convs].sort((a, b) => of(b.id).at(-1)!.at.localeCompare(of(a.id).at(-1)!.at))

// The others answer: read, write for a moment, reply. Someone out of the app stays silent, so "Đã gửi" stays.
const REPLIES = ['Ok em nhé 👍', 'Chị xem rồi, để chị trả lời sau họp.', 'Được đó, làm vậy đi.', 'Cảm ơn An nha.']
let turn = 0
const later = (ms: number, run: () => void) => window.setTimeout(() => { run(); rev++ }, ms)
function answer(c: C, mine: M) {
  const here = c.people.filter(x => x !== ME && P[x].seen === null); if (!here.length) return
  here.forEach((code, i) => later(700 + i * 500, () => { c.upto[code] = Math.max(c.upto[code] ?? 0, mine.id) }))
  const one = here[turn % here.length]
  later(1500, () => { c.typing = [one] })
  later(4300, () => { c.typing = []; const m = msg(c.id, one, 0, REPLIES[turn++ % REPLIES.length]); c.upto[one] = m.id; c.upto[ME] = m.id })
}
later(2600, () => { C('g1').typing = ['DEMO005'] })
later(6400, () => { const c = C('g1'); c.typing = []; const m = msg('g1', 'DEMO005', 0, 'Em gửi báo cáo test trong nhóm rồi ạ: https://docs.mrecom.vn/bao-cao-test-tuan-52'); c.upto.DEMO005 = m.id; c.unread += 1 })

const J = (b: unknown, status = 200) => new Response(status === 204 ? null : JSON.stringify(b), { status, headers: { 'content-type': 'application/json' } })
const real = window.fetch.bind(window)
window.fetch = async (input, init) => {
  const url = new URL(typeof input === 'string' ? input : input instanceof URL ? input.href : input.url, location.href), p = url.pathname.replace(/^\/[A-Za-z]:/, '')
  if (!p.startsWith('/api/')) return real(input, init)
  await new Promise(r => setTimeout(r, 30))
  const method = (init?.method ?? 'GET').toUpperCase(), form = init?.body instanceof FormData ? init.body : null
  const body = form ? { text: String(form.get('text') ?? ''), reply_to: Number(form.get('reply_to')) || null } : JSON.parse(String(init?.body ?? '{}'))
  if (p.endsWith('/auth/session/')) return J({ authenticated: true, auth_method: 'native', username: 'demo', employee_uuid: 'u1', employee_code: ME, display_name: P[ME].name, rank: 'staff', capabilities: ['feed_domain.add_post'], product_entitlements: ['mrerp'], csrf_token: 'x', csrf_cookie_name: 'csrftoken', profile_confirmed: true, profile_ready: true })
  const find = (q: string, only?: string) => { const want = fold(q.trim()); return { items: all.filter(m => !m.recalled && (!only || m.conv === only) && fold(m.text).includes(want)).reverse().map(m => ({ conversation: m.conv, id: m.id, name: m.from === ME ? 'Bạn' : P[m.from].name.split(' ').at(-1), text: m.text, at: m.at })) } }
  if (p.endsWith('/chat/find/')) return J(find(url.searchParams.get('q') ?? ''))
  if (p.endsWith('/chat/conversations/') && method === 'GET') return J(order().map(conv))
  if (p.endsWith('/chat/people/')) return J(Object.keys(P).filter(x => x !== ME).map(who))
  const at = /chat\/conversations\/(\w+)\/(.*)$/.exec(p), c = at && convs.find(x => x.id === at[1]), rest = at?.[2] ?? ''
  if (c) {
    if (rest === 'find/') return J(find(url.searchParams.get('q') ?? '', c.id))
    if (rest === 'typing/') return J({})
    if (rest === 'read/') { c.unread = 0; c.upto[ME] = of(c.id).at(-1)!.id; rev++; return J({}) }
    if (rest === 'members/') return J(c.people.map(x => ({ ...who(x), role: 'member' })))
    if (rest === 'shared/') return J({ items: [], has_more: false, next: null })
    if (rest === 'settings/') { c.look = { ...c.look, ...body }; rev++; return J(conv(c)) }
    if (rest === 'messages/' && method === 'GET') return J({ has_more: false, messages: of(c.id).map(view), seen: c.people.filter(x => x !== ME && c.upto[x]).map(x => ({ code: x, name: P[x].name, upto: c.upto[x] })) })
    if (rest === 'messages/') { const made = msg(c.id, ME, 0, body.text ?? '', { reply: body.reply_to ?? null, mentions: body.mentions ?? [] }); c.upto[ME] = made.id; answer(c, made); return J(view(made), 201) }
    const act = /^messages\/(\d+)\/(recall|react|hide|pin)\/$/.exec(rest), m = act && all.find(x => x.id === Number(act[1]))
    if (act && m) {
      if (act[2] === 'recall') m.recalled = true
      if (act[2] === 'react') { if (m.felt[ME] === body.emoji) delete m.felt[ME]; else m.felt[ME] = body.emoji }
      if (act[2] === 'hide') all.splice(all.indexOf(m), 1)
      if (act[2] === 'pin') { if (body.pinned && !c.pins.includes(m.id) && c.pins.length >= 3) return J({ detail: 'Mỗi cuộc trò chuyện ghim tối đa 3 tin.' }, 400); c.pins = body.pinned ? [m.id, ...c.pins.filter(x => x !== m.id)] : c.pins.filter(x => x !== m.id) }
      rev++; return J(view(m))
    }
  }
  const wall = /feed\/walls\/(DEMO\d+)/.exec(p)
  if (wall) return J({ person: { uuid: wall[1], employee_code: wall[1], display_name: P[wall[1]].name, job_title: P[wall[1]].title, team_name: 'Education', stars: 120, working: true, birthday: null }, is_me: wall[1] === ME, can_write: true, can_message: wall[1] !== ME, counts: { wall: 0, own: 0, notes: 0, wishes: 0 }, star_gifts: [], teammates: [] })
  if (p.includes('/chat/') || p.includes('/taskboard/') || p.includes('/avatars')) return J([])
  return J({ count: 0, next: null, previous: null, results: [] })
}
;(window as unknown as { __tab: string }).__tab = 'chat'
createRoot(document.getElementById('root')!).render(<StrictMode><App/></StrictMode>)

// LOCAL PREVIEW ONLY (25/12/2026): the real Tin nhắn in the real ERP shell. Made-up people, one in-memory store.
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
import coffee from '../../public/gifts/coffee.webp'
import dining from '../../public/gifts/dining.webp'
import travel from '../../public/gifts/travel.webp'

const banner = (w: number, h: number, a: string, b: string, words: string) => 'data:image/svg+xml;utf8,' + encodeURIComponent(`<svg xmlns="http://www.w3.org/2000/svg" width="${w}" height="${h}"><defs><linearGradient id="g" x1="0" y1="0" x2="1" y2="1"><stop stop-color="${a}"/><stop offset="1" stop-color="${b}"/></linearGradient></defs><rect width="100%" height="100%" fill="url(#g)"/><circle cx="${w * .8}" cy="${h * .3}" r="${h * .5}" fill="#fff" opacity=".12"/><text x="50%" y="54%" text-anchor="middle" font-family="sans-serif" font-weight="800" font-size="${Math.min(w, h) * .16}" fill="#fff">${words}</text></svg>`)
type F = { name: string; url: string; kind: 'image' | 'file'; size: number; expired: boolean }
type M = { id: number; from: string; text: string; at: string; files: F[]; sticker: string; reply: number | null; recalled: boolean; felt: Record<string, string> }
const names: Record<string, string> = { DEMO001: 'Trần Minh An', DEMO002: 'Lê Thu Bình', DEMO003: 'Phạm Quốc Cường' }, ME = 'DEMO001'
const ago = (min: number) => new Date(Date.now() - min * 60000).toISOString()
const pic = (name: string, url: string): F => ({ name, url, kind: 'image', size: 90000, expired: false })
const nicks: Record<string, string> = {}
let seq = 0, look = { color: '', wallpaper: 'sea', font: '' }
const msg = (from: string, min: number, text: string, more: Partial<M> = {}): M => ({ id: ++seq, from, text, at: ago(min), files: [], sticker: '', reply: null, recalled: false, felt: {}, ...more })
const messages: M[] = [
  msg(ME, 60 * 24 * 3, 'Tin này gửi từ 3 ngày trước, giờ vẫn thu hồi được.'),
  msg('DEMO002', 40, 'Công ty mình có vé tặng, chị em nào thích đi không nè', { files: [pic('ve-tang.svg', banner(1280, 470, '#14532d', '#65a30d', 'Đêm nhạc cuối năm'))] }),
  msg('DEMO003', 37, 'Mấy vé thế chị?'), msg('DEMO002', 36, '4 vé'),
  msg('DEMO003', 35, '', { sticker: 'bao-mung' }),
  msg(ME, 30, 'Cho em xin 1 vé nhé', { files: [pic('anh-doc.svg', banner(600, 900, '#1d4ed8', '#7c3aed', 'Ảnh dọc'))] }),
  msg('DEMO002', 26, '', { files: [pic('a.webp', coffee), pic('b.webp', dining), pic('c.webp', travel)] }),
  msg('DEMO002', 25, '', { sticker: 'hop-tac' }), msg(ME, 20, '', { sticker: 'bao-cam-on' }),
]
const who = (code: string) => ({ code, name: names[code], title: 'Ads Facebook', working: true, nick: '' })
const view = (m: M): unknown => { const q = messages.find(x => x.id === m.reply)
  return { id: m.id, sender: { ...who(m.from), nick: nicks[m.from] ?? '' }, mine: m.from === ME, text: m.recalled ? '' : m.text, at: m.at, edited: false, recalled: m.recalled, can_recall: m.from === ME && !m.recalled, sticker: m.recalled ? '' : m.sticker, forwarded: false, system: false, mentions: [], files: m.recalled ? [] : m.files,
    reply_to: q ? { id: q.id, name: q.from === ME ? 'Bạn' : names[q.from], text: q.recalled ? 'Tin nhắn đã thu hồi' : q.sticker ? 'Nhãn dán' : q.text || 'Ảnh' } : null,
    reactions: [...new Set(Object.values(m.felt))].map(emoji => ({ emoji, count: Object.values(m.felt).filter(x => x === emoji).length, mine: m.felt[ME] === emoji, names: Object.keys(m.felt).filter(k => m.felt[k] === emoji).map(k => names[k]) })) } }
const conv = () => { const last = messages.at(-1)!
  return { id: 'g1', kind: 'group', name: 'Team Education', peer: null, members_count: 3, muted: false, unread: 0, mentioned: false, hidden: false, team_name: '', role: 'member', can_manage: false, can_edit: true, can_invite: true, can_nick: true, can_style: true, can_leave: true, can_tag_all: true, logo: '', ...look,
    stamp: String(seq) + messages.filter(m => m.recalled).length, last: { text: last.recalled ? 'Tin nhắn đã thu hồi' : last.sticker ? 'Nhãn dán' : last.text || 'Ảnh', at: last.at, sender: names[last.from], mine: last.from === ME } } }
const J = (b: unknown, status = 200) => new Response(status === 204 ? null : JSON.stringify(b), { status, headers: { 'content-type': 'application/json' } })
const real = window.fetch.bind(window)
window.fetch = async (input, init) => {
  const url = new URL(typeof input === 'string' ? input : input instanceof URL ? input.href : input.url, location.href), p = url.pathname.replace(/^\/[A-Za-z]:/, '')
  if (!p.startsWith('/api/')) return real(input, init)
  await new Promise(r => setTimeout(r, 40))
  const method = (init?.method ?? 'GET').toUpperCase(), form = init?.body instanceof FormData ? init.body : null
  const body = form ? { text: String(form.get('text') ?? ''), reply_to: Number(form.get('reply_to')) || null, sticker: '', emoji: '' } : JSON.parse(String(init?.body ?? '{}'))
  if (p.endsWith('/auth/session/')) return J({ authenticated: true, auth_method: 'native', username: 'demo', employee_uuid: 'u1', employee_code: ME, display_name: names[ME], rank: 'staff', capabilities: ['feed_domain.add_post'], product_entitlements: ['mrerp'], csrf_token: 'x', csrf_cookie_name: 'csrftoken', profile_confirmed: true })
  if (p.endsWith('/chat/conversations/')) return J([conv()])
  if (p.endsWith('/chat/people/')) return J(Object.keys(names).filter(x => x !== ME).map(who))
  if (p.endsWith('/nickname/')) { nicks[body.code] = body.nickname; seq += 1 }
  if (p.endsWith('/members/') || p.endsWith('/nickname/')) return J(Object.keys(names).map(x => ({ ...who(x), role: 'member', nick: nicks[x] ?? '' })))
  if (p.endsWith('/messages/') && method === 'GET') return J({ has_more: false, messages: messages.map(view) })
  if (p.endsWith('/messages/')) { const files = form ? form.getAll('files').filter((f): f is File => f instanceof File).map(f => ({ name: f.name, url: URL.createObjectURL(f), kind: f.type.startsWith('image/') ? 'image' as const : 'file' as const, size: f.size, expired: false })) : []
    const made = msg(ME, 0, body.text ?? '', { sticker: body.sticker ?? '', reply: body.reply_to ?? null, files }); messages.push(made); return J(view(made), 201) }
  if (p.endsWith('/settings/')) { look = { ...look, ...body }; seq += 1; return J(conv()) }
  const wall = /feed\/walls\/(DEMO\d+)/.exec(p)
  if (wall) return J({ person: { uuid: wall[1], employee_code: wall[1], display_name: names[wall[1]], job_title: 'Ads Facebook', team_name: 'Education', stars: 120, working: true, birthday: null }, is_me: wall[1] === ME, can_write: true, can_message: wall[1] !== ME, counts: { wall: 0, own: 0, notes: 0, wishes: 0 }, star_gifts: [], teammates: [] })
  const act = /messages\/(\d+)\/(recall|react|hide)\/$/.exec(p), m = act && messages.find(x => x.id === Number(act[1]))
  if (act && m) {
    if (act[2] === 'recall') m.recalled = true
    if (act[2] === 'react') { if (m.felt[ME] === body.emoji) delete m.felt[ME]; else m.felt[ME] = body.emoji }
    if (act[2] === 'hide') messages.splice(messages.indexOf(m), 1)
    return J(view(m))
  }
  if (p.includes('/chat/') || p.includes('/taskboard/') || p.includes('/avatars')) return J([])
  return J({ count: 0, next: null, previous: null, results: [] })
}
;(window as unknown as { __tab: string }).__tab = 'chat'
createRoot(document.getElementById('root')!).render(<StrictMode><App/></StrictMode>)

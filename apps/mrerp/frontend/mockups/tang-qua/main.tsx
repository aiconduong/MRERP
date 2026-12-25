// LOCAL PREVIEW ONLY (24/12/2026): the real Bảng tin, the proposed "Trang cá nhân" (wall) and the real Tin nhắn in the
// real ERP shell. Made-up people; one in-memory store, so what you write stays until the page is reloaded.
import { StrictMode, useEffect, useState } from 'react'
import { createRoot } from 'react-dom/client'
import '../../src/index.css'
import App from '../../src/App'
import { GiftInbox } from '../../src/rewards/GiftInbox'
import type { WaitingGift } from '../../src/rewards/GiftInbox'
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
import milkTea from '../../public/gifts/milk-tea.webp'
import dining from '../../public/gifts/dining.webp'
import travel from '../../public/gifts/travel.webp'
import gift from '../../public/gifts/gift.webp'
import coffee from '../../public/gifts/coffee.webp'
import lunch from '../../public/gifts/lunch.webp'
import dayOff from '../../public/gifts/day-off.webp'
try { localStorage.setItem('mrerp-effect', 'off') } catch { /* private mode */ }

const uid = (n: number) => `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`
const now = new Date(), iso = (minutesAgo: number) => new Date(Date.now() - minutesAgo * 60000).toISOString()
type P = { uuid: string; code: string; name: string; title: string; team: string; joined: string; stars: number; day: number; month: number }
const mk = (n: number, code: string, name: string, title: string, team: string, joined: string, stars: number, day: number, month: number): P => ({ uuid: uid(n), code, name, title, team, joined, stars, day, month })
const people = [
  mk(1, 'MRE003', 'Trần Minh An', 'Ads Facebook', 'Education', '2025-03-10', 240, 14, 5),
  mk(2, 'MRE010', 'Lê Thu Bình', 'Ads Google', 'Education', '2025-06-02', 315, now.getDate(), now.getMonth() + 1),
  mk(3, 'MRE017', 'Phạm Quốc Cường', 'Tester', 'Trend Test', '2025-09-15', 180, 3, now.getMonth() + 1 === 12 ? 12 : now.getMonth() + 1),
  mk(4, 'MRE024', 'Đỗ Hải Dương', 'Leader', 'Education', '2024-11-01', 420, 22, 8),
  mk(5, 'MRE031', 'Ngô Thanh Giang', 'HCNS', 'BackOffice', '2024-08-19', 205, 9, 2),
  mk(6, 'MRE038', 'Vũ Thị Hà', 'Kế toán', 'BackOffice', '2025-01-06', 150, 27, 10),
  mk(7, 'MRE045', 'Bùi Văn Khánh', 'Ads Facebook', 'Thái Lan', '2026-12-08', 100, 30, 6),
]
const ME = people[0], by = (who: string) => people.find(p => p.uuid === who || p.code === who)

type R = Record<string, string> // employee uuid -> reaction kind
type C = { id: string; author: string; content: string; at: string; likes: R; replies: C[] }
type Post = { id: string; author: string; wall: string | null; content: string; at: string; official?: boolean; team?: boolean; image?: string; reacts: R; comments: C[]; edited?: string }
let seq = 100
const react = (...pairs: [number, string][]): R => Object.fromEntries(pairs.map(([n, k]) => [uid(n), k]))
const c = (author: number, content: string, minutes: number, replies: C[] = []): C => ({ id: uid(++seq), author: uid(author), content, at: iso(minutes), likes: {}, replies })
// Stars given this year: [to, from, amount, days ago, message]. Khánh (7) is new and has none, to show the empty tabs.
const gifts = ([
  [2, 4, 5, 2, 'Chốt 3 camp Google trong một tuần, CPQC về 21%. Làm rất chắc tay.'], [2, 1, 3, 6, 'Cảm ơn em hỗ trợ camp Google hôm trước.'], [2, 3, 2, 11, 'Chị Bình chỉ em cách đặt tên camp, test nhanh hơn hẳn.'],
  [2, 5, 5, 34, 'Luôn nộp báo cáo đúng giờ, HCNS không phải nhắc lần nào.'], [2, 4, 5, 63, 'Dẫn người mới của Team rất tận tình.'], [2, 6, 2, 98, 'Hóa đơn quảng cáo gửi đủ và sớm.'], [2, 1, 4, 140, 'Chia sẻ cách đọc báo cáo Google cho cả Team.'],
  [2, 4, 5, 190, 'Tháng 6 vượt mục tiêu doanh số.'], [2, 3, 3, 250, ''], [2, 5, 3, 300, 'Hỗ trợ tổ chức team building.'],
  [1, 4, 5, 3, 'Camp Facebook tháng 12 vượt mục tiêu tuần.'], [1, 3, 3, 4, 'Anh An ở lại hướng dẫn em đọc báo cáo chi phí.'], [1, 2, 2, 45, 'Cảm ơn anh đã mời cà phê cả Team.'], [1, 5, 4, 120, 'Góp ý rất kỹ cho quy trình xin nghỉ mới.'],
  [3, 2, 4, 5, 'Test giúp mẫu quảng cáo mới, ra kết quả trong một buổi.'], [3, 4, 3, 70, 'Tìm ra 2 mã win trong tháng.'], [4, 2, 5, 8, 'Anh Dương mời cả Team ăn mừng chốt quý.'], [4, 5, 5, 160, 'Leader duyệt đơn nhanh nhất công ty.'],
] as const).map(([to, from, amount, days, message], i) => ({ to: uid(to), from: by(uid(from))!, amount: { 5: 50, 4: 25, 3: 10, 2: 5 }[amount as number] ?? 1, message, at: iso(60 * 24 * days), id: uid(900 + i) })).filter(g => new Date(g.at).getFullYear() === now.getFullYear())
let posts: Post[] = [
  { id: uid(++seq), author: uid(6), wall: uid(2), content: 'Bình ơi, cảm ơn em tháng này gửi hóa đơn quảng cáo sớm, chị khóa sổ kịp ngày 5.', at: iso(60 * 24 * 3), reacts: react([2, 'love']), comments: [] },
  { id: uid(++seq), author: uid(3), wall: uid(2), content: 'Nhờ chị Bình chỉ cách đặt tên camp mà em test nhanh hơn hẳn. Cảm ơn chị nhiều!', at: iso(60 * 24 * 11), reacts: react([2, 'like'], [4, 'like']), comments: [] },
  { id: uid(++seq), author: uid(4), wall: uid(2), content: 'Một năm vào Team rồi đấy. Từ người mới thành người dẫn người mới.\nCảm ơn em vì đã luôn làm việc tử tế.', at: iso(60 * 24 * 30), reacts: react([2, 'love'], [1, 'love'], [3, 'like']), comments: [] },
  { id: uid(++seq), author: uid(4), wall: uid(2), content: 'Chúc mừng sinh nhật Bình! Chúc em tuổi mới nhiều sức khỏe, camp nào cũng xanh. Cả Team mời trà sữa chiều nay nhé 🎂', at: iso(25), image: gift, reacts: react([1, 'love'], [3, 'celebrate'], [5, 'celebrate'], [6, 'love']), comments: [c(2, 'Em cảm ơn anh Dương và cả Team ạ!', 18), c(6, 'Chiều nay 3 giờ nha mọi người.', 12)] },
  { id: uid(++seq), author: uid(3), wall: uid(2), content: 'Sinh nhật vui vẻ chị Bình ơi 🎉', at: iso(48), reacts: react([2, 'love'], [4, 'like']), comments: [] },
  { id: uid(++seq), author: uid(5), wall: uid(2), content: 'HCNS chúc Bình sinh nhật thật vui. Quà của công ty chị để ở bàn em rồi nhé.', at: iso(95), image: milkTea, reacts: react([2, 'love']), comments: [c(2, 'Em nhận được rồi, cảm ơn chị Giang!', 80)] },
  { id: uid(++seq), author: uid(5), wall: null, official: true, content: 'Lịch nghỉ Tết Dương lịch: cả công ty nghỉ thứ Sáu 01/01. Ai có việc cần trực báo Leader trước thứ Tư.', at: iso(150), reacts: react([1, 'like'], [2, 'like'], [4, 'like']), comments: [] },
  { id: uid(++seq), author: uid(2), wall: null, content: 'Tuần này Google Education chốt 3 camp mới, CPQC giảm còn 21%. Cảm ơn Cường đã test giúp mẫu quảng cáo.', at: iso(60 * 26), reacts: react([1, 'celebrate'], [3, 'support'], [4, 'celebrate']), comments: [c(3, 'Mẫu số 2 còn chạy tốt hơn nữa đó chị.', 60 * 25)] },
  { id: uid(++seq), author: uid(2), wall: null, content: 'Cả Team Education đi ăn mừng chốt quý. Cảm ơn anh Dương đã mời!', at: iso(60 * 24 * 4), image: dining, reacts: react([1, 'love'], [4, 'celebrate'], [3, 'like'], [6, 'love']), comments: [c(4, 'Quý sau vượt mục tiêu thì đi xa hơn nhé.', 60 * 24 * 4 - 30)] },
  { id: uid(++seq), author: uid(2), wall: null, content: 'Ảnh chuyến đi công ty tháng 11. Nhớ biển quá.', at: iso(60 * 24 * 20), image: travel, reacts: react([1, 'love'], [5, 'love'], [7, 'like']), comments: [] },
  { id: uid(++seq), author: uid(1), wall: uid(2), content: 'Cà phê sáng nay anh mời, cảm ơn em hỗ trợ camp Google hôm qua.', at: iso(60 * 24 * 6), image: coffee, reacts: react([2, 'love']), comments: [] },
  { id: uid(++seq), author: uid(2), wall: null, content: 'Bữa trưa văn phòng hôm nay.', at: iso(60 * 24 * 9), image: lunch, reacts: react([3, 'like'], [6, 'like']), comments: [] },
  { id: uid(++seq), author: uid(2), wall: null, content: 'Cuối tuần nạp lại năng lượng.', at: iso(60 * 24 * 13), image: dayOff, reacts: react([1, 'like'], [4, 'love'], [5, 'like']), comments: [c(1, 'Nhìn thích quá!', 60 * 24 * 13 - 40)] },
  { id: uid(++seq), author: uid(2), wall: null, team: true, content: 'Team Education: họp nhanh 9 giờ sáng mai về ngân sách tháng 1.', at: iso(60 * 30), reacts: {}, comments: [] },
  { id: uid(++seq), author: uid(3), wall: uid(1), content: 'Cảm ơn anh An hôm qua ở lại hướng dẫn em đọc báo cáo chi phí. Em hiểu cách tính rồi ạ 🙏', at: iso(60 * 20), reacts: react([1, 'love'], [4, 'like']), comments: [c(1, 'Không có gì, cần gì cứ nhắn anh.', 60 * 19)] },
  { id: uid(++seq), author: uid(1), wall: null, content: 'Camp Facebook tháng 12 của Education đã vượt mục tiêu tuần. Cảm ơn cả Team!', at: iso(60 * 50), reacts: react([2, 'celebrate'], [4, 'celebrate'], [3, 'like']), comments: [] },
  { id: uid(++seq), author: uid(7), wall: uid(7), content: 'Xin chào mọi người, mình là Khánh, mới vào Team Thái Lan. Mong được mọi người giúp đỡ!', at: iso(60 * 70), reacts: react([1, 'like'], [5, 'love']), comments: [] },
]
const KINDS = ['like', 'love', 'celebrate', 'support', 'insightful']
const summary = (r: R) => ({ counts: Object.fromEntries(KINDS.map(k => [k, Object.values(r).filter(v => v === k).length])), mine: r[ME.uuid] ?? null })
const comment = (x: C, post: Post): unknown => ({ uuid: x.id, author_name: by(x.author)!.name, author_code: by(x.author)!.code, parent: null, content: x.content, deleted_at: null, deletion_mode: '', reaction_summary: summary(x.likes), replies: x.replies.map(r => comment(r, post)), can_delete: x.author === ME.uuid || post.wall === ME.uuid, created_at: x.at })
const view = (p: Post) => {
  const a = by(p.author)!, owner = p.wall ? by(p.wall)! : null
  return { uuid: p.id, author: a.uuid, author_name: a.name, author_code: a.code, content: p.content, company_scope: !p.team, audience_employees: [], audience_employee_names: [], audience_teams: p.team ? ['t-edu'] : [], audience_team_names: p.team ? ['Education'] : [],
    is_official: !!p.official, shared_post: null, attachments: p.image ? [{ uuid: p.id + '-a', original_name: 'anh.webp', content_type: 'image/webp', size: 48000, download_url: p.image }] : [], comments: p.comments.map(x => comment(x, p)), reaction_summary: summary(p.reacts),
    deleted_at: null, deletion_mode: '', can_delete: p.author === ME.uuid || p.wall === ME.uuid, pinned: false, can_pin: false, can_edit: p.author === ME.uuid, edited_at: p.edited ?? null, created_at: p.at, wall_owner: owner ? { uuid: owner.uuid, name: owner.name, code: owner.code } : null }
}
const newest = (list: Post[]) => [...list].sort((a, b) => b.at.localeCompare(a.at))
const findComment = (id: string) => { for (const p of posts) for (const x of p.comments) { if (x.id === id) return { p, x, parent: null as C | null }; for (const r of x.replies) if (r.id === id) return { p, x: r, parent: x } } return null }

// Tin nhắn: private conversations only, enough for the "Nhắn tin" button.
type Msg = { id: number; from: string; text: string; at: string }
type Conv = { id: string; peer: string; messages: Msg[]; muted: boolean; read: number }
let mid = 10
let convs: Conv[] = [
  { id: uid(901), peer: uid(4), muted: false, read: 12, messages: [{ id: 11, from: uid(4), text: 'An ơi, chiều nay gửi anh số camp Facebook tuần này nhé.', at: iso(200) }, { id: 12, from: uid(1), text: 'Dạ, 4 giờ em gửi ạ.', at: iso(190) }] },
  { id: uid(902), peer: uid(3), muted: false, read: 13, messages: [{ id: 13, from: uid(3), text: 'Em cảm ơn anh nhiều!', at: iso(60 * 19) }] },
]
const person = (p: P) => ({ code: p.code, name: p.name, title: p.title, working: true })
const message = (m: Msg) => ({ id: m.id, sender: person(by(m.from)!), mine: m.from === ME.uuid, text: m.text, at: m.at, reply_to: null, files: [], recalled: false, can_recall: false, reactions: [], sticker: null, forwarded: false })
const conv = (x: Conv) => { const last = x.messages.at(-1), peer = by(x.peer)!
  return { id: x.id, kind: 'direct', name: peer.name, peer: person(peer), members_count: 2, muted: x.muted, unread: x.messages.filter(m => m.id > x.read && m.from !== ME.uuid).length, stamp: last?.at ?? '', last: last ? { text: last.text, at: last.at, sender: by(last.from)!.name, mine: last.from === ME.uuid } : null } }

const J = (b: unknown, status = 200) => new Response(status === 204 ? null : JSON.stringify(b), { status, headers: { 'content-type': 'application/json' } })
const mineSent: { to: string; amount: number; message: string; at: string; id: string }[] = []
const walletNow = () => { const balance = 142 - mineSent.reduce((n, g) => n + g.amount, 0)
  return { can_pay: false, sees_payments: false, wallet: { balance, held: 0, vnd: balance * 1000, monthly: 50, opening: 100, next_on: `${now.getFullYear() + 1}-01-01`, given_this_month: 0 }, receive: { balance, held: 0, vnd: balance * 1000 }, give: { month: '', monthly: 50, used: 0, remaining: balance }, vnd_per_star: 1000,
    sent: mineSent.map(g => ({ uuid: g.id, amount: g.amount, message: g.message, month: '', created_at: g.at, sender: ME.uuid, sender_name: ME.name, recipient: g.to, recipient_name: by(g.to)!.name })), received: [] } }
window.addEventListener('error', e => { const img = e.target; if (img instanceof HTMLImageElement) { const hit = ((window as any).__GIFTS ?? {})['/gifts/' + img.src.split('/').at(-1)]; if (hit) img.src = hit } }, true)
const real = window.fetch.bind(window)
window.fetch = async (input, init) => {
  const raw = typeof input === 'string' ? input : input instanceof URL ? input.href : input.url
  const url = new URL(raw, location.href), p = url.pathname.replace(/^\/[A-Za-z]:/, ''), q = url.searchParams
  if (!p.startsWith('/api/')) return real(input, init)
  await new Promise(r => setTimeout(r, 60))
  const method = (init?.method ?? 'GET').toUpperCase(), form = init?.body instanceof FormData ? init.body : null
  const body = () => { try { return JSON.parse(String(init?.body ?? '{}')) } catch { return {} } }
  if (p === '/api/v1/auth/session/') return J({ authenticated: true, auth_method: 'native', username: ME.code, employee_uuid: ME.uuid, employee_code: ME.code, display_name: ME.name, rank: 'staff', capabilities: ['feed_domain.add_post', 'rewards_domain.view_rewards'], product_entitlements: ['mrerp'], csrf_token: 'x', csrf_cookie_name: 'csrftoken' })
  const F = '/api/v1/feed/'
  if (p.startsWith(F)) {
    const r = p.slice(F.length)
    if (r === 'posts/' && method === 'GET') {
      const who = q.get('wall'), owner = who ? by(who) : null
      // A wall: what was written on it, and the owner's own Bảng tin posts this viewer may already see. Bảng tin: no wall posts.
      const list = owner ? posts.filter(x => x.wall === owner.uuid || (x.author === owner.uuid && !x.wall)) : posts.filter(x => !x.wall && (!q.get('filter') || (q.get('filter') === 'official' ? x.official : x.team)))
      return J({ count: list.length, next: null, previous: null, results: newest(list).map(view) })
    }
    if (r === 'posts/' && method === 'POST' && form) {
      const owner = by(String(form.get('wall_owner_uuid') ?? '')), file = form.getAll('attachments').find(f => f instanceof File && f.type.startsWith('image/')) as File | undefined
      const made: Post = { id: uid(++seq), author: ME.uuid, wall: owner?.uuid ?? null, content: String(form.get('content') ?? ''), at: new Date().toISOString(), image: file ? URL.createObjectURL(file) : undefined, reacts: {}, comments: [] }
      posts = [made, ...posts]
      return J(view(made), 201)
    }
    const wall = /^walls\/([^/]+)\/$/.exec(r)
    if (wall) { const o = by(decodeURIComponent(wall[1])); if (!o) return J({ detail: 'Không tìm thấy người này.' }, 404)
      const today = o.day === now.getDate() && o.month === now.getMonth() + 1
      return J({ person: { uuid: o.uuid, employee_code: o.code, display_name: o.name, job_title: o.title, team_name: o.team, stars: o === people[6] ? 0 : gifts.filter(g => g.to === o.uuid).reduce((n, g) => n + g.amount, 0), working: true, birthday: { day: o.day, month: o.month } }, is_me: o.uuid === ME.uuid, can_write: true, star_gifts: gifts.filter(g => g.to === o.uuid).map(g => ({ uuid: g.id, amount: g.amount, message: g.message, created_at: g.at })), can_message: o.uuid !== ME.uuid,
        teammates: people.filter(x => x.team === o.team && x !== o).map(x => ({ uuid: x.uuid, employee_code: x.code, display_name: x.name, job_title: x.title })),
        counts: { wall: posts.filter(x => x.wall === o.uuid).length, own: posts.filter(x => x.author === o.uuid && !x.wall).length, notes: posts.filter(x => x.wall === o.uuid && x.author !== o.uuid).length, wishes: today ? posts.filter(x => x.wall === o.uuid && x.author !== o.uuid && Date.now() - new Date(x.at).getTime() < 86400000).length : 0 } }) }
    const one = /^posts\/([^/]+)\/(?:(comments|reaction|pin|share)\/)?$/.exec(r), post = one && posts.find(x => x.id === one[1])
    if (one && post) {
      if (!one[2] && method === 'DELETE') { posts = posts.filter(x => x !== post); return J(null, 204) }
      if (!one[2] && method === 'PATCH') { post.content = body().content; post.edited = new Date().toISOString(); return J(view(post)) }
      if (one[2] === 'reaction' && method === 'GET') return J({ results: Object.entries(post.reacts).map(([u, kind]) => ({ kind, employee_code: by(u)!.code, display_name: by(u)!.name, team_name: by(u)!.team })) })
      if (one[2] === 'reaction') { if (method === 'PUT') post.reacts[ME.uuid] = body().kind; else delete post.reacts[ME.uuid]; return J(null, 204) }
      if (one[2] === 'comments') { const b = body(), made = c(1, b.content, 0), parent = b.parent_uuid ? post.comments.find(x => x.id === b.parent_uuid) : null; if (parent) parent.replies.push(made); else post.comments.push(made); return J(comment(made, post), 201) }
    }
    const cm = /^comments\/([^/]+)\/(reaction\/)?$/.exec(r), hit = cm && findComment(cm[1])
    if (cm && hit) {
      if (!cm[2] && method === 'DELETE') { if (hit.parent) hit.parent.replies = hit.parent.replies.filter(x => x !== hit.x); else hit.p.comments = hit.p.comments.filter(x => x !== hit.x); return J(null, 204) }
      if (cm[2] && method === 'GET') return J({ results: Object.entries(hit.x.likes).map(([u, kind]) => ({ kind, employee_code: by(u)!.code, display_name: by(u)!.name, team_name: by(u)!.team })) })
      if (cm[2]) { if (method === 'PUT') hit.x.likes[ME.uuid] = body().kind; else delete hit.x.likes[ME.uuid]; return J(null, 204) }
    }
    if (r === 'audience-options/') return J({ employees: people.map(x => ({ uuid: x.uuid, employee_code: x.code, display_name: x.name, team_uuid: 't-' + x.team, team_name: x.team })), teams: [{ uuid: 't-edu', code: 'EDU', name: 'Education' }] })
    if (r === 'highlights/') return J({
      birthdays: people.filter(x => x.month === now.getMonth() + 1).map(x => ({ employee_uuid: x.uuid, display_name: x.name, team_name: x.team, job_title: x.title, day: x.day, month: x.month, is_today: x.day === now.getDate() })),
      newcomers: [people[6]].map(x => ({ employee_uuid: x.uuid, display_name: x.name, team_name: x.team, job_title: x.title, joined_on: x.joined })) })
  }
  const RW = '/api/v1/rewards/'
  if (p === RW + 'gifts/') return J([[milkTea, 'Trà sữa', 50, 'Hằng ngày'], [coffee, 'Cà phê', 40, 'Hằng ngày'], [lunch, 'Bữa trưa', 80, 'Hằng ngày'], [dining, 'Ăn tối cùng Team', 300, 'Trải nghiệm'], [travel, 'Du lịch', 900, 'Trải nghiệm'], [dayOff, 'Nghỉ nửa ngày', 200, 'Trải nghiệm']].map(([, title, cost, category], i) => ({ uuid: uid(700 + i), title, description: '', category, cost, stock: 10, active: true })))
  if (p === RW + 'wallet/') return J(walletNow())
  if (p === RW + 'give-audience/') return J(people.filter(x => x !== ME).map(x => ({ uuid: x.uuid, employee_code: x.code, display_name: x.name, team_name: x.team })))
  if (p === RW + 'star-settings/') return J({ monthly_give: 50, vnd_per_star: 1000, opening_stars: 100 })
  if (p === RW + 'give/') { const b = body(), to = by(b.recipient_uuid)!, made = { to: to.uuid, from: ME, amount: b.amount as number, message: b.message as string, at: new Date().toISOString(), id: uid(++seq) }; gifts.unshift(made as never); mineSent.unshift(made); return J({ uuid: made.id }, 201) }
  if (p === '/api/v1/rewards/leaderboard/') return J([...people].sort((a, b) => b.stars - a.stars).slice(0, 5).map((x, i) => ({ rank: i + 1, employee_uuid: x.uuid, display_name: x.name, employee_code: x.code, team_name: x.team, stars: x.stars - 100 })))
  const CH = '/api/v1/chat/'
  if (p.startsWith(CH)) {
    const r = p.slice(CH.length), sorted = () => [...convs].sort((a, b) => (b.messages.at(-1)?.at ?? '').localeCompare(a.messages.at(-1)?.at ?? '')).map(conv)
    if (r === 'conversations/' && method === 'GET') return J(sorted())
    if (r === 'conversations/' && method === 'POST') { const peer = by(body().member_codes?.[0] ?? ''); if (!peer) return J({ detail: 'Có người không còn làm việc hoặc không tồn tại.' }, 400)
      let x = convs.find(v => v.peer === peer.uuid); if (!x) { x = { id: uid(++seq), peer: peer.uuid, messages: [], muted: false, read: 0 }; convs = [x, ...convs] }
      return J(conv(x), 201) }
    if (r === 'people/') return J(people.filter(x => x !== ME).map(person))
    const t = /^conversations\/([^/]+)\/(messages|read|mute|members)\/$/.exec(r), x = t && convs.find(v => v.id === t[1])
    if (t && x) {
      if (t[2] === 'messages' && method === 'GET') return J({ messages: x.messages.map(message), has_more: false })
      if (t[2] === 'messages') { const made: Msg = { id: ++mid, from: ME.uuid, text: form ? String(form.get('text') ?? '') : body().text, at: new Date().toISOString() }; x.messages.push(made); return J(message(made), 201) }
      if (t[2] === 'read') { x.read = x.messages.at(-1)?.id ?? 0; return J({}) }
      if (t[2] === 'mute') { x.muted = !!body().muted; return J(conv(x)) }
      if (t[2] === 'members') return J([{ ...person(ME), role: 'member' }, { ...person(by(x.peer)!), role: 'member' }])
    }
    return J([])
  }
  if (p.includes('/taskboard/') || p.includes('/avatars')) return J([])
  return J({ count: 0, next: null, previous: null, results: [] })
}

const views = { give: 'Tặng quà', get: 'Nhận quà', mine: 'Tủ quà của tôi' } as const
type View = keyof typeof views
const waiting: WaitingGift[] = [
  { uuid: '1', amount: 50, message: 'Camp Facebook tháng 12 vượt mục tiêu tuần. Đỉnh quá An ơi!' }, { uuid: '2', amount: 12, message: 'Cảm ơn bạn ở lại hướng dẫn đọc báo cáo chi phí.' },
  { uuid: '3', amount: 25, message: 'Người hỗ trợ Team nhiệt tình nhất tuần.' }, { uuid: '4', amount: 7, message: 'Cảm ơn ly cà phê sáng nay.' }, { uuid: '5', amount: 1, message: '' }]
function Shell() {
  const [which, setWhich] = useState<View>('give'), [round, setRound] = useState(0), [gifted, setGifted] = useState(waiting)
  const w = window as unknown as { __tab?: string; __wall?: unknown }
  w.__tab = which === 'give' ? 'rewards' : which === 'get' ? 'feed' : 'wall'
  w.__wall = which === 'mine' ? { who: ME.uuid, greet: '', at: 1, from: 'feed' } : null
  useEffect(() => { // opens on the part being reviewed
    const timer = setInterval(() => { const node = which === 'mine' ? [...document.querySelectorAll<HTMLButtonElement>('[role=tab]')].find(b => b.textContent?.startsWith('Sao')) : null
      if (node) { node.click(); clearInterval(timer) } }, 120)
    return () => clearInterval(timer)
  }, [which, round])
  const go = (k: View) => { setGifted(waiting); setWhich(k); setRound(n => n + 1) }
  return <>
    <div data-mock-bar style={{ position: 'fixed', top: 6, left: '50%', maxWidth: 'calc(100vw - 16px)', overflowX: 'auto', transform: 'translateX(-50%)', zIndex: 60, display: 'flex', gap: 4, padding: 4, borderRadius: 10, background: '#111827' }}>
      {(Object.keys(views) as View[]).map(k => <button key={k} type="button" onClick={() => go(k)}
        style={{ border: 0, cursor: 'pointer', whiteSpace: 'nowrap', borderRadius: 7, padding: '6px 12px', fontSize: 13, fontWeight: 600, background: which === k ? '#fff' : 'transparent', color: which === k ? '#111827' : '#d1d5db' }}>{views[k]}</button>)}
    </div>
    <App key={which + round}/>
    {which === 'get' && <GiftInbox key={round} gifts={gifted} onOpened={g => setGifted(list => list.filter(x => x !== g))} onSeeAll={() => go('mine')}/>}
  </>
}
createRoot(document.getElementById('root')!).render(<StrictMode><Shell/></StrictMode>)

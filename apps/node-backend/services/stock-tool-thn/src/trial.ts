// npm run trial: the real tool on this machine. Who is looking is decided by the real ERP code on an empty in-memory
// database with made-up people (the page opens as the first of them, the CEO, and can look as the others); three fake Pancake POS answer over HTTP. A key that is not one of the fakes goes to the real Pancake POS,
// read only, so a person can also try their own shop by typing their own key on the page.
import { randomBytes } from 'node:crypto'
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { createServer } from 'node:http'
import { resolve } from 'node:path'
import { makePassword } from '@mrerp/core'
import { _get, save_key } from '../../../packages/crm/src/domain/pos_client.js'
import { register as people } from '../../../packages/erp/src/people_domain/urls.js'
import { CRMContextView } from '../../../packages/erp/src/people_domain/crm_bridge.js'
import { identityTestApp } from '../../../packages/erp/src/config/testing.js'
import { register as identity } from '../../../packages/erp/src/mock_identity/urls.js'
import { makeEmployee, makeLeader, makeTeam, makeUser } from '../../../packages/erp/src/platform/testing.js'
import { erp_at } from './erp.js'
import { start } from './start.js'

const PORT = 4341, ERP = 4342, POS = 4343, data = resolve(import.meta.dirname, '../data/trial')
mkdirSync(data, { recursive: true })

// ---- ERP: the Teams of MRE, a CEO, three Leaders, one staff. Nobody knows the password; the tool signs them in by itself.
const t = await identityTestApp([app => identity(app), app => people(app), app => app.mount('/api/v1/integrations/crm/context/', CRMContextView)])
const password = randomBytes(18).toString('base64url')
const TEAMS: Record<string, { uuid: string; name: string }> = {}
for (const [n, [code, name]] of [['EDU', 'EDU'], ['THAI', 'Thái Lan'], ['MYS', 'Malaysia'], ['TREND_ADS', 'Trend Ads'], ['TREND_TEST', 'Trend Test'], ['SAN', 'Sàn'], ['BACKOFFICE', 'Backoffice']].entries()) {
  TEAMS[code] = { uuid: `00000000-0000-4000-8000-00000000000${n + 1}`, name } // the same after a restart, so connected POS keep their Team
  await t.db.query('UPDATE people_domain_team SET uuid = $1 WHERE uuid = $2', [TEAMS[code].uuid, await makeTeam(t.db, { code, name })])
}
const quick = []
for (const [username, name, rank, group, team, role, label] of [
  ['ceo', 'Chị Hà', 'ceo', 'People CEO', null, 'ceo', 'CEO'],
  ['leader.edu', 'Chị Lan', 'leader', 'People Leader', 'EDU', 'leader', 'Leader EDU'],
  ['leader.thai', 'Anh Minh', 'leader', 'People Leader', 'THAI', 'leader', 'Leader Thái Lan'],
  ['leader.my', 'Anh Tú', 'leader', 'People Leader', 'MYS', 'leader', 'Leader Malaysia'],
  ['staff.edu', 'Bạn Mai', 'staff', 'People Staff', 'EDU', 'ads', 'Nhân sự EDU'],
] as const) {
  const user = await makeUser(t.db, { username, groups: [group] }), team_id = team && TEAMS[team].uuid
  await t.db.query('UPDATE auth_user SET password = $1 WHERE id = $2', [makePassword(password), user])
  const employee = await makeEmployee(t.db, { code: username.toUpperCase(), userId: user, name, rank, teamId: team_id })
  if (rank === 'leader') await makeLeader(t.db, team_id!, employee)
  await t.db.query('INSERT INTO people_domain_crmaccessgrant (created_at, updated_at, role, version, employee_id) VALUES (now(), now(), $1, 1, $2)', [role, employee])
  quick.push({ label, enter: () => erp.login(username, password) })
}
await t.app.fastify.listen({ host: '127.0.0.1', port: ERP })
const erp = erp_at(`http://127.0.0.1:${ERP}`)

// ---- the Pancake side. It answers GET only, so a write from the tool would show up as an error.
interface Order { id: number; shop: string; item: number; quantity: number; status: number; inserted_at: string; updated_at: string; person: number; tracking: string; ship: string; recon: string }
interface Fake { boxes: Record<string, { sellable: number; real: number }>; orders: Order[]; moves: any[]; next: number; off: string[] }
const HOUSES: Record<string, string> = { VN: 'Việt Nam', TH: 'Thái Lan', MY: 'Malaysia' }
const SHOPS = [
  { shop: '1', team: 'EDU', name: 'EDU Shop', key: 'khoa_thu_edu_0000000000', items: [{ id: 'c', name: 'Collagen C+', house: 'VN', box: 'VN-col', per_day: 20 }, { id: 'c', name: 'Collagen C+', house: 'TH', box: 'TH-col', per_day: 8 }, { id: 't', name: 'Trà thảo mộc T7', house: 'VN', box: 'VN-tra', per_day: 6 }] },
  { shop: '2', team: 'THAI', name: 'Thai Shop', key: 'khoa_thu_thai_000000000', items: [{ id: 'x', name: 'Viên Collagen', house: 'TH', box: 'TH-col', per_day: 12 }] },
  { shop: '3', team: 'MYS', name: 'Malay Shop', key: 'khoa_thu_malay_00000000', items: [{ id: 'h', name: 'Trà T7 (túi)', house: 'MY', box: 'MY-tra', per_day: 8 }, { id: 'k', name: 'Kem chống nắng', house: 'MY', box: 'MY-kem', per_day: 10 }] },
]
const saved = resolve(data, 'pos.json'), full = (n: number) => ({ sellable: n, real: n }), stamp = () => new Date().toISOString().slice(0, 19)
let first = false // the fakes are connected once; one the person removed stays removed
let fake: Fake = { boxes: { 'VN-col': full(480), 'TH-col': full(165), 'VN-tra': full(90), 'MY-tra': full(70), 'MY-kem': full(210) }, orders: [], moves: [], next: 1001, off: [] }
const PEOPLE = [['Nguyễn Thị Hoa', '12 Lê Lợi, Hà Nội'], ['Trần Văn Nam', '45 Hai Bà Trưng, Đà Nẵng'], ['Phạm Thu Trang', '8 Nguyễn Huệ, TP HCM'], ['Lê Minh Tuấn', '77 Trần Phú, Hải Phòng'], ['Vũ Hồng Nhung', '3 Quang Trung, Nghệ An'], ['Đỗ Thanh Bình', '21 Lý Thường Kiệt, Huế']] // made up
const CUR: Record<string, [string, number, string]> = { 1: ['VND', 350_000, 'GHTK'], 2: ['THB', 49_000, 'Flash Express'], 3: ['MYR', 8_900, 'J&T Express'] } // Pancake gives THB and MYR in 1/100
const old = (n: number) => new Date(Date.now() - n * 3_600_000).toISOString().slice(0, 19)
function past() { // [status, carrier's word, đối soát]
  const KINDS: [number, string, string][] = [[16, 'delivered_cod', 'paid'], [3, 'delivered', ''], [2, 'out_for_delivery', ''], [16, 'delivered_cod', 'paid'], [5, 'returned', ''], [2, 'on_the_way', ''], [3, 'delivered', 'mismatch'], [2, 'undeliverable', ''], [3, 'delivered', ''], [4, 'returning', ''], [9, 'waiting', '']]
  for (let i = 0; i < 44; i++) {
    const s = SHOPS[i % 3], hours = 5 + i * 5, [status, ship, recon] = KINDS[i % KINDS.length], id = fake.next++
    fake.orders.push({ id, shop: s.shop, item: i % s.items.length, quantity: 1 + i % 3, status, inserted_at: old(hours), updated_at: old(Math.max(1, hours - 48)), person: i % 6, tracking: 'VD' + (700_000 + id), ship, recon })
  }
}
const price = (o: Order) => CUR[o.shop][1] * Math.min(o.quantity, 3)
const keep = () => writeFileSync(saved, JSON.stringify(fake))
const move = (shop: string, item: any, type: string, quantity: number, ref: string) => fake.moves.push({ shop, id: String(fake.next++), type, table_name: type === 'import' ? 'Purchase' : 'Order', quantity, ref_display_id: ref, inserted_at: stamp(), variation_now: { id: item.id }, warehouse: { name: HOUSES[item.house] } })
function act(what: string, shop: string, n: number): boolean {
  const s = SHOPS.find(x => x.shop === shop), item = s?.items[n]
  if (!s) return false
  if (what === 'cut') fake.off = fake.off.includes(shop) ? fake.off.filter(x => x !== shop) : [...fake.off, shop]
  else if (!item) return false
  else if (what === 'order') { // Pancake: a new order takes from "Có thể bán" at once, from the real stock only when it ships
    if (fake.boxes[item.box].sellable < 20) return false
    fake.boxes[item.box].sellable -= 20; fake.orders.push({ id: fake.next++, shop, item: n, quantity: 20, status: 0, inserted_at: stamp(), updated_at: stamp(), person: fake.next % 6, tracking: '', ship: '', recon: '' })
  } else if (what === 'ship') {
    const o = fake.orders.find(x => x.shop === shop && x.item === n && x.status === 0)
    if (!o) return false
    Object.assign(o, { status: 2, updated_at: stamp(), tracking: 'VD' + (700_000 + o.id), ship: 'picked_up' }); fake.boxes[item.box].real -= o.quantity; move(shop, item, 'export', -o.quantity, String(o.id))
  } else if (what === 'import') { fake.boxes[item.box].sellable += 200; fake.boxes[item.box].real += 200; move(shop, item, 'import', 200, 'PN' + fake.next) }
  else return false
  keep()
  return true
}
try { fake = JSON.parse(readFileSync(saved, 'utf8')) } catch { first = true; past(); for (const [s, n] of [['1', 0], ['2', 0], ['3', 1], ['1', 2]] as const) act('order', s, n); act('ship', '1', 0); act('import', '3', 0) }

function pancake(path: string, query: URLSearchParams): [number, unknown] {
  const s = SHOPS.find(x => x.key === query.get('api_key'))
  if (!s) return [401, {}]
  if (fake.off.includes(s.shop)) return [503, {}]
  const list = (rows: unknown[]) => [200, { success: true, data: rows, total_pages: 1 }] as [number, unknown]
  const inside = (at: string, a: string, b: string) => { const x = Date.parse(at + 'Z') / 1000; return x >= Number(query.get(a)) - 1 && x <= Number(query.get(b)) + 1 }
  if (path === 'shops') return [200, { success: true, shops: [{ id: Number(s.shop), name: s.name }] }]
  switch (path.replace(`shops/${s.shop}/`, '')) {
    case 'warehouses': return [200, { success: true, data: Object.entries(HOUSES).map(([id, name]) => ({ id, name })) }]
    case 'products/variations': return list([...new Set(s.items.map(i => i.id))].map(id => ({
      id, product: { name: s.items.find(i => i.id === id)!.name },
      variations_warehouses: s.items.filter(i => i.id === id).map(i => ({ warehouse_id: i.house, actual_remain_quantity: fake.boxes[i.box].real, remain_quantity: fake.boxes[i.box].sellable, returning_quantity: 0, selling_avg: i.per_day })),
    })))
    case 'orders': return list(fake.orders.filter(o => o.shop === s.shop && inside(o.updated_at, 'startDateTime', 'endDateTime')).map(o => ({ ...o, bill_full_name: PEOPLE[o.person][0], bill_phone_number: `09000000${o.shop}${o.person}`, shipping_address: { full_address: PEOPLE[o.person][1] },
      partner: { partner_name: CUR[o.shop][2], extend_code: o.tracking, partner_status: o.ship }, money_to_collect: price(o), order_currency: CUR[o.shop][0], reconciliation: o.recon ? { status_reconciliation: o.recon, cod_amount: o.recon === 'mismatch' ? price(o) * .9 : price(o) } : null,
      items: [{ variation_id: s.items[o.item].id, quantity: o.quantity, variation_info: { name: s.items[o.item].name } }] })))
    case 'inventory_histories': return list(fake.moves.filter(m => m.shop === s.shop && inside(m.inserted_at, 'startDate', 'endDate')))
  }
  return [404, {}]
}
/** The fake POS's own page: what a seller would do in Pancake. */
const pos_page = () => `<!doctype html><meta charset="utf-8"><title>POS giả</title><style>body{font:15px "Segoe UI",Arial;max-width:640px;margin:24px auto;padding:0 16px}h2{font-size:17px;margin:24px 0 6px}div{display:flex;gap:8px;align-items:center;padding:6px 0;border-top:1px solid #ddd}span{flex:1}button{font:inherit;padding:4px 10px;cursor:pointer}</style><h1>POS giả</h1>${SHOPS.map(s => `<h2>${s.name} <form method="post" style="display:inline" action="/do/cut/${s.shop}/0"><button>${fake.off.includes(s.shop) ? 'Nối lại' : 'Làm lỗi'}</button></form></h2><p>Khóa: <code>${s.key}</code></p>${s.items.map((i, n) => `<div><span>${i.name}, kho ${HOUSES[i.house]}: <b>${fake.boxes[i.box].sellable}</b></span>${[['order', 'Khách đặt 20'], ['ship', 'Xuất kho'], ['import', 'Nhập 200']].map(([w, l]) => `<form method="post" action="/do/${w}/${s.shop}/${n}"><button>${l}</button></form>`).join('')}</div>`).join('')}`).join('')}`
createServer((req, res) => {
  const { pathname, searchParams } = new URL(req.url!, 'http://x'), [, kind, what, shop, n] = pathname.split('/')
  if (kind === 'api') { const [code, answer] = req.method === 'GET' ? pancake(pathname.slice(5), searchParams) : [405, {}]; res.writeHead(code as number, { 'content-type': 'application/json' }); return res.end(JSON.stringify(answer)) }
  if (kind === 'do' && req.method === 'POST') { act(what, shop, Number(n)); res.writeHead(303, { location: '/' }); return res.end() }
  res.writeHead(200, { 'content-type': 'text/html; charset=utf-8' }); res.end(pos_page())
}).listen(POS, '127.0.0.1')

// ---- the tool
const get = async (path: string, key: string, query: Record<string, unknown> | null = null) => {
  if (!SHOPS.some(s => s.key === key)) return _get(path, key, query)
  const r = await fetch(`http://127.0.0.1:${POS}/api/${path}?${new URLSearchParams({ ...(query as any), api_key: key })}`)
  if (!r.ok) throw new Error(r.status === 401 ? 'auth_required' : 'upstream_unavailable')
  return await r.json() as Record<string, any>
}
const tool = start({ data, port: PORT, every_ms: 5 * 60_000, low_days: 7, repeat_hours: 0, frames: ['http://localhost:*', 'http://127.0.0.1:*'], // the THN demo on this machine shows the tool inside its own page
  retry_ms: 5_000, erp, get, quick })
if (first) for (const s of SHOPS.slice(0, 2)) { const pos = tool.add_pos(TEAMS[s.team], s); if (pos) await save_key(pos.id, s.key) } // the third is left to connect by hand
console.log(`Tool: http://127.0.0.1:${PORT}\nPOS giả: http://127.0.0.1:${POS}`)

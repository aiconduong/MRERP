// The tool's web page and its API. It has no sign-in of its own: the person is whoever is signed in to ERP in this
// browser (the ERP session cookie arrives here because the tool sits on ERP's host), and ERP says who that is and
// which Teams they see. Every answer is cut to those Teams, on the server.
import { createHash } from 'node:crypto'
import { readFileSync } from 'node:fs'
import { type IncomingMessage, type Server, createServer } from 'node:http'
import { resolve } from 'node:path'
import { KEY } from '../../../packages/crm/src/domain/pos_client.js'
import { type Erp, type Person, Refused } from './erp.js'
import { type By, No } from './edits.js'
import { type Tool, code_of } from './tool.js'

export interface Keys { save(pos: string, key: string): Promise<void>; remove(pos: string): Promise<void>; shops(key: string): Promise<{ shop: string; name: string }[]> }
export interface Quick { label: string; enter: () => Promise<string> }
interface Seen { person: Person; checked: number; used: number }

const CHECK = 5 * 60_000, IDLE = 8 * 3_600_000
const FONTS = [...['latin', 'vietnamese'].flatMap(s => [400, 500, 600, 700].map(w => `bvp-${s}-${w}`)), 'jbm-400', 'jbm-500']
const PAGE: Record<string, [string, string]> = { '/': ['app.html', 'text/html'], '/app.js': ['app.js', 'text/javascript'], '/app.css': ['app.css', 'text/css'], '/logo.png': ['logo.png', 'image/png'], '/cube.svg': ['cube.svg', 'image/svg+xml'], '/cube-erp.svg': ['cube-erp.svg', 'image/svg+xml'], ...Object.fromEntries(FONTS.map(f => [`/fonts/${f}.woff2`, [`fonts/${f}.woff2`, 'font/woff2']])) }
const ERRORS: Record<string, string> = { auth_required: 'POS không nhận khóa này.', upstream_unavailable: 'POS chưa trả lời. Thử lại sau.', rate_limited: 'POS đang bận. Thử lại sau.' }

class Shown extends Error { constructor(readonly status: number, message: string) { super(message) } }
const by_of = (p: Person): By => ({ name: p.name, teams: p.teams, manages: p.manages, all: p.scope === null, contacts: p.contacts })
const text = (v: unknown) => typeof v === 'string' ? v.trim() : ''

async function body_of(req: IncomingMessage): Promise<any> {
  let raw = ''
  for await (const part of req) { raw += part; if (raw.length > 10_000) throw new Shown(413, 'Dữ liệu quá lớn.') }
  try { const data = JSON.parse(raw || '{}'); if (data && typeof data === 'object') return data } catch { /* said below */ }
  throw new Shown(400, 'Dữ liệu không hợp lệ.')
}

/** cookie: the name of ERP's session cookie. home: where ERP is, for a person who is not signed in there.
 *  frames: the sites that may show the page inside their own (none but itself
 *  when left out).
 *  quick: the made-up people of the trial on this machine, never set elsewhere; the first one is who opens the page. */
export function web(tool: Tool, erp: Erp, keys: Keys, o: { after_connect: () => void; cookie?: string; home?: string; frames?: string[]; quick?: Quick[]; now?: () => number }): Server {
  const SAFE = { 'X-Content-Type-Options': 'nosniff', 'Referrer-Policy': 'no-referrer', 'Cache-Control': 'no-store', 'Content-Security-Policy': `default-src 'self'; img-src 'self' data:; form-action 'self'; base-uri 'none'; frame-ancestors ${["'self'", ...(o.frames ?? [])].join(' ')}` }
  const seen = new Map<string, Seen>(), entered = new Map<number, string>(), now = o.now ?? Date.now
  const own = new RegExp(`(?:^|; )(${(o.cookie ?? 'sessionid').replace(/[^\w-]/g, '')}=[^;]+)`)
  const role = (req: IncomingMessage) => { const n = Number(/(?:^|; )kho_vai=(\d)(?:;|$)/.exec(req.headers.cookie ?? '')?.[1] ?? 0); return o.quick?.[n] ? n : 0 }

  async function who(req: IncomingMessage, again = false): Promise<Person> {
    let cookies: string
    if (o.quick) { const n = role(req); if (!entered.has(n)) entered.set(n, await o.quick[n].enter()); cookies = entered.get(n)! }
    else { const sent = own.exec(req.headers.cookie ?? '')?.[1]; if (!sent) throw new Shown(401, 'Đăng nhập ERP để mở Kho.'); cookies = sent }
    const id = createHash('sha256').update(cookies).digest('base64url')
    let s = seen.get(id)
    if (s && now() - s.used > IDLE) { seen.delete(id); s = undefined }
    if (!s || now() - s.checked > CHECK) { // ERP decides again: a closed account or a changed Team takes effect here too
      try {
        const person = await erp.person(cookies)
        for (const [k, x] of seen) if (now() - x.used > IDLE) seen.delete(k)
        s = { person, checked: now(), used: now() }; seen.set(id, s)
      } catch (e) {
        if (e instanceof Refused && e.status !== 503) { seen.delete(id); if (o.quick && entered.delete(role(req)) && !again) return who(req, true) } // the trial signs its made-up person in again
        throw e
      }
    }
    s.used = now()
    return s.person
  }
  async function shops(key: string) {
    if (!KEY.test(key)) throw new Shown(400, 'Khóa POS không đúng dạng.')
    try { return await keys.shops(key) } catch (e) { throw new Shown(400, ERRORS[code_of(e)] ?? 'Không đọc được POS bằng khóa này.') }
  }

  async function get(path: string): Promise<unknown> {
    if (path === '/api/quick') return (o.quick ?? []).map(q => q.label)
    throw new Shown(404, 'Không có.')
  }

  async function post(req: IncomingMessage, path: string): Promise<[unknown, string?]> {
    if (req.headers['x-kho'] !== '1') throw new Shown(403, 'Thao tác bị chặn.') // a page on another site cannot send this header
    const b = await body_of(req), done = { ok: true }
    if (path === '/api/as') { if (!o.quick?.[b.n]) throw new Shown(404, 'Không có.'); return [done, `kho_vai=${Number(b.n)}; Path=/; HttpOnly; SameSite=Strict; Max-Age=${IDLE / 1000}`] } // the trial: look as another made-up person

    const me = await who(req)
    const mine = (id: string) => { const p = tool.all_pos().find(x => x.id === id); if (!p || !me.manages.has(p.team)) throw new Shown(403, 'Bạn không sửa được POS này.'); return p }
    switch (path) {
      case '/api/view': { // a POST, so that a phone number being looked for never lands in a URL or a log
        const team = text(b.team), tab = text(b.tab)
        if (team && !me.teams.some(t => t.uuid === team)) throw new Shown(403, 'Bạn không xem được Team này.')
        if (['pos', 'gone', 'log'].includes(tab) && !me.manages.size || ['customers', 'customer'].includes(tab) && !me.contacts) throw new Shown(403, 'Bạn không xem được mục này.')
        const data = tool.view(team ? new Set([team]) : me.scope, tab, { now: now(), find: text(b.find).slice(0, 100), state: text(b.state), limit: Number(b.limit) || 0, from: Number(b.from) || 0, to: Number(b.to) || 0, contacts: me.contacts, by: by_of(me) })
        if (!data) throw new Shown(404, 'Không có.')
        return [{ me: { name: me.name, teams: me.teams, on: [...new Set(tool.all_pos().map(p => p.team))].filter(t => me.teams.some(x => x.uuid === t)), manages: [...me.manages], all: me.scope === null, contacts: me.contacts, ...(o.quick ? { as: role(req) } : {}) }, ...data }]
      }
      case '/api/edit': tool.edit(by_of(me), b, now()); return [done]
      case '/api/count': {
        if (!me.manages.size) throw new Shown(403, 'Chỉ Leader và CEO nhập số kho đếm.')
        if (typeof b.n !== 'number' || !Number.isFinite(b.n) || b.n < 0) throw new Shown(400, 'Số kho đếm không đúng.')
        if (!tool.count(me.scope, text(b.key), b.n, me.uuid, now())) throw new Shown(404, 'Không thấy món này.')
        return [done]
      }
      case '/api/pos/shops':
        if (!me.manages.size) throw new Shown(403, 'Chỉ Leader và CEO nối POS.')
        return [await shops(text(b.key))]
      case '/api/pos/add': {
        const team = me.teams.find(t => t.uuid === b.team)
        if (!team || !me.manages.has(team.uuid)) throw new Shown(403, 'Bạn không nối POS cho Team này được.')
        const key = text(b.key), shop = (await shops(key)).find(s => s.shop === text(b.shop))
        if (!shop) throw new Shown(400, 'Khóa này không mở được shop đó.')
        const pos = tool.add_pos(team, shop)
        if (!pos) throw new Shown(409, 'Shop này đã được nối rồi.')
        try { await keys.save(pos.id, key) } catch (e) { tool.remove_pos(pos.id); throw e }
        o.after_connect()
        return [done]
      }
      case '/api/pos/key': {
        const p = mine(text(b.id)), key = text(b.key)
        if (!(await shops(key)).some(s => s.shop === p.shop)) throw new Shown(400, 'Khóa này không mở được shop đó.')
        await keys.save(p.id, key)
        o.after_connect()
        return [done]
      }
      case '/api/pos/remove': { const p = mine(text(b.id)); tool.remove_pos(p.id); await keys.remove(p.id); return [done] }
      case '/api/same':
        if (me.scope !== null) throw new Shown(403, 'Chỉ CEO ghép tên hàng.')
        if (!tool.same_product(text(b.a), text(b.b))) throw new Shown(400, 'Không ghép được hai món này.')
        return [done]
    }
    throw new Shown(404, 'Không có.')
  }

  return createServer(async (req, res) => {
    const asked = new URL(req.url!, 'http://x').pathname
    if (asked === '/kho') { res.writeHead(308, { ...SAFE, Location: '/kho/' }); return res.end() } // the page asks for its parts beside itself
    const path = asked.replace(/^\/kho(?=\/)/, ''), page = req.method === 'GET' ? PAGE[path] : undefined // behind ERP's proxy the tool lives under /kho/
    if (page) { const words = page[1].startsWith('text/'); res.writeHead(200, { ...SAFE, 'Content-Type': page[1] + (words ? '; charset=utf-8' : ''), ...(words ? {} : { 'Cache-Control': 'public, max-age=86400' }) }); return res.end(readFileSync(resolve(import.meta.dirname, page[0]))) }
    const say = (status: number, data: unknown, set?: string) => { res.writeHead(status, { ...SAFE, 'Content-Type': 'application/json; charset=utf-8', ...(set ? { 'Set-Cookie': set } : {}) }); res.end(JSON.stringify(data)) }
    try {
      if (req.method === 'GET') say(200, await get(path))
      else if (req.method === 'POST') say(200, ...await post(req, path))
      else say(405, { detail: 'Không có.' })
    } catch (e) {
      if (e instanceof Refused || e instanceof Shown || e instanceof No) return say(e.status, { detail: e.message, ...(e.status === 401 ? { erp: o.home ?? '/' } : {}) })
      console.error('Lỗi', path, code_of(e)) // never the message: it may carry a key
      say(500, { detail: 'Có lỗi. Thử lại sau.' })
    }
  })
}

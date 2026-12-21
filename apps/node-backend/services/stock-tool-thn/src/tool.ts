// The stock tool (ADR-0150): reads every Team's POS on a timer and keeps stock, orders, stock moves and alerts in its
// own SQLite file, outside CRM. The joining and wording rules are packages/crm/src/domain/stock.ts.
import { randomUUID } from 'node:crypto'
import { mkdirSync } from 'node:fs'
import { dirname } from 'node:path'
import { DatabaseSync } from 'node:sqlite'
import { type Memory, type PosState, type Row, type StockLine, alerts, daily, merge, read_failed, read_ok, suggest } from '../../../packages/crm/src/domain/stock.js'
import { type By, open_edits } from './edits.js'
import { type CheckOrder, type Slips, KINDS, check } from './recon.js'
import type { PosMove, PosOrder } from '../../../packages/crm/src/domain/stock_pos.js'

export interface Team { uuid: string; name: string }
export interface Pos { id: string; team: string; team_name: string; shop: string; shop_name: string }
export interface Source {
  stock(pos: Pos): Promise<StockLine[]>
  orders(pos: Pos, start: number, end: number): Promise<PosOrder[]>
  moves(pos: Pos, start: number, end: number): Promise<PosMove[]>
}
/** The Teams a person may see; null is every Team. */
export type Scope = Set<string> | null

const HOUR = 3_600_000, DAY = 24 * HOUR, KEEP = 90 * DAY, BACK = 30 * DAY, STEP = DAY
const plain = (s: string) => s.normalize('NFD').replace(/[\u0300-\u036f]/g, '').replace(/đ/gi, 'd').toLowerCase()
// POS order statuses: 2 shipped, 3 received by the customer, 16 money collected, 4/5/15 coming or came back, 6/7 canceled or deleted
const DEAD = '(6, 7)', BACKWARD = '(4, 5, 15)'
/** The chips above a list: what each one keeps. */
const CHIPS: Record<string, Record<string, string>> = {
  orders: { new: 'status IN (0, 17)', wait: 'status IN (11, 12, 13, 20, 1, 8, 9)', go: 'status = 2', done: 'status IN (3, 16)', back: `status IN ${BACKWARD}`, dead: `status IN ${DEAD}` },
  ship: { stuck: "ship IN ('delay_pickup', 'contact_delivery_company', 'delay_delivery', 'undeliverable', 'waiting_for_return')", wait: 'status = 9', go: 'status = 2', back: 'status = 4' },
  moves: { in: "kind = 'in'", back: "kind = 'back'", sold: "kind = 'sold'", out: "kind = 'out'" },
  money: { owed: "status = 3 AND recon NOT IN ('paid', 'mismatch')", wrong: "recon = 'mismatch'" },
}
/** The carrier's own words for a parcel somebody must look at. */
const STUCK = "('delay_pickup', 'contact_delivery_company', 'delay_delivery', 'undeliverable', 'waiting_for_return')"
/** A stock row with what people changed on it: name and low are their own words, empty or null when untouched. */
type Line = Row & { team_ids: string[]; hidden: boolean; place_hidden: boolean; name: string; low: number | null }
/** The day and hour in Việt Nam, which has no summer time. */
const local = (now: number) => { const d = new Date(now + 7 * HOUR).toISOString(); return { day: d.slice(0, 10), hour: Number(d.slice(11, 13)) } }
const local_midnight = (now: number) => Math.floor((now + 7 * HOUR) / DAY) * DAY - 7 * HOUR
/** A speed as people write it: one decimal at most, with a comma. */
const speed = (n: number) => String(Math.round(n * 10) / 10).replace('.', ',')
/** Only a known code is ever kept or shown: another error may carry the URL, and the URL carries the key. */
export const code_of = (e: unknown) => e instanceof Error && /^[a-z_]{3,40}$/.test(e.message) ? e.message : 'unexpected'

export function open_tool(file: string, source: Source, o: { every_ms: number; low_days: number; repeat_hours?: number; retry_ms?: number; budget_ms?: number }) {
  const { every_ms, low_days, repeat_hours = 24, retry_ms = 10_000, budget_ms = 45_000 } = o
  mkdirSync(dirname(file), { recursive: true })
  const db = new DatabaseSync(file)
  db.exec(`PRAGMA busy_timeout = 5000;
    CREATE TABLE IF NOT EXISTS kept (key TEXT PRIMARY KEY, value TEXT NOT NULL);
    CREATE TABLE IF NOT EXISTS pos (id TEXT PRIMARY KEY, team TEXT NOT NULL, team_name TEXT NOT NULL, shop TEXT NOT NULL UNIQUE, shop_name TEXT NOT NULL);
    CREATE TABLE IF NOT EXISTS history (at INTEGER NOT NULL, pos TEXT NOT NULL, warehouse TEXT NOT NULL, sku TEXT NOT NULL, warehouse_name TEXT NOT NULL, name TEXT NOT NULL, sellable REAL, on_hand REAL, coming_back REAL);
    CREATE TABLE IF NOT EXISTS orders (pos TEXT NOT NULL, id TEXT NOT NULL, at INTEGER NOT NULL, updated INTEGER NOT NULL, status INTEGER NOT NULL, ship TEXT NOT NULL, recon TEXT NOT NULL, cod REAL NOT NULL, currency TEXT NOT NULL, phone TEXT NOT NULL, words TEXT NOT NULL, contact TEXT NOT NULL, data TEXT NOT NULL, PRIMARY KEY (pos, id));
    CREATE INDEX IF NOT EXISTS orders_numbers ON orders (pos, at, status, ship, recon, cod, currency, updated, phone);
    CREATE INDEX IF NOT EXISTS orders_at ON orders (at);
    CREATE INDEX IF NOT EXISTS orders_phone ON orders (phone);
    CREATE TABLE IF NOT EXISTS counts (key TEXT PRIMARY KEY, at INTEGER NOT NULL, counted REAL NOT NULL, pos_had REAL NOT NULL, who TEXT NOT NULL);
    CREATE TABLE IF NOT EXISTS moves (pos TEXT NOT NULL, id TEXT NOT NULL, at INTEGER NOT NULL, kind TEXT NOT NULL, code TEXT NOT NULL, sku TEXT NOT NULL, quantity REAL NOT NULL, warehouse TEXT NOT NULL, PRIMARY KEY (pos, id));
    CREATE INDEX IF NOT EXISTS moves_at ON moves (at);
    CREATE TABLE IF NOT EXISTS outbox (id INTEGER PRIMARY KEY, at INTEGER NOT NULL, team TEXT NOT NULL, kind TEXT NOT NULL, text TEXT NOT NULL, sent_at INTEGER);`)
  const all = (sql: string, ...args: any[]) => db.prepare(sql).all(...args) as any[]
  const run = (sql: string, ...args: any[]) => db.prepare(sql).run(...args)
  const kept = (key: string): any => { const row = all('SELECT value FROM kept WHERE key = ?', key)[0]; return row ? JSON.parse(row.value) : undefined }
  const keep = (key: string, value: unknown) => run('INSERT INTO kept VALUES (?, ?) ON CONFLICT (key) DO UPDATE SET value = excluded.value', key, JSON.stringify(value))
  /** All or nothing: a crash half way neither loses an alert nor says it twice. */
  const together = <T>(work: () => T): T => { db.exec('BEGIN IMMEDIATE'); try { const done = work(); db.exec('COMMIT'); return done } catch (e) { db.exec('ROLLBACK'); throw e } }
  if (!kept('moves_ids')) together(() => { // rows read before ids were told apart: a copy of POS, read again
    run('DELETE FROM moves'); run("DELETE FROM kept WHERE key LIKE 'moves:%'"); keep('moves_ids', 2)
  })
  const all_pos = (): Pos[] => all('SELECT * FROM pos ORDER BY team_name, shop_name')
  const states = (): PosState[] => all_pos().map(p => ({ ok_at: null, error: '', lines: [], ...kept('pos:' + p.id), pos: p.id, team: p.team }))
  const sees = (scope: Scope, team: string) => scope === null || scope.has(team)
  const edits = open_edits({ all, run })
  const names = () => new Map([...edits.goods().map((g): [string, string] => [g.team, g.team_name]), ...all_pos().map((p): [string, string] => [p.team, p.team_name])])

  /** The rows of some Teams. A shared warehouse keeps its true count and speed, but another Team is never named. */
  function rows_of(scope: Scope, from = states(), hidden = false): Line[] {
    const name = names()
    return every_row(from).filter(r => r.hidden === hidden && r.teams.some(t => sees(scope, t)))
      .map(r => ({ ...r, teams: [...new Set(r.teams.map(t => sees(scope, t) ? name.get(t)! : 'Team khác'))] }))
  }
  /** Every row, with what people renamed, hid or set on it. */
  function every_row(from = states()): Line[] {
    const marks = edits.marks(), places = edits.places(), urgent = (r: Row) => ['out', 'low', 'ok'].indexOf(r.status)
    return merge([...from, ...edits.own_states(kept('read_at') ?? 0)], { warehouses: {}, products: kept('products') ?? {}, low_days }).rows.map((r): Line => {
      const m = marks.get(r.key), p = places.get(r.warehouse), status = r.status === 'out' || !m?.days ? r.status : r.days !== null && r.days < m.days ? 'low' : 'ok'
      return { ...r, status, product: m?.name || r.product, warehouse_name: p?.name || r.warehouse_name, team_ids: r.teams, hidden: !!(m?.hidden || p?.hidden), place_hidden: !!p?.hidden, name: m?.name ?? '', low: m?.days ?? null }
    }).sort((a, b) => urgent(a) - urgent(b)) // the rest of the order is merge's: sort is stable
  }
  function states_of(scope: Scope, from = states()): PosState[] {
    const name = names()
    return from.filter(s => sees(scope, s.team)).map(s => ({ ...s, team: name.get(s.team)! }))
  }
  /** The boxes physically there (POS "tồn kho"), by row. */
  function real(scope: Scope): Map<string, number> {
    const from = states().map(s => ({ ...s, lines: s.lines.map(l => ({ ...l, sellable: l.on_hand })) }))
    return new Map(rows_of(scope, from).map(r => [r.key, r.sellable]))
  }
  /** Who is told: '' is the CEO, then each Team's Leader about that Team alone. */
  const audiences = (): [string, Scope][] => [['', null], ...[...names().keys()].map((t): [string, Scope] => [t, new Set([t])])]

  function queue(at: number, team: string, kind: string, text: string) {
    const head = text.split('\n')[0] // 'Sắp hết: <món>, kho <kho>.' names the row, so it tells a repeat
    if ((kind === 'low' || kind === 'out') && all('SELECT 1 FROM outbox WHERE team = ? AND at > ? AND substr(text, 1, length(?)) = ?', team, at - repeat_hours * HOUR, head, head).length) return
    run('INSERT INTO outbox (at, team, kind, text) VALUES (?, ?, ?, ?)', at, team, kind, text)
  }

  async function ask<T>(read: () => Promise<T[]>): Promise<T[] | string> {
    for (let turn = 0; ; turn++) {
      try { return await read() } catch (e) {
        const code = code_of(e)
        if (turn || ['auth_required', 'invalid_response', 'page_limit'].includes(code)) return code
        await new Promise(r => setTimeout(r, retry_ms)) // one network hiccup is not "mất kết nối"
      }
    }
  }

  /** A POS's orders, saved day by day: a new shop's month takes minutes, so it is read in turns of `budget_ms` and a
   *  restart goes on where it stopped. */
  async function read_orders(p: Pos, now: number): Promise<{ error: string; behind: boolean }> {
    const stop = Date.now() + budget_ms, cursor = kept('orders:' + p.id)
    let step = STEP
    for (let a = cursor === undefined ? now - BACK : kept('caught_up:' + p.id) ? cursor - HOUR : cursor; a < now;) { // once caught up, an hour again: POS may stamp a change late
      const b = Math.min(now, a + step), got = await ask(() => source.orders(p, a, b))
      if (got === 'page_limit' && b - a > 60_000) { step = Math.trunc((b - a) / 2); continue } // a busy time is taken in smaller bites, each saved
      if (typeof got === 'string') return { error: got, behind: false }
      const still = together(() => {
        if (!all('SELECT 1 FROM pos WHERE id = ?', p.id).length) return false // removed while we were asking
        for (const x of got) run('INSERT OR REPLACE INTO orders VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)', p.id, x.id, x.at, x.updated, x.status, x.ship, x.recon, x.cod, x.currency, x.phone, plain([x.id, x.tracking, x.carrier, ...x.items.map(i => i.name)].join(' ')), plain(`${x.name} ${x.phone}`), JSON.stringify(x))
        keep('orders:' + p.id, b); keep('caught_up:' + p.id, b >= now)
        return true
      })
      a = b; step = Math.min(STEP, step * 2)
      if (!still || (a < now && Date.now() > stop)) return { error: '', behind: still }
    }
    return { error: '', behind: false }
  }

  async function read_all(now: number): Promise<void> {
    const got = new Map<string, { stock: StockLine[] | string; orders: { error: string; behind: boolean }; moves: PosMove[] | string }>()
    await Promise.all(all_pos().map(async p => {
      const stock = await ask(() => source.stock(p))
      const orders = typeof stock === 'string' ? { error: stock, behind: false } : await read_orders(p, now)
      const moves = typeof stock === 'string' ? stock : await ask(() => source.moves(p, (kept('moves:' + p.id) ?? now - 47 * HOUR) - HOUR, now))
      got.set(p.id, { stock, orders, moves })
    }))
    together(() => {
      for (const { id: pos } of all_pos()) { // listed again: a POS may have been removed while we were asking
        const g = got.get(pos)
        if (!g) continue
        if (typeof g.moves !== 'string') {
          for (const x of g.moves) run('INSERT INTO moves VALUES (?, ?, ?, ?, ?, ?, ?, ?) ON CONFLICT (pos, id) DO NOTHING', pos, x.id, x.at, x.kind, x.code, x.sku, x.quantity, x.warehouse)
          keep('moves:' + pos, now)
        }
        keep('parts:' + pos, { orders: g.orders.error, behind: g.orders.behind, moves: typeof g.moves === 'string' ? g.moves : '' })
      }
      run('DELETE FROM orders WHERE updated < ?', now - KEEP)
      run('DELETE FROM moves WHERE at < ?', now - KEEP)
      const after = states().map(old => {
        const lines = got.get(old.pos)?.stock
        if (lines === undefined) return old
        if (typeof lines === 'string') return read_failed(old, lines)
        if (!lines.length && old.lines.length) return read_failed(old, 'empty_answer') // a shop does not lose every product at once
        const id = (l: StockLine) => JSON.stringify([l.warehouse, l.sku]), num = (l: StockLine) => [l.sellable, l.on_hand, l.returning]
        const before = new Map(old.lines.map(l => [id(l), l])), seen = new Set(lines.map(id))
        const write = (l: StockLine, n: (number | null)[]) => run('INSERT INTO history VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)', now, old.pos, l.warehouse, l.sku, l.warehouse_name, l.name, ...n)
        for (const l of lines) { const b = before.get(id(l)); if (!b || String(num(b)) !== String(num(l))) write(l, num(l)) }
        for (const l of old.lines) if (!seen.has(id(l))) write(l, [null, null, null]) // no longer on this POS
        return read_ok(old, lines, now)
      })
      for (const s of after) keep('pos:' + s.pos, { ok_at: s.ok_at, error: s.error, lines: s.lines })
      for (const [team, scope] of audiences()) {
        const said = alerts(kept('memory:' + team) as Memory | undefined, rows_of(scope, after), states_of(scope, after))
        for (const m of said.messages) queue(now, team, m.kind, m.text)
        keep('memory:' + team, said.memory)
      }
      keep('read_at', now)
    })
  }

  function morning(now: number): void {
    together(() => {
      if (names().size) for (const [team, scope] of audiences()) queue(now, team, 'daily', daily(rows_of(scope), states_of(scope)))
      keep('morning', local(now).day)
    })
  }

  return {
    read_all, morning, all_pos, states,
    read_at: (): number | null => kept('read_at') ?? null,
    history: (limit: number) => all('SELECT * FROM history ORDER BY at DESC, rowid DESC LIMIT ?', limit),
    outbox: (): { at: number; team: string; kind: string; text: string }[] => all('SELECT at, team, kind, text FROM outbox ORDER BY id'),

    /** Returns the new POS, or null when that shop is already connected. */
    add_pos(team: Team, shop: { shop: string; name: string }): Pos | null {
      if (all('SELECT 1 FROM pos WHERE shop = ?', shop.shop).length) return null
      const pos = { id: randomUUID(), team: team.uuid, team_name: team.name, shop: shop.shop, shop_name: shop.name }
      run('INSERT INTO pos VALUES (?, ?, ?, ?, ?)', pos.id, pos.team, pos.team_name, pos.shop, pos.shop_name)
      return pos
    },
    remove_pos(id: string): void {
      together(() => {
        for (const t of ['orders', 'moves']) run(`DELETE FROM ${t} WHERE pos = ?`, id)
        for (const p of ['pos', 'orders', 'moves', 'parts', 'caught_up']) run('DELETE FROM kept WHERE key = ?', p + ':' + id)
        run('DELETE FROM pos WHERE id = ?', id)
      })
    },
    /** Two names of one product: counted together from now on. Only rows the tool really shows are accepted. */
    same_product(a: string, b: string): boolean {
      const rows = rows_of(null), x = rows.find(r => r.key === a), y = rows.find(r => r.key === b)
      if (!x?.unmapped || !y || x === y) return false
      keep('products', { ...kept('products'), [x.unmapped]: y.product, ...(y.unmapped ? { [y.unmapped]: y.product } : {}) })
      if (y.low) edits.mark(`${y.product}|${y.warehouse}`, { days: y.low })
      return true
    },

    /** What the warehouse really has, as counted by its people; the difference is against POS at that moment. */
    count(scope: Scope, key: string, counted: number, who: string, now: number): boolean {
      const row = real(scope).get(key)
      if (row === undefined) return false
      run('INSERT OR REPLACE INTO counts VALUES (?, ?, ?, ?, ?)', key, now, counted, row, who)
      return true
    },

    /** Add, rename, delete: all or nothing. Throws No with the reason. */
    edit(by: By, b: any, now: number): void {
      together(() => edits.edit(by, b, now, { rows: every_row(), pos: all_pos(), split: product => keep('products', Object.fromEntries(Object.entries(kept('products') ?? {}).filter(([, p]) => p !== product))) }))
    },

    /** One screen of what a person may see, and nothing else. `contacts`: may this person see customers. */
    view(scope: Scope, tab: string, o: { now: number; find?: string; contacts?: boolean; by?: By; state?: string; limit?: number; from?: number; to?: number }) {
      const pos = all_pos().filter(p => sees(scope, p.team)), ids = JSON.stringify(pos.map(p => p.id)), team = new Map(pos.map(p => [p.id, p.team_name]))
      const team_id = new Map(pos.map(p => [p.id, p.team])), notes = new Map(all('SELECT * FROM notes').map(n => [n.kind + '/' + n.id, n])), can = (teams: string[]) => !!o.by && edits.may(o.by, teams)
      const IN = 'pos IN (SELECT value FROM json_each(?))', like = `%${plain(o.find ?? '').replace(/[\\%_]/g, '\\$&')}%`
      const WHEN = `(at >= ${Math.trunc(o.from || 0)} AND at < ${Math.trunc(o.to || 9e15)})` // when it was ordered, or moved
      const FOUND = WHEN + (!o.find ? '' : ` AND (words LIKE ? ESCAPE '\\' ${o.contacts ? "OR contact LIKE ? ESCAPE '\\'" : ''})`), found = !o.find ? [] : o.contacts ? [like, like] : [like]
      const chip = Object.hasOwn(CHIPS[tab] ?? {}, o.state ?? '') ? CHIPS[tab][o.state!] : '', limit = Math.min(2000, Math.max(100, Math.trunc(o.limit ?? 0)))
      const order = (x: any) => { const d = JSON.parse(x.data); return { ...d, ...(o.contacts ? {} : { name: '', phone: '', address: '' }), pos: x.pos, team: team.get(x.pos), note: notes.get('order/' + x.pos + '|' + x.id)?.note ?? '', can: can([team_id.get(x.pos)!]) } }
      const list = (where: string, by: string) => all(`SELECT * FROM orders WHERE rowid IN (SELECT rowid FROM orders WHERE ${IN} AND ${where} AND ${FOUND} ${chip ? `AND (${chip})` : ''} ORDER BY ${by} LIMIT ${limit}) ORDER BY ${by}`, ids, ...found).map(order)
      /** How many a list holds, and how many under each chip. */
      const counted = (where: string) => { const asks = { all: '1', ...CHIPS[tab] }; return all(`SELECT ${Object.entries(asks).map(([k, w]) => `coalesce(sum(CASE WHEN ${w} THEN 1 END), 0) AS "${k}"`).join(', ')} FROM orders WHERE ${IN} AND ${where} AND ${FOUND}`, ids, ...found)[0] }
      const money = (where: string) => all(`SELECT currency, sum(cod) AS sum, count(*) AS n FROM orders WHERE ${IN} AND ${where} GROUP BY currency ORDER BY currency`, ids)
      const OWED = "status = 3 AND recon NOT IN ('paid', 'mismatch')", WRONG = "recon = 'mismatch'", PAID = "(status = 16 OR recon = 'paid') AND recon <> 'mismatch'"
      const connections = () => pos.map(p => { const s = kept('pos:' + p.id), parts = kept('parts:' + p.id); return { id: p.id, team: p.team_name, team_id: p.team, can: can([p.team]), shop_name: p.shop_name, ok_at: s?.ok_at ?? null, behind: !!parts?.behind, error: s?.error || parts?.orders || parts?.moves || '' } })
      // a text written before speeds were rounded is shown rounded; what was kept stays as it was
      const messages = () => all('SELECT at, kind, text FROM outbox WHERE team IN (SELECT value FROM json_each(?)) ORDER BY id DESC LIMIT 50', JSON.stringify(scope === null ? [''] : [...scope])).map(m => ({ ...m, text: String(m.text).replace(/(bán khoảng )(\d+\.\d+)( hộp\/ngày)/g, (_, a, n, b) => a + speed(Number(n)) + b) }))
      const base = { read_at: kept('read_at') ?? null }
      /** The goods check (recon.ts) over what this person sees: orders against the slips POS wrote, the shelf against POS. */
      const goods_check = () => {
        const slips = new Map<string, Slips>(), asked: CheckOrder[] = []
        for (const p of pos) {
          const since = all('SELECT min(at) AS at FROM moves WHERE pos = ?', p.id)[0]?.at
          if (since == null) continue
          const sold = new Map<string, number>(), back = new Set<string>()
          for (const m of all("SELECT code, kind, sum(quantity) AS n FROM moves WHERE pos = ? AND kind IN ('sold', 'back') GROUP BY code, kind", p.id)) { if (m.kind === 'sold') sold.set(m.code, m.n); else back.add(m.code) }
          slips.set(p.id, { since, sold, back })
          for (const x of all("SELECT id, at, updated, status, data FROM orders WHERE pos = ? AND ((status IN (2, 3, 16) AND at >= ?) OR (status = 5 AND updated >= ?) OR id IN (SELECT code FROM moves WHERE pos = ? AND kind = 'sold'))", p.id, since, since, p.id)) {
            const items: { name?: string; quantity?: number }[] = JSON.parse(x.data).items ?? []
            asked.push({ pos: p.id, id: x.id, at: x.at, updated: x.updated, status: x.status, quantity: items.reduce((n, i) => n + (Number(i.quantity) || 0), 0), goods: items.map(i => `${i.name ?? ''} × ${i.quantity ?? 0}`).join(', '), team: p.team_name })
          }
        }
        const had = real(scope), counts = new Map(all('SELECT * FROM counts').map(c => [c.key, c]))
        return check({ orders: asked, slips, lines: rows_of(scope).map(r => { const c = counts.get(r.key); return { product: r.product, warehouse: r.warehouse_name, teams: r.teams, left: r.sellable, real: had.get(r.key) ?? null, count: c ? { at: c.at, counted: c.counted, pos_had: c.pos_had } : null } }) })
      }

      if (tab === 'home') {
        const today = local_midnight(o.now), rows = rows_of(scope), short = rows.filter(r => r.status !== 'ok')
        // every number of this screen in one walk over the orders: there are tens of thousands of them
        const days = [6, 5, 4, 3, 2, 1, 0].map(n => today - n * DAY), month = today - 29 * DAY, flows = Object.entries(CHIPS.orders), live = `status NOT IN ${DEAD}`
        const asks = [...days.map((t, n) => `${live} AND at >= ${t} AND at < ${t + DAY} /* day ${n} */`), ...flows.map(([, w]) => `${w} AND at >= ${month}`), 'status = 2', `${live} AND ship IN ${STUCK}`, WRONG, `${live} AND at >= ${today}`]
        const by_pos = new Map(all(`SELECT pos, ${asks.map((w, n) => `sum(CASE WHEN ${w} THEN 1 ELSE 0 END) AS n${n}`).join(', ')} FROM orders WHERE ${IN} GROUP BY pos`, ids).map(x => [x.pos as string, x]))
        const total = (n: number, of = pos) => of.reduce((sum, p) => sum + Number(by_pos.get(p.id)?.['n' + n] ?? 0), 0), at_flow = days.length, rest = at_flow + flows.length
        const stuck = total(rest + 1), wrong = total(rest + 2), off = goods_check().list.length
        return { ...base,
          today: total(6), shipping: total(rest), owed: money(OWED), short: short.length,
          flow: Object.fromEntries(flows.map(([k], n) => [k, total(at_flow + n)])),
          low: short.slice(0, 8).map(r => ({ product: r.product, warehouse: r.warehouse_name, left: r.sellable, per_day: r.per_day, days: r.days, status: r.status, teams: r.teams })),
          teams: [...new Map(pos.map(p => [p.team, p.team_name]))].map(([id, name]) => { const of = pos.filter(p => p.team === id); return { id, name, today: total(rest + 3, of), shipping: total(rest, of), stuck: total(rest + 1, of), short: short.filter(r => r.team_ids.includes(id)).length } }),
          days: days.map((at, n) => ({ at, n: total(n) })),
          todo: [
            ...connections().filter(c => c.error).map(c => ({ tab: 'pos', bad: true, text: `POS ${c.team} chưa đọc được` })),
            ...short.slice(0, 5).map(r => ({ tab: 'stock', bad: r.status === 'out', text: `${r.product}, kho ${r.warehouse_name}: ${r.status === 'out' ? 'đã hết' : `còn ${r.days} ngày`}` })),
            ...(short.length > 5 ? [{ tab: 'stock', bad: false, text: `${short.length - 5} món khác sắp hết` }] : []),
            ...(stuck ? [{ tab: 'ship', bad: true, text: `${stuck} đơn giao có vấn đề` }] : []),
            ...(wrong ? [{ tab: 'money', bad: true, text: `${wrong} đơn lệch tiền` }] : []),
            ...(off ? [{ tab: 'recon', bad: true, text: `${off} chỗ lệch hàng` }] : []),
          ] }
      }
      if (tab === 'stock' || tab === 'goods') {
        const rows = rows_of(scope), had = real(scope), counts = new Map(all('SELECT * FROM counts').map(c => [c.key, c]))
        const list = rows.map(r => {
          // Only the person who sees every Team can say that two Teams' names are one product.
          const others = rows.filter(x => x !== r && x.warehouse === r.warehouse && x.teams.join() !== r.teams.join())
          const name = scope === null && r.unmapped ? suggest(r.product, others.map(x => x.product)) : null, twin = others.find(x => x.product === name), c = counts.get(r.key)
          return { key: r.key, product: r.product, name: r.name, low: r.low, per_day: r.per_day, can: can(r.team_ids), own: edits.own_id(r.key), merged: scope === null && !r.unmapped, warehouse: r.warehouse_name, left: r.sellable, real: had.get(r.key) ?? null, days: r.days, status: r.status, teams: r.teams, stale: r.stale, like: twin && !(twin.unmapped && twin.key < r.key) ? { key: twin.key, name: twin.product } : null, count: c ? { at: c.at, counted: c.counted, off: c.counted - c.pos_had } : null }
        })
        return { ...base, list: list.filter(r => plain(`${r.product} ${r.warehouse} ${r.teams}`).includes(plain(o.find ?? ''))) }
      }
      if (tab === 'recon') {
        const { sums, list } = goods_check(), find = plain(o.find ?? ''), rows = list.filter(g => plain(`${g.id} ${g.name} ${g.warehouse} ${g.team}`).includes(find))
        const counts = Object.fromEntries([['all', rows.length], ...KINDS.map(k => [k, rows.filter(g => g.kind === k).length])])
        return { ...base, sums, counts, list: (KINDS.includes(o.state as any) ? rows.filter(g => g.kind === o.state) : rows).slice(0, limit) }
      }
      if (tab === 'places') {
        const seen = new Map<string, { id: string; name: string; teams: Set<string>; goods: number; hidden: boolean }>(), name = names()
        const entry = (id: string, called: string, hidden: boolean) => seen.get(id) ?? seen.set(id, { id, name: called, teams: new Set(), goods: 0, hidden }).get(id)!
        for (const p of edits.places().values()) if (p.team && sees(scope, p.team)) entry(p.id, p.name, !!p.hidden).teams.add(p.team)
        for (const r of every_row()) if (r.team_ids.some(t => sees(scope, t))) { const e = entry(r.warehouse, r.warehouse_name, r.place_hidden); for (const t of r.team_ids) e.teams.add(t); if (!r.hidden) e.goods++ }
        return { ...base, list: [...seen.values()].filter(x => !x.hidden).map(x => ({ id: x.id, name: x.name, goods: x.goods, can: can([...x.teams]), teams: [...new Set([...x.teams].map(t => sees(scope, t) ? name.get(t) ?? o.by?.teams.find(y => y.uuid === t)?.name ?? '' : 'Team khác'))] })) }
      }
      if (tab === 'gone') {
        const rows = rows_of(scope, states(), true), places = [...edits.places().values()].filter(p => p.hidden)
        const teams_at = (id: string, own: string) => [...new Set([...every_row().filter(r => r.warehouse === id).flatMap(r => r.team_ids), ...(own ? [own] : [])])]
        return { ...base, list: [
          ...places.map(p => ({ p, teams: teams_at(p.id, p.team) })).filter(x => x.teams.some(t => sees(scope, t))).map(({ p, teams }) => ({ place: p.id, name: p.name || every_row().find(r => r.warehouse === p.id)?.warehouse_name || '', kind: 'Kho', can: can(teams), own: false })),
          ...rows.filter(r => !r.place_hidden).map(r => ({ key: r.key, name: `${r.product}, kho ${r.warehouse_name}`, kind: 'Hàng', can: can(r.team_ids), own: !!edits.own_id(r.key) })),
        ] }
      }
      if (tab === 'log') return { ...base, list: all('SELECT * FROM log ORDER BY at DESC, rowid DESC LIMIT 200').filter(x => scope === null || (JSON.parse(x.teams) as string[]).every(t => scope.has(t))).map(x => ({ at: x.at, who: x.who, text: x.text })) }
      if (tab === 'orders') return { ...base, counts: counted('1'), list: list('1', 'at DESC') }
      if (tab === 'ship') { const where = `(status IN (9, 2, 4) OR (status NOT IN ${DEAD} AND ship IN ${STUCK})) AND status NOT IN ${DEAD}`; return { ...base, counts: counted(where), list: list(where, `ship IN ${STUCK} DESC, updated DESC`).map(x => ({ ...x, stuck: STUCK.includes(`'${x.ship}'`) && !!x.ship })) } }
      if (tab === 'money') { const where = `(${OWED} OR ${WRONG})`; return { ...base, owed: money(OWED), wrong: money(WRONG), paid: money(PAID), counts: counted(where), list: list(where, `${WRONG} DESC, updated`) } }
      if (tab === 'customers') {
        if (!o.contacts) return { ...base, list: [] }
        const rows = all(`SELECT phone, count(*) AS orders, sum(status IN (3, 16)) AS got, sum(status IN ${BACKWARD}) AS back, max(at) AS last, pos, rowid AS row FROM orders WHERE ${IN} AND ${WHEN} AND phone <> '' ${o.find ? `AND phone IN (SELECT phone FROM orders WHERE ${IN} AND contact LIKE ? ESCAPE '\\')` : ''} GROUP BY phone ORDER BY last DESC LIMIT 200`, ...(o.find ? [ids, ids, like] : [ids]))
        return { ...base, list: rows.map(x => { const d = JSON.parse(all('SELECT data FROM orders WHERE rowid = ?', x.row)[0].data); const n = notes.get('customer/' + team_id.get(x.pos) + '|' + x.phone); return { phone: x.phone, name: n?.name || d.name, note: n?.note ?? '', team_id: team_id.get(x.pos), can: can([team_id.get(x.pos)!]), address: d.address, orders: x.orders, got: x.got, back: x.back, last: x.last, team: team.get(x.pos) } }) }
      }
      if (tab === 'customer') return { ...base, list: o.contacts && o.find ? all(`SELECT * FROM orders WHERE ${IN} AND phone = ? ORDER BY at DESC LIMIT 100`, ids, o.find).map(order) : [] }
      if (tab === 'moves') {
        const named = new Map(states_of(scope).flatMap(s => s.lines.map(l => [s.pos + '/' + l.sku, l.name] as const)))
        const mine = edits.goods().filter(g => sees(scope, g.team)), places = edits.places(), marks = edits.marks()
        const called = (g: typeof mine[number]) => marks.get(`?own:${g.team}/${g.id}|${g.warehouse}`)?.name || g.name
        const slips = mine.flatMap(g => all('SELECT * FROM slips WHERE good = ?', g.id).map(x => ({ slip: x.id, at: x.at, kind: x.kind, code: x.note, name: called(g), quantity: x.quantity, warehouse: places.get(g.warehouse)?.name ?? '', team: g.team_name, can: can([g.team]) }))).filter(x => x.at >= (o.from || 0) && x.at < (o.to || 9e15))
        return { ...base, goods: mine.filter(g => can([g.team]) && !marks.get(`?own:${g.team}/${g.id}|${g.warehouse}`)?.hidden).map(g => ({ id: g.id, name: `${called(g)}, kho ${places.get(g.warehouse)?.name ?? ''}`, left: edits.left(g.id) })), counts: Object.fromEntries(['all', ...Object.keys(CHIPS.moves)].map(k => [k, [...slips, ...all(`SELECT kind FROM moves WHERE ${IN} AND ${WHEN}`, ids)].filter(m => k === 'all' || m.kind === k).length])), list: [...slips.filter(s => !chip || s.kind === o.state), ...all(`SELECT * FROM moves WHERE ${IN} AND ${WHEN} ${chip ? `AND ${chip}` : ''} ORDER BY at DESC LIMIT ${limit}`, ids).map(x => ({ at: x.at, kind: x.kind, code: x.code, name: named.get(x.pos + '/' + x.sku) ?? x.sku, quantity: x.quantity, warehouse: x.warehouse, team: team.get(x.pos) }))].sort((a, b) => b.at - a.at).slice(0, limit) }
      }
      if (tab === 'news') return { ...base, list: messages() }
      if (tab === 'pos') return { ...base, list: connections() }
      return null
    },

    /** Called every few seconds or minutes: reads when the time has come, and once a day queues the 8 o'clock summary. */
    async tick(now: number): Promise<void> {
      const { day, hour } = local(now), due = hour >= 8 && hour < 12 && kept('morning') !== day
      const behind = all_pos().some(p => kept('parts:' + p.id)?.behind)
      if (due || behind || now - (kept('read_at') ?? 0) >= every_ms) await read_all(now)
      if (due) morning(now)
    },
    close: () => db.close(),
  }
}
export type Tool = ReturnType<typeof open_tool>

// What people add, rename and delete in the tool itself. POS is never written to: a POS product that is "deleted" here is
// only hidden here, and can be brought back. Products people add themselves are counted by their own in/out slips.
import { randomUUID } from 'node:crypto'
import type { PosState } from '../../../packages/crm/src/domain/stock.js'
import type { Team } from './tool.js'

/** The person doing it: all is the CEO. */
export interface By { name: string; teams: Team[]; manages: Set<string>; all: boolean; contacts: boolean }
/** Why not; the message is shown to the person. */
export class No extends Error { constructor(readonly status: 400 | 403 | 404, message: string) { super(message) } }

export interface Mark { key: string; name: string; days: number | null; hidden: number }
export interface Place { id: string; team: string; name: string; hidden: number }
interface Good { id: string; team: string; team_name: string; warehouse: string; name: string; per_day: number }
interface Db { all(sql: string, ...args: any[]): any[]; run(sql: string, ...args: any[]): unknown }

export function open_edits({ all, run }: Db) {
  run('CREATE TABLE IF NOT EXISTS marks (key TEXT PRIMARY KEY, name TEXT NOT NULL, days INTEGER, hidden INTEGER NOT NULL)')
  run('CREATE TABLE IF NOT EXISTS places (id TEXT PRIMARY KEY, team TEXT NOT NULL, name TEXT NOT NULL, hidden INTEGER NOT NULL)')
  run('CREATE TABLE IF NOT EXISTS goods (id TEXT PRIMARY KEY, team TEXT NOT NULL, team_name TEXT NOT NULL, warehouse TEXT NOT NULL, name TEXT NOT NULL, per_day REAL NOT NULL)')
  run('CREATE TABLE IF NOT EXISTS slips (id TEXT PRIMARY KEY, good TEXT NOT NULL, at INTEGER NOT NULL, kind TEXT NOT NULL, quantity REAL NOT NULL, note TEXT NOT NULL, who TEXT NOT NULL)')
  run('CREATE TABLE IF NOT EXISTS notes (kind TEXT NOT NULL, id TEXT NOT NULL, name TEXT NOT NULL, note TEXT NOT NULL, PRIMARY KEY (kind, id))')
  run('CREATE TABLE IF NOT EXISTS log (at INTEGER NOT NULL, who TEXT NOT NULL, teams TEXT NOT NULL, text TEXT NOT NULL)')

  const marks = () => new Map((all('SELECT * FROM marks') as Mark[]).map(m => [m.key, m]))
  const places = () => new Map((all('SELECT * FROM places') as Place[]).map(p => [p.id, p]))
  const goods = () => all('SELECT * FROM goods ORDER BY name') as Good[]
  const left = (good: string) => Number(all("SELECT coalesce(sum(CASE kind WHEN 'in' THEN quantity ELSE -quantity END), 0) AS n FROM slips WHERE good = ?", good)[0].n)
  /** The people's own products, in the shape of one more POS per Team. */
  function own_states(now: number): PosState[] {
    const where = places(), by_team = new Map<string, PosState>()
    for (const g of goods()) {
      if (!by_team.has(g.team)) by_team.set(g.team, { pos: 'own:' + g.team, team: g.team, ok_at: now, error: '', lines: [] })
      const n = left(g.id)
      by_team.get(g.team)!.lines.push({ warehouse: g.warehouse, warehouse_name: where.get(g.warehouse)?.name || g.warehouse, sku: g.id, name: g.name, on_hand: n, sellable: n, returning: 0, per_day: g.per_day })
    }
    return [...by_team.values()]
  }
  /** The own product behind a row, if it is one. */
  const own_id = (key: string) => /^\?own:[^/]+\/([0-9a-f-]{36})\|/.exec(key)?.[1] ?? ''
  const mark = (key: string, change: Partial<Mark>) => {
    const m = { name: '', days: null, hidden: 0, ...marks().get(key), ...change }
    run('INSERT OR REPLACE INTO marks VALUES (?, ?, ?, ?)', key, m.name, m.days, m.hidden)
  }
  const place = (id: string, change: Partial<Place>) => {
    const p = { team: '', name: '', hidden: 0, ...places().get(id), ...change }
    run('INSERT OR REPLACE INTO places VALUES (?, ?, ?, ?)', id, p.team, p.name, p.hidden)
  }

  // ---- reading what a person typed
  const say = (v: unknown, what: string, max = 120, empty = false): string => {
    const s = typeof v === 'string' ? v.replace(/[\u0000-\u001f\u007f]/g, ' ').trim() : ''
    if (!s && !empty) throw new No(400, `Chưa nhập ${what}.`)
    if (s.length > max) throw new No(400, `${what[0].toUpperCase() + what.slice(1)} dài quá ${max} chữ.`)
    return s
  }
  const num = (v: unknown, what: string, min: number): number => {
    const n = typeof v === 'number' ? v : NaN
    if (!Number.isFinite(n) || n < min || n > 1e9) throw new No(400, `${what} không đúng.`)
    return n
  }
  const team_of = (by: By, v: unknown): Team => {
    const t = by.teams.find(x => x.uuid === v)
    if (!t || !by.manages.has(t.uuid)) throw new No(403, 'Bạn không sửa được Team này.')
    return t
  }
  const may = (by: By, teams: string[]) => by.all || (teams.length > 0 && teams.every(t => by.manages.has(t)))
  const must = (by: By, teams: string[]) => { if (!may(by, teams)) throw new No(403, by.manages.size ? 'Hàng dùng chung nhiều Team, chỉ CEO sửa được.' : 'Chỉ Leader và CEO sửa được.') }

  /** rows: every row, hidden ones too, with the uuids of its Teams. */
  function edit(by: By, b: any, now: number, o: { rows: { key: string; product: string; warehouse: string; warehouse_name: string; team_ids: string[] }[]; pos: { id: string; team: string; shop_name: string }[]; split: (product: string) => void }): void {
    const log = (teams: string[], text: string): void => { run('INSERT INTO log VALUES (?, ?, ?, ?)', now, by.name, JSON.stringify(teams), text) }
    const row_of = () => { const r = o.rows.find(x => x.key === b.key); if (!r) throw new No(404, 'Không thấy món này.'); must(by, r.team_ids); return r }
    const place_of = (v: unknown) => {
      const id = typeof v === 'string' ? v : '', rows = o.rows.filter(r => r.warehouse === id), mine = places().get(id)
      const teams = [...new Set([...rows.flatMap(r => r.team_ids), ...(mine?.team ? [mine.team] : [])])]
      if (!teams.length) throw new No(404, 'Không thấy kho này.')
      return { id, teams, name: mine?.name || rows[0]?.warehouse_name || id }
    }
    const good_of = (id: unknown) => { const g = goods().find(x => x.id === id); if (!g) throw new No(404, 'Không thấy món này.'); must(by, [g.team]); return g }
    const enough = (good: string) => { if (left(good) < 0) throw new No(400, 'Không đủ hàng: kho sẽ bị âm.') }
    const pos_of = (id: unknown) => { const p = o.pos.find(x => x.id === id); if (!p) throw new No(404, 'Không thấy POS này.'); must(by, [p.team]); return p }

    switch (b.what) {
      case 'good_add': {
        const team = team_of(by, b.team), name = say(b.name, 'tên hàng'), quantity = num(b.quantity ?? 0, 'Số lượng', 0), per_day = num(b.per_day ?? 0, 'Số bán mỗi ngày', 0), id = randomUUID()
        let warehouse: string
        if (b.warehouse) { const p = place_of(b.warehouse); if (!by.all && !p.teams.some(t => by.manages.has(t))) throw new No(403, 'Bạn không dùng được kho này.'); warehouse = p.id } else {
          const called = say(b.new_warehouse, 'tên kho', 80)
          warehouse = 'kho:' + randomUUID(); place(warehouse, { team: team.uuid, name: called })
        }
        if (!places().has(warehouse)) place(warehouse, { name: place_of(warehouse).name }) // a POS warehouse keeps its name on our line too
        run('INSERT INTO goods VALUES (?, ?, ?, ?, ?, ?)', id, team.uuid, team.name, warehouse, name, per_day)
        if (quantity) run('INSERT INTO slips VALUES (?, ?, ?, ?, ?, ?, ?)', randomUUID(), id, now, 'in', quantity, 'Số ban đầu', by.name)
        return log([team.uuid], `Thêm hàng ${name}, ${quantity}`)
      }
      case 'good': {
        const r = row_of(), id = own_id(r.key), name = say(b.name, 'tên hàng', 120, true), days = b.days === null || b.days === undefined ? null : num(b.days, 'Số ngày báo', 1)
        mark(r.key, { name, days })
        if (id && b.per_day !== undefined) run('UPDATE goods SET per_day = ? WHERE id = ?', num(b.per_day, 'Số bán mỗi ngày', 0), id)
        return log(r.team_ids, name && name !== r.product ? `Đổi tên hàng ${r.product} thành ${name}` : `Sửa hàng ${r.product}`)
      }
      case 'good_hide': { const r = row_of(); mark(r.key, { hidden: b.hidden ? 1 : 0 }); return log(r.team_ids, `${b.hidden ? 'Xóa' : 'Khôi phục'} hàng ${r.product}`) }
      case 'good_drop': {
        const r = row_of(), id = own_id(r.key)
        if (!id || !marks().get(r.key)?.hidden) throw new No(400, 'Chỉ xóa hẳn được hàng tự thêm, đã xóa trước đó.')
        run('DELETE FROM goods WHERE id = ?', id); run('DELETE FROM slips WHERE good = ?', id); run('DELETE FROM marks WHERE key = ?', r.key); run('DELETE FROM counts WHERE key = ?', r.key)
        return log(r.team_ids, `Xóa hẳn hàng ${r.product}`)
      }
      case 'split': {
        const r = row_of()
        if (!by.all) throw new No(403, 'Chỉ CEO tách hàng.')
        if (r.key.startsWith('?')) throw new No(400, 'Món này chưa gộp.')
        o.split(r.key.slice(0, r.key.lastIndexOf('|')))
        return log(r.team_ids, `Tách hàng ${r.product}`)
      }
      case 'place_add': { const team = team_of(by, b.team), name = say(b.name, 'tên kho', 80); place('kho:' + randomUUID(), { team: team.uuid, name }); return log([team.uuid], `Thêm kho ${name}`) }
      case 'place': { const p = place_of(b.id), name = say(b.name, 'tên kho', 80); must(by, p.teams); place(p.id, { name }); return log(p.teams, `Đổi tên kho ${p.name} thành ${name}`) }
      case 'place_hide': { const p = place_of(b.id); must(by, p.teams); place(p.id, { hidden: b.hidden ? 1 : 0 }); return log(p.teams, `${b.hidden ? 'Xóa' : 'Khôi phục'} kho ${p.name}`) }
      case 'slip': {
        const kind = b.kind === 'in' || b.kind === 'out' ? b.kind : '', quantity = num(b.quantity, 'Số lượng', 0.001), note = say(b.note, 'ghi chú', 200, true)
        if (!kind) throw new No(400, 'Chọn nhập hoặc xuất.')
        if (b.id) {
          const old = all('SELECT * FROM slips WHERE id = ?', String(b.id))[0]
          if (!old) throw new No(404, 'Không thấy phiếu này.')
          const g = good_of(old.good)
          run('UPDATE slips SET kind = ?, quantity = ?, note = ? WHERE id = ?', kind, quantity, note, old.id); enough(g.id)
          return log([g.team], `Sửa phiếu ${g.name}: ${old.kind === 'in' ? '+' : '−'}${old.quantity} thành ${kind === 'in' ? '+' : '−'}${quantity}`)
        }
        const g = good_of(b.good)
        run('INSERT INTO slips VALUES (?, ?, ?, ?, ?, ?, ?)', randomUUID(), g.id, now, kind, quantity, note, by.name); enough(g.id)
        return log([g.team], `${kind === 'in' ? 'Nhập' : 'Xuất'} ${quantity} ${g.name}`)
      }
      case 'slip_drop': {
        const old = all('SELECT * FROM slips WHERE id = ?', String(b.id))[0]
        if (!old) throw new No(404, 'Không thấy phiếu này.')
        const g = good_of(old.good)
        run('DELETE FROM slips WHERE id = ?', old.id); enough(g.id)
        return log([g.team], `Xóa phiếu ${g.name}: ${old.kind === 'in' ? '+' : '−'}${old.quantity}`)
      }
      case 'customer': {
        if (!by.contacts) throw new No(403, 'Bạn không sửa được khách.')
        const team = team_of(by, b.team), phone = say(b.phone, 'số điện thoại', 30), name = say(b.name, 'tên khách', 120, true), note = say(b.note, 'ghi chú', 500, true)
        if (!all('SELECT 1 FROM orders WHERE phone = ? AND pos IN (SELECT id FROM pos WHERE team = ?) LIMIT 1', phone, team.uuid).length) throw new No(404, 'Không thấy khách này.')
        run('INSERT OR REPLACE INTO notes VALUES (?, ?, ?, ?)', 'customer', team.uuid + '|' + phone, name, note)
        return log([team.uuid], 'Sửa thông tin một khách') // never the customer's name here
      }
      case 'order': {
        const p = pos_of(b.pos), note = say(b.note, 'ghi chú', 500, true)
        if (!all('SELECT 1 FROM orders WHERE pos = ? AND id = ?', p.id, String(b.id)).length) throw new No(404, 'Không thấy đơn này.')
        run('INSERT OR REPLACE INTO notes VALUES (?, ?, ?, ?)', 'order', p.id + '|' + String(b.id), '', note)
        return log([p.team], `Ghi chú đơn ${String(b.id)}`)
      }
      case 'pos': {
        const p = pos_of(b.id), name = say(b.name, 'tên shop'), team = team_of(by, b.team)
        run('UPDATE pos SET shop_name = ?, team = ?, team_name = ? WHERE id = ?', name, team.uuid, team.name, p.id)
        return log([...new Set([p.team, team.uuid])], `Sửa POS ${p.shop_name}: ${name}, Team ${team.name}`)
      }
    }
    throw new No(404, 'Không có.')
  }

  return { marks, places, goods, left, own_states, own_id, edit, may, mark }
}

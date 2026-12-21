// Shared stock view over the Pancake POS of several Teams (trial, 11/12/2026). POS stays the source of truth: this
// module only reads, joins and words the alerts. It imports nothing, so the trial page runs this very file.
//
// Rules the user agreed on 11/12/2026: one product may have a different name in each POS (a person confirms the
// match once); a warehouse seen by two POS is counted once; stock is always shown per warehouse, never one total
// across countries; a POS that stops answering keeps its last numbers, marked stale, and never becomes zero.

export interface StockLine {
  warehouse: string; warehouse_name: string; sku: string; name: string
  on_hand: number; sellable: number; returning: number; per_day: number
}
export interface PosState { pos: string; team: string; ok_at: number | null; error: string; lines: StockLine[] }
export interface Rules {
  warehouses: Record<string, string> // POS warehouse id -> the id of the same place in another POS
  products: Record<string, string> // '<pos>/<sku>' -> shared product name
  low_days: number
}
export type Status = 'out' | 'low' | 'ok'
export interface Row {
  key: string; product: string; warehouse: string; warehouse_name: string; teams: string[]
  sellable: number; returning: number; per_day: number; days: number | null; status: Status
  stale: boolean; as_of: number | null; conflict: boolean; unmapped: string | null
}
export interface Message { kind: 'low' | 'out' | 'down' | 'up'; text: string; teams: string[] }
export interface Memory { status: Record<string, Status>; down: Record<string, boolean> }

const bad = () => new Error('invalid_response')
const number = (v: unknown): number => { if (typeof v !== 'number' || !Number.isFinite(v)) throw bad(); return v }

/** POS answers -> one line per (variation, warehouse). A shape we do not know is an error, never a zero. */
export function parse_stock(warehouses: any, variations: any): StockLine[] {
  if (!Array.isArray(warehouses) || !Array.isArray(variations)) throw bad()
  const names = new Map(warehouses.map(w => [String(w.id), String(w.name || w.id)]))
  return variations.flatMap((v: any) => {
    if (!v?.id || !Array.isArray(v.variations_warehouses)) throw bad()
    return v.variations_warehouses.map((w: any): StockLine => ({
      warehouse: String(w.warehouse_id), warehouse_name: names.get(String(w.warehouse_id)) ?? String(w.warehouse_id),
      sku: String(v.id), name: String(v.product?.name || v.name || v.display_id || v.id),
      on_hand: number(w.actual_remain_quantity), sellable: number(w.remain_quantity), returning: number(w.returning_quantity ?? 0),
      per_day: Math.max(0, number(w.selling_avg ?? 0)), // POS does not document the unit; check on a real shop first
    }))
  })
}

export const read_ok = (state: PosState, lines: StockLine[], at: number): PosState => ({ ...state, lines, ok_at: at, error: '' })
export const read_failed = (state: PosState, error: string): PosState => ({ ...state, error })

const RANK: Record<Status, number> = { out: 0, low: 1, ok: 2 }
const sum = (xs: number[]) => xs.reduce((a, b) => a + b, 0)

/** One row per (product, warehouse), the most urgent first. */
export function merge(states: PosState[], rules: Rules): { rows: Row[] } {
  const groups = new Map<string, { product: string; unmapped: string | null; warehouse: string; seen: { state: PosState; lines: StockLine[] }[] }>()
  for (const state of states) for (const line of state.lines) {
    const id = `${state.pos}/${line.sku}`, known = rules.products[id], warehouse = rules.warehouses[line.warehouse] ?? line.warehouse
    const key = `${known ?? '?' + id}|${warehouse}`
    if (!groups.has(key)) groups.set(key, { product: known ?? line.name, unmapped: known === undefined ? id : null, warehouse, seen: [] })
    const { seen } = groups.get(key)!, mine = seen.find(s => s.state === state)
    if (mine) mine.lines.push(line); else seen.push({ state, lines: [line] })
  }
  const rows = [...groups].map(([key, g]): Row => {
    const live = g.seen.filter(s => !s.state.error), used = live.length ? live : g.seen
    const counts = used.map(s => sum(s.lines.map(l => l.sellable)))
    const sellable = Math.min(...counts) // the same boxes seen by several POS: one count, the safer one
    const per_day = sum(g.seen.flatMap(s => s.lines.map(l => l.per_day)))
    const days = sellable <= 0 ? 0 : per_day > 0 ? Math.floor(sellable / per_day) : null
    return {
      key, product: g.product, unmapped: g.unmapped, warehouse: g.warehouse,
      warehouse_name: (g.seen.flatMap(s => s.lines).find(l => l.warehouse === g.warehouse) ?? g.seen[0].lines[0]).warehouse_name,
      teams: [...new Set(g.seen.map(s => s.state.team))], sellable, per_day, days,
      returning: Math.min(...used.map(s => sum(s.lines.map(l => l.returning)))),
      status: sellable <= 0 ? 'out' : days !== null && days < rules.low_days ? 'low' : 'ok',
      stale: !live.length, as_of: used.reduce<number | null>((a, s) => a === null || (s.state.ok_at !== null && s.state.ok_at < a) ? s.state.ok_at : a, null),
      conflict: new Set(counts).size > 1,
    }
  })
  return { rows: rows.sort((a, b) => RANK[a.status] - RANK[b.status] || (a.days ?? 1e9) - (b.days ?? 1e9) || a.key.localeCompare(b.key)) }
}

// The wording is the WhatsApp template wording (output/ton-kho/mau-tin-whatsapp.md): a text never starts or ends with a variable.
const low = (r: Row) => `Sắp hết: ${r.product}, kho ${r.warehouse_name}.\nCòn ${r.sellable} hộp, bán khoảng ${r.per_day} hộp/ngày, đủ bán ${r.days} ngày.\nTeam bán: ${r.teams.join(', ')}. Cần nhập thêm hàng.`
const out = (r: Row) => `Hết hàng: ${r.product}, kho ${r.warehouse_name}.\nTeam bán: ${r.teams.join(', ')}. Cần nhập hàng gấp.`

/** What to say now, given what was already said. Old numbers of a stopped POS never raise a stock alert. */
export function alerts(memory: Memory | undefined, rows: Row[], states: PosState[]): { messages: Message[]; memory: Memory } {
  const next: Memory = { status: { ...memory?.status }, down: { ...memory?.down } }, messages: Message[] = []
  for (const s of states) {
    const down = !!s.error
    if (down && !next.down[s.pos]) messages.push({ kind: 'down', teams: [s.team], text: `Mất kết nối POS ${s.team}.\nĐang giữ số cũ, tạm chưa báo hết hàng.` })
    if (!down && next.down[s.pos]) messages.push({ kind: 'up', teams: [s.team], text: `POS ${s.team} đã đọc lại được.` })
    next.down[s.pos] = down
  }
  for (const r of rows) {
    if (r.stale) continue
    if (RANK[r.status] < RANK[next.status[r.key] ?? 'ok']) {
      messages.push(r.status === 'out' ? { kind: 'out', teams: r.teams, text: out(r) } : { kind: 'low', teams: r.teams, text: low(r) })
    }
    next.status[r.key] = r.status
  }
  return { messages, memory: next }
}

/** The 8 o'clock summary: one line, because a WhatsApp template variable may not hold a line break. */
export function daily(rows: Row[], states: PosState[]): string {
  const need = rows.filter(r => r.status !== 'ok'), dead = states.filter(s => s.error)
  const items = need.slice(0, 10).map(r => `${r.product} (${r.warehouse_name}, ${r.status === 'out' ? 'đã hết' : `đủ ${r.days} ngày`}${r.stale ? ', số cũ' : ''})`)
  if (need.length > 10) items.push(`và ${need.length - 10} món khác`)
  if (!need.length && dead.length && dead.length === states.length) return `Sáng nay chưa đọc được POS ${dead.map(s => s.team).join(', ')} nên chưa biết tồn kho.` // never "đủ hàng" from no numbers
  const missing = dead.length ? ` Chưa đọc được POS ${dead.map(s => s.team).join(', ')}.` : ''
  return (need.length ? `Tồn kho sáng nay có ${need.length} món cần nhập: ${items.join('; ')}.` : 'Tồn kho sáng nay đủ hàng, không món nào cần nhập.') + missing
}

/** The rows a Team's Leader should hear about. */
export const of_team = (rows: Row[], team: string): Row[] => rows.filter(r => r.teams.includes(team))

const words = (s: string) => new Set(s.normalize('NFD').replace(/[\u0300-\u036f]/g, '').replace(/đ/gi, 'd').toLowerCase().match(/[a-z0-9]+/g) ?? [])

/** The shared product a POS name probably means; a person still confirms it. */
export function suggest(name: string, products: string[]): string | null {
  const mine = words(name)
  const best = products.map(p => { const w = words(p); return { p, score: [...mine].filter(x => w.has(x)).length / Math.max(1, Math.min(mine.size, w.size)) } }).sort((a, b) => b.score - a.score)[0]
  return best && best.score >= 0.5 ? best.p : null
}

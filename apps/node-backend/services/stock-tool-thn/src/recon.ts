// The goods check: what the orders say against the warehouse slips POS wrote, and the shelf against POS, by fixed
// rules. Nothing is guessed and nothing is changed; a row is a place where two records of the same goods disagree.
// Nothing of a customer is carried: an order is its number, its goods and its Team.

/** An order as the check needs it: `quantity` is every item of it together, `goods` the same as words. */
export interface CheckOrder { pos: string; id: string; at: number; updated: number; status: number; quantity: number; goods: string; team: string }
/** The slips kept of one POS: `since` is the oldest one, so nothing before it can be judged. */
export interface Slips { since: number; sold: Map<string, number>; back: Set<string> }
export interface CheckLine { product: string; warehouse: string; teams: string[]; left: number; real: number | null; count: { at: number; counted: number; pos_had: number } | null }

export type Kind = 'nosold' | 'amount' | 'noback' | 'count' | 'below'
/** One disagreement. `want` is what the book says, `have` what is really there; the gap is have − want. */
export interface Gap { kind: Kind; at: number | null; id: string; name: string; warehouse: string; team: string; status: number | null; want: number | null; have: number }
export type Sums = Record<'sold' | 'back' | 'below' | 'count', { ok: number; bad: number }>

export const KINDS: Kind[] = ['nosold', 'amount', 'noback', 'count', 'below']
// POS order statuses: 2 shipped, 3 received, 16 money collected, 5 came back, 6/7 canceled or deleted
const SENT = [2, 3, 16], DEAD = [6, 7], CAME_BACK = 5

export function check(o: { orders: CheckOrder[]; slips: Map<string, Slips>; lines: CheckLine[] }): { sums: Sums; list: Gap[] } {
  const sums: Sums = { sold: { ok: 0, bad: 0 }, back: { ok: 0, bad: 0 }, below: { ok: 0, bad: 0 }, count: { ok: 0, bad: 0 } }, list: Gap[] = []
  const of = (x: CheckOrder, kind: Kind, at: number, have: number): Gap => ({ kind, at, id: x.id, name: x.goods, warehouse: '', team: x.team, status: x.status, want: x.quantity, have })

  for (const x of o.orders) {
    const s = o.slips.get(x.pos); if (!s) continue // no slip was ever read of this POS: nothing to hold the order against
    const sold = s.sold.get(x.id), dead = DEAD.includes(x.status)
    // what left the warehouse against what the order holds
    if (sold === undefined) { if (SENT.includes(x.status) && x.at >= s.since) { sums.sold.bad++; list.push(of(x, 'nosold', x.at, 0)) } }
    else if (!dead) { if (Math.abs(sold - x.quantity) < 1e-6) sums.sold.ok++; else { sums.sold.bad++; list.push(of(x, 'amount', x.at, sold)) } }
    // what should be on the shelf again: an order that came back, or one canceled after its goods had left
    if ((x.status === CAME_BACK && x.updated >= s.since) || (dead && sold !== undefined)) {
      if (s.back.has(x.id)) sums.back.ok++; else { sums.back.bad++; list.push(of(x, 'noback', x.updated, 0)) }
    }
  }
  for (const l of o.lines) {
    const team = l.teams.join(', '), lowest = Math.min(l.left, l.real ?? l.left)
    if (lowest < 0) { sums.below.bad++; list.push({ kind: 'below', at: null, id: '', name: l.product, warehouse: l.warehouse, team, status: null, want: null, have: lowest }) } else sums.below.ok++
    if (l.count) {
      if (l.count.counted === l.count.pos_had) sums.count.ok++
      else { sums.count.bad++; list.push({ kind: 'count', at: l.count.at, id: '', name: l.product, warehouse: l.warehouse, team, status: null, want: l.count.pos_had, have: l.count.counted }) }
    }
  }
  // by kind, the newest first; below zero: the deepest first
  list.sort((a, b) => KINDS.indexOf(a.kind) - KINDS.indexOf(b.kind) || (a.kind === 'below' ? a.have - b.have : (b.at ?? 0) - (a.at ?? 0)) || a.id.localeCompare(b.id) || a.name.localeCompare(b.name))
  return { sums, list }
}

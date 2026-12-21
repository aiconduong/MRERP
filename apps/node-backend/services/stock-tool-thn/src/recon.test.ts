import { expect, it } from 'vitest'
import { type CheckLine, type CheckOrder, type Slips, check } from './recon.js'

const order = (id: string, over: Partial<CheckOrder> = {}): CheckOrder => ({ pos: 'p', id, at: 100, updated: 100, status: 2, quantity: 2, goods: 'Collagen × 2', team: 'EDU', ...over })
const slips = (over: Partial<Slips> = {}): Map<string, Slips> => new Map([['p', { since: 50, sold: new Map(), back: new Set<string>(), ...over }]])
const line = (over: Partial<CheckLine> = {}): CheckLine => ({ product: 'Collagen', warehouse: 'Kho VN', teams: ['EDU'], left: 10, real: 12, count: null, ...over })
const kinds = (r: ReturnType<typeof check>) => r.list.map(g => `${g.kind} ${g.id || g.name}`)

it('a sent order must have left the warehouse, in the amount it holds', () => {
  const r = check({ orders: [order('1'), order('2'), order('3'), order('4', { status: 0 })], slips: slips({ sold: new Map([['1', 2], ['2', 3]]) }), lines: [] })
  expect(kinds(r)).toEqual(['nosold 3', 'amount 2']); expect(r.sums.sold).toEqual({ ok: 1, bad: 2 })
  expect(r.list[0]).toMatchObject({ want: 2, have: 0 }); expect(r.list[1]).toMatchObject({ want: 2, have: 3 })
})

it('an order older than the oldest slip kept is not judged, nor one of a POS without slips', () => {
  const r = check({ orders: [order('1', { at: 49 }), order('2', { pos: 'other' }), order('3', { status: 5, updated: 49 })], slips: slips(), lines: [] })
  expect(r.list).toEqual([]); expect(r.sums).toMatchObject({ sold: { ok: 0, bad: 0 }, back: { ok: 0, bad: 0 } })
})

it('what came back, or was canceled after leaving, must be on the shelf again', () => {
  const orders = [order('1', { status: 5 }), order('2', { status: 5 }), order('3', { status: 6 }), order('4', { status: 6 }), order('5', { status: 6 })]
  const r = check({ orders, slips: slips({ sold: new Map([['3', 2], ['4', 2]]), back: new Set(['1', '3']) }), lines: [] })
  expect(kinds(r)).toEqual(['noback 2', 'noback 4']); expect(r.sums.back).toEqual({ ok: 2, bad: 2 }); expect(r.sums.sold).toEqual({ ok: 0, bad: 0 }) // a canceled order is not held to its amount
})

it('the shelf: never below zero, and a count that differs from POS', () => {
  const lines = [line(), line({ product: 'A', left: -3 }), line({ product: 'B', real: -7 }), line({ product: 'C', count: { at: 9, counted: 60, pos_had: 90 } }), line({ product: 'D', count: { at: 9, counted: 5, pos_had: 5 } })]
  const r = check({ orders: [], slips: new Map(), lines })
  expect(kinds(r)).toEqual(['count C', 'below B', 'below A']); expect(r.sums).toMatchObject({ below: { ok: 3, bad: 2 }, count: { ok: 1, bad: 1 } })
  expect(r.list[0]).toMatchObject({ want: 90, have: 60, team: 'EDU', warehouse: 'Kho VN' })
})

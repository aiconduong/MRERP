import { describe, expect, it } from 'vitest'
import { type PosState, type Rules, alerts, daily, merge, of_team, parse_stock, read_failed, read_ok, suggest } from './stock.js'

const houses = [{ id: 'HN', name: 'Hà Nội' }, { id: 'BKK', name: 'Bangkok' }]
const item = (id: string, name: string, ...stock: [string, number, number][]) => ({
  id, product: { name }, variations_warehouses: stock.map(([warehouse_id, n, avg]) => ({
    warehouse_id, actual_remain_quantity: n, remain_quantity: n, returning_quantity: 0, selling_avg: avg })),
})
const pos = (id: string, team: string, ...items: any[]): PosState => read_ok({ pos: id, team, ok_at: null, error: '', lines: [] }, parse_stock(houses, items), 1000)
const rules = (products: Record<string, string> = {}): Rules => ({ warehouses: {}, products, low_days: 7 })

describe('parse_stock', () => {
  it('reads one line per warehouse', () => {
    expect(parse_stock(houses, [item('c1', 'Collagen', ['HN', 100, 5], ['BKK', 30, 2])])).toMatchObject([
      { warehouse: 'HN', warehouse_name: 'Hà Nội', sku: 'c1', name: 'Collagen', sellable: 100, per_day: 5 },
      { warehouse: 'BKK', sellable: 30, per_day: 2 },
    ])
  })
  it('refuses a missing quantity instead of calling it zero', () => {
    const broken = item('c1', 'Collagen', ['HN', 100, 5])
    delete (broken.variations_warehouses[0] as any).remain_quantity
    expect(() => parse_stock(houses, [broken])).toThrow('invalid_response')
  })
})

describe('merge', () => {
  it('joins different POS names of one product, warehouses apart', () => {
    const { rows } = merge([pos('1', 'EDU', item('a', 'Collagen C+', ['HN', 100, 5])), pos('2', 'Thái', item('b', 'Viên Collagen', ['BKK', 40, 4]))],
      rules({ '1/a': 'Collagen C+', '2/b': 'Collagen C+' }))
    expect(rows.map(r => [r.product, r.warehouse_name, r.sellable, r.days])).toEqual([['Collagen C+', 'Bangkok', 40, 10], ['Collagen C+', 'Hà Nội', 100, 20]])
  })
  it('counts a warehouse shared by two POS once, and adds their selling speeds', () => {
    const { rows } = merge([pos('1', 'EDU', item('a', 'Collagen C+', ['BKK', 498, 5])), pos('2', 'Thái', item('b', 'Viên Collagen', ['BKK', 498, 4]))],
      rules({ '1/a': 'Collagen C+', '2/b': 'Collagen C+' }))
    expect(rows).toHaveLength(1)
    expect(rows[0]).toMatchObject({ sellable: 498, per_day: 9, teams: ['EDU', 'Thái'], conflict: false })
  })
  it('takes the smaller number and says so when two POS disagree on a shared warehouse', () => {
    const { rows } = merge([pos('1', 'EDU', item('a', 'C', ['BKK', 498, 5])), pos('2', 'Thái', item('b', 'C', ['BKK', 490, 4]))], rules({ '1/a': 'C', '2/b': 'C' }))
    expect(rows[0]).toMatchObject({ sellable: 490, conflict: true })
  })
  it('joins two warehouse ids a person confirmed to be one place', () => {
    const { rows } = merge([pos('1', 'EDU', item('a', 'C', ['HN', 10, 1])), pos('2', 'Thái', item('b', 'C', ['BKK', 10, 1]))],
      { ...rules({ '1/a': 'C', '2/b': 'C' }), warehouses: { BKK: 'HN' } })
    expect(rows).toHaveLength(1)
  })
  it('keeps a product nobody mapped yet under its POS name', () => {
    const { rows } = merge([pos('2', 'Thái', item('b', 'Viên Collagen', ['BKK', 5, 4]))], rules())
    expect(rows[0]).toMatchObject({ product: 'Viên Collagen', unmapped: '2/b', status: 'low' })
  })
  it('keeps the last numbers of a POS that stopped answering, marked stale', () => {
    const failed = read_failed(pos('1', 'EDU', item('a', 'C', ['HN', 100, 5])), 'rate_limited')
    const { rows } = merge([failed], rules({ '1/a': 'C' }))
    expect(rows[0]).toMatchObject({ sellable: 100, stale: true, as_of: 1000 })
  })
  it('leaves the stopped POS out when another POS still sees the same warehouse', () => {
    const dead = read_failed(pos('1', 'EDU', item('a', 'C', ['BKK', 900, 5])), 'rate_limited')
    const { rows } = merge([dead, pos('2', 'Thái', item('b', 'C', ['BKK', 40, 4]))], rules({ '1/a': 'C', '2/b': 'C' }))
    expect(rows[0]).toMatchObject({ sellable: 40, stale: false, conflict: false })
  })
  it('says nothing about days when nothing sells, and out at zero or below', () => {
    const { rows } = merge([pos('1', 'EDU', item('a', 'A', ['HN', 3, 0]), item('b', 'B', ['HN', -2, 1]))], rules())
    expect(rows.map(r => [r.product, r.days, r.status])).toEqual([['B', 0, 'out'], ['A', null, 'ok']])
  })
})

describe('alerts', () => {
  const at = (n: number) => [pos('1', 'EDU', item('a', 'Collagen', ['HN', n, 10]))]
  const run = (memory: any, states: PosState[]) => alerts(memory, merge(states, rules()).rows, states)
  it('speaks once when stock runs low, again when it runs out, and stays silent between', () => {
    let r = run(undefined, at(500)); expect(r.messages).toEqual([])
    r = run(r.memory, at(60)); expect(r.messages.map(m => m.kind)).toEqual(['low'])
    expect(r.messages[0].text).toBe('Sắp hết: Collagen, kho Hà Nội.\nCòn 60 hộp, bán khoảng 10 hộp/ngày, đủ bán 6 ngày.\nTeam bán: EDU. Cần nhập thêm hàng.')
    expect(r.messages[0].teams).toEqual(['EDU'])
    r = run(r.memory, at(50)); expect(r.messages).toEqual([])
    r = run(r.memory, at(0)); expect(r.messages.map(m => m.kind)).toEqual(['out'])
    r = run(r.memory, at(500)); expect(r.messages).toEqual([])
    r = run(r.memory, at(60)); expect(r.messages.map(m => m.kind)).toEqual(['low'])
  })
  it('reports a POS that stops once, and its return, without stock alerts from old numbers', () => {
    let r = run(undefined, at(500))
    const dead = [read_failed(at(0)[0], 'rate_limited')]
    r = run(r.memory, dead); expect(r.messages.map(m => m.kind)).toEqual(['down'])
    r = run(r.memory, dead); expect(r.messages).toEqual([])
    r = run(r.memory, at(500)); expect(r.messages.map(m => m.kind)).toEqual(['up'])
  })
  it('remembers an alert through an outage instead of repeating it', () => {
    let r = run(undefined, at(60)); expect(r.messages).toHaveLength(1)
    r = run(r.memory, [read_failed(at(60)[0], 'x')])
    r = run(r.memory, at(60)); expect(r.messages.map(m => m.kind)).toEqual(['up'])
  })
})

it('daily lists only what needs buying, worst first', () => {
  const rows = merge([pos('1', 'EDU', item('a', 'Đủ', ['HN', 500, 1]), item('b', 'Ít', ['HN', 20, 10]), item('c', 'Hết', ['HN', 0, 5]))], rules()).rows
  const text = daily(rows, [])
  expect(text.indexOf('Hết')).toBeLessThan(text.indexOf('Ít'))
  expect(text).not.toContain('Đủ')
  expect(text).not.toContain('\n')
  expect(daily(merge([pos('1', 'EDU', item('a', 'Đủ', ['HN', 500, 1]))], rules()).rows, [])).toContain('không món nào')
})

it('suggest offers a close product name, never a far one', () => {
  expect(suggest('Viên Collagen', ['Trà thảo mộc T7', 'Collagen C+'])).toBe('Collagen C+')
  expect(suggest('Kem chống nắng', ['Trà thảo mộc T7', 'Collagen C+'])).toBeNull()
})

it('daily stays short on a long list', () => {
  const many = Array.from({ length: 14 }, (_, n) => item('i' + n, 'Món ' + n, ['HN', 0, 1]))
  expect(daily(merge([pos('1', 'EDU', ...many)], rules()).rows, [])).toContain('và 4 món khác')
})

it('of_team gives a Leader the warehouses the Team sells from, shared ones included', () => {
  const { rows } = merge([pos('1', 'EDU', item('a', 'C', ['BKK', 9, 5]), item('z', 'Z', ['HN', 9, 5])), pos('2', 'Thái', item('b', 'C', ['BKK', 9, 4]))], rules({ '1/a': 'C', '2/b': 'C' }))
  expect(of_team(rows, 'Thái').map(r => r.product)).toEqual(['C'])
  expect(of_team(rows, 'EDU')).toHaveLength(2)
})

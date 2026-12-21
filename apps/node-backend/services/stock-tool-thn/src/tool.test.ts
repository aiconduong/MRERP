import { mkdtempSync, readFileSync, readdirSync } from 'node:fs'
import { runInNewContext } from 'node:vm'
import type { AddressInfo } from 'node:net'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { type Erp, type Person, Refused } from './erp.js'
import { open_tool } from './tool.js'
import { paced } from './pace.js'
import { web } from './web.js'
import { shoot } from './snapshot.js'

const EDU = { uuid: 'uuid-edu', name: 'EDU' }, THAI = { uuid: 'uuid-thai', name: 'Thái' }
const line = (warehouse: string, sku: string, sellable: number, per_day = 10) => ({ warehouse, warehouse_name: 'Kho ' + warehouse, sku, name: sku, on_hand: sellable, sellable, returning: 0, per_day })
const at = (day: number, hour: number, minute = 0) => Date.UTC(2026, 11, day, hour - 7, minute) // Vietnam time

let left: Record<string, any>, orders: Record<string, any>, moved: Record<string, any[]>, asked: string[], windows: number[][], file: string
const stub = {
  stock: async (p: any) => { asked.push(p.team_name); const got = left[p.team_name]; if (got instanceof Error) throw got; return got },
  orders: async (p: any, a: number, b: number) => { windows.push([a, b]); const got = orders[p.team_name] ?? []; if (got instanceof Error) throw got; return got },
  moves: async (p: any) => moved[p.team_name] ?? [{ id: 'm' + p.team_name, at: at(1, 13), kind: 'out' as const, code: '1', sku: 'x', quantity: 3, warehouse: 'VN' }],
}
const open = () => open_tool(file, stub as any, { every_ms: 30 * 60_000, low_days: 7, retry_ms: 0 })
const start = () => { const t = open(); t.add_pos(EDU, { shop: '1', name: 'EDU Shop' }); t.add_pos(THAI, { shop: '2', name: 'Thai Shop' }); return t }
const see = (t: ReturnType<typeof open>, tab: string, scope: Set<string> | null = null, o: any = {}): any => t.view(scope, tab, { now: at(1, 20), contacts: true, ...o })
const order = (id: string, over: any = {}) => ({ id, at: at(1, 13), updated: at(1, 13), status: 0, items: [{ name: 'Collagen', quantity: 2 }], name: 'Hoa', phone: '0911', address: 'Hà Nội', carrier: 'GHTK', tracking: 'VD' + id, ship: '', cod: 100, currency: 'VND', recon: '', recon_cod: 0, ...over })
const told = (t: ReturnType<typeof open>) => t.outbox().map(m => `${m.team || 'CEO'}: ${m.text.split('\n')[0]}`)
beforeEach(() => { left = { EDU: [line('VN', 'Collagen', 500)], Thái: [line('TH', 'Viên Collagen', 500)] }; orders = {}; moved = {}; asked = []; windows = []; file = join(mkdtempSync(join(tmpdir(), 'stock-')), 's.sqlite3') })

describe('timer', () => {
  it('reads every 30 minutes, also after a restart', async () => {
    let t = start()
    await t.tick(at(1, 14)); await t.tick(at(1, 14, 29)); expect(asked).toEqual(['EDU', 'Thái'])
    t.close(); t = open()
    await t.tick(at(1, 14, 29)); expect(asked).toHaveLength(2)
    await t.tick(at(1, 14, 30)); expect(asked).toHaveLength(4)
  })
  it('queues the morning summary once a day, from 8 to 12, on fresh numbers, each Team its own', async () => {
    const t = start()
    await t.tick(at(1, 7, 59)); expect(t.outbox()).toEqual([])
    left.EDU = [line('VN', 'Collagen', 0)]
    await t.tick(at(1, 8)); await t.tick(at(1, 8, 1)); await t.tick(at(1, 9))
    const morning = () => t.outbox().filter(m => m.kind === 'daily')
    expect(morning().map(m => [m.team, m.text])).toEqual([
      ['', 'Tồn kho sáng nay có 1 món cần nhập: Collagen (Kho VN, đã hết).'],
      [EDU.uuid, 'Tồn kho sáng nay có 1 món cần nhập: Collagen (Kho VN, đã hết).'],
      [THAI.uuid, 'Tồn kho sáng nay đủ hàng, không món nào cần nhập.'],
    ])
    await t.tick(at(2, 13)); expect(morning()).toHaveLength(3) // started too late for a morning
  })
})

describe('alerts', () => {
  it('reach the CEO and that Team only, once, also after a restart', async () => {
    left.EDU = [line('VN', 'Collagen', 50)]
    let t = start(); await t.read_all(at(1, 14))
    expect(told(t)).toEqual(['CEO: Sắp hết: Collagen, kho Kho VN.', 'uuid-edu: Sắp hết: Collagen, kho Kho VN.'])
    t.close(); t = open(); await t.read_all(at(1, 15)); expect(told(t)).toHaveLength(2)
  })
  it('are not repeated within a day when the number goes up and down', async () => {
    const t = start(), go = async (n: number, when: number) => { left.EDU = [line('VN', 'Collagen', n)]; await t.read_all(when) }
    await go(50, at(1, 14)); await go(100, at(1, 15)); await go(50, at(1, 16)); expect(told(t)).toHaveLength(2)
    await go(0, at(1, 17)); expect(told(t)).toHaveLength(4) // sold out is another message
    await go(100, at(2, 18)); await go(50, at(2, 19)); expect(told(t)).toHaveLength(6)
  })
})

describe('a POS that fails', () => {
  it('keeps its old numbers, is asked twice, and never shows more than an error code', async () => {
    const t = start(); await t.read_all(at(1, 14)); asked = []
    left.Thái = new Error('GET https://pos.pages.fm/?api_key=SECRET failed')
    await t.read_all(at(1, 15))
    expect(asked).toEqual(['EDU', 'Thái', 'Thái'])
    expect(see(t, 'stock').list.find((r: any) => r.warehouse === 'Kho TH')).toMatchObject({ left: 500, stale: true })
    expect(told(t)).toEqual(['CEO: Mất kết nối POS Thái.', 'uuid-thai: Mất kết nối POS Thái.'])
    expect(JSON.stringify([t.states(), t.outbox(), see(t, 'pos'), see(t, 'home')])).not.toContain('SECRET')
    expect(see(t, 'pos').list[1].error).toBe('unexpected')
  })
  it('a refused key is not asked again at once', async () => {
    const t = start(); left.Thái = new Error('auth_required'); await t.read_all(at(1, 15)); expect(asked).toEqual(['EDU', 'Thái'])
  })
  it('an empty answer after a full one is a failure, not "nothing left"', async () => {
    const t = start(); await t.read_all(at(1, 14)); left.Thái = []; await t.read_all(at(1, 15))
    expect(t.states()[1]).toMatchObject({ error: 'empty_answer', ok_at: at(1, 14) }); expect(see(t, 'stock').list).toHaveLength(2)
  })
  it('never reads as "enough stock" in the morning when no POS answered', async () => {
    const t = start(); left = { EDU: new Error('auth_required'), Thái: new Error('auth_required') }; await t.tick(at(1, 8))
    expect(t.outbox().filter(m => m.kind === 'daily').map(m => m.text)).toEqual(['EDU, Thái', 'EDU', 'Thái'].map(x => `Sáng nay chưa đọc được POS ${x} nên chưa biết tồn kho.`))
  })
  it('orders that fail leave the stock alone, and are asked again from the last good time', async () => {
    const t = start(); await t.read_all(at(1, 14))
    orders.EDU = new Error('upstream_unavailable'); await t.read_all(at(1, 15))
    expect(see(t, 'stock').list.every((r: any) => !r.stale)).toBe(true); expect(see(t, 'pos').list[0].error).toBe('upstream_unavailable')
    orders = {}; windows = []; await t.read_all(at(1, 16))
    expect(windows).toEqual([[at(1, 13), at(1, 16)], [at(1, 14), at(1, 16)]]) // an hour again before the last good one
  })
})

it('an order seen again is the same order with its new status', async () => {
  const t = start()
  orders.EDU = [order('9')]; await t.read_all(at(1, 14)); orders.EDU = [order('9', { status: 2 })]; await t.read_all(at(1, 15))
  expect(see(t, 'orders').list).toMatchObject([{ id: '9', status: 2, team: 'EDU', items: [{ name: 'Collagen', quantity: 2 }] }]); expect(see(t, 'moves').list).toHaveLength(2)
})

it('a shop with a long past does not hold up the others, and goes on where it stopped', async () => {
  const t = open_tool(file, stub as any, { every_ms: 30 * 60_000, low_days: 7, retry_ms: 0, budget_ms: -1 }); t.add_pos(EDU, { shop: '1', name: 'EDU Shop' })
  await t.tick(at(1, 14)); expect(windows).toHaveLength(1); expect(see(t, 'pos').list[0]).toMatchObject({ behind: true, ok_at: at(1, 14) }); expect(see(t, 'stock').list).toHaveLength(1)
  for (let i = 1; i < 60 && see(t, 'pos').list[0].behind; i++) await t.tick(at(1, 14, 1)) // not waiting for the half hour
  expect(see(t, 'pos').list[0].behind).toBe(false); expect(windows.length).toBeLessThan(34); expect(windows.at(-1)![1]).toBe(at(1, 14, 1))
})

it('gets through an hour with more orders than one reading may take, in turns, without going back', async () => {
  const busy = at(1, 14) - 20 * 86_400_000, seen: number[] = [] // all the changes sit in this half hour, 5 minutes at most per reading
  const orders = async (_: any, a: number, b: number) => { if (a < busy + 1_800_000 && b > busy && Math.min(b, busy + 1_800_000) - Math.max(a, busy) > 300_000) throw new Error('page_limit'); seen.push(a); return [] }
  const t = open_tool(file, { ...stub, orders } as any, { every_ms: 30 * 60_000, low_days: 7, retry_ms: 0, budget_ms: -1 }); t.add_pos(EDU, { shop: '1', name: 'EDU Shop' })
  await t.tick(at(1, 14)); for (let i = 1; i < 120 && see(t, 'pos').list[0].behind; i++) await t.tick(at(1, 14, 1))
  expect(see(t, 'pos').list[0]).toMatchObject({ behind: false, error: '' }); expect(seen).toEqual([...seen].sort((a, b) => a - b))
})

it('shows only the days asked for', async () => {
  const t = open(); t.add_pos(EDU, { shop: '1', name: 'EDU Shop' }); orders.EDU = [order('9')]; await t.tick(at(1, 14))
  const o = see(t, 'orders').list[0].at, n = (tab: string, from: number, to: number) => { const v = see(t, tab, null, { from, to }); return [v.list.length, v.counts?.all] }
  expect([n('orders', o, o + 1), n('orders', o + 1, 0), n('orders', 0, o), n('customers', o + 1, 0), n('moves', at(1, 13), 0), n('moves', at(1, 13) + 1, 0)]).toEqual([[1, 1], [0, 0], [0, 0], [0, undefined], [1, 1], [0, 0]])
})

it('waits when POS says it was asked too often, and asks the same thing again', async () => {
  const waited: number[] = [], asked: string[] = []
  const get = paced((async (path: string) => { asked.push(path); if (asked.length === 2) throw new Error('rate_limited'); if (path === 'bad') throw new Error('auth_required'); return { path } }) as any, 1, [20, 30], async ms => { waited.push(ms) })
  expect(await Promise.all([get('a', 'k'), get('b', 'k')])).toEqual([{ path: 'a' }, { path: 'b' }]); expect(asked).toEqual(['a', 'b', 'b']); expect(waited).toContain(20)
  await expect(get('bad', 'k')).rejects.toThrow('auth_required'); expect(await get('c', 'k')).toEqual({ path: 'c' })
})

it('keeps the history of changes only', async () => {
  const t = start(); await t.read_all(at(1, 14)); await t.read_all(at(1, 15)); expect(t.history(99)).toHaveLength(2)
  left.EDU = [line('VN', 'new', 5, 0)]; await t.read_all(at(1, 17))
  expect(t.history(2).map(h => [h.sku, h.sellable])).toEqual([['Collagen', null], ['new', 5]])
})

it('a reading that cannot be saved whole is not saved at all', async () => {
  const t = start(); await t.read_all(at(1, 14))
  left.EDU = [line('VN', 'Collagen', 0)]; left.Thái = [{ ...line('TH', 'x', 5), sku: { no: 1 } }] // SQLite refuses an object
  await expect(t.read_all(at(1, 15))).rejects.toThrow()
  expect(t.read_at()).toBe(at(1, 14)); expect(t.outbox()).toEqual([]); expect(t.history(9)).toHaveLength(2)
  left.Thái = [line('TH', 'Viên Collagen', 500)]; await t.read_all(at(1, 16)); expect(told(t)).toContain('uuid-edu: Hết hàng: Collagen, kho Kho VN.')
})

it('a shared warehouse: the true count and speed, without naming the other Team', async () => {
  left = { EDU: [line('TH', 'Collagen', 100, 10)], Thái: [line('TH', 'Viên Collagen', 100, 10)] }
  const t = start(); await t.read_all(at(1, 14)); const [a, b] = see(t, 'stock').list
  expect(a.like?.key).toBe(b.key); expect(t.same_product(a.key, b.key)).toBe(true)
  expect(see(t, 'stock').list).toMatchObject([{ left: 100, days: 5, teams: ['EDU', 'Thái'] }])
  expect(see(t, 'stock', new Set([EDU.uuid])).list).toMatchObject([{ left: 100, days: 5, teams: ['EDU', 'Team khác'] }])
  await t.read_all(at(1, 15)); expect(t.outbox().find(m => m.team === EDU.uuid)!.text).not.toContain('Thái')
})

it('a removed POS takes its numbers with it, and one shop is connected once', async () => {
  const t = start(); await t.read_all(at(1, 14))
  expect(t.add_pos(THAI, { shop: '1', name: 'again' })).toBeNull()
  t.remove_pos(t.all_pos()[0].id); expect([see(t, 'stock').list, see(t, 'moves').list, see(t, 'pos').list]).toMatchObject([[{ teams: ['Thái'] }], [{ team: 'Thái' }], [{ team: 'Thái' }]])
})

it('a new POS is read thirty days back, and a day with too many orders is cut until it fits', async () => {
  const t = open(); t.add_pos(EDU, { shop: '1', name: 'EDU Shop' })
  const busy = at(1, 10), was = stub.orders, took: number[][] = []; let refused = 0
  stub.orders = async (_p: any, a: number, b: number) => { if (a <= busy && busy < b && b - a > 6 * 3_600_000) { refused++; throw new Error('page_limit') } took.push([a, b]); return [order(`${a}`)] }
  try { await t.read_all(at(1, 14)) } finally { stub.orders = was }
  expect(refused).toBe(2) // 24 h, then 12 h; 6 h fits
  expect(Math.min(...took.map(w => w[0]))).toBe(at(1, 14) - 30 * 86_400_000); expect(took.reduce((n, [a, b]) => n + b - a, 0)).toBe(30 * 86_400_000) // every moment once
})

describe('orders', () => {
  it('parcels: what is on the way, the stuck ones first', async () => {
    orders.EDU = [order('1', { status: 2, ship: 'on_the_way' }), order('2', { status: 2, ship: 'undeliverable' }), order('3', { status: 3, ship: 'delivered' }), order('4', { status: 6, ship: 'undeliverable' }), order('5')]
    const t = start(); await t.read_all(at(1, 14))
    expect(see(t, 'ship').list.map((x: any) => [x.id, x.stuck])).toEqual([['2', true], ['1', false]])
  })
  it('money: owed, paid, and different, never adding two currencies', async () => {
    orders.EDU = [order('1', { status: 3 }), order('2', { status: 3, recon: 'shipping_fee_paid' }), order('3', { status: 3, recon: 'mismatch', recon_cod: 90 }), order('4', { status: 16 }), order('5', { status: 3, recon: 'paid' }), order('6', { status: 2 }), order('7', { status: 16, recon: 'mismatch', recon_cod: 10 })]
    orders.Thái = [order('8', { status: 3, cod: 7, currency: 'THB' })]
    const t = start(); await t.read_all(at(1, 14)); const m = see(t, 'money')
    expect(m.owed).toMatchObject([{ currency: 'THB', sum: 7, n: 1 }, { currency: 'VND', sum: 200, n: 2 }]); expect(m.wrong).toMatchObject([{ sum: 200 }]); expect(m.paid).toMatchObject([{ sum: 200 }])
    expect(m.list.map((x: any) => x.id).slice(0, 2).sort()).toEqual(['3', '7']); expect(m.list).toHaveLength(5)
  })
  it('customers: one line per phone, found without accents, of the own Teams only', async () => {
    orders.EDU = [order('1', { status: 3 }), order('2', { status: 5, at: at(1, 14), name: 'Hoa Mới' }), order('3', { phone: '' })]; orders.Thái = [order('4', { name: 'Lan', phone: '0922' }), order('5', { status: 3 })]
    const t = start(); await t.read_all(at(1, 15)); const only = new Set([EDU.uuid])
    expect(see(t, 'customers').list).toHaveLength(2)
    expect(see(t, 'customers', only, { find: 'hoa moi' }).list).toMatchObject([{ phone: '0911', name: 'Hoa Mới', orders: 2, got: 1, back: 1 }])
    expect(see(t, 'customers', only, { find: '0922' }).list).toEqual([]); expect(see(t, 'customer', only, { find: '0911' }).list).toHaveLength(2); expect(see(t, 'customer', null, { find: '0911' }).list).toHaveLength(3)
    expect(see(t, 'orders', null, { find: '%' }).list).toEqual([])
  })
  it('without the right to contacts nothing of a customer is shown, nor can be found out by looking', async () => {
    orders.EDU = [order('1', { status: 2 })]; const t = start(); await t.read_all(at(1, 14))
    for (const tab of ['home', 'orders', 'ship', 'money', 'customers', 'customer']) expect(JSON.stringify(see(t, tab, null, { contacts: false, find: tab === 'customer' ? '0911' : '' }))).not.toMatch(/Hoa|0911|Hà Nội/)
    expect(see(t, 'orders', null, { contacts: false, find: '0911' }).list).toEqual([]); expect(see(t, 'orders', null, { find: '0911' }).list).toHaveLength(1); expect(see(t, 'orders', null, { contacts: false, find: 'vd1' }).list).toHaveLength(1)
  })
})

it('the overview counts the day in Việt Nam, without canceled orders, and lists what needs doing', async () => {
  orders.EDU = [order('1', { at: at(1, 0) }), order('2', { at: at(1, 0) - 1 }), order('3', { status: 6 }), order('4', { status: 2, ship: 'undeliverable' }), order('5', { status: 3, recon: 'mismatch' })]; left.EDU = [line('VN', 'Collagen', 0)]; left.Thái = new Error('auth_required')
  const t = start(); await t.read_all(at(1, 14)); const h = see(t, 'home')
  expect(h).toMatchObject({ today: 3, shipping: 1, short: 1 }); expect(h.days.map((d: any) => d.n)).toEqual([0, 0, 0, 0, 0, 1, 3])
  expect(h.todo.map((x: any) => x.tab)).toEqual(['pos', 'stock', 'ship', 'money', 'recon']) // 4 and 5 were sent without a slip
  expect(see(t, 'home', new Set([THAI.uuid]))).toMatchObject({ today: 0, short: 0 })
})

it('a count of the shelf is against what POS said is there, and stays after the stock moves', async () => {
  left.EDU = [{ ...line('VN', 'Collagen', 80), on_hand: 100 }]; const t = start(); await t.read_all(at(1, 14)); const key = see(t, 'goods').list.find((r: any) => r.product === 'Collagen').key
  expect(t.count(new Set([THAI.uuid]), key, 1, 'x', at(1, 15))).toBe(false)
  expect(t.count(new Set([EDU.uuid]), key, 97, 'x', at(1, 15))).toBe(true); left.EDU = [{ ...line('VN', 'Collagen', 50), on_hand: 60 }]; await t.read_all(at(1, 16))
  expect(see(t, 'goods').list.find((r: any) => r.key === key)).toMatchObject({ real: 60, count: { counted: 97, off: -3 } })
})

it('the goods check: orders against the slips, the shelf against POS, each Team its own, nothing of a customer', async () => {
  const slip = (id: string, kind: string, code: string, quantity: number) => ({ id, at: at(1, 12), kind, code, sku: 'x', quantity, warehouse: 'VN' })
  orders.EDU = [order('1', { status: 2 }), order('2', { status: 3 }), order('3', { status: 2 }), order('4', { status: 5 }), order('5', { status: 5 }), order('6', { status: 6 }), order('7')]
  moved.EDU = [slip('a', 'sold', '1', 2), slip('b', 'sold', '2', 5), slip('c', 'back', '4', 2), slip('d', 'sold', '6', 2), slip('e', 'in', '9', 40)]
  orders.Thái = [order('8', { status: 3, items: [{ name: 'Viên Collagen', quantity: 1 }] })]; left.Thái = [line('TH', 'Viên Collagen', -4)]
  const t = start(); await t.read_all(at(1, 14)); const r = see(t, 'recon', null, { contacts: false })
  expect(r.list.map((g: any) => `${g.kind} ${g.id || g.name}`)).toEqual(['nosold 3', 'nosold 8', 'amount 2', 'noback 5', 'noback 6', 'below Viên Collagen'])
  expect(r.sums).toEqual({ sold: { ok: 1, bad: 3 }, back: { ok: 1, bad: 2 }, below: { ok: 1, bad: 1 }, count: { ok: 0, bad: 0 } }); expect(r.counts).toMatchObject({ all: 6, nosold: 2, below: 1 })
  expect(r.list[2]).toMatchObject({ name: 'Collagen × 2', team: 'EDU', want: 2, have: 5 }); expect(JSON.stringify(r)).not.toMatch(/Hoa|0911|Hà Nội/)
  expect(see(t, 'recon', new Set([THAI.uuid])).list.map((g: any) => g.kind)).toEqual(['nosold', 'below']); expect(see(t, 'recon', null, { state: 'noback' }).list).toHaveLength(2); expect(see(t, 'recon', null, { find: 'vien' }).counts.all).toBe(2)
  expect(see(t, 'home').todo.at(-1)).toMatchObject({ tab: 'recon', text: '6 chỗ lệch hàng' })
})

describe('adding, renaming and deleting', () => {
  const ceo = { name: 'Hà', teams: [EDU, THAI], manages: new Set([EDU.uuid, THAI.uuid]), all: true, contacts: true }
  const lan = { name: 'Lan', teams: [EDU], manages: new Set([EDU.uuid]), all: false, contacts: true }, mai = { ...lan, manages: new Set<string>() }
  const ready = async () => { const t = start(); await t.read_all(at(1, 14)); return t }
  const names_in = (t: any, tab = 'stock', scope: any = null) => see(t, tab, scope).list.map((r: any) => r.product ?? r.name).sort()
  const go = (t: any, by: any, b: any) => t.edit(by, b, at(1, 15))
  const key = (t: any, name: string) => see(t, 'stock').list.find((r: any) => r.product === name).key

  it('renames a product everywhere, alerts too, and an empty name brings the POS name back', async () => {
    const t = await ready(), k = key(t, 'Collagen'); go(t, lan, { what: 'good', key: k, name: 'Bột đẹp da' })
    expect(names_in(t)).toEqual(['Bột đẹp da', 'Viên Collagen']); left.EDU = [line('VN', 'Collagen', 0)]; await t.read_all(at(1, 16)); expect(told(t)).toContain('uuid-edu: Hết hàng: Bột đẹp da, kho Kho VN.')
    go(t, lan, { what: 'good', key: k, name: '' }); expect(names_in(t)).toContain('Collagen')
  })
  it('a product has its own "low" line', async () => {
    const t = await ready(), k = key(t, 'Collagen'); go(t, lan, { what: 'good', key: k, name: '', days: 60 }); expect(see(t, 'stock').list[0]).toMatchObject({ product: 'Collagen', status: 'low', days: 50 })
  })
  it('a deleted product is gone, silent, stays gone after POS is read again, and comes back', async () => {
    const t = await ready(), k = key(t, 'Collagen'); go(t, lan, { what: 'good_hide', key: k, hidden: true }); left.EDU = [line('VN', 'Collagen', 0)]; await t.read_all(at(1, 16))
    expect(names_in(t)).toEqual(['Viên Collagen']); expect(told(t)).toEqual([]); expect(see(t, 'home').short).toBe(0); expect(see(t, 'gone').list).toMatchObject([{ key: k, kind: 'Hàng', own: false }])
    expect(() => go(t, lan, { what: 'good_drop', key: k })).toThrow('Chỉ xóa hẳn được hàng tự thêm')
    go(t, lan, { what: 'good_hide', key: k, hidden: false }); expect(names_in(t)).toHaveLength(2)
  })
  it('own products: slips make the count, never below zero, and are deleted for good only after being deleted', async () => {
    const t = await ready(); go(t, lan, { what: 'good_add', team: EDU.uuid, name: 'Hộp quà', new_warehouse: 'Văn phòng', quantity: 10, per_day: 2 })
    const row = () => see(t, 'stock').list.find((r: any) => r.product === 'Hộp quà'); expect(row()).toMatchObject({ left: 10, days: 5, status: 'low', warehouse: 'Văn phòng', teams: ['EDU'] })
    const good = see(t, 'moves', null, { by: lan }).goods[0].id
    go(t, lan, { what: 'slip', good, kind: 'out', quantity: 4, note: 'tặng' }); expect(row().left).toBe(6)
    expect(() => go(t, lan, { what: 'slip', good, kind: 'out', quantity: 7 })).toThrow('âm'); expect(row().left).toBe(6)
    const slip = see(t, 'moves').list.find((m: any) => m.kind === 'out' && m.slip).slip; go(t, lan, { what: 'slip', id: slip, kind: 'out', quantity: 1 }); expect(row().left).toBe(9); go(t, lan, { what: 'slip_drop', id: slip }); expect(row().left).toBe(10)
    const first = see(t, 'moves').list.find((m: any) => m.slip).slip; go(t, lan, { what: 'slip', good, kind: 'out', quantity: 9 }); expect(() => go(t, lan, { what: 'slip_drop', id: first })).toThrow('âm')
    await t.read_all(at(1, 16)); expect(row().left).toBe(1); const k = row().key // POS does not touch it
    expect(() => go(t, lan, { what: 'good_drop', key: k })).toThrow(); go(t, lan, { what: 'good_hide', key: k, hidden: true }); go(t, lan, { what: 'good_drop', key: k }); expect(see(t, 'gone').list).toEqual([]); expect(see(t, 'moves').list.filter((m: any) => m.slip)).toEqual([])
    expect(see(t, 'stock', new Set([THAI.uuid])).list).toHaveLength(1)
  })
  it('warehouses: add, rename, delete with what is inside, bring back', async () => {
    const t = await ready(); go(t, lan, { what: 'place_add', team: EDU.uuid, name: 'Kho Hà Nội' }); expect(names_in(t, 'places')).toEqual(['Kho Hà Nội', 'Kho TH', 'Kho VN']); expect(names_in(t, 'places', new Set([THAI.uuid]))).toEqual(['Kho TH'])
    go(t, lan, { what: 'place', id: 'VN', name: 'Kho chính' }); expect(see(t, 'stock').list.map((r: any) => r.warehouse)).toContain('Kho chính')
    go(t, lan, { what: 'place_hide', id: 'VN', hidden: true }); expect(names_in(t)).toEqual(['Viên Collagen']); expect(see(t, 'gone').list).toMatchObject([{ place: 'VN', name: 'Kho chính' }]); go(t, lan, { what: 'place_hide', id: 'VN', hidden: false }); expect(names_in(t)).toHaveLength(2)
  })
  it('a merge can be undone', async () => {
    left = { EDU: [line('TH', 'Collagen', 100)], Thái: [line('TH', 'Viên Collagen', 100)] }; const t = await ready()
    t.same_product(key(t, 'Viên Collagen'), key(t, 'Collagen')); const [r] = see(t, 'stock').list; expect(r.merged).toBe(true)
    go(t, ceo, { what: 'split', key: r.key }); expect(names_in(t)).toEqual(['Collagen', 'Viên Collagen'])
  })
  it('nobody edits another Team, staff nothing, and a shared product only the CEO', async () => {
    left = { EDU: [line('TH', 'Collagen', 100), line('VN', 'A', 5)], Thái: [line('TH', 'Viên Collagen', 100)] }; orders.Thái = [order('4')]; const t = await ready(), thai = key(t, 'Viên Collagen'), pos = t.all_pos().find(p => p.team === THAI.uuid)!.id
    for (const b of [{ what: 'good', key: thai, name: 'x' }, { what: 'good_hide', key: thai, hidden: true }, { what: 'good_add', team: THAI.uuid, name: 'x', new_warehouse: 'y' }, { what: 'place_add', team: THAI.uuid, name: 'x' }, { what: 'place', id: 'TH', name: 'x' }, { what: 'pos', id: pos, name: 'x', team: EDU.uuid }, { what: 'order', pos, id: '4', note: 'x' }, { what: 'customer', team: THAI.uuid, phone: '0911', name: 'x' }]) expect(() => go(t, lan, b), b.what).toThrow(/Bạn không|chỉ CEO/)
    expect(() => go(t, mai, { what: 'good', key: key(t, 'A'), name: 'x' })).toThrow('Chỉ Leader')
    t.same_product(thai, key(t, 'Collagen')); const k = see(t, 'stock').list.find((r: any) => r.warehouse === 'Kho TH').key
    expect(() => go(t, lan, { what: 'good', key: k, name: 'x' })).toThrow('chỉ CEO'); go(t, ceo, { what: 'good', key: k, name: 'x' }); expect(names_in(t)).toContain('x')
    expect(see(t, 'log', new Set([EDU.uuid])).list).toEqual([]); expect(see(t, 'log').list).toMatchObject([{ who: 'Hà' }])
  })
  it('notes on an order and a customer, kept when POS is read again', async () => {
    orders.EDU = [order('1')]; const t = await ready(), pos = t.all_pos()[0].id
    go(t, lan, { what: 'order', pos, id: '1', note: 'Giao chiều' }); go(t, lan, { what: 'customer', team: EDU.uuid, phone: '0911', name: 'Chị Hoa', note: 'Khách quen' }); await t.read_all(at(1, 16))
    expect(see(t, 'orders').list[0].note).toBe('Giao chiều'); expect(see(t, 'customers').list[0]).toMatchObject({ name: 'Chị Hoa', note: 'Khách quen' }); expect(JSON.stringify(see(t, 'log'))).not.toMatch(/Hoa|0911/)
  })
  it('a POS takes a new name and Team', async () => {
    const t = await ready(); go(t, ceo, { what: 'pos', id: t.all_pos()[0].id, name: 'Shop A', team: THAI.uuid }); expect(see(t, 'pos', new Set([THAI.uuid])).list).toHaveLength(2); expect(see(t, 'stock', new Set([EDU.uuid])).list).toEqual([])
  })
  it('refuses what makes no sense, and leaves nothing behind', async () => {
    const t = await ready(); for (const b of [{ name: '' }, { name: 'x', quantity: -1 }, { name: 'x', quantity: 'abc' }, { name: 'x'.repeat(200) }, { name: 'x', new_warehouse: '' }, { name: 'x', warehouse: 'no' }]) expect(() => go(t, lan, { what: 'good_add', team: EDU.uuid, new_warehouse: 'K', ...b })).toThrow()
    expect(see(t, 'places').list).toHaveLength(2); expect(see(t, 'log').list).toEqual([]); expect(() => go(t, lan, { what: 'x' })).toThrow('Không có')
  })
})

describe('the page', () => {
  const people: Record<string, Person> = {
    ceo: { uuid: '1', name: 'Hà', teams: [EDU, THAI], scope: null, manages: new Set([EDU.uuid, THAI.uuid]), contacts: true },
    lan: { uuid: '2', name: 'Lan', teams: [EDU], scope: new Set([EDU.uuid]), manages: new Set([EDU.uuid]), contacts: true },
    mai: { uuid: '3', name: 'Mai', teams: [EDU], scope: new Set([EDU.uuid]), manages: new Set(), contacts: false },
  }
  const KEY = 'khoa_khong_co_that_00001'
  let base: string, server: ReturnType<typeof web>, tool: ReturnType<typeof open>, gone: Set<string>, saved: Record<string, string>, clock: number, erp_down: boolean
  const erp: Erp = {
    login: async u => 'sessionid=' + u,
    person: async c => { const u = c.replace('sessionid=', ''); if (erp_down) throw new Refused(503, 'down'); if (gone.has(u) || !people[u]) throw new Refused(401, 'hết'); return people[u] },
  }
  beforeEach(async () => {
    tool = start(); await tool.read_all(at(1, 14)); gone = new Set(); saved = {}; clock = 1e12; erp_down = false
    server = web(tool, erp, { save: async (p, k) => { saved[p] = k }, remove: async p => { delete saved[p] }, shops: async k => { if (k !== KEY) throw new Error('auth_required'); return [{ shop: '3', name: 'New' }, { shop: '1', name: 'EDU Shop' }] } }, { after_connect: () => {}, now: () => clock })
    await new Promise<void>(r => server.listen(0, '127.0.0.1', r)); base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`
  })
  afterEach(() => { server.close(); tool.close() })
  const post = (path: string, body: unknown, cookie = '', headers: Record<string, string> = { 'x-kho': '1' }) => fetch(base + path, { method: 'POST', headers: { cookie, ...headers }, body: JSON.stringify(body) })
  const enter = async (username: string) => `other=1; sessionid=${username}; csrftoken=x` // what the browser sends: ERP's own cookies
  const view = (cookie: string, team = '', tab = 'stock') => post('/api/view', { team, tab }, cookie)

  it('no sign-in of its own: the person is whoever ERP says the browser is; other sites cannot post', async () => {
    const none = await view(''); expect(none.status).toBe(401); expect((await none.json()).erp).toBe('/')
    expect((await view('sessionid=nobody')).status).toBe(401); expect((await view('kho_vai=0')).status).toBe(401)
    expect((await (await view(await enter('lan'))).json()).me.name).toBe('Lan'); expect((await (await view(await enter('ceo'))).json()).me.as).toBeUndefined()
    for (const path of ['/api/login', '/api/logout', '/api/quick']) expect((await post(path, { username: 'ceo', password: 'ok', n: 0 }, await enter('ceo'))).status).toBe(404)
    expect((await post('/api/as', { n: 0 })).status).toBe(404) // looking as somebody else exists in the trial only
    expect((await post('/api/view', { tab: 'stock' }, await enter('ceo'), {})).status).toBe(403)
  })
  it('lives under /kho/ as well, behind ERP\'s proxy', async () => {
    const at = (path: string) => fetch(base + path, { redirect: 'manual' })
    expect((await at('/kho')).headers.get('location')).toBe('/kho/')
    for (const path of ['/', '/kho/', '/kho/app.js', '/kho/app.css', '/kho/fonts/bvp-vietnamese-400.woff2']) expect((await at(path)).status).toBe(200)
    expect((await at('/kho/fonts/bvp-latin-600.woff2')).headers.get('content-type')).toBe('font/woff2'); expect((await at('/kho/cube.svg')).headers.get('content-type')).toBe('image/svg+xml')
    expect((await post('/kho/api/view', { tab: 'stock' }, await enter('ceo'))).status).toBe(200)
    expect((await at('/')).headers.get('content-security-policy')).toContain("frame-ancestors 'self'"); expect(await (await at('/')).text()).toContain('THN Solutions')
    const page = await (await at('/')).text(); expect(page).not.toMatch(/(href|src)="\/[^"]/); expect(page).not.toContain('name="password"') // only the way back to ERP starts at the root
  })
  it('the trial opens as its first made-up person and can look as the others', async () => {
    server.close()
    server = web(tool, erp, { save: async () => {}, remove: async () => {}, shops: async () => [] }, { after_connect: () => {}, now: () => clock, frames: ['http://localhost:*'], quick: [{ label: 'CEO', enter: () => erp.login('ceo', '') }, { label: 'Leader', enter: () => erp.login('lan', '') }] })
    await new Promise<void>(r => server.listen(0, '127.0.0.1', r)); base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`
    expect(await (await fetch(base + '/api/quick')).json()).toEqual(['CEO', 'Leader'])
    const home = await fetch(base + '/'), words = await home.text(); expect(words).not.toMatch(/MR ?ECOM/i); expect(home.headers.get('content-security-policy')).toContain("frame-ancestors 'self' http://localhost:*")
    const me = async (cookie = '') => (await (await view(cookie)).json()).me
    expect(await me()).toMatchObject({ name: 'Hà', as: 0 }); expect(await me('sessionid=mai')).toMatchObject({ name: 'Hà' }) // a cookie from elsewhere changes nothing
    expect((await post('/api/as', { n: 5 })).status).toBe(404)
    const set = (await post('/api/as', { n: 1 })).headers.get('set-cookie')!; expect(set).toContain('HttpOnly'); expect(set).toContain('SameSite=Strict')
    expect(await me(set.split(';')[0])).toMatchObject({ name: 'Lan', as: 1 })
    gone.add('ceo'); clock += 6 * 60_000; expect((await view('')).status).toBe(401); gone.clear(); expect((await view('')).status).toBe(200)
  })
  it('a Team sees itself alone', async () => {
    const lan = await enter('lan'), seen = (await Promise.all(['home', 'orders', 'ship', 'money', 'customers', 'stock', 'moves', 'news', 'pos'].map(async x => (await view(lan, '', x)).text()))).join()
    expect(seen).toContain('EDU Shop'); expect(seen).not.toContain('Thai'); expect(seen).not.toContain('Thái')
    expect((await view(lan, THAI.uuid)).status).toBe(403)
    const ceo = await enter('ceo'); expect((await (await view(ceo)).json()).list).toHaveLength(2); expect((await (await view(ceo, THAI.uuid)).json()).list).toHaveLength(1)
    const mai = await enter('mai'); for (const tab of ['pos', 'customers', 'customer']) expect((await view(mai, '', tab)).status).toBe(403) // ERP gave neither
    expect((await post('/api/count', { key: 'x', n: 1 }, mai)).status).toBe(403); expect((await post('/api/count', { key: 'x', n: -1 }, lan)).status).toBe(400); expect((await view(lan, '', 'x')).status).toBe(404)
  })
  it('ERP closing the account or losing the Team ends it here within five minutes; ERP down lets nobody through', async () => {
    const lan = await enter('lan'); expect((await view(lan)).status).toBe(200); gone.add('lan')
    clock += 4 * 60_000; expect((await view(lan)).status).toBe(200)
    clock += 2 * 60_000; expect((await view(lan)).status).toBe(401)
    const ceo = await enter('ceo'); erp_down = true; clock += 6 * 60_000; expect((await view(ceo)).status).toBe(503)
    erp_down = false; expect((await view(ceo)).status).toBe(200)
    clock += 9 * 3_600_000; expect((await view(ceo)).status).toBe(200); gone.add('ceo'); clock += 6 * 60_000; expect((await view(ceo)).status).toBe(401) // ERP alone says how long a session lasts
  })
  it('a Leader connects their own Team only, and the key is never sent back', async () => {
    const lan = await enter('lan'), mai = await enter('mai'), thai = tool.all_pos()[1].id
    for (const c of [mai]) expect((await post('/api/pos/shops', { key: KEY }, c)).status).toBe(403)
    expect((await post('/api/pos/add', { team: THAI.uuid, key: KEY, shop: '3' }, lan)).status).toBe(403)
    expect((await post('/api/pos/add', { team: EDU.uuid, key: KEY, shop: '3' }, mai)).status).toBe(403)
    expect((await post('/api/pos/add', { team: EDU.uuid, key: 'khoa_sai_khong_mo_duoc_gi', shop: '3' }, lan)).status).toBe(400)
    expect((await post('/api/pos/add', { team: EDU.uuid, key: KEY, shop: '77' }, lan)).status).toBe(400) // a shop the key does not open
    expect((await post('/api/pos/add', { team: EDU.uuid, key: KEY, shop: '1' }, lan)).status).toBe(409)
    expect(saved).toEqual({})
    expect((await post('/api/pos/add', { team: EDU.uuid, key: KEY, shop: '3' }, lan)).status).toBe(200); expect(Object.values(saved)).toEqual([KEY])
    expect(await (await view(lan, '', 'pos')).text()).not.toContain(KEY)
    for (const path of ['/api/pos/key', '/api/pos/remove']) expect((await post(path, { id: thai, key: KEY }, lan)).status).toBe(403)
    expect((await post('/api/pos/remove', { id: Object.keys(saved)[0] }, lan)).status).toBe(200); expect(saved).toEqual({})
    expect((await post('/api/same', { a: 'x', b: 'y' }, lan)).status).toBe(403)
    const edit = { what: 'place_add', team: EDU.uuid, name: 'K' }; expect((await post('/api/edit', edit)).status).toBe(401); expect((await post('/api/edit', edit, mai)).status).toBe(403); expect((await post('/api/edit', { ...edit, name: '' }, lan)).status).toBe(400); expect((await post('/api/edit', edit, lan)).status).toBe(200); expect((await view(mai, '', 'log')).status).toBe(403)
  })
})

describe('the still picture', () => {
  it('shows what the tool shows on every screen, and holds nothing of a customer', async () => {
    const now = at(1, 20), old = now - 40 * 86_400_000
    orders.EDU = [order('1', { status: 2, ship: 'on_the_way' }), order('2', { status: 2, ship: 'undeliverable', at: at(1, 9) }), order('3', { status: 3, recon: 'mismatch', recon_cod: 90 }), order('4', { status: 6 }), order('5'),
      order('6', { status: 3, at: old, updated: old }), order('7', { status: 4, at: old, updated: old + 1 }), order('8', { status: 16, at: old, updated: old })] // 6 and 7: older than the 30 days, still owed or on the road; 8: old and done
    orders.Thái = [order('9', { status: 3, cod: 7, currency: 'THB', items: [{ name: 'Viên Collagen', quantity: 1 }] }), order('10', { status: 9, tracking: 'TH-778899' })]
    const t = start(); await t.read_all(at(1, 14))
    const out = mkdtempSync(join(tmpdir(), 'chup-')), got = await shoot(file, out, { now })
    expect(got.leaked).toEqual([]); expect(got.orders).toBe(9) // all but the old finished one
    const all = readdirSync(join(out, 'data')).map(f => readFileSync(join(out, 'data', f), 'utf8')).join()
    for (const secret of ['Hoa', '0911', 'Hà Nội', 'TH-778899']) expect(all).not.toContain(secret)
    expect(all).toContain('…8899'); expect(readFileSync(join(out, 'index.html'), 'utf8')).toContain('static.js')

    const self: any = {}
    runInNewContext(readFileSync(resolve(import.meta.dirname, 'static.js'), 'utf8'), { self, fetch: async (url: string) => ({ ok: true, json: async () => JSON.parse(readFileSync(join(out, url), 'utf8')) }) })
    const still = (body: any) => self.KHO_STATIC('/api/view', body), plain = (x: any) => JSON.parse(JSON.stringify(x))
    for (const [team, scope] of [['', null], [EDU.uuid, new Set([EDU.uuid])], [THAI.uuid, new Set([THAI.uuid])]] as const) {
      for (const tab of ['orders', 'ship', 'money', 'moves']) for (const state of ['', 'new', 'go', 'stuck', 'owed', 'wrong', 'out', 'nope']) for (const find of ['', 'collagen', 'ghtk', 'vien']) {
        const o = { from: tab === 'orders' ? now - 29 * 86_400_000 - 20 * 3_600_000 : 0, state, find: tab === 'moves' ? '' : find }
        const real = see(t, tab, scope, { contacts: false, ...o }), shot = await still({ tab, team, ...o }), where = `${tab} ${team} ${state} ${find}`
        expect(shot.list.map((x: any) => x.id ?? x.code), where).toEqual(real.list.map((x: any) => x.id ?? x.code)); expect(plain(shot.counts), where).toEqual(plain(real.counts))
        if (tab === 'money') expect(plain([shot.owed, shot.wrong, shot.paid]), where).toEqual(plain([real.owed, real.wrong, real.paid]))
      }
      for (const state of ['', 'nosold', 'below', 'nope']) for (const find of ['', 'collagen', 'vien']) {
        const real = plain(see(t, 'recon', scope, { contacts: false, state, find })), shot = plain(await still({ tab: 'recon', team, state, find }))
        expect([shot.sums, shot.counts, shot.list], `recon ${team} ${state} ${find}`).toEqual([real.sums, real.counts, real.list])
      }
      for (const tab of ['home', 'stock', 'places']) { const real = plain(see(t, tab, scope, { contacts: false })), shot = plain(await still({ tab, team })); for (const k of Object.keys(real)) if (k !== 'read_at') expect(shot[k], tab + k).toEqual(real[k]) }
    }
    expect((await still({ tab: 'orders', team: '' })).list[0]).toMatchObject({ name: '', phone: '', address: '', team: expect.any(String), items: [{ name: expect.any(String), quantity: expect.any(Number) }] })
    await expect(still({ tab: 'customers', team: '' })).rejects.toThrow(); await expect(self.KHO_STATIC('/api/edit', {})).rejects.toThrow('chỉ để xem')
  })
})

import { describe, expect, it } from 'vitest'
import { read_moves, read_orders, read_shops, read_stock } from './stock_pos.js'

const stock = [{ warehouse_id: 'w', actual_remain_quantity: 5, remain_quantity: 4, returning_quantity: 1, selling_avg: 2 }]
const pages = (total: number) => async (path: string, _key: string, query: any) => {
  if (path === 'shops/77/warehouses') return { data: [{ id: 'w', name: 'Kho' }] }
  if (path === 'shops/77/products/variations') return { data: [{ id: 'v' + query.page_number, product: { name: 'P' }, variations_warehouses: stock }], total_pages: total }
  throw new Error('unexpected path ' + path)
}
describe('read_stock', () => {
  it('reads every page of the shop', async () => {
    expect((await read_stock('k', '77', pages(3) as any)).map(l => l.sku)).toEqual(['v1', 'v2', 'v3'])
  })
  it('never cuts silently: too many pages or an unknown shape is an error', async () => {
    await expect(read_stock('k', '77', pages(9999) as any)).rejects.toThrow('page_limit')
    await expect(read_stock('k', '77', (async () => ({ data: null })) as any)).rejects.toThrow('invalid_response')
  })
  it('refuses a shop id that is not a number', async () => {
    await expect(read_stock('k', '77/../x', pages(1) as any)).rejects.toThrow('invalid_response')
  })
})

describe('orders and moves', () => {
  const one = (row: any, seen: any[] = []) => (async (path: string, _k: string, query: any) => { seen.push([path, query]); return { data: [row], total_pages: 1 } }) as any
  it('reads customer, parcel and money; Baht come in 1/100; the POS time is UTC', async () => {
    const seen: any[] = [], order = { id: 7, status: 3, inserted_at: '2026-12-11T03:00:00', updated_at: '2026-12-11T04:00:00', bill_full_name: 'Hoa', bill_phone_number: '09 11-22', shipping_address: { full_address: 'HN' }, partner: { partner_name: 'Flash', extend_code: 'VD1', partner_status: 'delivered' }, money_to_collect: 49000, order_currency: 'THB', reconciliation: { status_reconciliation: 'mismatch', cod_amount: 48000 }, items: [{ quantity: 2, variation_info: { name: 'P' } }] }
    expect(await read_orders('k', '77', 5000, 9999, one(order, seen))).toEqual([{ id: '7', at: Date.UTC(2026, 11, 11, 3), updated: Date.UTC(2026, 11, 11, 4), status: 3, items: [{ name: 'P', quantity: 2 }],
      name: 'Hoa', phone: '091122', address: 'HN', carrier: 'Flash', tracking: 'VD1', ship: 'delivered', cod: 490, currency: 'THB', recon: 'mismatch', recon_cod: 480 }])
    expect(seen[0]).toEqual(['shops/77/orders', { page_size: 50, updateStatus: 'updated_at', startDateTime: 5, endDateTime: 9, page_number: 1 }])
    expect((await read_orders('k', '77', 0, 1, one({ id: 1, status: 0, items: [], inserted_at: '2026-12-11T03:00:00', partner: null })))[0]).toMatchObject({ phone: '', carrier: '', cod: 0, recon: '' })
    await expect(read_orders('k', '77', 0, 1, one({ ...order, status: 'x' }))).rejects.toThrow('invalid_response')
  })
  it('tells in from out, and does not guess', async () => {
    const kind = async (type: string, quantity: number, table_name = '') => (await read_moves('k', '77', 0, 1, one({ id: 1, type, quantity, table_name, inserted_at: '2026-12-11T03:00:00Z' })))[0].kind
    expect([await kind('import', 5), await kind('export', -5), await kind('x', -5), await kind('x', 5), await kind('x', 0)]).toEqual(['in', 'out', 'out', 'in', 'other'])
    expect([await kind('Nhập kho', 5, 'orders'), await kind('Xuất kho', -5, 'orders'), await kind('Nhập kho từ phiếu nhập #9', 5, 'purchases'), await kind('Xuất kho', -5, 'export')]).toEqual(['back', 'sold', 'in', 'out'])
  })
  it('keeps two rows apart when POS numbers them too long for JavaScript', async () => {
    const row = { id: 184467454130545340, type: 'Xuất kho', quantity: -1 }, got = await read_moves('k', '77', 0, 1, (async () => ({ data: [{ ...row, inserted_at: '2026-12-11T03:00:00.000001' }, { ...row, inserted_at: '2026-12-11T03:00:00.000002' }], total_pages: 1 })) as any)
    expect(new Set(got.map(m => m.id)).size).toBe(2)
  })
  it('lists the shops of a key', async () => {
    expect(await read_shops('k', (async () => ({ shops: [{ id: 3, name: 'A' }] })) as any)).toEqual([{ shop: '3', name: 'A' }])
    await expect(read_shops('k', (async () => ({ shops: [{ id: '../x' }] })) as any)).rejects.toThrow('invalid_response')
  })
})

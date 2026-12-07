// Not in the Python suite: the ORM stand-ins every CRM module uses (defaults, get_or_create, save/auto_now).
import { randomUUID } from 'node:crypto'
import { describe, expect, it } from 'vitest'
import { crmTestApp } from '../platform/testing.js'
import { TABLES, create, get, get_or_create, save } from './models.js'

describe('models', () => {
  it('every model has a table in the production schema', async () => {
    const t = await crmTestApp([])
    const tables = new Set((await t.db.query<{ tablename: string }>("SELECT tablename FROM pg_tables WHERE schemaname = 'public'")).rows.map(r => r.tablename))
    for (const table of Object.values(TABLES)) expect(tables.has(table), table).toBe(true)
  })

  it('create fills Django defaults; get_or_create is idempotent; save refreshes auto_now', async () => {
    const t = await crmTestApp([])
    t.rt.now = () => new Date('2026-12-01T01:02:03.456Z')
    await t.run(async () => {
      const team = randomUUID()
      const order = await create('Order', { code: 'A', team_uuid: team, date: '2026-12-01' })
      expect(order).toMatchObject({ code: 'A', version: 1, source: '', value: null, customer_phone: '', updated_at: '2026-12-01 01:02:03.456+00' })
      expect(order.uuid).toMatch(/^[0-9a-f-]{36}$/)
      const [a, created] = await get_or_create('ReportPublication', { key: 'k' }, { defaults: { month: '2026-12' } })
      const [b, again] = await get_or_create('ReportPublication', { key: 'k' }, { defaults: { month: '2027-01' } })
      expect([created, again, b.id, b.month]).toEqual([true, false, a.id, '2026-12'])
      const run = await create('WebcakeHistoryRun', { team_uuid: team, actor_uuid: team, date_from: '2026-12-01', until: new Date(), display_ids: ['1'], rows: [{ x: 1 }] })
      expect([run.display_ids, run.rows, run.page_seen, run.page_counts]).toEqual([['1'], [{ x: 1 }], {}, null])
      t.rt.now = () => new Date('2026-12-02T00:00:00Z')
      order.value = '12.50'
      await save('Order', order, { update_fields: ['value'] })
      expect(await get('Order', { uuid: order.uuid })).toMatchObject({ value: '12.50', updated_at: '2026-12-02 00:00:00+00' })
      const fix = await create('AdsCodeFix', { team_uuid: team, wrong: 'A', right: 'B', created_by: team })
      expect(fix.right).toBe('B')
    })
  })
})

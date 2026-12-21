/**
 * 18/12/2026: the cost report key digests every sales row of the month. Busy Teams (Thailand: ~800 webhook updates in
 * 10 minutes) miss the cache on almost every open, so the digest runs each time; sorting 25k rows by their JSON text
 * took 1.4 s on prod, sorting by row id 0.4 s. Any change of any row must still change the key.
 */
import { createHash, randomUUID } from 'node:crypto'
import { describe, expect, it } from 'vitest'
import { crmTestApp } from '../platform/testing.js'

describe('sales_fingerprint', () => {
  it('digests the rows in id order and changes when one order changes', async () => {
    const t = await crmTestApp([])
    const { sales_fingerprint } = await import('./report_cache.js')
    const team = randomUUID()
    const sources: number[] = []
    for (let n = 1; n <= 3; n++) {
      const binding = (await t.db.query<any>(`INSERT INTO crm_domain_webcakereportbinding (organization_id, page_id, employee_uuid, team_uuid,
          employee_code, date_from, new_orders_from, price_mode, currency, reporting_enabled)
        VALUES ('org', $1, $2, $3, 'NV', '2026-12-01', '2026-12-01T00:00:00Z', 'form', 'VND', true) RETURNING id`,
        [randomUUID(), randomUUID(), team])).rows[0].id
      const source = (await t.db.query<any>(`INSERT INTO crm_domain_webcakesourceorder (organization_id, source_id, display_id, page_name,
          source_created_at, source_updated_at, currency, known_test, details, last_seen_at)
        VALUES ('org', $1, $2, 'P', now(), now(), 'VND', false, $3::jsonb, now()) RETURNING id`,
        [randomUUID(), `D${n}`, JSON.stringify({ shipping_fee: 10 * n, normalized: { version: 'v', shipping: n } })])).rows[0].id
      sources.push(source)
      // Ids 9, 10, 11: as text "10" < "11" < "9", so ordering by row text and by id give different digests.
      await t.db.query(`INSERT INTO crm_domain_webcakereportorder (id, order_id, date, state, reason, amount, currency, business_hash, revision,
          updated_at, binding_id, source_id) VALUES ($1, NULL, '2026-12-10', 'accepted', '', 100000, 'VND', 'h', 1, '2026-12-10T00:00:00Z', $2, $3)`,
        [8 + n, binding, source])
    }
    const scope = { where: 'o.binding_id IN (SELECT id FROM crm_domain_webcakereportbinding WHERE team_uuid = $1) AND o.date BETWEEN $2 AND $3',
      params: [team, '2026-12-01', '2026-12-31'] }
    const texts = (await t.db.query<{ j: string }>(`SELECT row_to_json(t)::text AS j FROM (SELECT o.id, o.binding_id, o.date, o.state, o.reason,
        o.amount, o.currency, o.revision, o.updated_at, s.details #> '{normalized,version}' AS source__details__normalized__version,
        s.details #> '{normalized,shipping}' AS source__details__normalized__shipping, s.details -> 'shipping_fee' AS source__details__shipping_fee
      FROM crm_domain_webcakereportorder o JOIN crm_domain_webcakesourceorder s ON s.id = o.source_id WHERE ${scope.where}) t
      ORDER BY (row_to_json(t) ->> 'id')::bigint`, scope.params)).rows.map(r => r.j)
    const before = await t.run(() => sales_fingerprint(scope))
    expect(before).toEqual(['pg-md5-v1', 3, createHash('md5').update(texts.join('\n')).digest('hex')])

    await t.db.query(`UPDATE crm_domain_webcakesourceorder SET details = jsonb_set(details, '{shipping_fee}', '99') WHERE id = $1`, [sources[1]])
    const after = await t.run(() => sales_fingerprint(scope))
    expect(after[1]).toBe(3)
    expect(after[2]).not.toBe(before[2])
  })
})

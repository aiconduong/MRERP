// Port checks for ladipage_report (WebcakeLadiPageView). The Python tile tests live in test_ladipage.py
// (LadiPageTileTests, on sim_ladipage.LadiPageSimulation) and stay todo in test_ladipage.test.ts until the Webcake
// receiver/webhook modules are ported. Here the Webcake manage helpers are replaced by their Python results and the
// orders are written straight to the tables, so the tile's money, states and POS rows are checked meanwhile.
import { randomUUID } from 'node:crypto'
import { type App, permissionDenied } from '@mrerp/core'
import { describe, expect, it, vi } from 'vitest'
import { crmTestApp } from '../platform/testing.js'
import { PyDecimal } from '../../../core/src/extra/crm-sheet-a-pydecimal.js'
import { NAMESPACE_URL, uuid5 } from '../../../core/src/extra/crm-cpqc-py.js'

const fx = vi.hoisted(() => ({ team: '', pages: [] as any[], people: {} as Record<string, any> }))
vi.mock('./webcake_manage.js', () => ({
  require_connections: () => {},
  runtime: () => [{ report_webhook: { organization_id: 'org-qa' } }, 'http://crm.test/'],
  page_rows: () => fx.pages,
  read_people: () => fx.people,
}))
vi.mock('./webcake_teams.js', () => ({
  require_team: (_ctx: any, team: string) => {
    if (team !== fx.team) throw permissionDenied('Team không thuộc phạm vi kết nối Webcake.')
    return { uuid: team }
  },
}))
vi.mock('./campaign_identity.js', () => ({
  report_display_references: (refs: any[]) => Object.fromEntries(refs.map(e => [e.uuid, { code: e.code }])),
}))
vi.mock('./cpqc.js', () => ({ team_code_owners: () => [] }))

const { WebcakeLadiPageView, split } = await import('./ladipage_report.js')
const PATH = '/api/v1/crm/webcake/manage/ladipage/'
const vnd = (php: number) => PyDecimal.of(String(php)).mul('398').mul('0.9').quantize('1').toFixedPy()

async function setup() {
  const t = await crmTestApp([(app: App) => app.mount(PATH, WebcakeLadiPageView)])
  t.rt.now = () => new Date('2026-11-26T05:00:00Z')
  const team = randomUUID(), linh = randomUUID(), duong = randomUUID(), page = randomUUID(), other = randomUUID()
  fx.team = team
  fx.pages = [
    { page_id: page, team_uuid: team, source: 'ladipage', location: 'https://denngu.mrecom.store/den-ngu-tre-em', pending: 0, state: 'enabled' },
    { page_id: other, team_uuid: team, source: 'ladipage', location: '', pending: 1, state: 'enabled' },
  ]
  const employees = [{ uuid: linh, team_uuid: team, code: 'LINHTX', name: 'Linh' }, { uuid: duong, team_uuid: team, code: 'DUONG', name: 'Dương' }]
  fx.people = Object.fromEntries(employees.map(e => [e.uuid, e]))
  t.erp.context = { role: 'leader', employee_uuid: linh, display_name: 'QA', teams: [{ uuid: team, name: 'EDU' }], employees }
  let n = 0
  const bindings = new Map<string, number>()
  const order = async (employee: string, amount: string, at: string, day = '2026-11-26') => {
    n += 1
    if (!bindings.has(employee)) bindings.set(employee, (await t.db.query<any>(`INSERT INTO crm_domain_webcakereportbinding (organization_id, page_id, employee_uuid, team_uuid,
      employee_code, date_from, new_orders_from, price_mode, amount, currency, reporting_enabled, attribution_key)
      VALUES ('org-qa', $1, $2, $3, '', '2026-11-01', $4, 'form', NULL, 'PHP', true, $5) RETURNING id`, [page, employee, team, at, 'qa:' + employee])).rows[0].id)
    const binding = bindings.get(employee)
    const source = (await t.db.query<any>(`INSERT INTO crm_domain_webcakesourceorder (organization_id, source_id, display_id, page_name,
      source_created_at, source_updated_at, amount, currency, known_test, details, last_seen_at, platform)
      VALUES ('org-qa', $1, $2, 'denngu', $3, $3, $4, 'PHP', false, $5, $3, '') RETURNING id`,
      [randomUUID(), String(n), at, amount, JSON.stringify({ normalized: { version: 'v1', shipping: '0' } })])).rows[0].id
    await t.db.query(`INSERT INTO crm_domain_webcakereportorder (date, state, reason, amount, currency, business_hash, revision, updated_at, binding_id, source_id)
      VALUES ($1, 'accepted', '', $2, 'PHP', $3, 1, $4, $5, $6)`, [day, amount, String(n), at, binding, source])
  }
  await order(linh, '599', '2026-11-26T01:00:00Z')
  await order(linh, '1099', '2026-11-26T02:00:00Z')
  await order(duong, '599', '2026-11-26T03:00:00Z')
  await t.db.query(`INSERT INTO crm_domain_posshop (shop_id, team_uuid, name, currency, enabled, last_error, orders_seen, updated_at)
    VALUES ('S1', $1, 'Shop QA', 'PHP', true, '', 0, now()), ('S2', $1, 'Shop lỗi', 'PHP', true, 'auth', 0, now())`, [team])
  const preview = [
    { page: 'sach.mrecom.store/combo-sach', shop_id: 'S1', ads: 'LINHTX', amount: '499', currency: 'PHP', time: '2026-11-20T10:00:00+07:00' },
    { page: 'x.test/a', shop_id: 'S9', ads: 'LINHTX' }, // a shop of another Team: skipped
    { page: 'y.test/b', shop_id: 'S1', order: 'skipped' },
  ]
  await t.db.query(`INSERT INTO crm_domain_posconnection (team_uuid, key_hint, key_revision, shops_revision, shops_seen, only_ladipage,
    field_map, preview, note_fields, last_error, updated_at) VALUES ($1, '', '', '', '[]', true, '{}', $2, '[]', '', now())`, [team, JSON.stringify(preview)])
  return { t, team, linh, duong, page, other }
}

describe('ladipage_report port checks', () => {
  it('split keeps the host and path of a page link', () => {
    expect(split('https://denngu.mrecom.store/den-ngu-tre-em?x=1')).toEqual(['denngu.mrecom.store', '/den-ngu-tre-em'])
    expect(split('')).toEqual(['Page chưa có tên', '/'])
    expect(split(null)).toEqual(['Page chưa có tên', '/'])
    expect(split('Trang A')).toEqual(['Trang A', 'Trang A'])
  })

  it('orders and sales per page per person with rate, display, states and POS pages', async () => {
    const { t, team, linh, duong, page, other } = await setup()
    const r = await t.request('GET', `${PATH}?team=${team}&date=2026-11-26`)
    expect(r.status, r.text).toBe(200)
    expect(r.headers['cache-control']).toBe('no-store, private')
    expect(r.headers['pragma']).toBe('no-cache')
    expect(r.json.orders).toBe(3)
    expect(r.json.sales).toBe(vnd(2297))
    expect(r.json.last_order_at).toBe('2026-11-26T03:00:00Z')
    expect(r.json.pos).toEqual({ shops: 2, errors: 1 })
    const [den, empty, sach] = r.json.pages
    expect(den).toMatchObject({ page_id: page, host: 'denngu.mrecom.store', path: '/den-ngu-tre-em', state: 'active', orders: 3, sales: vnd(2297), pending: 0, shop: '', shop_key: '' })
    expect(den.people).toEqual([
      { employee_uuid: linh, code: 'LINHTX', name: 'Linh', orders: 2, sales: vnd(1698) },
      { employee_uuid: duong, code: 'DUONG', name: 'Dương', orders: 1, sales: vnd(599) },
    ])
    expect(empty).toMatchObject({ page_id: other, host: 'Page chưa có tên', path: '/', state: 'attention', orders: 0, sales: null, last_order_at: null })
    expect(sach).toEqual({
      page_id: uuid5(NAMESPACE_URL, 'ladipage:sach.mrecom.store/combo-sach'), host: 'sach.mrecom.store', path: '/combo-sach',
      last_order_at: '2026-11-20T10:00:00+07:00', state: 'quiet', orders: 0, sales: null, pending: 0, shop: 'Shop QA', shop_key: '',
      people: [], pos: { ads: 'LINHTX', amount: '499', currency: 'PHP', product: '', time: '2026-11-20T10:00:00+07:00', old: false, known: true, ad_ref: false },
    })
    expect(r.json.pages.length).toBe(3)
  })

  it('other team is refused and a bad date is a 400', async () => {
    const { t, team } = await setup()
    expect((await t.request('GET', `${PATH}?team=${randomUUID()}&date=2026-11-26`)).status).toBe(403)
    const bad = await t.request('GET', `${PATH}?team=${team}&date=26/11`)
    expect(bad.status).toBe(400)
    expect(bad.json).toEqual({ detail: 'code: invalid_date' })
  })

  it('a page without orders for three days is quiet; another day shows no sales', async () => {
    const { t, team } = await setup()
    t.rt.now = () => new Date('2026-12-01T05:00:00Z')
    const r = await t.request('GET', `${PATH}?team=${team}&date=2026-11-27`)
    expect(r.status).toBe(200)
    expect(r.json.pages[0]).toMatchObject({ state: 'quiet', orders: 0, sales: null, people: [] })
    expect(r.json.sales).toBeNull()
    expect(r.json.date).toBe('2026-11-27')
  })
})

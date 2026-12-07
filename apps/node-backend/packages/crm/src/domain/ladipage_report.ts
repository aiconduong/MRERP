// Port of crm_domain/ladipage_report.py. ADR-0109: the LadiPage tile of "Cấu hình kết nối → Doanh số": the Team's
// LadiPage pages with the day's orders and sales, per person. Same money rules as the report (goods + shipping, the
// Team's month rate box, the company's 90 % sales display); never a customer name or phone.
import { type Ctx, currentDb, defineView, localDate, now, respond, validationError } from '@mrerp/core'
import { PyDecimal } from '../../../core/src/extra/crm-sheet-a-pydecimal.js'
import { pyDateFromIso } from '../../../core/src/extra/crm-sheet-a-pyio.js'
import { pyDatetimeFromIso, pyIsoformat, pyStrip, type PyDateTime } from '../../../core/src/extra/crm-sales-py.js'
import { urlsplit } from '../../../core/src/extra/crm-core-urllib.js'
import { NAMESPACE_URL, uuid5 } from '../../../core/src/extra/crm-cpqc-py.js'
import { drfJsonDateTime, tsKey } from '../../../core/src/extra/crm-facebook-helpers.js'
import { truth, tupleCmp } from '../../../core/src/extra/crm-products-b-py.js'
import { pyStr } from '../../../core/src/extra/crm-webcake-a-py.js'
import { rate_config, sales_amount, vnd, webcake_shipping } from './sales_amount.js'

const load = (name: string): Promise<any> => import(/* @vite-ignore */ `./${name}.js`)

/** timedelta(days=3) in microseconds. */
export const QUIET_AFTER = 3n * 86_400_000_000n
export const DISPLAY = PyDecimal.of('0.9') // ADR-0075: every viewer sees 90 % of source sales, as in Tổng hợp MKT

export function split(location: string | null | undefined): [string, string] {
  const parts = urlsplit(location || '')
  return [parts.netloc || location || 'Page chưa có tên', parts.path || '/']
}

/** An aware datetime of the response: its instant (µs since epoch) and how DRF's JSON encoder prints it. */
interface Instant { at: bigint; json: string }

/** A timestamptz read from the database (UTC, like Django). */
const fromDb = (raw: string): Instant => ({ at: tsKey(raw), json: drfJsonDateTime(raw)! })

/** datetime.fromisoformat(text) as an Instant; null when Python raises ValueError. A naive value cannot be compared
 * with timezone.now() in Python (TypeError), so it raises here too. */
function fromIso(text: string): Instant | null {
  const dt: PyDateTime | null = pyDatetimeFromIso(text)
  if (dt === null) return null
  if (dt.offset === null) throw new TypeError("can't subtract offset-naive and offset-aware datetimes")
  const ms = Date.UTC(dt.y, dt.mo - 1, dt.d, dt.h, dt.mi, dt.s) - dt.offset * 60000
  let json = pyIsoformat(dt)
  if (json.endsWith('+00:00')) json = json.slice(0, -6) + 'Z'
  return { at: BigInt(ms) * 1000n + BigInt(dt.us), json }
}

const SETUP_HEADERS = { 'cache-control': 'no-store, private', pragma: 'no-cache' } // WebcakeSetupView.finalize_response

async function ladipage_get(request: Ctx) {
  Object.assign(request.responseHeaders, SETUP_HEADERS)
  const manage = await load('webcake_manage')
  const { require_team } = await load('webcake_teams')
  await manage.require_connections(request.auth)
  const team: string = request.query['team'] || ''
  await require_team(request.auth, team)
  const raw_day = request.query['date']
  let day: string
  try {
    day = raw_day ? pyDateFromIso(raw_day) : localDate(now())
  } catch {
    throw validationError({ code: 'invalid_date' })
  }
  const [c] = await manage.runtime()
  const pages: any[] = (await manage.page_rows(request.auth, c)).filter((p: any) => p['team_uuid'] === String(team) && p['source'] === 'ladipage')
  const ids: string[] = pages.map(p => p['page_id'])
  const org = c['report_webhook']['organization_id']
  const db = currentDb()
  const accepted = `FROM crm_domain_webcakereportorder o
      JOIN crm_domain_webcakereportbinding b ON b.id = o.binding_id
      JOIN crm_domain_webcakesourceorder s ON s.id = o.source_id
     WHERE b.organization_id = $1 AND b.page_id = ANY($2::uuid[]) AND o.state = 'accepted' AND NOT s.known_test`
  const last = new Map<string, Instant>()
  for (const r of (await db.query<any>(`SELECT b.page_id, MAX(s.source_created_at) AS at ${accepted} GROUP BY b.page_id`, [org, ids])).rows) {
    if (r.at !== null) last.set(String(r.page_id), fromDb(r.at))
  }
  const rate = await rate_config(team, String(day).slice(0, 7))
  // (page, person) -> orders, VND, any unknown amount
  const cells = new Map<string, [string, string, [number, PyDecimal, boolean]]>()
  for (const row of (await db.query<any>(
    `SELECT b.page_id, b.employee_uuid, o.amount, o.currency, s.details->'normalized'->'version' AS n_version,
            s.details->'normalized'->'shipping' AS n_shipping, s.details->'shipping_fee' AS shipping_fee
       ${accepted} AND o.date = $3`, [org, ids, day])).rows) {
    const shipping = webcake_shipping({ normalized: { version: row.n_version ?? null, shipping: row.n_shipping ?? null }, shipping_fee: row.shipping_fee ?? null })
    const [native] = sales_amount(row.amount, shipping)
    const money = vnd(native, row.currency, rate)
    const page = String(row.page_id), person = String(row.employee_uuid)
    const k = `${page}\u0000${person}`
    if (!cells.has(k)) cells.set(k, [page, person, [0, PyDecimal.of('0'), false]])
    const cell = cells.get(k)![2]
    cell[0] += 1
    if (money === null) cell[2] = true
    else cell[1] = cell[1].add(money)
  }
  const people: Record<string, any> = await manage.read_people(request.auth)
  const peopleGet = (k: string) => (people instanceof Map ? people.get(k) : people[k]) ?? {}
  const { report_display_references } = await import('./campaign_identity.js')
  const all: any[] = 'performance_employees' in request.auth ? request.auth['performance_employees'] : (request.auth['employees'] ?? [])
  const refs = all.filter(e => e['team_uuid'] === String(team))
  const codes: Record<string, any> = {}
  if (refs.length) {
    const labels = await report_display_references(refs)
    for (const [k, v] of (labels instanceof Map ? labels.entries() : Object.entries(labels)) as [string, any][]) codes[k] = v['code']
  }
  // ADR-0111: the POS shop a page's latest order was read from ('' = LadiPage sent it directly).
  const shops = (await db.query<any>(
    'SELECT s.shop_id, s.name, k.key_hint FROM crm_domain_posshop s LEFT JOIN crm_domain_poskey k ON k.uuid = s.key_id WHERE s.team_uuid = $1', [team])).rows
  const shop_names = new Map<string, string>(shops.map(s => [s.shop_id, s.name]))
  const shop_keys = new Map<string, string>(shops.map(s => [s.shop_id, s.key_hint || '']))
  const via = new Map<string, string>(), via_key = new Map<string, string>()
  for (const r of (await db.query<any>(
    `SELECT page_id, last_trace_id FROM crm_domain_webcakewebhookinbox
      WHERE organization_id = $1 AND page_id = ANY($2::uuid[]) AND last_trace_id LIKE 'pos-%'
      ORDER BY page_id ASC, last_received_at DESC`, [org, ids])).rows) {
    const page = String(r.page_id), shop = String(r.last_trace_id).slice(4)
    if (!via.has(page)) via.set(page, shop_names.has(shop) ? shop_names.get(shop)! : shop)
    if (!via_key.has(page)) via_key.set(page, shop_keys.get(shop) ?? '')
  }
  const current = tsKey(now())
  const out: any[] = []
  let total_orders = 0, total_sales = PyDecimal.of('0')
  const shown = (value: PyDecimal, unknown: boolean) => unknown && !truth(value) ? null : value.mul(DISPLAY).quantize('1').toFixedPy()
  const instants = new Map<any, Instant | null>()
  for (const p of pages) {
    const [host, path] = split(p['location'])
    const at = last.get(p['page_id']) ?? null
    const state = truth(p['pending']) || p['state'] === 'disabled' ? 'attention'
      : at && current - at.at <= QUIET_AFTER ? 'active' : at ? 'quiet' : 'active'
    const rows = [...cells.values()].filter(([page]) => page === p['page_id']).map(([, person, cell]) => [person, cell] as [string, [number, PyDecimal, boolean]])
    const team_people: any[] = []
    for (const [person, [count, money, unknown]] of [...rows].sort((a, b) => tupleCmp([a[1][1].neg(), a[0]], [b[1][1].neg(), b[0]]))) {
      const ref = peopleGet(person)
      team_people.push({
        employee_uuid: person, code: truth(codes[person]) ? codes[person] : ('code' in ref ? ref['code'] : ''),
        name: 'name' in ref ? ref['name'] : 'Nhân sự cũ', orders: count, sales: shown(money, unknown),
      })
    }
    const orders = rows.reduce((s, [, cell]) => s + cell[0], 0)
    const money = rows.reduce((s, [, cell]) => s.add(cell[1]), PyDecimal.of('0'))
    const unknown = rows.some(([, cell]) => cell[2])
    total_orders += orders
    total_sales = total_sales.add(money)
    const item = {
      page_id: p['page_id'], host, path, last_order_at: at, state,
      orders, sales: orders ? shown(money, unknown) : null, pending: p['pending'],
      shop: via.get(p['page_id']) ?? '', shop_key: via_key.get(p['page_id']) ?? '', people: team_people,
    }
    instants.set(item, at)
    out.push(item)
  }
  // User 28/11 ("điền token một phát là hiển thị ra hết"): every LadiPage page seen in the Team's POS shops is
  // listed at once, even before CRM has counted one of its orders, with how CRM read its newest POS order.
  const connection = (await db.query<any>('SELECT preview FROM crm_domain_posconnection WHERE team_uuid = $1 LIMIT 1', [team])).rows[0]
  const known = new Map<string, any>(out.map(p => [p['page_id'], p]))
  // ADR-0098 (the Webcake rule): the Ads code decides; no code or a code that is no person of the Team goes to
  // "Cần kiểm tra", where the reviewer sees the person the Facebook ad points to.
  const upper = (v: unknown) => pyStrip(pyStr(v)).toUpperCase()
  const team_codes = new Set<string>([...refs.map(e => upper(truth(e['code']) ? e['code'] : '')), ...Object.values(codes).map(upper)])
  const { team_code_owners } = await import('./cpqc.js') // 01/12: the Team's Ads code table counts too (SONDC, TUHVA… of Trend Ads)
  for (const [code] of await team_code_owners(team)) team_codes.add(upper(code))
  let canonical_code: (team: string, code: string) => unknown
  try {
    canonical_code = (await import('./ads_code_fix.js')).canonical_code // ADR-0118: a typo'd code reads as the right one
  } catch {
    canonical_code = (_team, code) => code
  }
  const preview: any[] = (connection ? connection.preview : []) || []
  for (const row of preview) {
    if (row['order'] === 'skipped' || !truth(row['page']) || !shop_names.has(row['shop_id'])) continue
    const page_id = uuid5(NAMESPACE_URL, 'ladipage:' + row['page'])
    const or = (k: string) => (truth(row[k]) ? row[k] : '')
    const seen = {
      ads: or('ads'), amount: or('amount'), currency: or('currency'), product: or('product'), time: or('time'),
      old: truth(row['old']),
      known: truth(row['ads']) && team_codes.has(String(await canonical_code(String(team), row['ads']))),
      ad_ref: truth(row['ad_ref']),
    }
    if (known.has(page_id)) {
      const k = known.get(page_id)
      if (!('pos' in k)) k['pos'] = seen
      k['shop'] = k['shop'] || shop_names.get(row['shop_id'])
      k['shop_key'] = k['shop_key'] || (shop_keys.get(row['shop_id']) ?? '')
      continue
    }
    const pageText = String(row['page'])
    const slash = pageText.indexOf('/')
    const [host, path] = slash < 0 ? [pageText, ''] : [pageText.slice(0, slash), pageText.slice(slash + 1)]
    const at = truth(row['time']) ? fromIso(String(row['time'])) : null
    const item = {
      page_id, host, path: '/' + path, last_order_at: at,
      state: at && current - at.at <= QUIET_AFTER ? 'active' : 'quiet', orders: 0, sales: null,
      pending: 0, shop: shop_names.get(row['shop_id']), shop_key: shop_keys.get(row['shop_id']) ?? '',
      people: [], pos: seen,
    }
    known.set(page_id, item)
    instants.set(item, at)
    out.push(item)
  }
  let latest: Instant | null = null
  for (const p of out) {
    const at = instants.get(p) ?? null
    if (at && (latest === null || at.at > latest.at)) latest = at
  }
  const pos_shops = (await db.query<any>('SELECT last_error FROM crm_domain_posshop WHERE team_uuid = $1 AND enabled', [team])).rows.map(r => r.last_error)
  for (const p of out) p['last_order_at'] = p['last_order_at'] ? (p['last_order_at'] as Instant).json : null
  return respond(200, {
    date: String(day), pages: out, orders: total_orders,
    pos: { shops: pos_shops.length, errors: pos_shops.filter(e => truth(e)).length },
    sales: total_orders ? shown(total_sales, false) : null, last_order_at: latest ? latest.json : null,
  }, SETUP_HEADERS)
}

export const WebcakeLadiPageView = defineView({ get: ladipage_get })

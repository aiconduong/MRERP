// crm_domain/revenue_trace.py — read-only provenance for the published employee/day sales cell.
import { readFileSync } from 'node:fs'
import { type Ctx, currentDb, defineView, permissionDenied, validationError } from '@mrerp/core'
import { PyDecimal } from '../../../core/src/extra/crm-sheet-a-pydecimal.js'
import { urlsplit, urlunsplit, pystrip } from '../../../core/src/extra/crm-core-urllib.js'
import { drfJsonDateTime, pyStr } from '../../../core/src/extra/crm-facebook-helpers.js'
import { pyInt } from '../../../core/src/extra/crm-sales-py.js'
import { crmSetting } from '../../../core/src/extra/crm-reports-py.js'
import { dates, report_sheet } from './sheet_metrics.js'
import { report_snapshot } from './report_snapshot.js'
import { ninety } from './mkt_sales_display.js'
import { order_unit, report_order_unit, selected_unit } from './ads_units.js'
import { PERIOD_BINDINGS } from './report_freshness.js'

const rows = async <T = any>(sql: string, params: unknown[] = []): Promise<T[]> => (await currentDb().query<T>(sql, params)).rows
const isDict = (v: unknown): v is Record<string, any> => typeof v === 'object' && v !== null && !Array.isArray(v)
const get = (d: Record<string, any>, k: string, fallback: any = null) => (k in d ? d[k] : fallback)
const pyTruthy = (v: unknown) => !(v === null || v === undefined || v === false || v === 0 || v === '' ||
  (v instanceof PyDecimal && v.isZero()) || (Array.isArray(v) && !v.length) || (isDict(v) && !(v instanceof PyDecimal) && !Object.keys(v).length))

export interface PageMeta { name: string; url: string; product_field: string }
/** Key of page_metadata(): Python used the tuple (organization_id, page_id). */
export const page_key = (organization_id: unknown, page_id: unknown) => `${organization_id}\u0000${page_id}`

/** Read configured page labels/URLs, never expose integration credentials. */
export async function page_metadata(): Promise<Map<string, PageMeta>> {
  try {
    const config = JSON.parse(readFileSync(crmSetting('WEBCAKE_TEST_CONFIG', 'WEBCAKE_TEST_CONFIG', '/run/webcake-test/config.json'), 'utf8'))
    const root = get(config, 'report_webhook', {})
    let pages: any[] = [root, ...get(root, 'additional_pages', [])]
    if (pyTruthy(get(config, 'dynamic_webhook_connections'))) {
      pages = (await rows('SELECT config, name, location FROM crm_domain_webcakeconnectedpage')).map(p => ({ ...p.config, page_name: p.name, location: p.location }))
    }
    const result = new Map<string, PageMeta>()
    for (const page of pages) {
      const binding = get(page, 'report_binding', {})
      const key = page_key(pyStr(get(page, 'organization_id', get(root, 'organization_id', ''))), pyStr(get(binding, 'page_id', '')))
      const location = get(page, 'location', '')
      if (typeof location !== 'string') throw new TypeError('location')
      const url = urlsplit(location)
      const safe_url = url.scheme === 'https' && url.hostname && !url.username && !url.password ? urlunsplit([url.scheme, url.netloc, url.path, '', '']) : ''
      result.set(key, { name: get(page, 'page_name', ''), url: safe_url, product_field: get(page, 'product_field', '') })
    }
    return result
  } catch {
    return new Map()
  }
}

export const RevenueTraceView = defineView({
  async get(request: Ctx) {
    const ctx = request.auth
    if (!['ceo', 'accountant', 'leader', 'ads', 'viewer'].includes(ctx.role)) throw permissionDenied()
    const { allowed_team, identifier } = await import('./campaigns.js')
    const team = String(await allowed_team(ctx, request.query.team ?? null))
    const employee = String(await identifier(request.query.employee ?? null))
    const refs: any[] = 'performance_employees' in ctx ? ctx.performance_employees : ctx.employees
    if (!refs.some(e => e.uuid === employee && e.team_uuid === team)) throw permissionDenied()
    if (ctx.role === 'ads' && !ctx.team_read_access && employee !== ctx.employee_uuid) throw permissionDenied()
    // Permission audit 18/12/2026: the cell belongs to one Ads unit of a split Team (ADR-0094), so its list does too.
    const unit = selected_unit(ctx, team, request.query.unit ?? null)
    const day = request.query.date
    if (!day) throw validationError('Cần chọn ngày.')
    const period = dates(day, day)
    const page = pyInt(request.query.page ?? 1), review_page = pyInt(request.query.review_page ?? 1)
    if (page === null || review_page === null || !(page > 0 && review_page > 0)) throw validationError('Trang không hợp lệ.')
    return report_snapshot(async () => {
      const bindings = await rows(`SELECT b.* FROM crm_domain_webcakereportbinding b WHERE ${PERIOD_BINDINGS} AND b.employee_uuid = $3::uuid`, [team, period, employee])
      const { POLICY: HISTORY_POLICY } = await import('./sheet_history.js')
      const history = (await rows(`SELECT 1 FROM crm_domain_sheetday d JOIN crm_domain_importbatch i ON i.uuid = d.batch_id
        WHERE d.team_uuid = $1 AND d.date = $2 AND i.result -> 'history_policy' = to_jsonb($3::text) LIMIT 1`, [team, day, HISTORY_POLICY])).length > 0
      if (!bindings.length || history) {
        const base = await report_sheet({ team, unit, employee, from: day, to: day }, ctx, true, { by_unit: true })
        const row: Record<string, any> = base.groups.employee_date[0] ?? {}
        return {
          source: 'sheet', amount: ninety(row.value ?? null), count: row.count ?? null,
          published_at: row.published_at ?? null, version: row.version ?? null,
          rows: [], review: [], review_count: 0, page,
        }
      }
      const bindingIds = bindings.map(b => b.id)
      const accepted = `o.binding_id = ANY($1::bigint[]) AND o.date = $2 AND o.state = 'accepted'${unit ? ` AND ${report_order_unit(ctx, team, unit, { alias: 'o' })}` : ''}`
      const { sales_amount, webcake_shipping } = await import('./sales_amount.js')
      const summary: Record<string, any> = { count: 0, priced: 0, amount: null }
      const native = new Map<string, { currency: string; amount: PyDecimal | null; count: number }>()
      for (const item of await rows(`SELECT o.amount, o.currency, s.details FROM crm_domain_webcakereportorder o
          JOIN crm_domain_webcakesourceorder s ON s.id = o.source_id WHERE ${accepted} ORDER BY o.id`, [bindingIds, day])) {
        const [total, complete] = sales_amount(item.amount, webcake_shipping(item.details))
        if (!native.has(item.currency)) native.set(item.currency, { currency: item.currency, amount: null, count: 0 })
        const group = native.get(item.currency)!
        group.count += 1
        summary.count += 1
        if (total !== null) {
          group.amount = (pyTruthy(group.amount) ? group.amount! : PyDecimal.of(0)).add(total)
          if (item.currency === 'VND') {
            summary.amount = (pyTruthy(summary.amount) ? summary.amount : PyDecimal.of(0)).add(total)
            summary.priced += Number(complete)
          }
        }
      }
      // ADR-0075 (user 04/12/2026): the totals show 90% like the cell clicked; each order keeps its real price.
      summary.native_totals = [...native.values()].map(r => ({ ...r, amount: ninety(r.amount) }))
      summary.amount = ninety(summary.amount)
      // Only deliveries from this person's configured pages may appear.
      const scopes = bindings.map(b => [b.organization_id, String(b.page_id)])
      const deliveryCond = `w.team_uuid = $1 AND w.employee_uuid = $2 AND w.source_day = $3
        AND (w.organization_id, w.page_id::text) IN (SELECT x ->> 0, x ->> 1 FROM jsonb_array_elements($4::jsonb) x)${unit ? ` AND ${order_unit(ctx, team, unit, 'WebcakeWebhookInbox', 'employee_uuid', { alias: 'w' })}` : ''}`
      const deliveryParams = [team, employee, day, JSON.stringify(scopes)]
      const metadata = await page_metadata()
      const selected = await rows(`SELECT o.id, o.amount, o.currency, o.order_id, s.organization_id, s.display_id, s.source_created_at, s.page_name, s.details,
          b.page_id, b.price_mode, ord.customer_name AS order_customer_name
        FROM crm_domain_webcakereportorder o JOIN crm_domain_webcakesourceorder s ON s.id = o.source_id
        JOIN crm_domain_webcakereportbinding b ON b.id = o.binding_id LEFT JOIN crm_domain_order ord ON ord.uuid = o.order_id
        WHERE ${accepted} ORDER BY s.source_created_at, o.id LIMIT 50 OFFSET ${(page - 1) * 50}`, [bindingIds, day])
      const delivery_index = new Map<string, any>()
      for (const r of await rows(`SELECT w.* FROM crm_domain_webcakewebhookinbox w WHERE ${deliveryCond} AND w.display_id = ANY($5::text[])`,
        [...deliveryParams, selected.map(r => r.display_id)])) {
        delivery_index.set(JSON.stringify([r.organization_id, String(r.page_id), r.display_id]), r)
      }
      const { load_catalog, resolve_webcake } = await import('./product_mapping.js')
      const product_catalog = await load_catalog(team)
      const out: Record<string, any>[] = []
      for (const r of selected) {
        const delivery = delivery_index.get(JSON.stringify([r.organization_id, String(r.page_id), r.display_id]))
        const details: Record<string, any> = r.details
        const meta: Record<string, any> = metadata.get(page_key(r.organization_id, String(r.page_id))) ?? {}
        const fields = details.fields
        let product: unknown = isDict(fields) && pyTruthy(meta.product_field) ? get(fields, meta.product_field) : null
        if (typeof product !== 'string') product = ''
        const normalized = get(details, 'normalized', {})
        if (!isDict(normalized)) throw new TypeError("'normalized' has no attribute 'get'")
        const item: Record<string, any> = {
          id: String(r.id), display_id: r.display_id,
          placed_at: drfJsonDateTime(r.source_created_at), page_name: pyTruthy(meta.name) ? meta.name : r.page_name,
          page_url: meta.url ?? '',
          page_id: String(r.page_id), amount: r.amount !== null ? String(r.amount) : null, currency: r.currency,
          product: pystrip(product as string) || (delivery ? delivery.product : ''),
          report_product: resolve_webcake(delivery ? delivery.payload : details, product_catalog),
          shipping_fee: get(normalized, 'shipping', get(details, 'shipping_fee')), price_mode: r.price_mode,
          receive_count: delivery ? delivery.receive_count : null,
          received_at: delivery ? drfJsonDateTime(delivery.last_received_at) : null,
          channel: delivery ? 'webhook' : 'source_import',
        }
        if (pyTruthy(ctx.can_read_contacts) || ctx.role !== 'ads') {
          item.customer_name = r.order_id ? r.order_customer_name : pyStr(pyTruthy(details.full_name) ? details.full_name : '')
        }
        out.push(item)
      }
      const reviewCond = `${deliveryCond} AND w.state <> 'accepted'`
      const review_count = Number((await rows(`SELECT count(*)::int AS n FROM crm_domain_webcakewebhookinbox w WHERE ${reviewCond}`, deliveryParams))[0].n)
      const review = (await rows(`SELECT w.uuid, w.display_id, w.state, w.reason, w.product FROM crm_domain_webcakewebhookinbox w WHERE ${reviewCond}
        ORDER BY w.received_at, w.uuid LIMIT 50 OFFSET ${(review_page - 1) * 50}`, deliveryParams))
        .map(r => ({ id: String(r.uuid), display_id: r.display_id, state: r.state, reason: r.reason, product: r.product }))
      return { source: 'webcake', ...summary, rows: out, page, review_count, review_page, review }
    })
  },
})

// Port of crm_domain/webcake_review_groups.py: scoped, versioned batch review of explicit receipts, never page-wide rules.
// Querysets are WHERE fragments over crm_domain_webcakewebhookinbox (no alias), like webcake_review.scoped.
import { createHash } from 'node:crypto'
import { type Ctx, atomic, currentDb, defineView, now, permissionDenied, validationError } from '@mrerp/core'
import { drfJsonDateTime } from '../../../core/src/extra/crm-facebook-helpers.js'
import { pyInt } from '../../../core/src/extra/crm-sales-py.js'
import { sortedJsonDigest } from '../../../core/src/extra/crm-webcake-b-py.js'
import { localDateOf } from '../../../core/src/extra/crm-webcake-c-time.js'
import { pyRepr, sqlLit, sqlUuidIn } from '../../../core/src/extra/crm-webcake-d-py.js'
import { isDict, pyCasefold, pyGet, pyLen, pyStr, pyStrCmp, pyStrip, pyUUID } from '../../../core/src/extra/crm-webcake-a-py.js'
import { create, save } from './models.js'
import { Conflict } from './services.js'
import { lock } from './webcake_blacklist.js'
import { book_product, matching_orders } from './webcake_duplicates.js'
import { customer_data } from './webcake_customer.js'
import { customer_address } from './webcake_address.js'
import { evidence_hash, references } from './webcake_order_attribution.js'
import { scoped } from './webcake_review.js'

const INBOX = 'crm_domain_webcakewebhookinbox'

export const LABELS: Record<string, string> = { ads_mismatch: 'Lệch nhân sự Ads', suspected_duplicate: 'Nghi trùng đơn' }

/** webcake_webhook.digest: sha256 of json.dumps(value, sort_keys=True, ensure_ascii=False). */
const digest = (value: unknown): string => sortedJsonDigest(value)

/** str(x) of a model attribute (UUID / date / None). */
const attr = (v: unknown): string => (v === null || v === undefined ? 'None' : String(v))

/** Receipts the viewer may decide (WHERE fragment): Leaders and Team readers only their write Teams. */
export async function writable(ctx: any): Promise<string> {
  let qs = await scoped(ctx)
  if (pyGet(ctx, 'role') === 'leader' || pyGet(ctx, 'team_read_access')) {
    const teams = 'write_teams' in ctx ? ctx.write_teams : pyGet(ctx, 'teams', [])
    qs = `(${qs} AND ${sqlUuidIn('team_uuid', (teams as any[]).map(t => t.uuid))})`
  }
  return qs
}

export function flags(row: any): string[] {
  const attribution = row.attribution ?? {}
  const result = (pyGet(attribution, 'flags', []) as unknown[]).filter((v): v is string => typeof v === 'string' && Object.prototype.hasOwnProperty.call(LABELS, v))
  if (row.reason === 'suspected_duplicate' && !result.includes('suspected_duplicate')) result.push('suspected_duplicate')
  return result.sort(pyStrCmp)
}

const sub = (a: any, k: string): Record<string, any> => {
  const v = pyGet(a, k)
  return isDict(v) && Object.keys(v).length ? v : {}
}

export function group_key(row: any): string {
  const a = row.attribution ?? {}
  const f = flags(row)
  // Distinct pages/days/teams and different personnel conflicts never share a decision.
  return digest([row.organization_id, attr(row.team_uuid), attr(row.page_id), attr(row.source_day), f,
    pyGet(sub(a, 'ads'), 'campaign_id'), pyGet(sub(a, 'ads'), 'uuid'), pyGet(sub(a, 'radio'), 'uuid'),
    f.includes('suspected_duplicate') ? [row.normalized_phone, book_product(row)] : null])
}

export async function token(row: any): Promise<string> {
  const matches = flags(row).includes('suspected_duplicate') ? await matching_orders(row) : []
  const keyed = matches.map(m => [String(m.uuid), m.review_version, m.state, m.payload_hash] as [string, number, string, string])
  keyed.sort((x, y) => pyStrCmp(x[0], y[0]) || x[1] - y[1] || pyStrCmp(x[2], y[2]) || pyStrCmp(x[3], y[3]))
  return digest([row.payload_hash, row.config_hash, row.attribution, row.normalized, row.review_version, keyed])
}

export async function entry(row: any, ctx: any): Promise<Record<string, any>> {
  const { landing_link } = await import('./review_detail.js')
  const payload = row.payload ?? {}
  const normalized = row.normalized ?? {}
  const customer = customer_data(payload)
  const allowed = new Set(((pyGet(ctx, 'teams', []) ?? []) as any[]).map(t => pyStr(t.uuid)))
  const matches: Record<string, any>[] = []
  for (const other of flags(row).includes('suspected_duplicate') ? await matching_orders(row) : []) {
    const { window, ZONE } = await import('./history_access.js')
    const bounds = window(ctx)
    const day = other.source_day ? String(other.source_day) : localDateOf(other.received_at, ZONE)
    if (!allowed.has(attr(other.team_uuid)) || (bounds.min && !(bounds.min <= day && day <= (bounds.max as string)))) {
      matches.push({ restricted: true }); continue
    }
    const data = customer_data(other.payload)
    const on = other.normalized ?? {}, op = other.payload ?? {}
    matches.push({
      uuid: String(other.uuid), display_id: other.display_id, name: data.full_name, phone: data.phone_number, address: customer_address(other.payload),
      created_at: pyGet(op, 'inserted_at'), product: other.product, combo: pyGet(on, 'combo'),
      amount: pyGet(on, 'amount', pyGet(op, 'total_price')), shipping: pyGet(on, 'shipping', pyGet(op, 'shipping_fee')),
      currency: pyGet(on, 'currency', pyGet(op, 'currency')), state: other.state,
    })
  }
  return {
    uuid: String(row.uuid), display_id: row.display_id, version: row.review_version, token: await token(row),
    name: customer.full_name, phone: customer.phone_number, address: customer_address(payload), product: row.product, combo: pyGet(normalized, 'combo'),
    created_at: pyGet(payload, 'inserted_at'), amount: pyGet(normalized, 'amount', pyGet(payload, 'total_price')),
    shipping: pyGet(normalized, 'shipping', pyGet(payload, 'shipping_fee')), currency: pyGet(normalized, 'currency', pyGet(payload, 'currency', '')),
    evidence: row.attribution, matches,
    link: landing_link(pyGet(payload, 'location')), // user 01/12/2026: the page the customer ordered on
  }
}

async function inboxRows(where: string, params: unknown[] = [], suffix = ''): Promise<any[]> {
  return (await currentDb().query<any>(`SELECT * FROM ${INBOX} WHERE ${where}${suffix}`, params)).rows
}

const candidatesOf = (row: any): unknown[] => ['ads', 'radio'].map(k => pyGet(sub(row.attribution ?? {}, k), 'uuid'))

export const WebcakeReviewGroupsView = defineView({
  async get(request: Ctx) {
    const { review_filters } = await import('./review_filters.js')
    const params = request.query
    const qs = `(${await writable(request.auth)} AND ${review_filters('WebcakeWebhookInbox', params, { day_field: 'source_day', ctx: request.auth })}`
      + ` AND state = 'pending' AND reason IN ('ads_mismatch', 'suspected_duplicate'))`
    const groups = new Map<string, Record<string, any>>()
    const pages: Record<string, string> = {}
    for (const p of (await currentDb().query<any>(
      `SELECT page_id::text AS page_id, name FROM crm_domain_webcakeconnectedpage WHERE page_id IN (SELECT page_id FROM ${INBOX} WHERE ${qs})`)).rows) pages[p.page_id] = p.name
    const { newest_pks } = await import('./webcake_review.js')
    const ordered = await newest_pks(qs)
    const by_pk = new Map<string, any>()
    if (ordered.length) for (const r of await inboxRows(`${qs} AND uuid = ANY($1::uuid[])`, [ordered])) by_pk.set(String(r.uuid), r)
    for (const row of ordered.map(pk => by_pk.get(pk))) {
      const key = group_key(row)
      if (!groups.has(key)) {
        const g: Record<string, any> = {
          key, team_uuid: attr(row.team_uuid), page_id: attr(row.page_id), page_name: pages[attr(row.page_id)] ?? '',
          date: attr(row.source_day), flags: flags(row), rows: [], employees: [],
        }
        groups.set(key, g)
        const people = new Map<string, any>()
        for (const e of await references(request.auth, row.team_uuid)) people.set(e.uuid, e)
        const candidates = [...new Set(candidatesOf(row).filter(u => u !== null))] as string[]
        g.employees = candidates.sort(pyStrCmp).filter(uid => people.has(uid))
          .map(uid => ({ uuid: uid, name: people.get(uid).name, code: people.get(uid).code }))
      }
      groups.get(key)!.rows.push(await entry(row, request.auth))
    }
    const search = pyCasefold(pyStrip(pyStr(params.search ?? '')))
    const label = params.label ?? ''
    const all = [...groups.values()]
    const result = all.filter(g => (!label || g.flags.includes(label)) && (!search || pyCasefold(pyRepr(g)).includes(search)))
    // Rows are already newest first; a group sorts by its newest order.
    const rank = new Map(all.map((g, i) => [g.key, i]))
    const dayOf = (g: Record<string, any>): string => (g.date !== 'None' ? g.date : '')
    result.sort((a, b) => {
      const x = dayOf(a), y = dayOf(b)
      if (x !== y) return pyStrCmp(y, x)
      return rank.get(a.key)! - rank.get(b.key)!
    })
    const day_totals: Record<string, { groups: number; orders: number }> = {}
    for (const g of result) {
      const totals = (day_totals[dayOf(g)] ??= { groups: 0, orders: 0 })
      totals.groups += 1; totals.orders += g.rows.length
    }
    const n = pyInt(params.page ?? 1)
    if (n === null) throw validationError('Trang không hợp lệ.')
    const page = Math.max(1, n)
    return {
      day_totals, count: result.length, order_count: result.reduce((s, g) => s + g.rows.length, 0),
      results: result.slice((page - 1) * 20, page * 20),
    }
  },
})

class Invalid extends Error {}

/** Python `x != y` where y is an int and x a parsed JSON value. */
const intEq = (x: unknown, y: number): boolean => (typeof x === 'number' ? x === y : typeof x === 'boolean' ? Number(x) === y : false)

export const WebcakeReviewBatchView = defineView({
  post(request: Ctx) {
    return atomic(async () => {
      const body = request.data
      let request_id: string, actor: string, selected: any[], ids: string[]
      try {
        if (!isDict(body)) throw new Invalid()
        if (!('request_id' in body)) throw new Invalid()
        request_id = pyUUID(body.request_id)
        const auth = request.auth
        if (!isDict(auth) || !('employee_uuid' in auth)) throw new Invalid()
        actor = pyUUID(auth.employee_uuid)
        if (!('rows' in body)) throw new Invalid()
        selected = body.rows
        if (!Array.isArray(selected) || !(selected.length >= 1 && selected.length <= 500)) throw new Invalid()
        ids = selected.map(item => {
          if (!isDict(item) || !('uuid' in item)) throw new Invalid()
          return pyUUID(item.uuid)
        })
        if (new Set(ids).size !== ids.length) throw new Invalid()
      } catch {
        throw validationError('Lượt duyệt không hợp lệ (tối đa 500 đơn).')
      }
      const qs = await writable(request.auth)
      const count = (await currentDb().query<{ n: number }>(`SELECT count(*)::int AS n FROM ${INBOX} WHERE ${qs} AND uuid = ANY($1::uuid[])`, [ids])).rows[0].n
      if (count !== ids.length) throw permissionDenied('Có đơn ngoài phạm vi xử lý.')
      const signature = digest(body)
      await lock('webcake-batch:' + request_id)
      const previous = (await currentDb().query<any>('SELECT * FROM crm_domain_webcakereviewbatch WHERE uuid = $1', [request_id])).rows[0]
      if (previous) {
        if (String(previous.actor_uuid) !== actor || previous.request_hash !== signature) throw Conflict()
        return previous.result
      }
      const action = pyGet(body, 'action'), reason = pyGet(body, 'reason')
      if (!['keep', 'exclude'].includes(action) || typeof reason !== 'string' || !pyStrip(reason) || pyLen(reason) > 1000) {
        throw validationError('Chọn quyết định và nhập lý do.')
      }
      const initial = await inboxRows(`${qs} AND uuid = ANY($1::uuid[])`, [ids])
      // Same lock order as the worker: customer/day, then product group, then receipt.
      const customer_locks = new Set(initial.map(r => createHash('sha256').update(`${r.organization_id}|${r.normalized_phone}|${attr(r.source_day)}`, 'utf8').digest('hex')))
      for (const value of [...customer_locks].sort()) await lock('customer-day:' + value)
      for (const value of [...new Set(initial.map(r => r.duplicate_group).filter(Boolean))].sort(pyStrCmp)) await lock('group:' + value)
      const rows = await inboxRows(`${qs} AND uuid = ANY($1::uuid[])`, [ids], ' ORDER BY uuid FOR UPDATE')
      const inputs = new Map<string, any>(selected.map(item => [pyStr(item.uuid), item]))
      for (const row of rows) {
        if (!inputs.has(String(row.uuid))) throw new Error(`KeyError: '${String(row.uuid)}'`)
        const expected = inputs.get(String(row.uuid))
        if (row.state !== 'pending' || !['ads_mismatch', 'suspected_duplicate'].includes(row.reason) || !intEq(pyGet(expected, 'version'), row.review_version)
          || pyGet(expected, 'token') !== await token(row) || pyGet(body, 'group_key') !== group_key(row)) throw Conflict()
        if (action === 'exclude' && !flags(row).includes('suspected_duplicate')) throw validationError('Chỉ loại trùng các đơn nghi trùng.')
        if (action === 'keep' && flags(row).includes('ads_mismatch')) {
          const candidates = new Set(candidatesOf(row))
          const valid = new Set((await references(request.auth, row.team_uuid)).map(e => e.uuid))
          const chosen = pyGet(body, 'employee_uuid')
          if (!(candidates.has(chosen) && valid.has(chosen))) throw validationError('Chọn nhân sự theo căn cứ đối chiếu.')
        }
      }
      for (const row of rows) {
        const before = { state: row.state, reason: row.reason, version: row.review_version }
        if (action === 'exclude') {
          row.state = 'excluded'; row.reason = 'duplicate_rejected'; row.review_decision = 'exclude'; row.next_attempt_at = null
        } else {
          if (flags(row).includes('ads_mismatch')) {
            row.attribution_decision = { employee_uuid: body.employee_uuid, evidence_hash: evidence_hash(row.attribution), batch_id: request_id }
          }
          if (flags(row).includes('suspected_duplicate')) row.review_decision = 'keep'
          row.next_attempt_at = now(); row.reason = 'review_approved'
        }
        row.review_version += 1
        await save('WebcakeWebhookInbox', row)
        await create('Audit', {
          actor_uuid: actor, action: 'webcake.review', kind: 'webcake', object_uuid: row.uuid, before,
          after: { batch_id: request_id, decision: action, version: row.review_version, employee_uuid: action === 'keep' ? pyGet(body, 'employee_uuid') : null },
          reason: pyStrip(reason),
        })
      }
      const result = { request_id, count: rows.length, state: action === 'keep' ? 'queued' : 'excluded' }
      await create('WebcakeReviewBatch', { uuid: request_id, actor_uuid: actor, request_hash: signature, result })
      return result
    })
  },
})

/** Django icontains: UPPER(col) LIKE UPPER('%value%') with \, % and _ escaped. */
const icontains = (value: string): string => '%' + value.replace(/[\\%_]/g, m => '\\' + m) + '%'

export const WebcakeReviewHistoryView = defineView({
  async get(request: Ctx) {
    const { review_filters } = await import('./review_filters.js')
    const params = request.query
    let qs = `(${await writable(request.auth)} AND ${review_filters('WebcakeWebhookInbox', params, { day_field: 'source_day', ctx: request.auth })})`
    const search = pyStrip(params.search ?? '')
    if (search) qs = `(${qs} AND UPPER(display_id::text) LIKE UPPER(${sqlLit(icontains(search.replace(/^#+/, '')))}))`
    const audits = (await currentDb().query<any>(
      `SELECT * FROM crm_domain_audit WHERE object_uuid IN (SELECT uuid FROM ${INBOX} WHERE ${qs}) AND action = 'webcake.review'
        ORDER BY created_at DESC LIMIT 200`)).rows
    const receipts = new Map<string, any>()
    const objects = audits.map(a => String(a.object_uuid))
    if (objects.length) for (const r of await inboxRows(`${qs} AND uuid = ANY($1::uuid[])`, [objects])) receipts.set(String(r.uuid), r)
    // 26/11/2026: an opened row shows the order (customer, page, product, money) and, for a dropped repeat,
    // the order of the same group that was kept. Reviewers here are CEO/Leader: full phone numbers.
    const { brief, employee_codes, kept_order, receipt_facts } = await import('./review_detail.js')
    const codes = employee_codes(request.auth)
    const facts = new Map<string, Record<string, any>>()
    for (const [key, r] of receipts) facts.set(key, { order: { ...brief(r, codes, true), ...receipt_facts(r, codes) }, kept: await kept_order(r, codes) })
    return {
      results: audits.map(a => ({
        uuid: String(a.object_uuid), display_id: receipts.get(String(a.object_uuid))?.display_id ?? null,
        created_at: drfJsonDateTime(a.created_at), actor_uuid: attr(a.actor_uuid), reason: a.reason, after: a.after,
        ...(facts.get(String(a.object_uuid)) ?? { order: null, kept: null }),
      })),
    }
  },
})

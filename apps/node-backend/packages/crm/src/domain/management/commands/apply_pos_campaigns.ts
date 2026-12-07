// Port of crm_domain/management/commands/apply_pos_campaigns.py.
// ADR-0133 (user 04/12/2026: "Duyệt, cả đơn đã tính"): POS orders of this month are read again from POS once, for one
// Team, and the person of an order whose link names one of the Team's own Google/Facebook campaigns is the campaign's
// Ads code (form Ads field → campaign → POS marketer → link).
//
// - An order not counted yet goes through the POS reader's usual path again (ADR-0111); the usual rules decide.
// - An order already counted whose only change is that Ads code is moved, in one transaction, to the binding of the
//   campaign's code (the person who holds it in ERP, else "Chưa nhận diện · CODE", ADR-0128): the money and the day
//   stay, the report row gets a new revision and the month is published again. Each move is audited
//   (pos_campaign.moved).
// - A counted order with any other change, or one a reviewer decided, is only listed and never touched.
//
// Current month only. Must run where POS can be read (the history worker image). Dry run by default; --commit writes.
// Phones and names are never printed.
import { randomUUID } from 'node:crypto'
import { atomic, currentDb, localDate, now } from '@mrerp/core'
import { bump, hcmMidnightMs, isDrfValidationError, mostCommon } from '../../../../../core/src/extra/crm-pos-b-py.js'
import { pyDateFromIso } from '../../../../../core/src/extra/crm-sheet-a-pyio.js'
import { CommandError, type CommandOutput, outputWrapper } from '../../../../../core/src/extra/crm-webcake-a-command.js'
import { isDict, pyStr, pyStrCmp, pyStrip, pyTruthy, pyUUID } from '../../../../../core/src/extra/crm-webcake-a-py.js'
import { instantUs } from '../../ladipage.js'
import * as pos_client from '../../pos_client.js'
import * as pos_orders from '../../pos_orders.js'

export const WINDOW = 20 * 60_000 // timedelta(minutes=20), in milliseconds
export const ACTION = 'pos_campaign.moved'

export const help = 'Read POS orders again for the campaign rule (ADR-0133); dry run unless --commit.'

export interface Options {
  team: string
  /** --from (dest date_from), YYYY-MM-DD, not before this month */
  date_from: string
  commit?: boolean
  stdout?: CommandOutput
}

const ZERO_UUID = '00000000-0000-0000-0000-000000000000'

/** str(((payload or {}).get('fields') or {}).get('radio', {}).get('ads') or '').strip().upper() */
export function code_of(payload: unknown): string {
  const p: any = pyTruthy(payload) ? payload : {}
  if (!isDict(p)) throw new TypeError("object has no attribute 'get'")
  const fields: any = pyTruthy(p.fields) ? p.fields : {}
  if (!isDict(fields)) throw new TypeError("object has no attribute 'get'")
  const radio: any = Object.prototype.hasOwnProperty.call(fields, 'radio') ? fields.radio : {}
  if (!isDict(radio)) throw new TypeError("object has no attribute 'get'")
  return pyStrip(pyTruthy(radio.ads) ? pyStr(radio.ads) : '').toUpperCase()
}

/** The stored order details with the form Ads code replaced (only when they carry one). */
export function with_code(details: unknown, code: string): Record<string, any> {
  const d: Record<string, any> = { ...(pyTruthy(details) ? details as any : {}) }
  const fields = d.fields
  if (isDict(fields) && isDict(fields.radio) && Object.prototype.hasOwnProperty.call(fields.radio, 'ads')) {
    d.fields = { ...fields, radio: { ...fields.radio, ads: code } }
  }
  return d
}

/** The person of the Team who holds the code now, found as the receiving rules find it (ERP codes, the codes
 * CPQC knows and the Team's code table; a code of two people names nobody). null when nobody holds it. */
export async function person_of(ctx: unknown, team: string, code: string): Promise<Record<string, any> | null> {
  const { canonical_code } = await import('../../ads_code_fix.js')
  const { references } = await import('../../webcake_order_attribution.js')
  const right = await canonical_code(team, code)
  const found = new Map<unknown, Record<string, any>>()
  for (const e of (await (references as any)(pyTruthy(ctx) ? ctx : {}, team)) as Record<string, any>[]) {
    const words = pyStrip(pyTruthy(e.code) ? pyStr(e.code) : '').toUpperCase().split(/\s+/).filter(Boolean).join(' ')
    if (words === code || words === right) found.set(e.uuid, e)
  }
  return found.size === 1 ? [...found.values()][0] : null
}

/** Move one counted order to the campaign code's binding. Returns [old key, new key] or null when it no longer
 * qualifies (changed meanwhile, already moved). */
export async function move(team: string, ctx: unknown, pk: string, payload: Record<string, any>, code: string): Promise<[string, string] | null> {
  const { CODE_KEY, CODE_NAME, code_person } = await import('../../ads_code_fix.js')
  const { record_publication } = await import('../../report_publication.js')
  const { digest, only_ads_differs } = await import('../../webcake_webhook.js')
  return atomic(async () => {
    const db = currentDb()
    const row = (await db.query<any>(
      `SELECT uuid::text AS uuid, organization_id, page_id::text AS page_id, display_id, payload, payload_hash, state, review_decision
         FROM crm_domain_webcakewebhookinbox WHERE uuid = $1 FOR UPDATE`, [pk])).rows[0]
    if (!row) throw new Error('WebcakeWebhookInbox matching query does not exist.')
    if (row.state !== 'accepted' || row.review_decision || code_of(row.payload) === code || !(await only_ads_differs(row.payload, payload))) return null
    const source = (await db.query<any>(
      `SELECT id, source_id::text AS source_id, details FROM crm_domain_webcakesourceorder
        WHERE organization_id = $1 AND display_id = $2 AND details -> 'page_id' = to_jsonb($3::text)
        ORDER BY id LIMIT 1 FOR UPDATE`, [row.organization_id, row.display_id, row.page_id])).rows[0]
    const report = source ? (await db.query<any>(
      `SELECT id, date::text AS date, revision, binding_id, order_id::text AS order_id FROM crm_domain_webcakereportorder
        WHERE source_id = $1 AND state = 'accepted' ORDER BY id LIMIT 1 FOR UPDATE`, [source.id])).rows[0] : undefined
    if (!report) return null
    const old = (await db.query<any>(
      `SELECT id, organization_id, page_id::text AS page_id, employee_uuid::text AS employee_uuid, team_uuid::text AS team_uuid,
              date_from::text AS date_from, new_orders_from, price_mode, amount, currency, reporting_enabled, attribution_key
         FROM crm_domain_webcakereportbinding WHERE id = $1`, [report.binding_id])).rows[0]
    const person = await person_of(ctx, team, code)
    // The binding a new order with this code gets: the ERP person who holds it, else the code (ADR-0122/0128).
    const [key, holder]: [string, string] = person
      ? ['employee:' + pyStr(person.uuid), pyStr(person.uuid)]
      : [CODE_KEY + code, code_person(team, code)]
    const bindingSql = `SELECT id, employee_uuid::text AS employee_uuid, team_uuid::text AS team_uuid, attribution_key
      FROM crm_domain_webcakereportbinding WHERE organization_id = $1 AND page_id = $2 AND attribution_key = $3`
    let created = (await db.query<any>(bindingSql, [old.organization_id, old.page_id, key])).rows[0]
    if (!created) {
      created = (await db.query<any>(
        `INSERT INTO crm_domain_webcakereportbinding (organization_id, page_id, employee_uuid, team_uuid, employee_code, date_from,
           new_orders_from, price_mode, amount, currency, reporting_enabled, attribution_key)
         VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12)
         RETURNING id, employee_uuid::text AS employee_uuid, team_uuid::text AS team_uuid, attribution_key`,
        [old.organization_id, old.page_id, pyUUID(holder), old.team_uuid, code, old.date_from, old.new_orders_from,
          old.price_mode, old.amount, old.currency, old.reporting_enabled, key])).rows[0]
    }
    const neu = created
    if (String(neu.id) === String(old.id) || neu.team_uuid !== old.team_uuid || neu.employee_uuid !== holder) {
      return null // nothing written yet: an odd existing binding is left for a person to look at
    }
    const before = { binding: old.attribution_key, code: code_of(row.payload), payload_hash: row.payload_hash, revision: report.revision }
    const revision = report.revision + 1
    const at = now().toISOString()
    await db.query('UPDATE crm_domain_webcakereportorder SET binding_id = $2, revision = $3, updated_at = $4 WHERE id = $1',
      [report.id, neu.id, revision, at])
    await record_publication('webcake', `${source.source_id}:${revision}`, report.date, report.date)
    await db.query('UPDATE crm_domain_webcakesourceorder SET details = $2 WHERE id = $1', [source.id, JSON.stringify(with_code(source.details, code))])
    const name = pyTruthy((person ?? {}).name) ? person!.name : CODE_NAME + code
    const employee = neu.employee_uuid
    if (report.order_id) {
      await db.query('UPDATE crm_domain_order SET employee_uuid = $2, employee_name = $3 WHERE uuid = $1', [report.order_id, employee, name])
    }
    const evidence = async (hash: string, body: unknown) => db.query(
      `INSERT INTO crm_domain_webcakedeliveryevidence (receipt_id, payload_hash, payload, received_at) VALUES ($1, $2, $3, $4)
       ON CONFLICT (receipt_id, payload_hash) DO NOTHING`, [row.uuid, hash, JSON.stringify(body), at])
    await evidence(row.payload_hash, row.payload)
    const payload_hash: string = await digest(payload)
    await db.query('UPDATE crm_domain_webcakewebhookinbox SET payload = $2, payload_hash = $3, employee_uuid = $4 WHERE uuid = $1',
      [row.uuid, JSON.stringify(payload), payload_hash, employee])
    await evidence(payload_hash, payload)
    await db.query(
      `INSERT INTO crm_domain_audit (uuid, actor_uuid, action, kind, object_uuid, before, after, reason, created_at)
       VALUES ($1, $2, $3, 'webcake', $4, $5, $6, $7, $8)`,
      [randomUUID(), ZERO_UUID, ACTION, row.uuid, JSON.stringify(before),
        JSON.stringify({ binding: neu.attribution_key, code, payload_hash, revision }),
        '04/12/2026 người dùng duyệt: đơn POS theo campaign, cả đơn đã tính', at])
    return [before.binding, neu.attribution_key] as [string, string]
  })
}

export async function handle(o: Options): Promise<void> {
  const stdout = outputWrapper(o.stdout)
  let team: string, start: string
  try {
    team = pyUUID(o.team)
    start = pyDateFromIso(o.date_from)
  } catch {
    throw new CommandError('Team UUID hoặc ngày không hợp lệ.')
  }
  if (start < localDate(now()).slice(0, 8) + '01') {
    throw new CommandError('Ngày bắt đầu thuộc tháng đã qua; người dùng chỉ duyệt tính lại tháng hiện tại.')
  }
  const config = await pos_orders.team_config(team)
  if (config === null) throw new CommandError('Team chưa có khóa nhận đơn.')
  const db = currentDb()
  const connection = (await db.query<{ field_map: any }>(
    'SELECT field_map FROM crm_domain_posconnection WHERE team_uuid = $1 ORDER BY team_uuid LIMIT 1', [team])).rows[0]
  const field_map = connection ? connection.field_map : {}
  const first = hcmMidnightMs(start), nowMs = now().getTime()
  const firstUs = BigInt(first) * 1000n
  const hits: [string, Record<string, any>][] = []
  const moves: [string, Record<string, any>, string, string][] = []
  const kept = new Map<string, number>(), days = new Map<string, number>()
  let decided = 0, missing = 0
  const shops = (await db.query<{ shop_id: string; key_id: string }>(
    'SELECT shop_id, key_id::text AS key_id FROM crm_domain_posshop WHERE team_uuid = $1 AND enabled AND key_id IS NOT NULL', [team])).rows
  for (const shop of shops) {
    const key = await pos_client.read_key(shop.key_id)
    if (!key) {
      stdout.write(`Shop ${shop.shop_id}: không đọc được khóa, bỏ qua.`)
      continue
    }
    // Only the small payload of an order the campaign names is kept (the history worker has 256 MB).
    const newest = new Map<string, [string, Record<string, any>]>()
    for (let at = first; at < nowMs; at += WINDOW) {
      for await (const order of pos_client.iter_orders(key, shop.shop_id, at / 1000, Math.min(at + WINDOW, nowMs) / 1000, null)) {
        const oid = pyStr(order.id)
        const moment = pos_orders.created_at(order)
        const [payload, reason] = moment === null || instantUs(moment) < firstUs
          ? [null, 'old'] : await pos_orders.to_payload(order, shop.shop_id, field_map, team)
        const code = reason ? '' : await pos_orders.campaign_code(team, payload!.location ?? null)
        if (!code || code_of(payload) !== code) {
          newest.delete(oid) // the last version read wins; the form's own Ads field decides
          continue
        }
        newest.set(oid, [code, payload!])
      }
    }
    for (const [code, payload] of newest.values()) {
      const row = (await db.query<any>(
        `SELECT uuid::text AS uuid, payload, state, review_decision, source_day::text AS source_day FROM crm_domain_webcakewebhookinbox
          WHERE team_uuid = $1 AND display_id = $2 ORDER BY uuid LIMIT 1`, [team, payload.display_id])).rows[0]
      if (!row) {
        missing += 1
        continue
      }
      const old = code_of(row.payload)
      if (old === code) continue
      const { only_ads_differs } = await import('../../webcake_webhook.js')
      if (row.review_decision) decided += 1
      else if (row.state === 'accepted' && await only_ads_differs(row.payload, payload)) {
        moves.push([row.uuid, payload, code, `${old || 'trống'} → ${code}`])
      } else if (row.state === 'accepted') bump(kept, `${old || 'trống'} → ${code}`)
      else {
        hits.push([shop.shop_id, payload])
        bump(days, row.source_day === null ? 'None' : row.source_day)
      }
    }
  }
  for (const [day, n] of [...days.entries()].sort(([a], [b]) => pyStrCmp(a, b))) stdout.write(`${day}: ${n} đơn chưa tính`)
  if (moves.length) {
    const groups = new Map<string, number>()
    for (const m of moves) bump(groups, m[3])
    stdout.write('Đã tính, chuyển người: ' + mostCommon(groups).map(([k, n]) => `${k} ${n}`).join(', '))
  }
  if (kept.size) stdout.write('Đã tính, đơn có thay đổi khác nên giữ nguyên: ' + mostCommon(kept).map(([k, n]) => `${k} ${n}`).join(', '))
  if (decided) stdout.write(`Người duyệt đã quyết, giữ nguyên: ${decided} đơn`)
  if (missing) stdout.write(`Chưa có trong CRM (bộ đọc POS sẽ tự nhận): ${missing} đơn`)
  stdout.write(`Tổng: ${hits.length} đơn đọc lại, ${moves.length} đơn chuyển người` + (o.commit ? '' : ' (chạy thử, chưa ghi gì)'))
  if (!o.commit) return
  let done = 0, moved = 0
  for (const [shop_id, payload] of hits) {
    try {
      await pos_orders.ingest(config, payload, shop_id)
      done += 1
    } catch (e) {
      if (isDrfValidationError(e)) continue // refused by the receiving rules; the receiving path already audits it
      throw e
    }
  }
  const { authorize } = await import('../../webcake_sync.js')
  const { for_page } = await import('../../webcake_webhook.js')
  const people = new Map<string, unknown>()
  for (const [pk, payload, code] of moves) {
    const found = (await db.query<{ page_id: string }>(
      'SELECT page_id::text AS page_id FROM crm_domain_webcakewebhookinbox WHERE uuid = $1', [pk])).rows[0]
    if (!found) throw new Error('WebcakeWebhookInbox matching query does not exist.')
    const page = found.page_id
    if (!people.has(page)) {
      const c = await for_page(config, page)
      people.set(page, c ? await authorize(c) : null)
    }
    if (people.get(page) === null) continue // the page is not a receiving page of the Team any more
    moved += (await move(team, people.get(page), pk, payload, code)) ? 1 : 0
  }
  stdout.write(`Đã đọc lại ${done} đơn, đã chuyển ${moved} đơn.`)
}

// Port of crm_domain/management/commands/fix_pos_minor_units.py.
// 03/12/2026 (user: "Sửa và tính lại"): THB and MYR orders read from Pancake POS before the fix were counted 100 times
// too high (POS gives those shops' money in 1/100, see pos_orders.MINOR_UNITS).
//
// For one Team, from a day of the current month, every POS order whose priced text CRM wrote from the POS amount
// ('Buy N "…" = 47000 THB + Free Shipping') is corrected in each place that keeps the money: the receipt (its payload,
// so the next POS read is the same order and not a conflict, and its normalized price), the source order and the report
// row (amount, revision, publication). Only receipts last received before --before are touched (the POS reader is
// stopped while this runs), and a receipt already corrected is never corrected twice. Dry run by default; --commit
// writes. A day of a closed month needs --allow-closed-month (user, 03/12/2026: "Sửa cả tháng 11" for Malaysia
// 26–30/11). Phones and names are never read or printed.
import { randomUUID } from 'node:crypto'
import { atomic, currentDb, localDate, now } from '@mrerp/core'
import { pyDecimalFormatG, pyDictReprStrInt, bump } from '../../../../../core/src/extra/crm-pos-b-py.js'
import { pyDatetimeFromIso } from '../../../../../core/src/extra/crm-sales-py.js'
import { PyDecimal } from '../../../../../core/src/extra/crm-sheet-a-pydecimal.js'
import { pyDateFromIso } from '../../../../../core/src/extra/crm-sheet-a-pyio.js'
import { CommandError, type CommandOutput, outputWrapper } from '../../../../../core/src/extra/crm-webcake-a-command.js'
import { pyStr, pyStrCmp, pyTruthy, pyUUID } from '../../../../../core/src/extra/crm-webcake-a-py.js'
import { instantUs } from '../../ladipage.js'
import { MINOR_UNITS, whole_units } from '../../pos_orders.js'

export const ACTION = 'pos_minor_units.fixed'
// The old POS reader (money in 1/100) was stopped on prod at this moment (backup-minor-20261203/before.txt); every read
// after it is already in whole units. A receipt is corrected only when its stored payload came from a read before it
// (the 03/12 Thai dry run showed new whole-unit orders would otherwise be divided a second time).
export const OLD_READER_UNTIL = new Date('2026-12-03T03:31:56+00:00')
// Exactly the text pos_orders.to_delivery writes from a POS amount: quoted item names (a form's own wording is left alone).
// Python's `$` also matches before a final newline.
export const GENERATED = /^(Buy \p{Nd}+ (?:"[^"]*" )+= )(\p{Nd}+(?:\.\p{Nd}+)?)( ([A-Z]{3}) \+ Free Shipping)(?=\n?$)/u

export const help = 'Correct THB/MYR POS orders counted 100 times too high (dry run unless --commit).'

export interface Options {
  team: string
  /** --from (dest date_from), YYYY-MM-DD, not before this month */
  date_from: string
  /** ISO time; receipts last received after it are left alone (default: now) */
  before?: string | null
  commit?: boolean
  /** Only with the user's own approval. */
  allow_closed_month?: boolean
  stdout?: CommandOutput
}

const ZERO_UUID = '00000000-0000-0000-0000-000000000000'

export type Fix = [PyDecimal, PyDecimal, string]

/** [old amount, new amount, new text] for a priced text CRM wrote from a THB/MYR POS amount, else null. */
export function corrected(text: unknown): Fix | null {
  const match = GENERATED.exec(pyTruthy(text) ? pyStr(text) : '')
  if (!match || !Object.prototype.hasOwnProperty.call(MINOR_UNITS, match[4])) return null
  const old = PyDecimal.of(match[2])
  const neu = whole_units(old, match[4]) as PyDecimal
  return [old, neu, `${match[1]}${pyDecimalFormatG(neu)}${match[3]}`]
}

/** [corrected payload, [old, new, new text], old text] for a receipt whose priced text needs correcting, else null. */
export function fixed_payload(payload: unknown): [Record<string, any>, Fix, string] | null {
  const p: any = pyTruthy(payload) ? payload : {}
  const fields: Record<string, any> = { ...(pyTruthy(p.fields) ? p.fields : {}) }
  const radio: Record<string, any> = { ...(pyTruthy(fields.radio) ? fields.radio : {}) }
  const fix = corrected(radio.goi ?? null)
  if (!fix) return null
  const old_text = radio.goi
  radio.goi = fix[2]
  fields.radio = radio
  return [{ ...(payload as any), fields }, fix, old_text]
}

export async function read_by_old_reader(row: { uuid: string; payload_hash: string }): Promise<boolean> {
  const read = (await currentDb().query<{ received_at: Date | string }>(
    `SELECT received_at FROM crm_domain_webcakedeliveryevidence WHERE receipt_id = $1 AND payload_hash = $2 ORDER BY id LIMIT 1`,
    [row.uuid, row.payload_hash])).rows[0]
  return Boolean(read && new Date(read.received_at as any).getTime() <= OLD_READER_UNTIL.getTime())
}

/** An accepted receipt marked content_conflict only because POS was read again in whole units after the fix: its
 * newest POS read is exactly the corrected order (the 4 Malaysia orders of 28–30/11). Any other change stays a conflict. */
export async function conflict_only_from_scale(row: { uuid: string; state: string; reason: string }, new_hash: string): Promise<boolean> {
  if (row.state !== 'accepted' || row.reason !== 'content_conflict') return false
  const latest = (await currentDb().query<{ payload_hash: string }>(
    'SELECT payload_hash FROM crm_domain_webcakedeliveryevidence WHERE receipt_id = $1 ORDER BY id DESC LIMIT 1', [row.uuid])).rows[0]
  return Boolean(latest && latest.payload_hash === new_hash)
}

export function fix_normalized(normalized: unknown, old_text: string, old: PyDecimal, neu: PyDecimal, new_text: string): Record<string, any> {
  const n: Record<string, any> = { ...(pyTruthy(normalized) ? normalized as any : {}) }
  if (n.combo === old_text) n.combo = new_text
  const amount = n.amount
  if (!(amount === undefined || amount === null || amount === '') && PyDecimal.of(pyStr(amount)).eq(old)) n.amount = neu.toString()
  return n
}

export async function handle(o: Options): Promise<void> {
  const stdout = outputWrapper(o.stdout)
  let team: string, start: string, beforeUs: bigint
  try {
    team = pyUUID(o.team)
    start = pyDateFromIso(o.date_from)
    if (o.before) {
      const parsed = pyDatetimeFromIso(o.before)
      if (parsed === null) throw new Error('ValueError')
      if (parsed.offset === null) {
        beforeUs = -1n
      } else {
        beforeUs = instantUs(parsed)
      }
    } else {
      beforeUs = BigInt(now().getTime()) * 1000n
    }
  } catch {
    throw new CommandError('Team UUID, ngày hoặc giờ không hợp lệ.')
  }
  if (beforeUs === -1n) throw new CommandError('--before cần có múi giờ.')
  if (start < localDate(now()).slice(0, 8) + '01' && !o.allow_closed_month) {
    throw new CommandError('Ngày bắt đầu thuộc tháng đã qua; người dùng chỉ duyệt tính lại tháng hiện tại.')
  }
  const db = currentDb()
  const beforeIso = new Date(Number(beforeUs / 1000n)).toISOString().slice(0, 19) + '.' + String(beforeUs % 1_000_000n).padStart(6, '0') + '+00:00'
  const rows = (await db.query<any>(
    `SELECT uuid::text AS uuid, payload, payload_hash, source_day::text AS source_day, state FROM crm_domain_webcakewebhookinbox
      WHERE team_uuid = $1 AND source_day >= $2 AND last_trace_id LIKE 'pos-%' AND last_received_at <= $3::timestamptz
        AND NOT (uuid IN (SELECT object_uuid FROM crm_domain_audit WHERE action = $4))
      ORDER BY source_day ASC, uuid ASC`, [team, start, beforeIso, ACTION])).rows
  const hits: [string, Fix][] = []
  for (const row of rows) {
    const p: any = pyTruthy(row.payload) ? row.payload : {}
    const fields: any = pyTruthy(p.fields) ? p.fields : {}
    const radio: any = pyTruthy(fields.radio) ? fields.radio : {}
    const fix = corrected(radio.goi ?? null)
    if (fix && await read_by_old_reader(row)) hits.push([row.uuid, fix])
  }
  const days = new Map<string, [number, number, Map<string, [PyDecimal, PyDecimal]>]>()
  const states = new Map<string, number>()
  let conflicts = 0
  for (const [pk, [old, neu]] of hits) {
    const { digest } = await import('../../webcake_webhook.js')
    const row = (await db.query<any>(
      `SELECT uuid::text AS uuid, source_day::text AS source_day, state, reason, normalized, payload
         FROM crm_domain_webcakewebhookinbox WHERE uuid = $1`, [pk])).rows[0]
    if (!row) throw new Error('WebcakeWebhookInbox matching query does not exist.')
    const dayKey = row.source_day === null ? 'None' : row.source_day
    if (!days.has(dayKey)) days.set(dayKey, [0, 0, new Map()])
    const day = days.get(dayKey)!
    day[0] += 1
    bump(states, row.state)
    conflicts += (await conflict_only_from_scale(row, await digest(fixed_payload(row.payload)![0]))) ? 1 : 0
    if (row.state === 'accepted') {
      day[1] += 1
      const n: any = pyTruthy(row.normalized) ? row.normalized : {}
      const currency = pyTruthy(n.currency) ? n.currency : '?'
      if (!day[2].has(currency)) day[2].set(currency, [PyDecimal.of(0), PyDecimal.of(0)])
      const money = day[2].get(currency)!
      money[0] = money[0].add(old)
      money[1] = money[1].add(neu)
    }
  }
  for (const [day, [n, counted, money]] of [...days.entries()].sort(([a], [b]) => pyStrCmp(a, b))) {
    stdout.write(`${day}: ${n} đơn (${counted} đã tính) · ` + [...money.entries()].sort(([a], [b]) => pyStrCmp(a, b))
      .map(([k, [a, b]]) => `${k} ${a.toString()} → ${b.toString()}`).join(', '))
  }
  stdout.write(`Tổng: ${hits.length} đơn ` + pyDictReprStrInt(states) + `, ${conflicts} đơn bỏ "nội dung khác"`
    + (o.commit ? '' : ' (chạy thử, chưa ghi gì)'))
  if (!o.commit || !hits.length) return
  const { record_publication } = await import('../../report_publication.js')
  const { digest } = await import('../../webcake_webhook.js')
  let fixed = 0, reports = 0, cleared = 0
  for (const [pk] of hits) {
    await atomic(async () => {
      const row = (await currentDb().query<any>(
        `SELECT uuid::text AS uuid, organization_id, page_id::text AS page_id, display_id, payload, payload_hash, state, reason, normalized
           FROM crm_domain_webcakewebhookinbox WHERE uuid = $1 FOR UPDATE`, [pk])).rows[0]
      if (!row) throw new Error('WebcakeWebhookInbox matching query does not exist.')
      if ((await currentDb().query('SELECT 1 FROM crm_domain_audit WHERE action = $1 AND object_uuid = $2 LIMIT 1', [ACTION, row.uuid])).rows.length) return
      const found = fixed_payload(row.payload)
      if (!found || !(await read_by_old_reader(row))) return
      const [payload, [old, neu, text], old_text] = found
      const before = { payload_hash: row.payload_hash, amount: old.toString(), reason: row.reason }
      row.payload = payload
      row.payload_hash = await digest(payload)
      row.normalized = fix_normalized(row.normalized, old_text, old, neu, text)
      const xdb = currentDb()
      await xdb.query('UPDATE crm_domain_webcakewebhookinbox SET payload = $2, payload_hash = $3, normalized = $4 WHERE uuid = $1',
        [row.uuid, JSON.stringify(row.payload), row.payload_hash, JSON.stringify(row.normalized)])
      const source = (await xdb.query<any>(
        `SELECT id, source_id::text AS source_id, details FROM crm_domain_webcakesourceorder
          WHERE organization_id = $1 AND display_id = $2 AND details -> 'page_id' = to_jsonb($3::text)
          ORDER BY id LIMIT 1 FOR UPDATE`, [row.organization_id, row.display_id, row.page_id])).rows[0]
      let report: any = null
      if (source) {
        const details: Record<string, any> = { ...(pyTruthy(source.details) ? source.details : {}) }
        if (pyTruthy(details.normalized)) {
          details.normalized = fix_normalized(details.normalized, old_text, old, neu, text)
          await xdb.query('UPDATE crm_domain_webcakesourceorder SET details = $2 WHERE id = $1', [source.id, JSON.stringify(details)])
        }
        report = (await xdb.query<any>(
          `SELECT id, amount, revision, state, reason, date::text AS date FROM crm_domain_webcakereportorder
            WHERE source_id = $1 ORDER BY id LIMIT 1 FOR UPDATE`, [source.id])).rows[0] ?? null
        if (report && report.amount !== null && PyDecimal.of(String(report.amount)).eq(old)) {
          report.revision += 1
          await xdb.query('UPDATE crm_domain_webcakereportorder SET amount = $2, revision = $3, updated_at = $4 WHERE id = $1',
            [report.id, neu.toString(), report.revision, now().toISOString()])
          if (report.state === 'accepted') {
            await record_publication('webcake', `${source.source_id}:${report.revision}`, report.date, report.date)
          }
          reports += 1
        }
      }
      // The receipt takes back the reason its counted report row has (form_submitted), as before the re-read.
      if (report && report.state === 'accepted' && await conflict_only_from_scale(row, row.payload_hash)) {
        row.reason = report.reason
        await xdb.query('UPDATE crm_domain_webcakewebhookinbox SET reason = $2 WHERE uuid = $1', [row.uuid, row.reason])
        cleared += 1
      }
      await xdb.query(
        `INSERT INTO crm_domain_audit (uuid, actor_uuid, action, kind, object_uuid, before, after, reason, created_at)
         VALUES ($1, $2, $3, 'webcake', $4, $5, $6, $7, $8)`,
        [randomUUID(), ZERO_UUID, ACTION, row.uuid, JSON.stringify(before), JSON.stringify({
          payload_hash: row.payload_hash, amount: neu.toString(), reason: row.reason, report: report ? String(report.id) : '',
        }), '03/12/2026 người dùng duyệt: tiền POS THB/MYR chia 100', now().toISOString()])
      fixed += 1
    })
  }
  stdout.write(`Đã sửa ${fixed} đơn nhận, ${reports} dòng báo cáo, ${cleared} đơn bỏ "nội dung khác".`)
}

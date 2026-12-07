// Port of crm_domain/management/commands/apply_utm_nicknames.py.
// ADR-0127 (user 03/12/2026: "theo cả bảng biệt danh"): POS orders read before the nickname rule and dropped as
// "form thiếu mã Ads" although their link names someone by a nickname ('187👘77', '4Dtu01', 'H1') are checked again.
//
// For one Team, from a day of the current month: every POS receipt excluded as ads_code_missing_excluded, never decided
// by a reviewer, whose link now gives a nickname, gets that nickname as its Ads code exactly as the POS reader writes it
// today (so the next POS read is the same order, not a change) and waits to be processed again like a new order. Then
// the usual rules decide: a repeat or a blacklisted phone is still dropped, a nickname nobody holds counts for the Team
// under "Nhân sự mới · NICKNAME" (ADR-0122). Dry run by default; --commit writes. Phones and names are never printed.
import { randomUUID } from 'node:crypto'
import { atomic, currentDb, localDate, now } from '@mrerp/core'
import { bump, mostCommon } from '../../../../../core/src/extra/crm-pos-b-py.js'
import { pyDateFromIso } from '../../../../../core/src/extra/crm-sheet-a-pyio.js'
import { CommandError, type CommandOutput, outputWrapper } from '../../../../../core/src/extra/crm-webcake-a-command.js'
import { isDict, pyStrCmp, pyTruthy, pyUUID } from '../../../../../core/src/extra/crm-webcake-a-py.js'
import { utm_code } from '../../pos_orders.js'

export const ACTION = 'utm_nickname.applied'

export const help = 'Check again POS orders dropped for a missing Ads code whose link gives a nickname (dry run unless --commit).'

export interface Options {
  team: string
  /** --from (dest date_from), YYYY-MM-DD, not before this month */
  date_from: string
  commit?: boolean
  stdout?: CommandOutput
}

const ZERO_UUID = '00000000-0000-0000-0000-000000000000'

/** The payload with the form Ads code set to `code`, or null when the form already has one. */
export function with_code(payload: unknown, code: string): Record<string, any> | null {
  const p: Record<string, any> = { ...(pyTruthy(payload) ? payload as any : {}) }
  const fields: Record<string, any> = { ...(pyTruthy(p.fields) ? p.fields : {}) }
  const radio: Record<string, any> = { ...(pyTruthy(fields.radio) ? fields.radio : {}) }
  const ads = radio.ads
  if (!(ads === undefined || ads === null || ads === '')) return null
  radio.ads = code
  fields.radio = radio
  p.fields = fields
  return p
}

function locationOf(payload: unknown): unknown {
  const p: any = pyTruthy(payload) ? payload : {}
  return isDict(p) ? p.location ?? null : null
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
  const rows = (await currentDb().query<{ uuid: string; payload: any; source_day: string; review_decision: string }>(
    `SELECT uuid::text AS uuid, payload, source_day::text AS source_day, review_decision FROM crm_domain_webcakewebhookinbox
      WHERE team_uuid = $1 AND source_day >= $2 AND state = 'excluded' AND reason = 'ads_code_missing_excluded'
        AND last_trace_id LIKE 'pos-%'
      ORDER BY source_day ASC, uuid ASC`, [team, start])).rows
  const hits: string[] = []
  const days = new Map<string, number>(), words = new Map<string, number>()
  for (const row of rows) {
    if (row.review_decision) continue
    const code = utm_code(locationOf(row.payload))
    if (code && with_code(row.payload, code) !== null) {
      hits.push(row.uuid)
      bump(days, row.source_day)
      bump(words, code)
    }
  }
  for (const [day, n] of [...days.entries()].sort(([a], [b]) => pyStrCmp(a, b))) stdout.write(`${day}: ${n} đơn`)
  stdout.write('Biệt danh: ' + mostCommon(words, 20).map(([w, n]) => `${w} ${n}`).join(', '))
  stdout.write(`Tổng: ${hits.length} đơn` + (o.commit ? '' : ' (chạy thử, chưa ghi gì)'))
  if (!o.commit || !hits.length) return
  const { digest } = await import('../../webcake_webhook.js')
  let done = 0
  for (const pk of hits) {
    await atomic(async () => {
      const db = currentDb()
      const row = (await db.query<any>(
        `SELECT uuid::text AS uuid, payload, payload_hash, state, reason, review_decision
           FROM crm_domain_webcakewebhookinbox WHERE uuid = $1 FOR UPDATE`, [pk])).rows[0]
      if (!row) throw new Error('WebcakeWebhookInbox matching query does not exist.')
      if (row.state !== 'excluded' || row.reason !== 'ads_code_missing_excluded' || row.review_decision) return
      const code = utm_code(locationOf(row.payload))
      const payload = code ? with_code(row.payload, code) : null
      if (payload === null) return
      const before = { payload_hash: row.payload_hash, state: row.state, reason: row.reason }
      const payload_hash: string = await digest(payload)
      const at = now().toISOString()
      await db.query(
        `UPDATE crm_domain_webcakewebhookinbox SET payload = $2, payload_hash = $3, state = 'pending', reason = 'received',
           next_attempt_at = $4 WHERE uuid = $1`, [row.uuid, JSON.stringify(payload), payload_hash, at])
      await db.query(
        `INSERT INTO crm_domain_audit (uuid, actor_uuid, action, kind, object_uuid, before, after, reason, created_at)
         VALUES ($1, $2, $3, 'webcake', $4, $5, $6, $7, $8)`,
        [randomUUID(), ZERO_UUID, ACTION, row.uuid, JSON.stringify(before), JSON.stringify({ payload_hash, ads: code }),
          '03/12/2026 người dùng duyệt: biệt danh trên link là mã Ads (ADR-0127)', at])
      done += 1
    })
  }
  stdout.write(`Đã đưa ${done} đơn về chờ xử lý lại.`)
}

// ADR-0148 (user 09/12/2026: "Cả tháng 12"): apply the page holders to the orders of the current month, for one Team.
//
// - A counted order whose form had no Ads code or a code nobody of the Team holds in ERP (counted under the code,
//   "Chưa nhận diện"), never decided by a reviewer, on a page that has a holder working in the Team, is moved in one
//   transaction to the holder's binding on the same page: the money and the day stay, the report row gets a new
//   revision and the day is published again. Audited (page_owner.moved).
// - An order dropped as "form thiếu mã Ads" (ads_code_missing_excluded) on such a page goes back to the queue and
//   the usual rules decide it again (a repeat or a blacklisted phone is still dropped). Audited (page_owner.requeued).
//
// Current month only. Dry run by default; --commit writes. Phones and names are never printed.
import { randomUUID } from 'node:crypto'
import { atomic, currentDb, localDate, now } from '@mrerp/core'
import { bump } from '../../../../../core/src/extra/crm-pos-b-py.js'
import { pyDateFromIso } from '../../../../../core/src/extra/crm-sheet-a-pyio.js'
import { CommandError, type CommandOutput, outputWrapper } from '../../../../../core/src/extra/crm-webcake-a-command.js'
import { pyStr, pyStrCmp, pyUUID } from '../../../../../core/src/extra/crm-webcake-a-py.js'

export const MOVED = 'page_owner.moved'
export const REQUEUED = 'page_owner.requeued'
const ZERO_UUID = '00000000-0000-0000-0000-000000000000'
const REASON = '09/12/2026 người dùng duyệt: đơn không mã hoặc mã không ai giữ tính cho người giữ page, cả tháng 12 (ADR-0148)'

export const help = 'Apply page holders to this month\'s orders (ADR-0148); dry run unless --commit.'

export interface Options {
  team: string
  /** --from, YYYY-MM-DD, not before this month */
  date_from: string
  commit?: boolean
  stdout?: CommandOutput
  /** Test hook: the ERP context of the Team (default: team_automation). */
  ctx?: any
}

async function context(team: string): Promise<any> {
  const { team_actors, team_automation } = await import('../../automation_context.js')
  const actors = await team_actors(team)
  if (!actors.length) throw new CommandError('Team chưa có người cấu hình CRM để đọc ERP.')
  return team_automation(actors[0], team)
}

/** {employee uuid: person} of people working in the Team now. */
function staff(ctx: any, team: string): Map<string, any> {
  return new Map((ctx?.employees ?? []).filter((e: any) => pyStr(e.team_uuid ?? null) === team).map((e: any) => [pyStr(e.uuid), e]))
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
  const { holder_of, page_of } = await import('../../page_owner.js')
  const { references } = await import('../../webcake_order_attribution.js')
  const ctx = o.ctx ?? await context(team)
  const people = staff(ctx, team)
  const refs = await references(ctx, team)
  const held = new Set(refs.map(e => String(e.code ?? '').trim().toUpperCase()).filter(Boolean))
  const code_of = (uuid: string) => String(refs.filter(e => pyStr(e.uuid) === uuid).at(-1)?.code ?? '')
  const db = currentDb()
  const rows = (await db.query<any>(
    `SELECT i.uuid::text AS uuid, i.payload, i.source_day::text AS source_day, i.state, i.reason, b.attribution_key
       FROM crm_domain_webcakewebhookinbox i
       LEFT JOIN crm_domain_webcakesourceorder s ON s.organization_id = i.organization_id AND s.display_id = i.display_id
             AND s.details -> 'page_id' = to_jsonb(i.page_id::text)
       LEFT JOIN crm_domain_webcakereportorder r ON r.source_id = s.id AND r.state = 'accepted'
       LEFT JOIN crm_domain_webcakereportbinding b ON b.id = r.binding_id
      WHERE i.team_uuid = $1 AND i.source_day >= $2 AND COALESCE(i.review_decision::text, '') IN ('', 'null', '{}')
        AND ((i.state = 'accepted' AND b.attribution_key LIKE 'code:%')
          OR (i.state = 'excluded' AND i.reason = 'ads_code_missing_excluded'))
      ORDER BY i.source_day, i.uuid`, [team, start])).rows
  const moves: [string, string][] = [], requeues: string[] = []
  const days = new Map<string, number>(), who = new Map<string, number>()
  for (const r of rows) {
    const holder = await holder_of(team, page_of(r.payload))
    if (!holder || !people.has(holder)) continue
    if (r.state === 'accepted') {
      const code = String(r.attribution_key).slice('code:'.length).trim().toUpperCase()
      if (held.has(code)) continue // a code someone holds in ERP wins over the page
      moves.push([r.uuid, holder])
    } else requeues.push(r.uuid)
    bump(days, r.source_day)
    bump(who, code_of(holder) || holder.slice(0, 8))
  }
  for (const [day, n] of [...days.entries()].sort(([a], [b]) => pyStrCmp(a, b))) stdout.write(`${day}: ${n} đơn`)
  stdout.write('Người giữ page: ' + [...who.entries()].map(([k, n]) => `${k} ${n}`).join(', '))
  stdout.write(`Chuyển đơn đã tính: ${moves.length} · Đưa lại hàng chờ: ${requeues.length}` + (o.commit ? '' : ' (chạy thử, chưa ghi gì)'))
  if (!o.commit) return
  let moved = 0, queued = 0
  for (const [pk, holder] of moves) if (await move(pk, holder, { name: people.get(holder).name, code: code_of(holder) })) moved += 1
  for (const pk of requeues) if (await requeue(pk)) queued += 1
  stdout.write(`Đã chuyển ${moved} đơn, đưa lại hàng chờ ${queued} đơn.`)
}

async function audit(db: any, action: string, object: string, before: unknown, after: unknown, at: string) {
  await db.query(`INSERT INTO crm_domain_audit (uuid, actor_uuid, action, kind, object_uuid, before, after, reason, created_at)
    VALUES ($1, $2, $3, 'webcake', $4, $5, $6, $7, $8)`,
  [randomUUID(), ZERO_UUID, action, object, JSON.stringify(before), JSON.stringify(after), REASON, at])
}

/** Move one counted order to the holder's binding on its page. False when it no longer qualifies. */
export async function move(pk: string, holder: string, person: any): Promise<boolean> {
  const { record_publication } = await import('../../report_publication.js')
  return atomic(async () => {
    const db = currentDb()
    const row = (await db.query<any>(
      `SELECT uuid::text AS uuid, organization_id, page_id::text AS page_id, display_id, state, review_decision
         FROM crm_domain_webcakewebhookinbox WHERE uuid = $1 FOR UPDATE`, [pk])).rows[0]
    if (!row || row.state !== 'accepted' || row.review_decision) return false
    const source = (await db.query<any>(
      `SELECT id, source_id::text AS source_id FROM crm_domain_webcakesourceorder
        WHERE organization_id = $1 AND display_id = $2 AND details -> 'page_id' = to_jsonb($3::text) ORDER BY id LIMIT 1 FOR UPDATE`,
      [row.organization_id, row.display_id, row.page_id])).rows[0]
    const report = source ? (await db.query<any>(
      `SELECT id, date::text AS date, revision, binding_id, order_id::text AS order_id FROM crm_domain_webcakereportorder
        WHERE source_id = $1 AND state = 'accepted' ORDER BY id LIMIT 1 FOR UPDATE`, [source.id])).rows[0] : undefined
    if (!report) return false
    const old = (await db.query<any>(
      `SELECT id, organization_id, page_id::text AS page_id, team_uuid::text AS team_uuid, date_from, new_orders_from, price_mode,
              amount, currency, reporting_enabled, attribution_key FROM crm_domain_webcakereportbinding WHERE id = $1`, [report.binding_id])).rows[0]
    if (!old || !String(old.attribution_key).startsWith('code:')) return false
    const key = 'employee:' + holder
    const code = String(person?.code ?? '')
    let neu = (await db.query<any>(`SELECT id, employee_uuid::text AS employee_uuid, team_uuid::text AS team_uuid FROM crm_domain_webcakereportbinding
      WHERE organization_id = $1 AND page_id = $2 AND attribution_key = $3`, [old.organization_id, old.page_id, key])).rows[0]
    if (!neu) {
      neu = (await db.query<any>(`INSERT INTO crm_domain_webcakereportbinding (organization_id, page_id, employee_uuid, team_uuid, employee_code,
          date_from, new_orders_from, price_mode, amount, currency, reporting_enabled, attribution_key)
        VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12)
        RETURNING id, employee_uuid::text AS employee_uuid, team_uuid::text AS team_uuid`,
      [old.organization_id, old.page_id, holder, old.team_uuid, code, old.date_from, old.new_orders_from, old.price_mode, old.amount,
        old.currency, old.reporting_enabled, key])).rows[0]
    }
    if (String(neu.id) === String(old.id) || neu.team_uuid !== old.team_uuid || neu.employee_uuid !== holder) return false
    const revision = report.revision + 1
    const at = now().toISOString()
    await db.query('UPDATE crm_domain_webcakereportorder SET binding_id = $2, revision = $3, updated_at = $4 WHERE id = $1', [report.id, neu.id, revision, at])
    await record_publication('webcake', `${source.source_id}:${revision}`, report.date, report.date)
    if (report.order_id) {
      await db.query('UPDATE crm_domain_order SET employee_uuid = $2, employee_name = $3 WHERE uuid = $1', [report.order_id, holder, String(person?.name ?? '')])
    }
    await db.query('UPDATE crm_domain_webcakewebhookinbox SET employee_uuid = $2 WHERE uuid = $1', [row.uuid, holder])
    await audit(db, MOVED, row.uuid, { binding: old.attribution_key, revision: report.revision }, { binding: key, revision }, at)
    return true
  })
}

/** Put one order dropped for a missing Ads code back in the queue. False when it no longer qualifies. */
export async function requeue(pk: string): Promise<boolean> {
  return atomic(async () => {
    const db = currentDb()
    const row = (await db.query<any>(`SELECT uuid::text AS uuid, state, reason, review_decision FROM crm_domain_webcakewebhookinbox
      WHERE uuid = $1 FOR UPDATE`, [pk])).rows[0]
    if (!row || row.state !== 'excluded' || row.reason !== 'ads_code_missing_excluded' || row.review_decision) return false
    const at = now().toISOString()
    await db.query(`UPDATE crm_domain_webcakewebhookinbox SET state = 'pending', reason = 'received', next_attempt_at = $2 WHERE uuid = $1`, [row.uuid, at])
    await audit(db, REQUEUED, row.uuid, { state: row.state, reason: row.reason }, { state: 'pending', reason: 'received' }, at)
    return true
  })
}

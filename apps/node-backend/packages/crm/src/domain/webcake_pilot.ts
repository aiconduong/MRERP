// crm_domain/webcake_pilot.py — Explicitly bound pull order -> isolated test ledger; no business sales writes.
import { atomic, currentDb, now } from '@mrerp/core'
import { pyIsoUtc } from '../../../core/src/extra/crm-facebook-helpers.js'
import { pyEqual } from '../../../core/src/extra/crm-sales-py.js'
import { PyDecimal } from '../../../core/src/extra/crm-sheet-a-pydecimal.js'
import { isDict, pyStr, pyTruthy, pyUUID } from '../../../core/src/extra/crm-webcake-a-py.js'
import { dateText, isoOf } from '../../../core/src/extra/crm-webcake-c-time.js'
import { WebcakeTestReceipt_defaults, create, save } from './models.js'
import type { SourceValues } from './webcake_sync.js'

/** Python ValueError raised by the pilot checks. */
class ValueError extends Error {
  constructor(msg: string) { super(msg); this.name = 'ValueError' }
}

const has = (o: Record<string, any>, k: string) => Object.prototype.hasOwnProperty.call(o, k)
const getOr = (o: Record<string, any>, k: string, d: unknown = null) => (has(o, k) ? o[k] : d)

export async function apply_pilot(c: Record<string, any>, received: Map<string, SourceValues>, ctx: Record<string, any>): Promise<void> {
  const binding = c.sales_pilot
  if (!binding) return
  const sid = pyUUID(binding.source_uuid)
  const source = received.get(sid)
  if (source === undefined) return // Missing source is not proof of deletion or acceptance.
  const d = source.details
  if (!source.known_test || !pyEqual(getOr(d, 'page_id'), binding.page_id) || source.display_id !== binding.display_id) {
    throw new ValueError('pilot_source_mismatch')
  }
  if (!['ceo', 'leader'].includes(ctx.role) || !((ctx.employees ?? []) as any[]).some(
    e => e.uuid === binding.employee_uuid && e.team_uuid === c.team_uuid)) {
    throw new ValueError('pilot_permission_denied')
  }
  const amount = PyDecimal.of(binding.amount)
  if (binding.currency !== 'VND' || !amount.isFinite() || amount.le(0)) throw new ValueError('pilot_invalid_price')
  const pc = { ...binding, team_uuid: c.team_uuid, actor_uuid: c.actor_uuid }
  const payload = { display_id: source.display_id, inserted_at: isoOf(source.source_created_at),
    location: binding.location, status: pyStr(getOr(d, 'status', '')),
    full_name: getOr(d, 'full_name'), phone_number: getOr(d, 'phone_number') }
  const { normalize, audit } = await import('./webcake_test.js')
  const [display, status, rawDay, phone_hash, business_hash, fingerprint] = await (normalize as any)(payload, pc, { check_window: false })
  const day = dateText(rawDay)
  const complete = getOr(d, 'is_draft') === false && typeof d.status === 'number' && Number.isInteger(d.status) && d.status === 0
  const source_key = { organization_id: c.organization_id, source_uuid: sid }
  await atomic(async () => {
    const db = currentDb()
    const lock = await db.query('SELECT id FROM crm_domain_writelock WHERE id = 2 FOR UPDATE')
    if (!lock.rows.length) throw new Error('WriteLock matching query does not exist.')
    let row: Record<string, any> | undefined = (await db.query(
      'SELECT * FROM crm_domain_webcaketestreceipt WHERE page_id = $1 AND source_id = $2 ORDER BY uuid LIMIT 1', [binding.page_id, display])).rows[0]
    let before: Record<string, any>
    let adding = false
    if (row) {
      before = { state: row.state, reason: row.reason }
      const bound = isDict(row.evidence) ? getOr(row.evidence, 'pull_source') : null
      const recovery = has(binding, 'legacy_recovery') ? binding.legacy_recovery : {}
      const identity_ok = row.business_hash === business_hash || (
        !row.business_hash && String(row.uuid) === getOr(recovery, 'receipt_uuid') &&
        row.payload_hash === getOr(recovery, 'payload_hash') && business_hash === getOr(recovery, 'business_hash'))
      const conflict = (!identity_ok || (pyTruthy(bound) && !pyEqual(bound, source_key)) ||
        String(row.employee_uuid) !== binding.employee_uuid || String(row.team_uuid) !== c.team_uuid ||
        row.date !== day || !PyDecimal.of(row.amount).eq(amount) || row.reason === 'content_conflict')
      if (conflict || (row.state === 'accepted' && !complete)) {
        row.reason = 'content_conflict'; row.next_attempt_at = null
        await save('WebcakeTestReceipt', row, { update_fields: ['reason', 'next_attempt_at'] })
        await (audit as any)(row, c.actor_uuid, 'pull_conflict', before, { ...source_key })
        return
      }
    } else {
      before = {}
      adding = true
      row = { ...WebcakeTestReceipt_defaults(), page_id: binding.page_id, source_id: display, payload_hash: fingerprint,
        employee_uuid: binding.employee_uuid, team_uuid: c.team_uuid, date: day,
        amount: amount.toString(), state: 'pending', phone_hash }
    }
    const r = row!
    const duplicate = !adding
    r.business_hash = business_hash; r.phone_hash = phone_hash; r.source_status = status
    const evidence = isDict(r.evidence) ? r.evidence : {}
    r.evidence = { ...evidence, actor_uuid: c.actor_uuid, pull_source: source_key,
      completed: complete, is_draft: getOr(d, 'is_draft'), contract_version: 'pull-test-v1',
      price_source: 'server_test_price', currency: binding.currency,
      pull_count: Number(getOr(evidence, 'pull_count', 0)) + 1,
      pulled_at: pyIsoUtc(now()) }
    r.rule_version = 3; r.next_attempt_at = null
    if (r.state !== 'accepted') {
      if (getOr(d, 'is_draft') === true) {
        r.state = 'excluded'; r.reason = 'draft_form'
      } else if (!complete) {
        r.state = 'pending'; r.reason = 'unknown_source_status'
      } else if ((await db.query(
        `SELECT 1 FROM crm_domain_webcaketestreceipt WHERE page_id = $1 AND phone_hash = $2 AND date = $3 AND state = 'accepted' AND uuid <> $4 LIMIT 1`,
        [r.page_id, phone_hash, day, r.uuid])).rows.length) {
        r.state = 'pending'; r.reason = 'suspected_duplicate'
      } else {
        r.state = 'accepted'; r.reason = 'pull_form_completed'
      }
    }
    let stored: Record<string, any> = r
    if (adding) stored = await create('WebcakeTestReceipt', r)
    else await save('WebcakeTestReceipt', r)
    await (audit as any)(stored, c.actor_uuid, 'pull_verified', before, { state: r.state, reason: r.reason,
      source_status: status, duplicate, amount: amount.toString(), currency: binding.currency, ...source_key })
  })
}

// crm_domain/sales_reconciliation.py — Read Webcake twice; certify configured pages only. Never write an order/total.
//
// An order list does not prove access to an empty page: every configured page must
// also have a source witness within the scanned range. Unknown pages, missing
// orders and pending decisions fail closed. Live days have no common final cutoff.
//
// URL (crm_domain/urls.py): webcake/manage/reconciliation/ -> SalesReconciliationView.
import { ApiError, type Errors, MSG, atomic, currentDb, dateField, defineView, now, rawResponse, respond, runWith, runtime, uuidField, validationError } from '@mrerp/core'
import { pyJsonDumps, sha256hex } from '../../../core/src/extra/crm-cpqc-py.js'
import { addDays, daysBetween, drfJsonDateTime, pyIsoUtc, pyStrUtc, tsKey, zoneDate } from '../../../core/src/extra/crm-facebook-helpers.js'
import { type PyDateTime, pyIsoformat } from '../../../core/src/extra/crm-sales-py.js'
import { PyDecimal } from '../../../core/src/extra/crm-sheet-a-pydecimal.js'
import { isDict, pyStr, pyStrCmp } from '../../../core/src/extra/crm-webcake-a-py.js'
import { fromDate, instantUs } from './ladipage.js'
import { create, save } from './models.js'
import { money, webcake_shipping } from './sales_amount.js'
import * as history from './webcake_history.js'
import { SyncError, source_date } from './webcake_sync.js'
import { require_team } from './webcake_teams.js'

export const ZONE = 'Asia/Ho_Chi_Minh'
const ZONE_OFFSET_US = 7n * 3_600_000_000n // Asia/Ho_Chi_Minh: +07:00 since 1975

/** json.dumps(value, sort_keys=True, default=str): callers pass str() of UUID/date/Decimal/datetime values. */
export function digest(value: unknown): string {
  return sha256hex(pyJsonDumps(value, { sort_keys: true }))
}

/** Python == on JSON values (dict order ignored). */
function pyEq(a: unknown, b: unknown): boolean {
  if (Array.isArray(a) || Array.isArray(b)) return Array.isArray(a) && Array.isArray(b) && a.length === b.length && a.every((x, i) => pyEq(x, b[i]))
  if (isDict(a) || isDict(b)) {
    if (!isDict(a) || !isDict(b)) return false
    const ka = Object.keys(a), kb = Object.keys(b)
    return ka.length === kb.length && ka.every(k => Object.prototype.hasOwnProperty.call(b, k) && pyEq(a[k], b[k]))
  }
  return a === b
}

const sortedStr = (xs: Iterable<string>) => [...xs].sort(pyStrCmp)
const strOrNone = (v: unknown) => (v === null || v === undefined ? null : String(v))
/** str(Decimal) of a numeric column (Postgres text is already Python's str()). */
const decStr = (v: unknown) => (v === null || v === undefined ? null : String(v))

/** Microseconds since the epoch of an aware moment: Postgres text, ISO text, Date or PyDateTime. */
function instant(value: unknown): bigint {
  if (value instanceof Date) return BigInt(value.getTime()) * 1000n
  if (typeof value === 'string') return tsKey(value)
  if (isDict(value) && 'mo' in value) {
    if ((value as any).offset === null) throw new TypeError("can't compare offset-naive and offset-aware datetimes")
    return instantUs(value as PyDateTime)
  }
  throw new TypeError('not a datetime')
}

/** aware.astimezone(ZONE).date() */
function localDay(value: unknown): string {
  const local = instant(value) + ZONE_OFFSET_US
  return new Date(Number(local / 1000n)).toISOString().slice(0, 10)
}

/** datetime.combine(day, time.min / time.max, tzinfo=ZONE) as microseconds. */
const dayMin = (day: string) => BigInt(Date.parse(day + 'T00:00:00Z')) * 1000n - ZONE_OFFSET_US
const dayMax = (day: string) => dayMin(day) + 86_400_000_000n - 1n

export async function page_scope(team: unknown): Promise<Record<string, any>[]> {
  // Include historical/disabled bindings too: switching a page off must not
  // erase a missing source or prove that it had no sales earlier in the month.
  const db = currentDb()
  const pages = new Map<string, any>()
  for (const p of (await db.query(
    `SELECT p.page_id::text AS page_id, p.config, c.policy, c.enabled, c.organization_id, c.employee_uuid::text AS employee_uuid
       FROM crm_domain_webcakeconnectedpage p JOIN crm_domain_webcakeemployeeconnection c ON c.uuid = p.connection_id
      WHERE c.team_uuid::text = $1`, [String(team)])).rows) pages.set(p.page_id, p)
  const result: Record<string, any>[] = []
  for (const b of (await db.query(
    `SELECT id, page_id::text AS page_id, organization_id, employee_uuid::text AS employee_uuid
       FROM crm_domain_webcakereportbinding WHERE team_uuid::text = $1 AND reporting_enabled ORDER BY page_id`, [String(team)])).rows) {
    const p = pages.get(b.page_id)
    pages.delete(b.page_id)
    result.push({ page: b.page_id, org: b.organization_id, employee: b.employee_uuid, binding: String(b.id),
      config: p ? digest([p.config, p.policy, p.enabled]) : '' })
  }
  for (const [pid, p] of pages) {
    result.push({ page: pid, org: p.organization_id, employee: p.employee_uuid ? p.employee_uuid : '',
      binding: null, config: digest([p.config, p.policy, p.enabled]) })
  }
  return result.sort((x, y) => pyStrCmp(x.page, y.page))
}

/** Three bulk reads, including held/undated deliveries; no query per day. */
export async function ledger_versions(team: unknown, days: string[]): Promise<Record<string, string>> {
  const db = currentDb()
  const receipts = (await db.query(
    `SELECT uuid, page_id, display_id, state, reason, employee_uuid, source_day::text AS source_day, payload_hash, review_version
       FROM crm_domain_webcakewebhookinbox WHERE team_uuid::text = $1 AND (source_day = ANY($2::date[]) OR source_day IS NULL)
      ORDER BY uuid`, [String(team), days])).rows
    .map(r => [r.uuid, r.page_id, r.display_id, r.state, r.reason, strOrNone(r.employee_uuid), r.source_day, r.payload_hash, r.review_version])
  const reports = (await db.query(
    `SELECT o.id, o.binding_id, o.source_id, o.date::text AS date, o.state, o.reason, o.amount, o.currency, o.revision,
            s.details -> 'normalized' AS normalized, s.details -> 'shipping_fee' AS shipping_fee
       FROM crm_domain_webcakereportorder o
       JOIN crm_domain_webcakereportbinding b ON b.id = o.binding_id
       JOIN crm_domain_webcakesourceorder s ON s.id = o.source_id
      WHERE b.team_uuid::text = $1 AND o.date = ANY($2::date[]) ORDER BY o.id`, [String(team), days])).rows
    .map(r => [r.id, r.binding_id, r.source_id, r.date, r.state, r.reason, decStr(r.amount), r.currency, r.revision, r.normalized ?? null, r.shipping_fee ?? null])
  const unresolved = (await db.query(
    `SELECT u.uuid, u.fingerprint, u.reason FROM crm_domain_webcakeunresolveddelivery u
       JOIN crm_domain_webcakeemployeeconnection c ON c.uuid = u.connection_id
      WHERE c.team_uuid::text = $1 ORDER BY u.uuid`, [String(team)])).rows.map(r => [r.uuid, r.fingerprint, r.reason])
  const out: Record<string, string> = {}
  for (const day of days) {
    out[day] = digest([receipts.filter(r => r[6] === null || r[6] === day), reports.filter(r => r[3] === day), unresolved])
  }
  return out
}

export async function ledger_version(team: unknown, day: string): Promise<string> {
  return (await ledger_versions(team, [day]))[day]
}

/** Hash private staging, never expose it via status APIs/logs. */
export function manifest(row: unknown): string {
  return digest(row)
}

type Run = Record<string, any>

/** WebcakeReportOrder(state='accepted') of a source order (organization, page, display id) — select_related first(). */
async function acceptedReport(org: string, page: string, display: string) {
  return (await currentDb().query(
    `SELECT o.amount, o.currency, o.date::text AS date, o.reason, b.employee_uuid::text AS employee_uuid, s.details
       FROM crm_domain_webcakereportorder o
       JOIN crm_domain_webcakesourceorder s ON s.id = o.source_id
       JOIN crm_domain_webcakereportbinding b ON b.id = o.binding_id
      WHERE s.organization_id = $1 AND (s.details -> 'page_id') = to_jsonb($2::text) AND s.display_id = $3 AND o.state = 'accepted'
      ORDER BY o.id LIMIT 1`, [org, page, display])).rows[0] ?? null
}

const EXCLUDED = new Set(['duplicate_rejected', 'draft_form', 'phone_blacklisted', 'duplicate_auto_excluded', 'no_product_auto_excluded',
  'invalid_phone_auto_excluded', 'ads_code_missing_excluded', 'pos_canceled'])

/** All source rows accounted for; unknown/missing/held rows block proof. */
export async function reconcile(run: Run, ctx: any): Promise<Record<string, any>> {
  const { resolve } = await import('./webcake_history_attribution.js')
  const { normalize } = await import('./webcake_form_mapping.js')
  const db = currentDb()
  const team = String(run.team_uuid)
  const days: string[] = []
  const last = localDay(run.until)
  for (let day = String(run.date_from); day <= last; day = addDays(day, 1)) days.push(day)
  const scope = new Map<string, any>()
  for (const x of run.scope) scope.set(x.page, x)
  const errors: string[] = []
  if (!scope.size) errors.push('no_configured_pages')
  if (scope.size !== run.scope.length) errors.push('page_owner_ambiguous')
  if ([...scope.values()].some(x => x.org !== run.organization_id)) errors.push('source_workspace_missing')
  const witnessed = new Set<string>(run.rows.map((r: any) => r.page_id))
  if ([...scope.keys()].some(p => !witnessed.has(p))) errors.push('page_access_unverified')
  if ([...scope.values()].some(x => !x.employee)) errors.push('page_owner_unresolved')
  if ((await db.query(
    `SELECT 1 FROM crm_domain_webcakeunresolveddelivery u JOIN crm_domain_webcakeemployeeconnection c ON c.uuid = u.connection_id
      WHERE c.team_uuid::text = $1 LIMIT 1`, [team])).rows.length) errors.push('unresolved_delivery')
  if ((await db.query('SELECT 1 FROM crm_domain_webcakewebhookinbox WHERE team_uuid::text = $1 AND source_day IS NULL LIMIT 1', [team])).rows.length) {
    errors.push('order_day_unresolved')
  }
  // Unknown pages in the workspace might belong to this Team; never guess.
  const other_pages = new Set((await db.query<{ page_id: string }>(
    `SELECT p.page_id::text AS page_id FROM crm_domain_webcakeconnectedpage p JOIN crm_domain_webcakeemployeeconnection c ON c.uuid = p.connection_id
      WHERE NOT c.team_uuid::text = $1`, [team])).rows.map(r => r.page_id))
  if ([...witnessed].some(p => !scope.has(p) && !other_pages.has(p))) errors.push('source_pages_unmapped')
  const keys = new Set<string>()
  const keyOf = (page: unknown, display: unknown) => JSON.stringify([String(page), String(display)])
  const stats: Record<string, Map<string, any>> = Object.fromEntries(days.map(d => [d, new Map()]))
  const cellOf = (day: string, uid: string) => {
    const m = stats[day]
    if (!m.has(uid)) m.set(uid, { expected: 0, accepted: 0, excluded: 0, positive_sales: false, issues: [] as string[] })
    return m.get(uid)
  }
  for (const r of run.rows) {
    if (!scope.has(r.page_id)) continue
    const d = localDay(await source_date(r.created))
    if (!days.includes(d)) throw new (SyncError as any)('source_outside_period')
    const entry = scope.get(r.page_id), uid = entry.employee
    const cell = cellOf(d, uid)
    cell.expected += 1
    keys.add(keyOf(r.page_id, r.display_id))
    const details = r.details ?? {}
    if (details.is_draft === true) {
      if (await acceptedReport(run.organization_id, r.page_id, r.display_id)) cell.issues.push('draft_already_published')
      cell.excluded += 1
      continue
    }
    if (!(details.is_draft === false && typeof details.status === 'number' && Number.isInteger(details.status) && details.status === 0)) {
      cell.issues.push('unknown_source_status')
      continue
    }
    const [page, policy, error] = (await (resolve as any)(run, r, ctx)) as [any, any, string | null]
    if (error || pyStr(page?.connection?.employee_uuid ?? null) !== uid) {
      cell.issues.push(error || 'owner_conflict')
      continue
    }
    const n = normalize(await history.payload(r), (isDict(policy) && 'form_mapping' in policy) ? policy.form_mapping : {})
    if (n.reason || money(n.amount) === null || money(n.shipping) === null) {
      cell.issues.push('source_price_incomplete')
      continue
    }
    const receipt = (await db.query(
      `SELECT state, reason, employee_uuid::text AS employee_uuid, source_day::text AS source_day FROM crm_domain_webcakewebhookinbox
        WHERE organization_id = $1 AND page_id::text = $2 AND display_id = $3 ORDER BY uuid LIMIT 1`,
      [run.organization_id, String(r.page_id), String(r.display_id)])).rows[0]
    if (!receipt) {
      cell.issues.push('order_not_received')
      continue
    }
    if (receipt.employee_uuid === null || receipt.employee_uuid !== uid || receipt.source_day !== d) {
      cell.issues.push('owner_or_day_mismatch')
      continue
    }
    if (receipt.state === 'excluded' && EXCLUDED.has(receipt.reason)) {
      if (await acceptedReport(run.organization_id, r.page_id, r.display_id)) cell.issues.push('excluded_already_published')
      cell.excluded += 1
      continue
    }
    if (receipt.state !== 'accepted') {
      cell.issues.push('order_pending')
      continue
    }
    const report = await acceptedReport(run.organization_id, r.page_id, r.display_id)
    if (!report || report.employee_uuid !== uid || report.date !== d) {
      cell.issues.push('order_not_published')
      continue
    }
    const amount = money(n.amount)!, shipping = money(n.shipping)!
    const reportShipping = webcake_shipping(report.details)
    if (report.amount === null || !PyDecimal.of(report.amount).eq(amount) || report.currency !== (n.currency ?? null)
        || reportShipping === null || !reportShipping.eq(shipping)) {
      cell.issues.push('order_amount_mismatch')
      continue
    }
    if (report.reason === 'content_conflict') {
      cell.issues.push('order_content_conflict')
      continue
    }
    cell.accepted += 1
    cell.positive_sales = cell.positive_sales || amount.add(shipping).gt('0')
  }
  // Conversely, every CRM receipt in the window must exist in the source list.
  const extra_days = new Set<string>()
  for (const rec of (await db.query(
    `SELECT page_id::text AS page_id, display_id, source_day::text AS source_day FROM crm_domain_webcakewebhookinbox
      WHERE team_uuid::text = $1 AND source_day = ANY($2::date[])`, [team, days])).rows) {
    if (!keys.has(keyOf(rec.page_id, rec.display_id))) extra_days.add(rec.source_day)
  }
  for (const report of (await db.query(
    `SELECT b.page_id::text AS page_id, s.display_id, o.date::text AS date FROM crm_domain_webcakereportorder o
       JOIN crm_domain_webcakereportbinding b ON b.id = o.binding_id JOIN crm_domain_webcakesourceorder s ON s.id = o.source_id
      WHERE b.team_uuid::text = $1 AND o.date = ANY($2::date[])`, [team, days])).rows) {
    if (!keys.has(keyOf(report.page_id, report.display_id))) extra_days.add(report.date)
  }
  const evidence: Record<string, any> = {}
  const ledger = await ledger_versions(run.team_uuid, days)
  const until = instant(run.until)
  const owners = new Set<string>([...scope.values()].map(x => x.employee))
  for (const d of days) {
    const reasons = [...errors]
    if (until < dayMax(d)) reasons.push('day_in_progress')
    if (extra_days.has(d)) reasons.push('crm_order_missing_at_source')
    const people: Record<string, any> = {}
    for (const uid of owners) {
      const cell = { ...cellOf(d, uid) }
      cell.issues = sortedStr(new Set([...cell.issues, ...reasons]))
      cell.complete = !cell.issues.length
      cell.confirmed_zero = cell.complete && !cell.positive_sales
      people[uid] = cell
    }
    const values = Object.values(people)
    evidence[d] = { people, complete: values.length > 0 && values.every((x: any) => x.complete), ledger_version: ledger[d], issues: sortedStr(new Set(reasons)) }
  }
  return evidence
}

const syncError = (code: string) => new (SyncError as any)(code)

export async function step(run: Run): Promise<void> {
  const c = await history.history_config(run.team_uuid)
  if (await history.revision(c) !== run.credential_revision || c.organization_id !== run.organization_id) throw syncError('configuration_changed')
  const ctx = await history.context(run)
  if (!pyEq(await page_scope(run.team_uuid), run.scope)) throw syncError('page_scope_changed')
  if (run.next_page > 400) throw syncError('page_limit')
  const [raw, total] = (await history.fetch(run, c)) as [any[], number]
  if (run.expected !== null && run.expected !== undefined && total !== run.expected) throw syncError('source_changed_during_scan')
  const rows: any[] = []
  for (const r of raw) rows.push(await history.sanitized(r, c))
  const from = dayMin(String(run.date_from)), until = instant(run.until)
  for (const r of rows) {
    const created = instant(await source_date(r.created))
    if (created < from || created > until) throw syncError('source_outside_period')
  }
  const verifying = run.state === 'verifying'
  const combined = [...(verifying ? run.verification : run.rows), ...rows]
  if (new Set(combined.map(r => JSON.stringify([r.page_id, r.display_id]))).size !== combined.length
      || new Set(combined.map(r => r.source_id)).size !== combined.length) throw syncError('duplicate_page')
  if (combined.length > total || (!rows.length && combined.length < total)) throw syncError('incomplete_scan')
  await history.context(run)
  if (await history.revision(await history.history_config(run.team_uuid)) !== run.credential_revision) throw syncError('configuration_changed')
  run.expected = total
  run.next_page += 1
  if (verifying) run.verification = combined
  else {
    run.rows = combined
    run.state = 'scanning'
  }
  if (combined.length === total) {
    if (!verifying) {
      run.state = 'verifying'
      run.next_page = 1
    } else {
      if (!pyEq(run.rows.map(manifest).sort(), run.verification.map(manifest).sort())) throw syncError('source_changed_during_scan')
      if (!pyEq(await page_scope(run.team_uuid), run.scope)) throw syncError('page_scope_changed')
      // Snapshot prevents a concurrent webhook from certifying mismatched totals.
      const { report_snapshot } = await import('./report_snapshot.js')
      run.evidence = await report_snapshot(() => reconcile(run, ctx))
      run.state = 'complete'
      run.verification = []
      // Finished manifests retain identifiers and proof hashes, not names,
      // addresses, phone numbers or the customer form body.
      run.rows = run.rows.map((r: any) => ({ source_id: r.source_id, page_id: r.page_id, display_id: r.display_id, created: r.created, proof_hash: manifest(r) }))
    }
  }
  await save('WebcakeSalesReconciliation', run)
}

/** One step of the oldest open run. The Python worker holds pg_try_advisory_lock(8465012) for the session; here the
 * same key is held as a transaction lock on its own connection while the step runs on ordinary connections. */
export async function process_reconciliation(): Promise<boolean> {
  const rt = runtime()
  return rt.db.tx(async lockDb => {
    const locked = (await lockDb.query<{ locked: boolean }>('SELECT pg_try_advisory_xact_lock(8465012) AS locked')).rows[0].locked
    if (!locked) return false
    return runWith(rt, async () => {
      const run = (await currentDb().query(
        `SELECT * FROM crm_domain_webcakesalesreconciliation WHERE state = ANY($1::text[]) ORDER BY created_at LIMIT 1`,
        [['queued', 'scanning', 'verifying']])).rows[0]
      if (!run) return false
      try {
        await step(run)
      } catch (exc) {
        const code = exc instanceof (SyncError as any) ? String((exc as Error).message)
          : exc instanceof ApiError && exc.status === 403 ? 'permission_denied' : 'source_unavailable'
        await currentDb().query('UPDATE crm_domain_webcakesalesreconciliation SET state = $1, error_code = $2, updated_at = $3 WHERE uuid = $4',
          ['failed', code, now().toISOString(), run.uuid])
      }
      return true
    })
  })
}

export async function evidence_for(team: unknown, period: string[]): Promise<Record<string, any>> {
  const current_scope = await report_page_scope(team)
  const answer: Record<string, any> = {}
  const runs = (await currentDb().query(
    `SELECT uuid, scope, evidence, updated_at FROM crm_domain_webcakesalesreconciliation
      WHERE team_uuid::text = $1 AND state = 'complete' AND date_from <= $2 AND until >= $3 ORDER BY created_at DESC`,
    [String(team), period[period.length - 1], new Date(Number(dayMin(period[0]) / 1000n)).toISOString()])).rows
  let ledger: Record<string, string> | null = null
  for (const run of runs) {
    if (!pyEq(run.scope, current_scope)) continue
    if (ledger === null) ledger = await ledger_versions(team, period)
    for (const key of period) {
      if (key in answer) continue
      const e = isDict(run.evidence) ? run.evidence[key] : undefined
      if (!e || !Object.keys(e).length) continue
      if (e.ledger_version !== ledger[key]) answer[key] = { people: {}, complete: false, issues: ['orders_changed_after_check'] }
      else answer[key] = { ...e, run_uuid: String(run.uuid), checked_at: pyIsoUtc(run.updated_at) }
    }
  }
  return answer
}

/** page_scope for report reads: computed once per report request (request memo), never for sync runs. */
export async function report_page_scope(team: unknown): Promise<Record<string, any>[]> {
  const { remember } = await import('./request_memo.js')
  return remember(['sales-page-scope', String(team)], () => page_scope(team))
}

export async function version(team: unknown, period: string[]): Promise<string> {
  const { remember } = await import('./request_memo.js')
  // The report cache key, webcake_version and freshness of one request read the same snapshot.
  return remember(['sales-recon-version', String(team), String(period[0]), String(period[period.length - 1])], () => _version(team, period))
}

export async function _version(team: unknown, period: string[]): Promise<string> {
  // Covers held/changed receipts too, not only accepted revenue publications.
  const db = currentDb()
  const t = String(team)
  const r = (await db.query(
    `SELECT COUNT(uuid)::int AS count, MAX(last_received_at) AS updated, SUM(review_version) AS review
       FROM crm_domain_webcakewebhookinbox WHERE team_uuid::text = $1`, [t])).rows[0]
  const receipts = { count: r.count, updated: pyStrUtc(r.updated), review: r.review === null ? null : Number(r.review) }
  const u = (await db.query(
    `SELECT COUNT(u.uuid)::int AS count, MAX(u.last_received_at) AS updated FROM crm_domain_webcakeunresolveddelivery u
       JOIN crm_domain_webcakeemployeeconnection c ON c.uuid = u.connection_id WHERE c.team_uuid::text = $1`, [t])).rows[0]
  const unresolved = { count: u.count, updated: pyStrUtc(u.updated) }
  const runs = (await db.query(
    `SELECT uuid, state, updated_at FROM crm_domain_webcakesalesreconciliation
      WHERE team_uuid::text = $1 AND date_from <= $2 AND until >= $3 ORDER BY uuid`,
    [t, period[period.length - 1], new Date(Number(dayMin(period[0]) / 1000n)).toISOString()])).rows
    .map(x => [x.uuid, x.state, pyStrUtc(x.updated_at)])
  return digest([await report_page_scope(team), receipts, unresolved, runs])
}

export async function apply_evidence(daily: Record<string, any>[], team: unknown, period: string[]): Promise<Record<string, any>> {
  const evidence = await evidence_for(team, period)
  for (const row of daily) {
    const e = evidence[row.date] ?? {}
    const people = e.people ?? {}
    const p = people[pyStr(row.employee_uuid ?? null)] ?? {}
    row.sales_reconciled = p.complete ?? false
    row.sales_confirmed_zero = p.confirmed_zero ?? false
    const issues = p.issues?.length ? p.issues : e.issues?.length ? e.issues : (p.complete ? [] : ['sales_not_reconciled'])
    row.reconciliation_reason = issues.slice(0, 1)
    row.reconciliation_run = e.run_uuid ?? null
    row.reconciliation_checked_at = e.checked_at ?? null
  }
  return evidence
}

/** ReconcileInput */
function reconcileInput(data: unknown): { team_uuid: string; date_from: string; date_to: string } {
  const d = isDict(data) ? data : null
  if (d === null) {
    const type = Array.isArray(data) ? 'list' : typeof data === 'string' ? 'str' : data === null || data === undefined ? 'NoneType' : typeof data === 'boolean' ? 'bool' : 'int'
    throw validationError({ non_field_errors: [MSG['Serializer.invalid'].replace('{datatype}', type)] })
  }
  const errors: Errors = {}
  const team_uuid = uuidField(d, 'team_uuid', errors)
  const date_from = dateField(d, 'date_from', errors)
  const date_to = dateField(d, 'date_to', errors)
  if (Object.keys(errors).length) throw validationError(errors)
  const a = date_from!, b = date_to!
  if (a > b || b > zoneDate(now(), ZONE) || daysBetween(a, b) > 30) {
    throw validationError({ non_field_errors: ['Chọn tối đa 31 ngày, không vượt hôm nay.'] })
  }
  return { team_uuid: team_uuid!, date_from: a, date_to: b }
}

/** DRF JSONEncoder for a datetime: Postgres text (UTC) -> "...Z"; an isoformat text keeps its offset. */
function encodeDateTime(raw: string | null): string | null {
  if (raw === null) return null
  if (/^\d{4}-\d{2}-\d{2} /.test(raw)) return drfJsonDateTime(raw)
  return raw.endsWith('+00:00') ? raw.slice(0, -6) + 'Z' : raw
}

export function public_(run: Run | null): Record<string, any> | null {
  if (!run) return null
  const evidence: Record<string, any> = {}
  for (const [d, e] of Object.entries(run.evidence ?? {}) as [string, any][]) {
    const people = Object.values(e.people) as any[]
    evidence[d] = {
      complete: e.complete,
      issues: sortedStr(new Set([...e.issues, ...people.flatMap(p => p.issues)])),
      expected: people.reduce((s, p) => s + p.expected, 0),
      accepted: people.reduce((s, p) => s + p.accepted, 0),
      excluded: people.reduce((s, p) => s + p.excluded, 0),
    }
  }
  return {
    uuid: String(run.uuid), state: run.state, error_code: run.error_code,
    date_from: run.date_from, until: encodeDateTime(run.until), expected: run.expected, checked: run.rows.length,
    pages: run.scope.length, evidence,
  }
}
export { public_ as public }

const NO_STORE = { 'Cache-Control': 'no-store' }
/** Response(data): DRF's JSONRenderer renders None as an empty body. */
const answer = (body: unknown, status = 200, headers: Record<string, string> = {}) =>
  body === null ? rawResponse(status, '', 'application/json', headers) : respond(status, body, headers)

export const SalesReconciliationView = defineView({
  async get(ctx) {
    const team = ctx.query.team ?? null
    await require_team(ctx.auth, team, true)
    const run = (await currentDb().query(
      'SELECT * FROM crm_domain_webcakesalesreconciliation WHERE team_uuid::text = $1 ORDER BY created_at DESC LIMIT 1', [String(team)])).rows[0] ?? null
    return answer(public_(run), 200, NO_STORE)
  },

  async post(ctx) {
    return atomic(async () => {
      const data = reconcileInput(ctx.data)
      const team = data.team_uuid
      await require_team(ctx.auth, team, true)
      let c: Record<string, any>
      try {
        c = await history.history_config(team)
      } catch (e) {
        if (e instanceof (SyncError as any)) throw validationError('Chưa có quyền đọc nguồn Webcake để đối chiếu.')
        throw e
      }
      const { lock } = await import('./webcake_blacklist.js')
      await lock('webcake-reconciliation:' + team)
      const active = (await currentDb().query(
        `SELECT * FROM crm_domain_webcakesalesreconciliation WHERE team_uuid::text = $1 AND state = ANY($2::text[]) ORDER BY uuid LIMIT 1`,
        [team, ['queued', 'scanning', 'verifying']])).rows[0]
      if (active) return answer(public_(active), 202)
      const moment = fromDate(now())
      const end: PyDateTime = { y: +data.date_to.slice(0, 4), mo: +data.date_to.slice(5, 7), d: +data.date_to.slice(8, 10), h: 23, mi: 59, s: 59, us: 999999, offset: 7 * 60 }
      const until = instantUs(end) < instantUs(moment) ? end : moment // min(timezone.now(), combine(date_to, time.max, ZONE))
      const untilIso = pyIsoformat(until)
      const run = await create('WebcakeSalesReconciliation', {
        team_uuid: team, actor_uuid: ctx.auth.employee_uuid, organization_id: c.organization_id,
        credential_revision: await history.revision(c), date_from: data.date_from, until: untilIso, scope: await page_scope(team),
      })
      await create('Audit', { actor_uuid: run.actor_uuid, action: 'webcake.reconcile_requested', kind: 'webcake', object_uuid: run.uuid,
        after: { team_uuid: team, date_from: data.date_from, until: untilIso } })
      return answer(public_({ ...run, date_from: data.date_from, until: untilIso }), 202, NO_STORE)
    })
  },
})

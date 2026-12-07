// crm_domain/report_freshness.py — cheap, scoped publication fingerprint. No Meta requests or customer fields.
//
// The version strings hash json.dumps(basis, default=str) like Python: same list layout, dict key order, separators,
// ensure_ascii, str() of dates, UTC datetimes and Decimals.
import { type Ctx, currentDb, defineView, respond } from '@mrerp/core'
import { pyJsonDumps, sha256hex } from '../../../core/src/extra/crm-cpqc-py.js'
import { drfJsonDateTime } from '../../../core/src/extra/crm-facebook-helpers.js'
import { pyJsonValue } from '../../../core/src/extra/crm-reports-py.js'
import { micro_cached } from './report_microcache.js'
import { dates } from './sheet_metrics.js'
import { RATIO_VERSION } from './report_ratios.js'

const rows = async <T = any>(sql: string, params: unknown[] = []): Promise<T[]> => (await currentDb().query<T>(sql, params)).rows
const digest = (basis: unknown) => sha256hex(pyJsonDumps(pyJsonValue(basis)))
const last = (period: string[]) => period[period.length - 1]
const restricted = (ctx: any) => ctx.role === 'ads' && !ctx.team_read_access

/** webcake_reporting.period_bindings(team, period) as a condition on crm_domain_webcakereportbinding `b`:
 * include accepted backfill without moving the live receiver's cutover. Params $1 team, $2 period dates. */
export const PERIOD_BINDINGS = `b.team_uuid = $1::uuid AND b.reporting_enabled AND (b.date_from <= ($2::date[])[array_length($2::date[], 1)]
  OR b.id IN (SELECT o.binding_id FROM crm_domain_webcakereportorder o WHERE o.date = ANY($2::date[]) AND o.state = 'accepted'))`

/** A completed full-Team manual run is also a successful publication.
 *
 * Do not label an employee-only/partial, old-revision, or merely fetched collection as the Team's latest completed
 * sync. Returns the raw database timestamp (or null). */
export async function latest_team_publication(team: string, period: string[], schedule: Record<string, any> | null): Promise<string | null> {
  const connection = (await rows('SELECT * FROM crm_domain_campaignconnection WHERE team_uuid = $1 ORDER BY uuid LIMIT 1', [team]))[0]
  const stamps: string[] = schedule && schedule.last_success_at ? [schedule.last_success_at] : []
  if (connection) {
    const accounts = (await rows<{ uuid: string }>('SELECT uuid FROM crm_domain_campaignaccount WHERE connection_id = $1 AND available', [connection.uuid])).map(r => r.uuid)
    if (accounts.length) {
      const stamp = (await rows(`SELECT max(c.updated_at) AS value FROM crm_domain_campaigncollection c
        WHERE c.connection_id = $1 AND c.status = 'complete' AND NOT c.selective AND c.revision = $2 AND c.source_revision = $3
          AND c.date_from <= $4 AND c.date_to >= $5 AND (c.telemetry -> 'kind') IS DISTINCT FROM '"employee_day"'::jsonb
          AND (SELECT count(*) FROM crm_domain_campaigncollectionitem i WHERE i.collection_id = c.uuid) = $7
          AND (SELECT count(*) FROM crm_domain_campaigncollectionitem i JOIN crm_domain_campaignreset r ON r.uuid = i.job_id
               WHERE i.collection_id = c.uuid AND i.account_id = ANY($6::uuid[]) AND r.status = 'complete') = $7`,
      [connection.uuid, connection.revision, connection.source_revision, last(period), period[0], accounts, accounts.length]))[0]?.value
      if (stamp) stamps.push(stamp)
    }
  }
  if (!stamps.length) return null
  return stamps.reduce((a, b) => (Date.parse(drfJsonDateTime(b)!) > Date.parse(drfJsonDateTime(a)!) ? b : a))
}

export async function webcake_version(ctx: any, team: string, period: string[], employee: string | null = null): Promise<string> {
  const visible = [...new Set((ctx.employees ?? []).filter((e: any) => e.team_uuid === String(team)).map((e: any) => String(e.uuid)))]
  if (restricted(ctx)) employee = ctx.employee_uuid
  const params: unknown[] = [team, period, visible]
  let cond = `${PERIOD_BINDINGS} AND b.employee_uuid::text = ANY($3::text[])`
  if (employee) { params.push(employee); cond += ` AND b.employee_uuid = $${params.length}::uuid` }
  const totals = (await rows(`SELECT max(o.updated_at) AS updated, count(o.id)::int AS count, sum(o.revision)::int AS revisions
    FROM crm_domain_webcakereportorder o WHERE o.date = ANY($2::date[]) AND o.state = 'accepted'
    AND o.binding_id IN (SELECT b.id FROM crm_domain_webcakereportbinding b WHERE ${cond})`, params))[0]
  const { rate_config, SALES_POLICY } = await import('./sales_amount.js')
  const months = [...new Set(period.map(d => String(d).slice(0, 7)))].sort()
  const basis: unknown[] = ['webcake-vnd-v3', RATIO_VERSION, await Promise.all(months.map(m => rate_config(team, m))), SALES_POLICY,
    (await rows(`SELECT b.id, b.price_mode FROM crm_domain_webcakereportbinding b WHERE ${cond} ORDER BY b.id`, params)).map(r => [r.id, r.price_mode]),
    { updated: totals.updated, count: totals.count, revisions: totals.revisions }]
  const { version } = await import('./sales_reconciliation.js')
  basis.push(await version(team, period))
  return digest(basis)
}

export const WebcakeFreshnessView = defineView({
  async get(request: Ctx) {
    const { allowed_team } = await import('./campaigns.js')
    const team = String(await allowed_team(request.auth, request.query.team ?? null))
    const period = dates(request.query.from ?? null, request.query.to ?? null)
    return respond(200, { version: await webcake_version(request.auth, team, period, request.query.employee ?? null) },
      { 'Cache-Control': 'private, no-store' })
  },
})

export const ReportFreshnessView = defineView({
  // 26/11 load test: 0.55 s per tab click for a check that rarely changes
  get: micro_cached(10)(async (request: Ctx) => {
    const ctx = request.auth
    const { allowed_team } = await import('./campaigns.js')
    const team = String(await allowed_team(ctx, request.query.team ?? null))
    const period = dates(request.query.from ?? null, request.query.to ?? null)
    // ADR-0096: in the GG unit the account filter names a Google account, not a Facebook one.
    const { selected_unit } = await import('./ads_units.js')
    const google = (await selected_unit(ctx, team, request.query.unit ?? null)) === 'GG'
    const { report_accounts } = await import('./cpqc.js')
    const [accounts, selected] = await report_accounts(ctx, team, google ? null : (request.query.account ?? null)) as [any[], string | null]
    const pk = (a: any) => String(a.uuid ?? a.pk)
    const ids = accounts.filter(a => !selected || pk(a) === selected).map(pk)
    const coverage = await rows(`SELECT account_id, date, reset_id FROM crm_domain_campaigncoverage
      WHERE account_id = ANY($1::uuid[]) AND date = ANY($2::date[]) ORDER BY account_id, date`, [ids, period])
    const covered = coverage.map(r => [r.account_id, r.date, r.reset_id])
    const ecParams: unknown[] = [ids, period]
    let ecCond = 'account_id = ANY($1::uuid[]) AND date = ANY($2::date[])'
    if (restricted(ctx)) { ecParams.push(ctx.employee_uuid); ecCond += ' AND employee_uuid = $3::uuid' }
    // Statistics reads SheetDay. A different browser publishing a Sheet must
    // invalidate this report even when Facebook coverage has not changed.
    const basis: unknown[] = ['cpqc-integrity-v1', RATIO_VERSION, covered,
      (await rows('SELECT date, batch_id FROM crm_domain_sheetday WHERE team_uuid = $1 AND date = ANY($2::date[]) ORDER BY date', [team, period])).map(r => [r.date, r.batch_id]),
      (await rows(`SELECT uuid FROM crm_domain_cpqcpolicy WHERE team_uuid = $1 AND committed_at IS NOT NULL AND date_from <= $2 ORDER BY uuid`, [team, last(period)])).map(r => r.uuid),
      (await rows('SELECT revision, source_revision FROM crm_domain_campaignconnection WHERE team_uuid = $1', [team])).map(r => [r.revision, r.source_revision]),
      accounts.map(a => [pk(a), a.currency, a.timezone]),
      'performance_employees' in ctx ? ctx.performance_employees : ctx.employees,
      ctx.former_employees ?? []]
    const employee = restricted(ctx) ? ctx.employee_uuid : (request.query.employee ?? null)
    const bParams: unknown[] = [team, period]
    let bCond = PERIOD_BINDINGS
    if (employee) { bParams.push(employee); bCond += ` AND b.employee_uuid = $3::uuid` }
    basis.push((await rows(`SELECT b.id, b.date_from, b.price_mode FROM crm_domain_webcakereportbinding b WHERE ${bCond} ORDER BY b.id`, bParams))
      .map(r => [r.id, r.date_from, r.price_mode]))
    basis.push((await rows(`SELECT account_id, date, employee_uuid, reset_id FROM crm_domain_employeecampaigncoverage WHERE ${ecCond} ORDER BY id`, ecParams))
      .map(r => [r.account_id, r.date, r.employee_uuid, r.reset_id]))
    basis.push((await rows(`SELECT o.id, o.revision, o.amount FROM crm_domain_webcakereportorder o WHERE o.date = ANY($2::date[]) AND o.state = 'accepted'
      AND o.binding_id IN (SELECT b.id FROM crm_domain_webcakereportbinding b WHERE ${bCond}) ORDER BY o.id`, bParams)).map(r => [r.id, r.revision, r.amount]))
    const { rate_config, SALES_POLICY } = await import('./sales_amount.js')
    const months = [...new Set(period.map(d => String(d).slice(0, 7)))].sort()
    basis.push(['webcake-vnd-v3', await Promise.all(months.map(m => rate_config(team, m))), SALES_POLICY])
    if (request.query.tab === 'products') {
      const { VERSION } = await import('./product_mapping.js')
      basis.push(VERSION)
      basis.push((await rows('SELECT uuid, name, aliases, version FROM crm_domain_productreference WHERE team_uuid = $1 ORDER BY uuid', [team]))
        .map(r => [r.uuid, r.name, r.aliases, r.version]))
    }
    const { version: reconciliation_version } = await import('./sales_reconciliation.js')
    basis.push(await reconciliation_version(team, period))
    basis.push((await rows(`SELECT s.id, s.finished_at FROM crm_domain_googleadssync s JOIN crm_domain_googleadsaccount a ON a.uuid = s.account_id
      JOIN crm_domain_googleadsconnection n ON n.uuid = a.connection_id WHERE n.team_uuid = $1 AND s.state = 'ok' AND s.date_from <= $2
      AND s.date_to >= $3 ORDER BY s.id`, [team, last(period), period[0]])).map(r => [r.id, r.finished_at]))
    basis.push((await rows('SELECT id, version, rate, usd_rate, rates FROM crm_domain_salesexchangerate WHERE team_uuid = $1 ORDER BY id', [team]))
      .map(r => [r.id, r.version, r.rate, r.usd_rate, r.rates]))
    basis.push((await rows('SELECT code, team_uuid, employee_uuid FROM crm_domain_adscodealias ORDER BY code')).map(r => [r.code, r.team_uuid, r.employee_uuid]))
    const { fingerprint: code_fixes } = await import('./ads_code_fix.js')
    basis.push(await code_fixes()) // ADR-0118
    const { fingerprint: tabs_fingerprint } = await import('./report_tabs.js')
    basis.push((await tabs_fingerprint()).map(([t, k, v]) => [String(t), k, v])) // ADR-0122
    const { fingerprint: manual_fingerprint } = await import('./manual_ad_cost.js')
    basis.push(await manual_fingerprint([team], period[0], last(period))) // ADR-0112
    const version = digest(basis)
    const latest = covered.length ? covered.map(r => String(r[1])).reduce((a, b) => (b > a ? b : a)) : null
    // A latest day is complete only when every scoped account has coverage.
    const complete_days = new Map<string, Set<string>>()
    for (const [account, day] of covered) {
      if (!complete_days.has(day)) complete_days.set(day, new Set())
      complete_days.get(day)!.add(String(account))
    }
    const want = new Set(ids)
    const sameSet = (s: Set<string>) => s.size === want.size && [...s].every(x => want.has(x))
    const fullDays = [...complete_days].filter(([, seen]) => sameSet(seen)).map(([d]) => d)
    const latest_complete = fullDays.length ? fullDays.reduce((a, b) => (b > a ? b : a)) : null
    const fetched = latest_complete ? (await rows(`SELECT min(r.fetched_at) AS value FROM crm_domain_campaigncoverage c
      JOIN crm_domain_campaignreset r ON r.uuid = c.reset_id WHERE c.account_id = ANY($1::uuid[]) AND c.date = ANY($2::date[]) AND c.date = $3`,
    [ids, period, latest_complete]))[0].value : null
    const schedule = (await rows(`SELECT s.* FROM crm_domain_campaignschedule s JOIN crm_domain_campaignconnection n ON n.uuid = s.connection_id
      WHERE n.team_uuid = $1 ORDER BY s.connection_id LIMIT 1`, [team]))[0] ?? null
    const result = {
      version, data_through: latest_complete, partial_through: latest,
      fetched_at: drfJsonDateTime(fetched), published_at: drfJsonDateTime(await latest_team_publication(team, period, schedule)),
      enabled: Boolean(schedule && schedule.enabled), mode: schedule ? schedule.mode : null,
      state: schedule ? schedule.state : 'disabled',
      error_code: schedule ? schedule.error_code : '',
    }
    return respond(200, result, { 'Cache-Control': 'private, no-store' })
  }),
})

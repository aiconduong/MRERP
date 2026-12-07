// crm_domain/cpqc_trace_status.py: read-only provenance for the employee/day Reload scope.
import { currentDb } from '@mrerp/core'
import { pyIsoUtc, tsKey } from '../../../core/src/extra/crm-facebook-helpers.js'

/** Account rows as readable to the caller (CampaignAccount: uuid = pk, currency). */
interface AccountRef { uuid: string; currency: string; [k: string]: any }

const iso = (v: unknown): string => (v instanceof Date ? v.toISOString().slice(0, 10) : String(v).slice(0, 10))

export async function source_status(team: string, employee: string, day: string, readable_accounts: AccountRef[], selected_account: string | null = null) {
  const { known_account_ids, overlays } = await import('./employee_cpqc.js')
  const known = new Set<string>([...(await known_account_ids(team, employee) as Iterable<any>)].map(String))
  const accounts = readable_accounts.filter(a => known.has(String(a.uuid)) && (!selected_account || String(a.uuid) === selected_account))
  // CampaignCoverage for the day with its reset (payload/resolved deferred).
  const ids = accounts.map(a => a.uuid)
  const rows = ids.length ? (await currentDb().query(`SELECT c.id, c.date, c.account_id, c.reset_id,
      r.uuid AS r_uuid, r.revision AS r_revision, r.actor_uuid AS r_actor_uuid, r.date_from AS r_date_from, r.date_to AS r_date_to,
      r.created_at AS r_created_at, r.fetched_at AS r_fetched_at, r.finished_at AS r_finished_at, r.status AS r_status,
      r.error_code AS r_error_code, r.currency AS r_currency, r.timezone AS r_timezone, r.account_id AS r_account_id,
      r.source_revision AS r_source_revision, r.retry_at AS r_retry_at, r.insights_only AS r_insights_only, r.lead_query AS r_lead_query
    FROM crm_domain_campaigncoverage c JOIN crm_domain_campaignreset r ON r.uuid = c.reset_id
    WHERE c.account_id = ANY($1::uuid[]) AND c.date = $2 ORDER BY c.id`, [ids, iso(day)])).rows : []
  const covers = rows.map((c: any) => {
    const reset: any = {}
    for (const [k, v] of Object.entries(c)) if (k.startsWith('r_')) reset[k.slice(2)] = v
    return { id: c.id, date: c.date, account_id: c.account_id, reset_id: c.reset_id, reset }
  })
  const effective = new Map<string, any>()
  for (const c of covers) effective.set(String(c.account_id), c.reset)
  for (const c of await overlays(accounts, day, day, covers) as any[]) {
    if (String(c.employee_uuid) === employee) effective.set(String(c.account_id), c.reset)
  }
  const published = accounts.filter(a => effective.has(String(a.uuid))).map(a => [a, effective.get(String(a.uuid))] as const)
    .filter(([a, r]) => r.status === 'complete' && r.currency === a.currency && r.fetched_at).map(([, r]) => r)
  let latest: any = null
  for (const r of published) if (latest === null || tsKey(r.fetched_at) > tsKey(latest)) latest = r.fetched_at
  return {
    scope: 'known_employee_accounts', expected: accounts.length,
    published: published.length,
    last_fetched_at: latest ? pyIsoUtc(latest) : null,
  }
}

export async function refresh_permission(ctx: any, team: string, day: string): Promise<[boolean, string]> {
  const { allowed, bounds } = await import('./current_month.js')
  if (!['ceo', 'leader'].includes(ctx['role'])) return [false, 'Chỉ CEO/Leader được lấy lại dữ liệu.']
  if (ctx.team_read_access && !(ctx.write_teams ?? []).some((t: any) => t['uuid'] === team)) return [false, 'Bạn chỉ có quyền xem Team này.']
  if (!(await allowed(day, day)) || iso(day) > iso((await bounds())[1])) return [false, 'Chỉ lấy lại ngày đã đến trong tháng hiện tại.']
  return [true, '']
}

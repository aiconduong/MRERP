// Port of crm_domain/google_trace.py.
// ADR-0096: the CPQC detail of a GG unit cell lists the Team's stored Google Ads campaign reads.
//
// Same numbers as the GG table (google_cost.converted); never calls Google. Google is read on the
// schedule, so the detail has no manual Reload.
import { currentDb, permissionDenied } from '@mrerp/core'
import { pyIsoUtc } from '../../../core/src/extra/crm-facebook-helpers.js'
import { PyDecimal } from '../../../core/src/extra/crm-sheet-a-pydecimal.js'
import * as google_cost from './google_cost.js'

export const CLOSED = 'CANCELED'
export const NO_REFRESH = 'Khối GG đọc Google Ads theo lịch, chưa lấy lại tay được.'

/** trace(ctx, team, eid, day, refs, account=None, page=1) */
export async function trace(ctx: any, team: unknown, eid: string, day: string, refs: any[], account: string | null = null, page = 1): Promise<Record<string, any>> {
  day = String(day)
  const accounts = await google_cost.team_accounts(team)
  if (account && !accounts.some(a => String(a.uuid) === account)) throw permissionDenied('Tài khoản quảng cáo ngoài phạm vi được xem.')
  const [result, issues, , traces] = await google_cost.converted(ctx, team, day, day, refs, { nonzero_only: true, account_uuid: account })
  const rows = (traces.get(google_cost.cell_key(eid, day)) ?? []).filter(r => PyDecimal.of(r.spend).gt(0))
  rows.sort((a, b) => PyDecimal.of(b.amount).cmp(PyDecimal.of(a.amount))
    || (a.account_id < b.account_id ? -1 : a.account_id > b.account_id ? 1 : 0)
    || (a.campaign_id < b.campaign_id ? -1 : a.campaign_id > b.campaign_id ? 1 : 0))
  const chosen = accounts.filter(a => !account || String(a.uuid) === account)
  const ok = (await currentDb().query<{ account_id: string; finished_at: string }>(`SELECT account_id, finished_at FROM crm_domain_googleadssync
    WHERE account_id = ANY($1::uuid[]) AND state = 'ok' AND date_from <= $2 AND date_to >= $2 ORDER BY finished_at DESC`,
  [chosen.map(a => a.uuid), day])).rows
  const latest = ok.length ? ok[0].finished_at : null
  const read = new Set(ok.map(r => String(r.account_id)))
  // User 21/11/2026: closed (CANCELED) accounts are not counted unless they were still read that day.
  const counted = chosen.filter(a => read.has(String(a.uuid)) || a.status !== CLOSED)
  const status = {
    scope: 'team_google_accounts', expected: counted.length,
    published: counted.filter(a => read.has(String(a.uuid))).length,
    last_fetched_at: latest ? pyIsoUtc(latest) : null,
  }
  return {
    can_refresh: false, refresh_unavailable_reason: NO_REFRESH, source: 'google', source_status: status,
    date: day, employee_uuid: eid, calculation: result.get(google_cost.cell_key(eid, day)) ?? null,
    rows: rows.slice((page - 1) * 50, page * 50), count: rows.length, page, issues,
    currencies: [...new Set(rows.map(r => r.currency as string))].sort(),
  }
}

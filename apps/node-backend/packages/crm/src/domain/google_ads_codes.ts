// Port of crm_domain/google_ads_codes.py.
// ADR-0096 (user 20/11/2026): Ads codes on Google campaign names (TULT, DONGNT…) -> the Team's ERP people.
//
// CEO or the Team's Leader add/remove; everyone who can open the Google connection reads. User 26/11/2026: each Team
// has its own code table (a code belongs to one person inside the Team; another Team may use the same code).
import { randomUUID } from 'node:crypto'
import { type Ctx, atomic, currentDb, defineView, localDate, notFound, now, permissionDenied, respond, validationError } from '@mrerp/core'
import { createAudit, drfJsonDateTime } from '../../../core/src/extra/crm-facebook-helpers.js'
import { pySplit } from '../../../core/src/extra/crm-sales-py.js'
import { isDict, pyStr, pyTruthy } from '../../../core/src/extra/crm-webcake-a-py.js'
import { ERP_SOURCE } from './erp_ads_codes.js'
import { owners, team_accounts, unknown_code } from './google_cost.js'
import * as g from './google_ads.js'
import { scope } from './google_ads.js'
import type { AdsCodeAlias, AdsCodeFix } from './models.js'

export const ERP_ONLY = 'Mã Ads gắn ở hồ sơ nhân sự ERP (ô Mã Ads).'
/** re.compile(r'\w{2,20}') used with fullmatch — 01/12/2026: same rule as google_cost.unknown_code (ĐAIGG). */
export const CODE = /^[\p{L}\p{N}_]{2,20}$/u

const get = (o: any, k: string, dflt: unknown) => (isDict(o) && Object.hasOwn(o, k) ? o[k] : dflt)

/** The Team's people, including those who left (plan approved 20/11/2026: codes stay with their person). */
export function people(ctx: any, team: unknown): Map<string, any> {
  const current = Object.hasOwn(ctx, 'performance_employees') ? ctx.performance_employees : get(ctx, 'employees', [])
  const staff: any[] = [...current, ...get(ctx, 'former_employees', [])]
  const out = new Map<string, any>()
  for (const e of staff) if (pyStr(get(e, 'team_uuid', null)) === pyStr(team)) out.set(pyStr(e.uuid), e)
  return out
}

export function left(person: any): boolean {
  return pyTruthy(person) && ['terminated', 'paused'].includes(get(person, 'status', null))
}

/**
 * User 26/11/2026: only someone whose row the cost report shows (an Ads title, not Leader/CEO) can take a code;
 * otherwise the money would sit on a hidden row.
 */
export async function pickable(person: any): Promise<boolean> {
  const { ADS_TITLES } = await import('./ads_participation.js')
  // User 01/12/2026 ("Gán mã TAMVD cho Leader Tâm"): a Leader may own a code; the cost report then shows the
  // Leader's row in Tổng hợp MKT (ads_participation.filter_ads_report), without a tab or a ranking.
  if (pyTruthy(person) && get(person, 'rank', null) === 'leader') return true
  const titles: Set<string> | string[] = ADS_TITLES
  const has = (t: unknown) => (titles instanceof Set ? titles.has(t as string) : (titles as string[]).includes(t as string))
  return pyTruthy(person) && has(get(person, 'job_title', null)) && !['leader', 'manager', 'ceo'].includes(get(person, 'rank', null))
}

export async function codes_payload(ctx: any, team: string): Promise<any[]> {
  const staff = people(ctx, team)
  const rows = (await currentDb().query<AdsCodeAlias>('SELECT * FROM crm_domain_adscodealias WHERE team_uuid = $1 ORDER BY code', [team])).rows
  return rows.map(r => {
    const e = String(r.employee_uuid)
    const person = staff.get(e)
    return {
      uuid: String(r.uuid), code: r.code, employee_uuid: e,
      employee_name: get(person ?? {}, 'name', ''), employee_code: get(person ?? {}, 'code', ''),
      active: staff.has(e) && !left(person), former: left(person), left_on: get(pyTruthy(person) ? person : {}, 'left_on', null),
      // HR rule (20/11/2026): a person keeps their code until they leave; then it is retired, never moved.
      locked: left(person),
      from_erp: String(r.created_by) === ERP_SOURCE, // ADR-0121: changed on the ERP profile only
    }
  })
}

/** Codes on this month's campaign names of the Team's Google accounts that no person or code owns yet. */
export async function suggested(ctx: any, team: string): Promise<string[]> {
  const owner = await owners(ctx, team)
  const first = localDate(now()).slice(0, 8) + '01'
  const accounts = (await team_accounts(team)).map(a => a.uuid)
  const raw = (await currentDb().query<{ name: string }>(`SELECT DISTINCT name FROM crm_domain_googleadscampaignday
    WHERE account_id = ANY($1::uuid[]) AND date >= $2`, [accounts, first])).rows.map(r => r.name)
  const { canonical_name } = await import('./ads_code_fix.js')
  const names: string[] = []
  for (const n of raw) names.push(await canonical_name(team, n) as string) // ADR-0118: a fixed typo is not a code of its own
  const out = new Set<string>()
  for (const n of names) {
    const code = unknown_code(n)
    if (code && (await owner(n)) === null) out.add(code)
  }
  return [...out].sort(byCodePoint)
}

const byCodePoint = (a: string, b: string) => {
  const x = Array.from(a), y = Array.from(b)
  for (let i = 0; i < Math.min(x.length, y.length); i++) {
    const d = x[i].codePointAt(0)! - y[i].codePointAt(0)!
    if (d) return d
  }
  return x.length - y.length
}

export async function fixes_payload(team: string): Promise<any[]> {
  const rows = (await currentDb().query<AdsCodeFix>('SELECT * FROM crm_domain_adscodefix WHERE team_uuid = $1 ORDER BY wrong', [team])).rows
  return rows.map(f => ({ uuid: String(f.uuid), wrong: f.wrong, right: f.right, created_at: drfJsonDateTime(f.created_at) }))
}

const NO_STORE = { 'Cache-Control': 'private, no-store' }
const dataOf = (request: Ctx): Record<string, any> => (isDict(request.data) ? request.data : {})

export const GoogleAdsCodesView = defineView({
  async get(request: Ctx) {
    const team = await scope(request, request.query.team ?? null)
    const staff = [...people(request.auth, team).values()].sort((a, b) =>
      byCodePoint(pyTruthy(get(a, 'name', null)) ? a.name : '', pyTruthy(get(b, 'name', null)) ? b.name : '')
      || byCodePoint(pyTruthy(get(a, 'code', null)) ? a.code : '', pyTruthy(get(b, 'code', null)) ? b.code : ''))
    const listed: any[] = []
    for (const e of staff) {
      listed.push({ uuid: pyStr(e.uuid), name: get(e, 'name', ''), code: get(e, 'code', ''), former: left(e), left_on: get(e, 'left_on', null), pickable: await pickable(e) })
    }
    return respond(200, {
      codes: await codes_payload(request.auth, team), suggested: await suggested(request.auth, team),
      fixes: await fixes_payload(team), people: listed,
    }, NO_STORE)
  },

  async post(request: Ctx) {
    const data = dataOf(request)
    await scope(request, data.team ?? null, true)
    // ADR-0128 (user 03/12/2026): a person is recognised only by the Ads code on their ERP profile.
    throw permissionDenied(ERP_ONLY)
  },
})

export const GoogleAdsCodeView = defineView({
  async delete(request: Ctx) {
    const row = (await currentDb().query<AdsCodeAlias>('SELECT * FROM crm_domain_adscodealias WHERE uuid = $1', [request.params.uuid])).rows[0]
    if (!row) throw notFound('Không tìm thấy mã Ads.')
    await scope(request, String(row.team_uuid), true)
    // ADR-0128: the codes already in the table stay (removing one would move its past numbers); ERP edits its own.
    throw permissionDenied(ERP_ONLY)
  },
})

async function insertFix(team: string, wrong: string, right: string, created_by: string): Promise<AdsCodeFix> {
  return (await currentDb().query<AdsCodeFix>(`INSERT INTO crm_domain_adscodefix (uuid, team_uuid, wrong, "right", created_by, created_at)
    VALUES ($1, $2, $3, $4, $5, $6) RETURNING *`, [randomUUID(), team, wrong, right, created_by, now()])).rows[0]
}

/**
 * ADR-0118 (user 28/11/2026): CEO or the Team's Leader fixes a typo'd code in place (THANHTT -> THANHNN); the
 * report reads it as the right code at once. Matched on the code only, never on a name.
 */
export const AdsCodeFixesView = defineView({
  async post(request: Ctx) {
    const data = dataOf(request)
    const keys = Object.keys(data)
    if (keys.length !== 3 || !['team', 'wrong', 'right'].every(k => keys.includes(k))) throw validationError('Dữ liệu không hợp lệ.')
    const team = await scope(request, data.team, true)
    const [wrong, right] = ['wrong', 'right'].map(k => pySplit(pyStr(data[k]).toUpperCase()).join(' '))
    if (!CODE.test(wrong) || !CODE.test(right)) throw validationError('Mã chỉ gồm chữ in hoa, số và dấu _ (2–20 ký tự).')
    if (wrong === right) throw validationError('Mã mới trùng mã cũ.')
    const db = currentDb()
    const owner = (await db.query<AdsCodeAlias>('SELECT * FROM crm_domain_adscodealias WHERE team_uuid = $1 AND code = $2 ORDER BY uuid LIMIT 1', [team, wrong])).rows[0]
    if (owner) {
      const name = get(people(request.auth, team).get(String(owner.employee_uuid)) ?? {}, 'name', 'một nhân sự')
      throw validationError(`Mã ${wrong} đang gắn cho ${pyStr(name)}. Bỏ gắn trước khi sửa mã.`)
    }
    const current = new Map((await db.query<AdsCodeFix>('SELECT wrong, "right" FROM crm_domain_adscodefix WHERE team_uuid = $1', [team])).rows.map(f => [f.wrong, f.right]))
    const final = current.get(right) ?? right // one level: point at the end of a chain
    if (final === wrong) throw validationError(`Không sửa vòng: ${right} đang được tính là ${wrong}.`)
    const actor = request.auth['employee_uuid']
    await atomic(async () => {
      const q = currentDb()
      // Codes already fixed to `wrong` now point at the final code too (never a chain).
      const moved = (await q.query<AdsCodeFix>('SELECT * FROM crm_domain_adscodefix WHERE team_uuid = $1 AND "right" = $2 ORDER BY uuid FOR UPDATE', [team, wrong])).rows
      for (const fix of moved) {
        await q.query('DELETE FROM crm_domain_adscodefix WHERE uuid = $1', [fix.uuid])
        await insertFix(team, fix.wrong, final, actor)
      }
      const before = (await q.query<AdsCodeFix>('SELECT * FROM crm_domain_adscodefix WHERE team_uuid = $1 AND wrong = $2 ORDER BY uuid LIMIT 1', [team, wrong])).rows[0]
      if (before) await q.query('DELETE FROM crm_domain_adscodefix WHERE uuid = $1', [before.uuid]) // a re-edit is a new row (new time), so report caches see the change
      const row = await insertFix(team, wrong, final, actor)
      await createAudit({ actor_uuid: actor, action: 'ads_code_fixed', kind: 'google', object_uuid: row.uuid,
        before: before ? { right: before.right } : {}, after: { team: String(team), wrong, right: final } })
    })
    return respond(201, { fixes: await fixes_payload(team) })
  },
})

export const AdsCodeFixView = defineView({
  async delete(request: Ctx) {
    const row = (await currentDb().query<AdsCodeFix>('SELECT * FROM crm_domain_adscodefix WHERE uuid = $1', [request.params.uuid])).rows[0]
    if (!row) throw notFound('Không tìm thấy mã đã sửa.')
    const team = await scope(request, String(row.team_uuid), true)
    await atomic(async () => {
      await createAudit({ actor_uuid: request.auth['employee_uuid'], action: 'ads_code_fix_undone', kind: 'google', object_uuid: row.uuid,
        before: { team: String(team), wrong: row.wrong, right: row.right }, after: {} })
      await currentDb().query('DELETE FROM crm_domain_adscodefix WHERE uuid = $1', [row.uuid])
    })
    return { fixes: await fixes_payload(team) }
  },
})

/** urls.py routes of this module and google_ads.py (for the integration's domain/urls.ts), in urls.py order. */
export function register_google_urls(app: { mount(path: string, def: any): void }): void {
  app.mount('/api/v1/crm/google/configuration/', g.GoogleConfigurationView)
  app.mount('/api/v1/crm/google/sources/', g.GoogleSourcesView)
  app.mount('/api/v1/crm/google/accounts/refresh/', g.GoogleAccountsRefreshView)
  app.mount('/api/v1/crm/google/preview/', g.GooglePreviewView)
  app.mount('/api/v1/crm/google/mccs/', g.GoogleMccsView)
  app.mount('/api/v1/crm/google/mccs/<uuid:uuid>/', g.GoogleMccView)
  app.mount('/api/v1/crm/google/ads-codes/', GoogleAdsCodesView)
  app.mount('/api/v1/crm/google/ads-codes/<uuid:uuid>/', GoogleAdsCodeView)
  app.mount('/api/v1/crm/google/ads-codes/fixes/', AdsCodeFixesView)
  app.mount('/api/v1/crm/google/ads-codes/fixes/<uuid:uuid>/', AdsCodeFixView)
}

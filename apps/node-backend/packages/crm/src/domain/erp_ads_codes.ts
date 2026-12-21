// Port of crm_domain/erp_ads_codes.py.
// ADR-0121 (user 02/12/2026): the Ads code on the ERP profile fills the Team's Ads code table (ADR-0096).
//
// "Thêm ô vào hồ sơ ERP" + "Theo ERP": HR or the Team's Leader writes BHANH on the profile; CRM puts (Team, BHANH) ->
// that person into AdsCodeAlias, which every reader already uses (Webcake/LadiPage/POS orders, GG/FB costs, reports).
// - ERP wins: a CRM row with the same code for another person is moved to the ERP person (audited).
// - Rows that came from ERP are marked (created_by = ERP_SOURCE); clearing the code in ERP removes the row. Rows a
//   Leader added in CRM for codes ERP does not name stay as they are.
// - Only Teams whose people the context lists are touched, and nothing at all when ERP does not send ads_code yet.
// - Runs when CRM reads the ERP context (requests, worker); skipped while nothing changed. Never blocks a request.
import { randomUUID } from 'node:crypto'
import { atomic, currentCache, currentDb, now } from '@mrerp/core'
import { NAMESPACE_URL, sha256hex, uuid5 } from '../../../core/src/extra/crm-cpqc-py.js'
import { createAudit, pyDumps, pyStr } from '../../../core/src/extra/crm-facebook-helpers.js'
import { pySplit } from '../../../core/src/extra/crm-sales-py.js'
import type { AdsCodeAlias } from './models.js'

export const ERP_SOURCE = uuid5(NAMESPACE_URL, 'mrerp:employee.ads_code')
export const SEEN = 600 // seconds a context digest is remembered as already applied

const truthy = (v: unknown) => !(v === null || v === undefined || v === false || v === 0 || v === '')

/** ''.join(str(code or '').upper().split()) */
export function norm(code: unknown): string {
  return pySplit(truthy(code) ? pyStr(code).toUpperCase() : '').join('')
}

/** Python str ordering (code points). */
const byCodePoint = (a: string, b: string) => {
  const x = Array.from(a), y = Array.from(b)
  for (let i = 0; i < Math.min(x.length, y.length); i++) {
    const d = x[i].codePointAt(0)! - y[i].codePointAt(0)!
    if (d) return d
  }
  return x.length - y.length
}

/** Key of the (team, code) pairs. */
const pair = (team: string, code: string) => `${team}\u0000${code}`
const unpair = (key: string): [string, string] => { const i = key.indexOf('\u0000'); return [key.slice(0, i), key.slice(i + 1)] }

/**
 * (teams fully listed, {(team, code): employee uuid}) from the ERP context; null when ERP sends no ads_code.
 * The mapping is a Map keyed by `${team}\0${code}` (insertion order as the Python dict).
 */
export function wanted(ctx: any): [Set<string>, Map<string, string>] | null {
  const people = new Map<string, any>()
  for (const key of ['employees', 'performance_employees', 'former_employees']) {
    for (const e of (truthy(ctx?.[key]) ? ctx[key] : []) as any[]) {
      if (truthy(e?.uuid) && truthy(e?.team_uuid)) {
        const id = pair(pyStr(e.uuid), pyStr(e.team_uuid)) // ADR-0168: a person of two Teams holds the code in both
        if (!people.has(id)) people.set(id, e)
      }
    }
  }
  if (!people.size || ![...people.values()].some(e => Object.hasOwn(e, 'ads_code'))) return null
  // Only Teams whose working people the context lists. ERP sends every former employee the actor can see (a CEO
  // context for Team A carries people who left Team B); counting B as "fully listed" from one former person removed
  // B's other ERP codes until B's own context put them back (draft 07/12, prod once on 04/12).
  const teams = new Set<string>()
  for (const key of ['employees', 'performance_employees']) {
    for (const e of (truthy(ctx?.[key]) ? ctx[key] : []) as any[]) if (truthy(e?.uuid) && truthy(e?.team_uuid)) teams.add(pyStr(e.team_uuid))
  }
  const codes = new Map<string, string>()
  for (const e of people.values()) {
    const code = norm(e.ads_code)
    if (code && teams.has(pyStr(e.team_uuid))) codes.set(pair(pyStr(e.team_uuid), code), pyStr(e.uuid))
  }
  return [teams, codes]
}

export async function sync(ctx: any): Promise<number> {
  const found = wanted(ctx)
  if (found === null) return 0
  const [teams, codes] = found
  const lines = [...codes.entries()].map(([k, e]) => { const [t, c] = unpair(k); return `${t}|${c}|${e}` })
  const digest = sha256hex(pyDumps([[...teams].sort(byCodePoint), lines.sort(byCodePoint)]))
  const key = 'erp-ads-codes:' + digest
  try {
    if (truthy(await currentCache().get(key))) return 0
  } catch {
    // no cache: just do the (idempotent) work
  }
  const changed = await apply(teams, codes)
  try {
    await currentCache().set(key, 1 as any, SEEN)
  } catch {
    // ignore
  }
  return changed
}

/** apply(teams, codes): codes is the Map from wanted() (or [[team, code], employee] pairs). */
export async function apply(teams: Iterable<string>, codes: Map<string, string> | Iterable<[[string, string], string]>): Promise<number> {
  const wantedCodes = codes instanceof Map ? codes : new Map([...codes].map(([[t, c], e]) => [pair(t, c), e] as [string, string]))
  let changed = 0
  await atomic(async () => {
    const db = currentDb()
    const found = (await db.query<AdsCodeAlias>('SELECT * FROM crm_domain_adscodealias WHERE team_uuid = ANY($1::uuid[]) ORDER BY uuid FOR UPDATE', [[...teams]])).rows
    const rows = new Map<string, AdsCodeAlias>(found.map(r => [pair(String(r.team_uuid), r.code), r]))
    for (const [k, employee] of wantedCodes) {
      const [team, code] = unpair(k)
      let row = rows.get(k)
      if (row === undefined) {
        try {
          row = await atomic(async () => (await currentDb().query<AdsCodeAlias>(
            'INSERT INTO crm_domain_adscodealias (uuid, team_uuid, code, employee_uuid, created_by, created_at) VALUES ($1, $2, $3, $4, $5, $6) RETURNING *',
            [randomUUID(), team, code, employee, ERP_SOURCE, now()])).rows[0])
        } catch (e: any) {
          if (e?.code === '23505') continue // written at the same moment by another process
          throw e
        }
        await createAudit({ actor_uuid: ERP_SOURCE, action: 'ads_code_erp_added', kind: 'google', object_uuid: row!.uuid,
          before: {}, after: { team, code, employee } })
        const { release_code } = await import('./ads_code_fix.js') // ADR-0122: orders shown under the code move to the person
        await release_code(team, code, employee)
        changed += 1
      } else if (String(row.employee_uuid) !== employee || String(row.created_by) !== ERP_SOURCE) {
        const before = { code, employee: String(row.employee_uuid), created_by: String(row.created_by) }
        await db.query('UPDATE crm_domain_adscodealias SET employee_uuid = $2, created_by = $3 WHERE uuid = $1', [row.uuid, employee, ERP_SOURCE])
        await createAudit({ actor_uuid: ERP_SOURCE, action: 'ads_code_erp_set', kind: 'google', object_uuid: row.uuid,
          before, after: { team, code, employee } })
        changed += 1
      }
    }
    for (const [k, row] of rows) {
      const [team, code] = unpair(k)
      if (String(row.created_by) === ERP_SOURCE && !wantedCodes.has(k)) {
        await createAudit({ actor_uuid: ERP_SOURCE, action: 'ads_code_erp_removed', kind: 'google', object_uuid: row.uuid,
          before: { team, code, employee: String(row.employee_uuid) }, after: {} })
        await db.query('DELETE FROM crm_domain_adscodealias WHERE uuid = $1', [row.uuid])
        changed += 1
      }
    }
  })
  if (changed) console.info('erp_ads_codes.synced', { changed })
  return changed
}

export async function sync_quietly(ctx: any): Promise<number> {
  try {
    return await sync(ctx)
  } catch (e) {
    // the code table is a convenience; never block sign-in or a worker step on it
    console.error('erp_ads_codes.failed', (e as Error)?.name)
    return 0
  }
}

// crm_domain/ads_code_fix.py — ADR-0118 (user 28/11/2026): a typo'd Ads code counts as the right code in its Team.
//
// Applied at one place before any recognition: the code read from a campaign name (GG, FB) or from the order form is
// replaced by the right code. Then the Team's code table, ERP codes and the "Chưa nhận diện" row all see the right
// code, so mapping the right code to a person later takes the typo with it. Matched on the code only, never on a name.
import { currentDb, now } from '@mrerp/core'
import { NAMESPACE_URL, pyUuidOrNull, uuid5 } from '../../../core/src/extra/crm-cpqc-py.js'
import { remember } from './request_memo.js'

export const UNASSIGNED = '__unassigned__' // same key as cpqc.UNASSIGNED (the Team's "Chưa nhận diện" row)

/** {wrong: right} of the Team, read once per request. Raw read, like the code table in webcake_order_attribution. */
export async function fixes(team: unknown): Promise<Record<string, string>> {
  const id = pyUuidOrNull(team)
  if (id === null) return {}
  return { ...(await remember(['ads-code-fixes', id], async () => {
    const rows = (await currentDb().query('SELECT wrong, "right" FROM crm_domain_adscodefix WHERE team_uuid = $1', [id])).rows
    const out: Record<string, string> = {}
    for (const r of rows as any[]) out[r.wrong] = r.right
    return out
  })) }
}

export async function canonical_code(team: unknown, code: string): Promise<string> {
  if (!code) return code
  const table = await fixes(team)
  return Object.prototype.hasOwnProperty.call(table, code) ? table[code] : code
}

/** 'THANHTT - VIT - …' -> 'THANHNN - VIT - …' when THANHTT is a fixed typo; any other name is unchanged. */
export async function canonical_name(team: unknown, name: unknown): Promise<unknown> {
  const { unknown_code } = await import('./google_cost.js')
  const code: string = await unknown_code(name)
  const table = await fixes(team)
  const right = code ? table[code] : undefined
  if (!right) return name
  const text = String(name)
  return right + ' -' + text.slice(text.indexOf('-') + 1)
}

/** Cache keys: a fix added or undone changes every report that reads Ads codes. */
export async function fingerprint(): Promise<[string, string, string][]> {
  const rows = (await currentDb().query('SELECT team_uuid, wrong, "right" FROM crm_domain_adscodefix ORDER BY team_uuid, wrong')).rows
  return rows.map((r: any) => [String(r.team_uuid), r.wrong, r.right])
}

// ADR-0122 (user 02/12/2026: "Tab + cộng đơn theo mã"): an order whose form Ads code belongs to nobody of the Team is
// still counted for the Team, under the code. ADR-0128 (user 03/12/2026): until an ERP profile holds the code, the
// orders count in the Team's one "Chưa nhận diện" row; reports read the code table when they are built, so filling
// the code in ERP moves the sales with no reprocessing.
export const CODE_KEY = 'code:'
export const CODE_NAME = 'Chưa nhận diện · '

/** The stand-in person of an unmapped Ads code in a Team (stable: same Team + code = same UUID). */
export function code_person(team: unknown, code: unknown): string {
  const id = pyUuidOrNull(team)
  if (id === null) throw new Error('badly formed hexadecimal UUID string')
  return uuid5(NAMESPACE_URL, `mrecrm-adscode:${id}:${String(code).trim().toUpperCase()}`)
}

/** 'code:DAT' -> 'DAT'; '' for any other attribution key. */
export function person_code(key: unknown): string {
  const text = String(key || '')
  return text.startsWith(CODE_KEY) ? text.slice(CODE_KEY.length) : ''
}

/** A form code that can stand for a person: one word of letters/digits (ML6, DAT, ĐAINP, UMPANREPTILIA). */
export function usable_code(code: unknown): boolean {
  if (!code) return false
  const text = String(code)
  return /^[\p{L}\p{N}][\p{L}\p{N}_]{1,29}$/u.test(text) && !text.includes('/')
}

export type CodeTarget = [string, string, boolean]

/** ADR-0122: where each "under the code" binding of the Team counts now, read from the code table when the report
 * is built: {stand-in UUID: [UUID it counts for, right code, owned?]}. ADR-0128: a code nobody holds counts for
 * UNASSIGNED, the Team's "Chưa nhận diện" row. Read once per request. */
export async function code_targets(team: unknown): Promise<Record<string, CodeTarget>> {
  const id = pyUuidOrNull(team)
  if (id === null) return {}
  return remember(['ads-code-targets', id], async () => {
    const { team_code_owners } = await import('./cpqc.js')
    const owners = new Map(await team_code_owners(id))
    const out: Record<string, CodeTarget> = {}
    const rows = (await currentDb().query(`SELECT DISTINCT employee_uuid, attribution_key FROM crm_domain_webcakereportbinding
      WHERE team_uuid = $1 AND attribution_key LIKE 'code:%'`, [id])).rows
    for (const r of rows as any[]) {
      const code = person_code(r.attribution_key)
      const right = await canonical_code(id, code)
      const owner = owners.get(right) || owners.get(code)
      out[String(r.employee_uuid)] = [owner || UNASSIGNED, right, Boolean(owner)]
    }
    return out
  })
}

/** The UUID an order's binding person counts for now (itself unless it is an "under the code" stand-in). */
export async function target_of(team: unknown, employee_uuid: unknown): Promise<string> {
  const found = (await code_targets(team))[String(employee_uuid)]
  return found ? found[0] : String(employee_uuid)
}

/** Binding persons (ERP people plus stand-ins of codes they now hold) whose orders count for `people`. */
export async function sources_of(team: unknown, people: Iterable<unknown>): Promise<Set<string>> {
  const wanted = new Set([...people].map(p => String(p)))
  const out = new Set(wanted)
  for (const [stand_in, [target]] of Object.entries(await code_targets(team))) if (wanted.has(target)) out.add(stand_in)
  return out
}

/** [[right code, first day]] of codes nobody holds that have accepted orders in the period. */
export async function unowned_code_sales(team: unknown, period: string[]): Promise<[string, string][]> {
  const targets = await code_targets(team)
  if (!Object.keys(targets).length) return []
  const first: Record<string, string> = {}
  const rows = (await currentDb().query(`SELECT b.employee_uuid, MIN(o.date) AS first FROM crm_domain_webcakereportorder o
      JOIN crm_domain_webcakereportbinding b ON b.id = o.binding_id
    WHERE o.state = 'accepted' AND b.team_uuid = $1 AND b.attribution_key LIKE 'code:%' AND o.date BETWEEN $2 AND $3
    GROUP BY b.employee_uuid`, [String(team), period[0], period[period.length - 1]])).rows
  for (const r of rows as any[]) {
    const [, right, owned] = targets[String(r.employee_uuid)] ?? [null, null, true]
    const day = String(r.first)
    if (!owned && right) first[right] = first[right] !== undefined && first[right] < day ? first[right] : day
  }
  return Object.entries(first).sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0))
}

/** ADR-0122: the Leader mapped CODE to a person. The orders shown under the code (and its fixed typos) take the
 * person's name on the orders screen, and orders still waiting with this code are checked again at once. */
export async function release_code(team: unknown, code: unknown, employee_uuid: string, name = ''): Promise<number> {
  const db = currentDb()
  const right = String(code || '').trim().toUpperCase()
  const codes = new Set([right])
  for (const [wrong, fixed] of Object.entries(await fixes(team))) if (fixed === right) codes.add(wrong)
  const stand_ins = [...codes].map(c => code_person(team, c))
  const moved = name
    ? await db.query('UPDATE crm_domain_order SET employee_uuid = $3, employee_name = $4 WHERE team_uuid = $1 AND employee_uuid = ANY($2::uuid[])', [String(team), stand_ins, employee_uuid, name])
    : await db.query('UPDATE crm_domain_order SET employee_uuid = $3 WHERE team_uuid = $1 AND employee_uuid = ANY($2::uuid[])', [String(team), stand_ins, employee_uuid])
  await db.query('UPDATE crm_domain_webcakewebhookinbox SET employee_uuid = $3 WHERE team_uuid = $1 AND employee_uuid = ANY($2::uuid[])', [String(team), stand_ins, employee_uuid])
  await db.query(`UPDATE crm_domain_webcakewebhookinbox SET next_attempt_at = $3 WHERE team_uuid = $1 AND state = 'pending'
    AND jsonb_typeof(attribution -> 'radio_code') = 'string' AND attribution ->> 'radio_code' = ANY($2::text[])`, [String(team), [...codes], now()])
  return moved.rowCount
}

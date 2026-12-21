// ADR-0148 (user 09/12/2026: "Gắn mã + page", "Phần nền trước", "Người giữ page"): the backend part of ADR-0139.
//
// A Team's landing page (or a whole landing domain) may have one holder: an ERP person working in the Team. An order
// whose form carries no Ads code, or a code nobody of the Team holds in ERP (a product word such as BỘT, TIN, 187),
// counts for the holder of its page. A code a person holds still wins over the page. No screen yet: holders are set
// with the set_page_owner command, audited.
import { randomUUID } from 'node:crypto'
import { currentDb, now } from '@mrerp/core'
import { pyStr, pyTruthy, pyUUID } from '../../../core/src/extra/crm-webcake-a-py.js'
import { remember } from './request_memo.js'

export const ACTION_SET = 'page_owner.set'
export const ACTION_REMOVE = 'page_owner.removed'

/** 'https://www.homepana.top/tinhocvp/?utm=x' -> 'homepana.top/tinhocvp'; 'homepana.top' stays a whole-domain key. */
export function page_key(raw: unknown): string {
  let text = pyStr(raw ?? '').trim().toLowerCase()
  text = text.replace(/^[a-z][a-z0-9+.-]*:\/\//, '').replace(/[?#].*$/, '').replace(/^www\./, '')
  text = text.replace(/\/+$/, '')
  return text.length <= 300 ? text : ''
}

/** {page key: employee uuid} of the Team, read once per request. */
export async function holders(team: unknown): Promise<Record<string, string>> {
  const id = pyUUID(pyStr(team))
  return { ...(await remember(['page-owners', id], async () => {
    const rows = (await currentDb().query<{ page_key: string; employee_uuid: string }>(
      'SELECT page_key, employee_uuid::text AS employee_uuid FROM crm_domain_pageowner WHERE team_uuid = $1', [id])).rows
    const out: Record<string, string> = {}
    for (const r of rows) out[r.page_key] = r.employee_uuid
    return out
  })) }
}

/** The holder of the page an order came from: the exact page first, then its whole domain. Null when none. */
export async function holder_of(team: unknown, page_name: unknown): Promise<string | null> {
  const key = page_key(page_name)
  if (!key) return null
  const table = await holders(team)
  if (Object.prototype.hasOwnProperty.call(table, key)) return table[key]
  const domain = key.split('/')[0]
  return Object.prototype.hasOwnProperty.call(table, domain) ? table[domain] : null
}

/** The page of a webhook payload: its page name (a link) or, failing that, its location. */
export function page_of(payload: unknown): string {
  const p: any = pyTruthy(payload) && typeof payload === 'object' ? payload : {}
  return pyStr(pyTruthy(p.page_name) ? p.page_name : pyTruthy(p.location) ? p.location : '')
}

/** Set (or, with employee null, remove) the holder of a page. Audited; one holder per page in a Team. */
export async function set_holder(team: string, raw_page: string, employee: string | null, actor: string, reason: string) {
  const key = page_key(raw_page)
  if (!key || !key.includes('.')) throw new Error('Page không hợp lệ.')
  if (!reason.trim()) throw new Error('Thiếu lý do.')
  const db = currentDb()
  const before = (await db.query<any>('SELECT uuid::text AS uuid, employee_uuid::text AS employee_uuid FROM crm_domain_pageowner WHERE team_uuid = $1 AND page_key = $2',
    [team, key])).rows[0] ?? null
  const at = now().toISOString()
  if (employee === null) {
    if (before) await db.query('DELETE FROM crm_domain_pageowner WHERE uuid = $1', [before.uuid])
  } else if (before) {
    await db.query('UPDATE crm_domain_pageowner SET employee_uuid = $2, created_by = $3, created_at = $4, reason = $5 WHERE uuid = $1',
      [before.uuid, employee, actor, at, reason])
  } else {
    await db.query(`INSERT INTO crm_domain_pageowner (uuid, team_uuid, page_key, employee_uuid, created_by, created_at, reason)
      VALUES ($1, $2, $3, $4, $5, $6, $7)`, [randomUUID(), team, key, employee, actor, at, reason])
  }
  await db.query(`INSERT INTO crm_domain_audit (uuid, actor_uuid, action, kind, object_uuid, before, after, reason, created_at)
    VALUES ($1, $2, $3, 'webcake', $4, $5, $6, $7, $8)`,
  [randomUUID(), actor, employee === null ? ACTION_REMOVE : ACTION_SET, team,
    JSON.stringify({ page: key, employee_uuid: before?.employee_uuid ?? null }), JSON.stringify({ page: key, employee_uuid: employee }), reason, at])
  return key
}

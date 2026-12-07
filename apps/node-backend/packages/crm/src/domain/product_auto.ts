// crm_domain/product_auto.py — ADR-0108 (user 26/11: a new Team only fills its tokens and keys): a Team's first
// product list builds itself.
//
// A Team with no product yet gets its products from its own saved orders and campaign names, the same rules as the
// operator command `reconcile_products --apply` (never edits orders, never calls anything outside). A Team that
// already has a product list is never touched: its Leader keeps naming and merging products on the screen.
import { currentCache, currentDb, localDate, now } from '@mrerp/core'
import { createAudit } from '../../../core/src/extra/crm-facebook-helpers.js'
import { addDays } from '../../../core/src/extra/crm-sheet-a-pyio.js'
import { stringIO } from '../../../core/src/extra/crm-webcake-a-command.js'
import { pyStrCmp } from '../../../core/src/extra/crm-webcake-a-py.js'
import * as automation_context from './automation_context.js'
import { handle as reconcile_products } from './management/commands/reconcile_products.js'
import { form_product_names, load_catalog, lookup } from './product_mapping.js'

/** timedelta(hours=6) in seconds */
export const EVERY = 6 * 3600
export const STARTED = 'product.catalog_auto'
export const REASON = 'ADR-0108: tự tạo danh mục sản phẩm cho Team mới từ đơn và tên campaign đã lưu.'

export async function candidate_teams(): Promise<string[]> {
  const db = currentDb()
  const teams = new Set<string>()
  for (const r of (await db.query<{ t: string }>('SELECT DISTINCT team_uuid::text AS t FROM crm_domain_webcakewebhookinbox WHERE NOT (team_uuid IS NULL)')).rows) teams.add(r.t)
  for (const r of (await db.query<{ t: string }>('SELECT DISTINCT team_uuid::text AS t FROM crm_domain_campaignday WHERE NOT (team_uuid IS NULL)')).rows) teams.add(r.t)
  for (const r of (await db.query<{ t: string }>('SELECT DISTINCT team_uuid::text AS t FROM crm_domain_productreference')).rows) teams.delete(r.t)
  return [...teams].sort(pyStrCmp)
}

const productCount = async (team: string) =>
  Number((await currentDb().query<{ n: number }>('SELECT COUNT(*)::int AS n FROM crm_domain_productreference WHERE team_uuid = $1', [team])).rows[0].n)

/** One Team per call at most. Returns true when a Team was handled. */
export async function auto_products(at: Date | null = null): Promise<boolean> {
  const moment = at ?? now()
  for (const team of await candidate_teams()) {
    const last = (await currentDb().query<{ recent: boolean }>(
      `SELECT ($2::timestamptz - created_at) < interval '6 hours' AS recent FROM crm_domain_audit
        WHERE action = $1 AND after -> 'team_uuid' = to_jsonb($3::text) ORDER BY created_at DESC LIMIT 1`, [STARTED, moment, team])).rows[0]
    if (last && last.recent) continue
    const actors = await automation_context.team_actors(team)
    if (!actors.length) continue
    await reconcile_products({ team, apply: true, actor: actors[0], reason: REASON, stdout: stringIO() })
    await createAudit({ actor_uuid: actors[0], action: STARTED, kind: 'product', object_uuid: team, after: { team_uuid: team, products: await productCount(team) } })
    return true
  }
  return form_names()
}

export const FORM_NAMES = 'product.catalog_form_names'
export const FORM_REASON = 'Người dùng 01/12/2026: tự thêm tên sản phẩm form ghi sẵn (product_name) vào danh mục.'

/** User 01/12/2026 ("Tự thêm vào danh mục"): a Team with a product list still gets the product names its forms
 * state (Trend `product_name`), at most every 6 hours per Team. Only creates references; never renames or merges. */
export async function form_names(): Promise<boolean> {
  const db = currentDb()
  const since = addDays(localDate(now()), -62)
  const teams = (await db.query<{ t: string }>('SELECT DISTINCT team_uuid::text AS t FROM crm_domain_productreference')).rows.map(r => r.t).sort(pyStrCmp)
  for (const team of teams) {
    if (!(await currentCache().add(`${FORM_NAMES}:${team}`, 1, EVERY))) continue
    const catalog = await load_catalog(team)
    let missing = false
    const payloads = (await db.query<{ payload: any }>('SELECT payload FROM crm_domain_webcakewebhookinbox WHERE team_uuid = $1 AND source_day >= $2', [team, since])).rows
    for (const { payload } of payloads) {
      if (form_product_names(payload).some(name => lookup(name, catalog).reason === 'unknown_product')) {
        missing = true
        break
      }
    }
    const actors = missing ? await automation_context.team_actors(team) : []
    if (!actors.length) continue
    const before = await productCount(team)
    await reconcile_products({ team, apply: true, form_names_only: true, actor: actors[0], reason: FORM_REASON, stdout: stringIO() })
    await createAudit({ actor_uuid: actors[0], action: FORM_NAMES, kind: 'product', object_uuid: team, after: { team_uuid: team, added: (await productCount(team)) - before } })
    return true
  }
  return false
}

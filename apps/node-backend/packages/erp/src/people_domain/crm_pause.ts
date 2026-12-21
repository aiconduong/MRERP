// ADR-0166: CEO/Admin pause CRM for everybody else from Quản trị hệ thống. Checked where a person enters CRM (the session
// context view), never in crm_context itself: the background readers of orders and costs use that and must keep running.
import { type AuthUser, type Ctx, atomic, currentDb, defineView, now, permissionDenied, validationError } from '@mrerp/core'
import { get_actor_employee } from './access.js'
import { MANAGE_ACCESS, VIEW_ADMIN_PANEL } from './capabilities.js'
import type { Employee } from './models.js'
import { audit } from './services.js'

export const CRM_PAUSED_MESSAGE = 'CRM tạm khóa'

interface PauseRow { paused: boolean; changed_at: string; changed_by: string }

const read = async (): Promise<PauseRow | undefined> => (await currentDb().query<PauseRow>(
  `SELECT p.paused, p.changed_at, e.display_name AS changed_by FROM people_domain_crmpause p
   JOIN people_domain_employee e ON e.uuid = p.changed_by_id`)).rows[0]

const exempt = (user: AuthUser, actor: Employee) => user.is_superuser === true || actor.rank === 'ceo'

export async function refuse_when_paused(user: AuthUser): Promise<void> {
  if (!(await read())?.paused) return
  if (!exempt(user, await get_actor_employee(user))) throw permissionDenied(CRM_PAUSED_MESSAGE, 'crm_paused')
}

async function status(ctx: Ctx) {
  const user = ctx.user as AuthUser
  const actor = await get_actor_employee(user)
  const row = await read()
  const paused = row?.paused === true
  return {
    paused, blocked: paused && !exempt(user, actor),
    ...(user.hasPerm(VIEW_ADMIN_PANEL) ? { changed_at: row?.changed_at ?? null, changed_by: row?.changed_by ?? null } : {}),
  }
}

export const CRMPauseView = defineView({
  get: status,
  async post(ctx: Ctx) {
    const actor = await get_actor_employee(ctx.user)
    if (!ctx.user.hasPerm(MANAGE_ACCESS)) throw permissionDenied('Chỉ CEO hoặc Admin được tạm dừng CRM.')
    const paused = ctx.data?.paused
    if (typeof paused !== 'boolean') throw validationError({ paused: 'Chọn tạm dừng hoặc mở lại.' })
    await atomic(async () => {
      const db = currentDb()
      await db.query(`INSERT INTO people_domain_crmpause (id, paused, changed_at, changed_by_id) VALUES (1, false, $1, $2) ON CONFLICT (id) DO NOTHING`, [now(), actor.uuid])
      const changed = await db.query('UPDATE people_domain_crmpause SET paused = $1, changed_at = $2, changed_by_id = $3 WHERE id = 1 AND paused <> $1 RETURNING id', [paused, now(), actor.uuid])
      if (changed.rows.length) await audit({ actor: ctx.user, action: paused ? 'people.crm_access.paused' : 'people.crm_access.resumed', target: actor, target_type: 'Employee', changes: { paused } })
    })
    return status(ctx)
  },
})

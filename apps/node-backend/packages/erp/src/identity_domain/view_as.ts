// Port of identity_domain/view_as.py.
// ADR-0095 / ADR-0101: an Admin (superuser) may use ERP as another person ("Xem như").
// ADR-0101 (user, 20/11/2026, the VPS is a test environment): like the local role switcher, the Admin acts as the
// chosen person, writes included, and can switch to someone else or back at any time. The real session stays the
// Admin's: losing superuser ends it, every switch is audited, and every audit line written meanwhile names the Admin.
import { AsyncLocalStorage } from 'node:async_hooks'
import { randomUUID } from 'node:crypto'
import {
  type AuthUser, type Ctx, type Middleware, type RequestUser, authUser, currentDb, defineView, noContent,
  permissionDenied, userById, uuidField, validationError,
} from '@mrerp/core'
import { audit as platformAudit } from '../platform/audit.js'
import type { Employee } from '../platform/identity.js'

export const SESSION_KEY = 'view_as'
export const MAX_SECONDS = 12 * 60 * 60
export const SAFE_METHODS = new Set(['GET', 'HEAD', 'OPTIONS'])

/** The Admin behind the current request while acting as someone else (contextvars.ContextVar). */
export const ACTING_ADMIN = new AsyncLocalStorage<string | null>()

/** acting_admin(): read by people_domain.services.audit. */
export function acting_admin(): string | null {
  return ACTING_ADMIN.getStore() ?? null
}

/**
 * Bridge for apps that still run the platform view-as middleware (which records the Admin on ctx.state only):
 * binds ctx.state.actingAdmin to ACTING_ADMIN for the rest of the request.
 */
export const acting_admin_context: Middleware = (ctx, next) =>
  ctx.state.actingAdmin ? ACTING_ADMIN.run(ctx.state.actingAdmin, next) : next()

/** people_domain.services.audit(actor=, action=, target=Employee, changes=) with the acting Admin named. */
export async function _audit(o: { actor: RequestUser | AuthUser | null; action: string; target: Pick<Employee, 'uuid'>; target_type?: string; changes?: Record<string, unknown>; ctx?: Ctx }) {
  const db = currentDb()
  const fakeCtx = { db, state: { actingAdmin: acting_admin() ?? o.ctx?.state.actingAdmin ?? null } } as unknown as Ctx
  return platformAudit(fakeCtx, {
    db, actorId: (o.actor && o.actor.isAuthenticated ? o.actor.id : null) as number | null, action: o.action,
    targetType: o.target_type ?? 'Employee', targetUuid: String(o.target.uuid), changes: o.changes ?? {},
  })
}

/** _target_user(user_id): an active user whose employee is in probation/official. */
export async function _target_user(user_id: unknown): Promise<AuthUser | null> {
  if (typeof user_id !== 'number' && typeof user_id !== 'string') return null
  if (!/^\s*[+-]?\d+\s*$/.test(String(user_id))) return null
  const db = currentDb()
  const r = await db.query<{ id: number }>(
    `SELECT u.id FROM auth_user u JOIN people_domain_employee e ON e.identity_user_id = u.id
     WHERE u.id = $1 AND u.is_active AND e.employment_status IN ('probation', 'official')`, [Number(user_id)])
  if (!r.rows.length) return null
  const user = await userById(db, r.rows[0].id)
  return user ? authUser(db, user) : null
}

/** Runs after the native session check, so the Admin's own session is validated first. */
export const ViewAsMiddleware: Middleware = async (request, next) => {
  const state = request.session ? request.session.get(SESSION_KEY) : null
  if (!state) return next()
  const real = request.user
  let target: AuthUser | null = null
  if (real.isAuthenticated && real.is_superuser && typeof state === 'object' && !Array.isArray(state) && Date.now() / 1000 - (state.started ?? 0) < MAX_SECONDS) {
    target = await _target_user(state.user_id)
  }
  if (target === null || target.id === real.id) {
    request.session.pop(SESSION_KEY)
    return next()
  }
  request.realUser = real
  request.user = target
  const username = (real as AuthUser).username
  request.state.actingAdmin = username
  const response = await ACTING_ADMIN.run(username, next)
  response.headers['cache-control'] = 'no-store'
  return response
}

export function real_user(request: Ctx): RequestUser {
  return request.realUser ?? request.user
}

async function employeeOf(userId: number): Promise<Employee | null> {
  const r = await currentDb().query<Employee>('SELECT * FROM people_domain_employee WHERE identity_user_id = $1', [userId])
  return r.rows[0] ?? null
}

/** Extra session fields: who is really logged in, and whether they may use view-as. */
export async function view_as_payload(request: Ctx): Promise<{ can_view_as: boolean; view_as: null | Record<string, unknown> }> {
  const real = real_user(request)
  const viewing = real !== request.user && real.id !== request.user.id
  const out: { can_view_as: boolean; view_as: null | Record<string, unknown> } = { can_view_as: !!(real.isAuthenticated && real.is_superuser), view_as: null }
  if (viewing && real.isAuthenticated) {
    const employee = await employeeOf(real.id)
    out.view_as = {
      real_username: real.username,
      real_name: employee ? (employee.display_name || employee.employee_code) : real.username,
      real_code: employee ? employee.employee_code : null,
    }
  }
  return out
}

function _require_admin(request: Ctx): AuthUser {
  const real = real_user(request)
  if (!(real.isAuthenticated && real.is_superuser)) throw permissionDenied('Chỉ Admin được xem như người khác.')
  return real
}
export { _require_admin }

export const ViewAsOptionsView = defineView({
  async get(request) {
    _require_admin(request)
    const r = await currentDb().query<{ uuid: string; employee_code: string; display_name: string; team_name: string | null }>(
      `SELECT e.uuid, e.employee_code, e.display_name, t.name AS team_name
       FROM people_domain_employee e
       JOIN auth_user u ON u.id = e.identity_user_id
       LEFT JOIN people_domain_team t ON t.uuid = e.team_id
       WHERE u.is_active AND e.employment_status IN ('probation', 'official')
       ORDER BY e.employee_code`)
    return r.rows.map(e => ({ uuid: String(e.uuid), code: e.employee_code, name: e.display_name || e.employee_code, team: e.team_name ?? null }))
  },
}, { permission: 'authenticated' })

export const ViewAsView = defineView({
  async post(request) {
    const real = _require_admin(request)
    // ViewAsRequestSerializer: employee_uuid = UUIDField()
    const errors: Record<string, unknown> = {}
    const employee_uuid = uuidField(request.data, 'employee_uuid', errors)
    if (Object.keys(errors).length) throw validationError(errors)
    const r = await currentDb().query<Employee>(
      `SELECT e.* FROM people_domain_employee e JOIN auth_user u ON u.id = e.identity_user_id
       WHERE e.uuid = $1 AND u.is_active AND e.employment_status IN ('probation', 'official')`, [employee_uuid])
    const target = r.rows[0] ?? null
    if (target === null || target.identity_user_id === real.id) {
      throw validationError({ employee_uuid: 'Chọn một nhân sự khác đang có tài khoản hoạt động.' })
    }
    request.session.set(SESSION_KEY, { user_id: target.identity_user_id, started: Date.now() / 1000, id: randomUUID().replace(/-/g, '') })
    await _audit({ actor: real, action: 'identity.view_as.started', target, changes: { read_only: false }, ctx: request })
    return { detail: `Đang dùng ERP như ${target.display_name || target.employee_code}.` }
  },
  async delete(request) {
    const real = real_user(request)
    const state = request.session.pop(SESSION_KEY)
    if (state && real.isAuthenticated) {
      const userId = typeof state === 'object' && state !== null && !Array.isArray(state) ? state.user_id : null
      const target = userId === null || userId === undefined ? null : await employeeOf(Number(userId))
      if (target !== null) await _audit({ actor: real, action: 'identity.view_as.ended', target, changes: {}, ctx: request })
    }
    return noContent()
  },
}, { permission: 'authenticated' })

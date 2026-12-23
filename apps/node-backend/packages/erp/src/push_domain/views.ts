// ADR-0184: a person switches phone notifications on for the phone they hold, and chooses what it tells them.
import { randomUUID } from 'node:crypto'
import type { App, Ctx } from '@mrerp/core'
import { now, permissionDenied, validationError } from '@mrerp/core'
import { actingAdmin, getActorEmployee } from '../platform/identity.js'
import { AUTH_MARK_SQL, DEFAULT_GROUPS, PUSH_GROUPS, server_key } from './service.js'
import { areDeviceKeys, isPushEndpoint } from './webpush.js'

/** More phones than anyone has; the ones not opened for longest go first. */
const MAX_DEVICES = 10
const P = '/api/v1/settings/me/push/'

async function actor(ctx: Ctx) {
  const employee = await getActorEmployee(ctx)
  if (!ctx.user.hasPerm('preferences_domain.manage_own_preferences')) throw permissionDenied('Bạn không có quyền quản lý cài đặt cá nhân.')
  return employee
}
const field = (ctx: Ctx, name: string) => { const v = (ctx.data as Record<string, unknown> | null)?.[name]; return typeof v === 'string' ? v : '' }

export function register(app: App) {
  app.view(P, {
    async get(ctx) {
      const me = await actor(ctx)
      const row = (await ctx.db.query<{ push_groups: string[] | null }>('SELECT push_groups FROM preferences_domain_notificationpreference WHERE employee_id = $1', [me.uuid])).rows[0]
      return { public_key: (await server_key()).publicKey, groups: row?.push_groups ?? DEFAULT_GROUPS }
    },
    async put(ctx) {
      const me = await actor(ctx)
      const groups = (ctx.data as { groups?: unknown } | null)?.groups
      if (!Array.isArray(groups) || groups.some(g => !(PUSH_GROUPS as readonly unknown[]).includes(g))) throw validationError({ groups: ['Loại thông báo không hợp lệ.'] })
      const clean = PUSH_GROUPS.filter(g => groups.includes(g))
      await ctx.db.query(
        `INSERT INTO preferences_domain_notificationpreference (social_notifications_enabled, updated_at, employee_id, push_groups) VALUES (true, now(), $1, $2)
         ON CONFLICT (employee_id) DO UPDATE SET push_groups = EXCLUDED.push_groups, updated_at = now()`, [me.uuid, clean])
      return { groups: clean }
    },
  })
  app.view(`${P}device/`, {
    async post(ctx) {
      const me = await actor(ctx)
      if (actingAdmin(ctx)) throw permissionDenied('Đang xem như người khác nên không bật được thông báo.')
      const endpoint = field(ctx, 'endpoint'), p256dh = field(ctx, 'p256dh'), auth = field(ctx, 'auth')
      if (!isPushEndpoint(endpoint) || !areDeviceKeys(p256dh, auth)) throw validationError({ endpoint: ['Điện thoại này chưa hỗ trợ nhận thông báo.'] })
      // The same phone signed in as someone else now belongs to that person, from this moment on.
      await ctx.db.query(
        `INSERT INTO push_domain_device AS d (uuid, employee_id, endpoint, p256dh, auth, auth_mark, created_at, seen_at)
         SELECT $1, $2, $3, $4, $5, ${AUTH_MARK_SQL}, $6, $6 FROM auth_user u WHERE u.id = $7
         ON CONFLICT (endpoint) DO UPDATE SET p256dh = EXCLUDED.p256dh, auth = EXCLUDED.auth, auth_mark = EXCLUDED.auth_mark, seen_at = EXCLUDED.seen_at,
           created_at = CASE WHEN d.employee_id = EXCLUDED.employee_id THEN d.created_at ELSE EXCLUDED.created_at END, employee_id = EXCLUDED.employee_id`,
        [randomUUID(), me.uuid, endpoint, p256dh, auth, now(), me.identity_user_id])
      await ctx.db.query(
        'DELETE FROM push_domain_device WHERE uuid IN (SELECT uuid FROM push_domain_device WHERE employee_id = $1 ORDER BY seen_at DESC OFFSET $2)', [me.uuid, MAX_DEVICES])
      return { ok: true }
    },
  })
  app.view(`${P}device/remove/`, {
    async post(ctx) {
      const me = await actor(ctx)
      await ctx.db.query('DELETE FROM push_domain_device WHERE endpoint = $1 AND employee_id = $2', [field(ctx, 'endpoint'), me.uuid])
      return { ok: true }
    },
  })
}

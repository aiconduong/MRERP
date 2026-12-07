// Port of preferences_domain (views.py + serializers.py + urls.py) — the reference module for every other port.
// Same URL, JSON, status codes and messages as Django; see preferences.test.ts for the ported tests.
import type { App, Ctx, Queryable } from '@mrerp/core'
import { drfDateTime, permissionDenied, validationError } from '@mrerp/core'
import { EMPLOYMENT_STATUS_LABELS, type Employee, getActorEmployee, mustChangePassword } from '../platform/identity.js'
import { boolField } from "@mrerp/core"

const MANAGE_OWN_PREFERENCES = 'preferences_domain.manage_own_preferences'

interface Preference { id: number; social_notifications_enabled: boolean; updated_at: string; employee_id: string }

/** NotificationPreference.objects.get_or_create(employee=actor) */
async function getOrCreate(db: Queryable, employee: Employee): Promise<Preference> {
  const found = await db.query<Preference>('SELECT * FROM preferences_domain_notificationpreference WHERE employee_id = $1', [employee.uuid])
  if (found.rows[0]) return found.rows[0]
  const made = await db.query<Preference>(
    `INSERT INTO preferences_domain_notificationpreference (social_notifications_enabled, updated_at, employee_id)
     VALUES (true, now(), $1) ON CONFLICT (employee_id) DO NOTHING RETURNING *`, [employee.uuid])
  return made.rows[0] ?? (await db.query<Preference>('SELECT * FROM preferences_domain_notificationpreference WHERE employee_id = $1', [employee.uuid])).rows[0]
}

/** PreferenceSerializer */
async function serialize(db: Queryable, p: Preference, employee: Employee) {
  const user = employee.identity_user_id
    ? (await db.query<{ is_active: boolean }>('SELECT is_active FROM auth_user WHERE id = $1', [employee.identity_user_id])).rows[0]
    : undefined
  return {
    social_notifications_enabled: p.social_notifications_enabled,
    mandatory_notifications: ['account', 'security', 'task', 'leave', 'recruitment'],
    account_active: !!user?.is_active,
    employment_status: employee.employment_status,
    employment_status_label: EMPLOYMENT_STATUS_LABELS[employee.employment_status] ?? employee.employment_status,
    must_change_password: await mustChangePassword(db, employee.uuid),
    updated_at: drfDateTime(p.updated_at),
  }
}

async function preference(ctx: Ctx) {
  const actor = await getActorEmployee(ctx)
  if (!ctx.user.hasPerm(MANAGE_OWN_PREFERENCES)) throw permissionDenied('Bạn không có quyền quản lý cài đặt cá nhân.')
  return { actor, pref: await getOrCreate(ctx.db, actor) }
}

export function register(app: App) {
  app.view('/api/v1/settings/me/', {
    async get(ctx) {
      const { actor, pref } = await preference(ctx)
      return serialize(ctx.db, pref, actor)
    },
    async patch(ctx) {
      const { actor, pref } = await preference(ctx)
      // PreferenceUpdateSerializer: social_notifications_enabled = BooleanField() (required).
      const errors: Record<string, string[]> = {}
      const value = boolField(ctx.data, 'social_notifications_enabled', errors, { required: true })
      if (Object.keys(errors).length) throw validationError(errors)
      const r = await ctx.db.query<Preference>(
        'UPDATE preferences_domain_notificationpreference SET social_notifications_enabled = $1, updated_at = now() WHERE id = $2 RETURNING *',
        [value, pref.id])
      return serialize(ctx.db, r.rows[0], actor)
    },
  })
}

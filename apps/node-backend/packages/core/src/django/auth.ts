// django.contrib.auth on the shared auth_* tables: session user, permissions (ModelBackend), login/logout.
import type { Queryable } from '../db.js'
import { cycleKey, flushSession, type Session } from './session.js'
import { constantTimeEqual, saltedHmac } from './signing.js'

export const BACKEND = 'django.contrib.auth.backends.ModelBackend'

export interface User {
  id: number
  username: string
  password: string
  is_active: boolean
  is_superuser: boolean
  is_staff: boolean
  email: string
  first_name: string
  last_name: string
  last_login: string | null
  date_joined: string
}

export interface AuthUser extends User {
  isAuthenticated: true
  /** Cached "app_label.codename" set (ModelBackend.get_all_permissions). */
  perms: Set<string>
  hasPerm(perm: string): boolean
}

export const ANONYMOUS = Object.freeze({ isAuthenticated: false as const, id: null, perms: new Set<string>(), hasPerm: () => false })
export type RequestUser = AuthUser | typeof ANONYMOUS

export function sessionAuthHash(passwordHash: string, secret: string): string {
  return saltedHmac('django.contrib.auth.models.AbstractBaseUser.get_session_auth_hash', passwordHash, secret).toString('hex')
}

export type ExtraPermissionSource = (db: Queryable, user: User) => Promise<string[]>
const extraPermissionSources: ExtraPermissionSource[] = []

export function registerPermissionSource(source: ExtraPermissionSource): void {
  if (!extraPermissionSources.includes(source)) extraPermissionSources.push(source)
}

export async function loadPermissions(db: Queryable, user: User): Promise<Set<string>> {
  if (!user.is_active) return new Set()
  const sql = user.is_superuser
    ? `SELECT ct.app_label, p.codename FROM auth_permission p JOIN django_content_type ct ON ct.id = p.content_type_id`
    : `SELECT ct.app_label, p.codename FROM auth_permission p JOIN django_content_type ct ON ct.id = p.content_type_id
       WHERE p.id IN (SELECT permission_id FROM auth_user_user_permissions WHERE user_id = $1
                      UNION SELECT gp.permission_id FROM auth_group_permissions gp JOIN auth_user_groups ug ON ug.group_id = gp.group_id WHERE ug.user_id = $1)`
  const r = await db.query<{ app_label: string; codename: string }>(sql, user.is_superuser ? [] : [user.id])
  const out = new Set(r.rows.map(x => `${x.app_label}.${x.codename}`))
  if (!user.is_superuser) {
    for (const source of extraPermissionSources) {
      for (const code of await source(db, user)) out.add(code)
    }
  }
  return out
}

export async function authUser(db: Queryable, user: User): Promise<AuthUser> {
  const perms = await loadPermissions(db, user)
  // Django: active superusers have every permission, including ones without a Permission row.
  return Object.assign(user, { isAuthenticated: true as const, perms, hasPerm: (p: string) => user.is_active && (user.is_superuser || perms.has(p)) })
}

export async function userById(db: Queryable, id: number | string): Promise<User | null> {
  const r = await db.query<User>('SELECT * FROM auth_user WHERE id = $1', [Number(id)])
  return r.rows[0] ?? null
}

export async function userGroups(db: Queryable, userId: number): Promise<string[]> {
  const r = await db.query<{ name: string }>('SELECT g.name FROM auth_group g JOIN auth_user_groups ug ON ug.group_id = g.id WHERE ug.user_id = $1 ORDER BY g.name', [userId])
  return r.rows.map(x => x.name)
}

/** django.contrib.auth.get_user: anonymous unless the session user exists, is active and the password hash matches. */
export async function sessionUser(db: Queryable, s: Session, secret: string): Promise<RequestUser> {
  const id = s.get('_auth_user_id'), backend = s.get('_auth_user_backend')
  if (id === undefined || backend !== BACKEND) return ANONYMOUS
  const user = await userById(db, id)
  if (!user || !user.is_active) return ANONYMOUS
  const hash = s.get<string>('_auth_user_hash')
  if (!hash || !constantTimeEqual(hash, sessionAuthHash(user.password, secret))) {
    await flushSession(db, s)
    return ANONYMOUS
  }
  return authUser(db, user)
}

/** django.contrib.auth.login (+ update_last_login). CSRF rotation is done by the caller. */
export async function login(db: Queryable, s: Session, user: User, secret: string): Promise<void> {
  const current = s.get('_auth_user_id')
  if (current !== undefined && String(current) !== String(user.id)) await flushSession(db, s)
  else await cycleKey(db, s)
  s.set('_auth_user_id', String(user.id))
  s.set('_auth_user_backend', BACKEND)
  s.set('_auth_user_hash', sessionAuthHash(user.password, secret))
  await db.query('UPDATE auth_user SET last_login = now() WHERE id = $1', [user.id])
}

export async function logout(db: Queryable, s: Session): Promise<void> {
  await flushSession(db, s)
}

// Port of people_domain/identity_adapter.py (local account adapter: mock in development, native in production).
import { randomBytes } from 'node:crypto'
import { inflateSync } from 'node:zlib'
import {
  ApiError, b64Decode, b64Encode, checkPassword, currentConfig, currentDb, makePassword, now, unusablePassword, type User, validationError,
} from '@mrerp/core'
import { validatePassword } from '../../../core/src/extra/erp-people-a-password-validation.js'
import { type ErpSettings, settings } from '../config/settings.js'
import { account_username } from './employee_codes.js'
import type { Employee } from './models.js'

// ---------------------------------------------------------------- django.conf.settings (people view)

/** The config/settings.py values the People modules read, from the ERP runtime config (ErpConfig). */
export interface PeopleSettings {
  APP_ENV: string
  IDENTITY_MODE: string
  MOCK_IDENTITY_ENABLED: boolean
  EMPLOYEE_RESET_PASSWORD: string
  CRM_TEAM_READ_ACCESS: boolean
  CRM_COMPANY_READ_TEAM_UUIDS: string[]
  CRM_AUTOMATION_KEYS: string
}

/** django.conf.settings as config/settings.ts builds it from the runtime ErpConfig (CRM_AUTOMATION_KEYS is a
 * getattr() default in crm_automation.py, overridable through ErpConfig.extra / settings). */
export function people_settings(): PeopleSettings {
  const s = settings() as ErpSettings & { CRM_AUTOMATION_KEYS?: string }
  let extra: Record<string, string | undefined> = {}
  try { extra = currentConfig<{ extra?: Record<string, string | undefined> } | undefined>()?.extra ?? {} } catch { extra = {} }
  return {
    APP_ENV: s.APP_ENV,
    IDENTITY_MODE: s.IDENTITY_MODE,
    MOCK_IDENTITY_ENABLED: s.MOCK_IDENTITY_ENABLED,
    EMPLOYEE_RESET_PASSWORD: s.EMPLOYEE_RESET_PASSWORD,
    CRM_TEAM_READ_ACCESS: s.CRM_TEAM_READ_ACCESS,
    CRM_COMPANY_READ_TEAM_UUIDS: s.CRM_COMPANY_READ_TEAM_UUIDS,
    CRM_AUTOMATION_KEYS: s.CRM_AUTOMATION_KEYS ?? extra.CRM_AUTOMATION_KEYS ?? '/run/crm-automation/public.json',
  }
}

// ---------------------------------------------------------------- adapter

export class IdentityAdapterUnavailable extends ApiError {
  static status_code = 503
  static default_detail = 'Identity Provider production chưa được cấu hình.'
  static default_code = 'identity_adapter_unavailable'
  constructor(detail = IdentityAdapterUnavailable.default_detail) {
    super(503, detail, IdentityAdapterUnavailable.default_code)
  }
}

export function require_mock_adapter(): void {
  const s = people_settings()
  if (s.IDENTITY_MODE === 'native' && !s.MOCK_IDENTITY_ENABLED) return
  if (s.IDENTITY_MODE !== 'mock' || !['development', 'test'].includes(s.APP_ENV) || !s.MOCK_IDENTITY_ENABLED) {
    throw new IdentityAdapterUnavailable()
  }
}

/** f"Mre!{secrets.token_urlsafe(14)}" */
export function temporary_password(): string {
  return `Mre!${b64Encode(randomBytes(14))}`
}

/** ADR-0099: every HR password reset sets the same password chosen by the user. */
export function reset_password_value(): string {
  return people_settings().EMPLOYEE_RESET_PASSWORD || temporary_password()
}

export function validate_new_password(password: string, user: Partial<User> | null = null): void {
  const messages = validatePassword(password, user)
  if (messages.length) throw validationError({ new_password: messages })
}

/** User.objects.create_user(username=..., password=..., is_active=True) */
export async function create_user(username: string, password: string | null, o: { is_active?: boolean } = {}): Promise<User> {
  const r = await currentDb().query<User>(
    `INSERT INTO auth_user (password, last_login, is_superuser, username, first_name, last_name, email, is_staff, is_active, date_joined)
     VALUES ($1, NULL, false, $2, '', '', '', false, $3, $4) RETURNING *`,
    [password === null ? unusablePassword() : makePassword(password), username.normalize('NFKC'), o.is_active ?? true, now()])
  return r.rows[0]
}

async function userRow(id: number, forUpdate = false): Promise<User> {
  return (await currentDb().query<User>(`SELECT * FROM auth_user WHERE id = $1${forUpdate ? ' FOR UPDATE' : ''}`, [id])).rows[0]
}

/** EmployeeAccountState.objects.update_or_create(employee=..., defaults={"must_change_password": value}) */
async function setMustChange(employee: Pick<Employee, 'uuid'>, value: boolean): Promise<void> {
  const db = currentDb()
  const updated = await db.query('UPDATE people_domain_employeeaccountstate SET must_change_password = $1, updated_at = $2 WHERE employee_id = $3', [value, now(), employee.uuid])
  if (!updated.rowCount) {
    await db.query(`INSERT INTO people_domain_employeeaccountstate (must_change_password, revoked_group_names, previous_active_status, updated_at, employee_id)
      VALUES ($1, '[]', NULL, $2, $3)`, [value, now(), employee.uuid])
  }
}

export async function provision_account(o: { employee: Employee; username: string }): Promise<[User, string]> {
  require_mock_adapter()
  const username = account_username(o.employee.employee_code, o.username)
  if (!username) throw validationError({ username: 'Tài khoản không được để trống.' })
  if (o.employee.identity_user_id) throw validationError({ account: 'Employee đã có tài khoản.' })
  const exists = await currentDb().query('SELECT 1 FROM auth_user WHERE UPPER(username::text) = UPPER($1) LIMIT 1', [username])
  if (exists.rows.length) throw validationError({ username: 'Tài khoản đã tồn tại.' })
  const password = temporary_password()
  const user = await create_user(username, password, { is_active: true })
  // ADR-0089: no forced password change on first login; the person may still change it any time.
  await setMustChange(o.employee, false)
  return [user, password]
}

export async function reset_password(o: { employee: Employee }): Promise<string> {
  require_mock_adapter()
  if (!o.employee.identity_user_id) throw validationError({ account: 'Employee chưa có tài khoản.' })
  const password = reset_password_value()
  await currentDb().query('UPDATE auth_user SET password = $1 WHERE id = $2', [makePassword(password), o.employee.identity_user_id])
  await setMustChange(o.employee, false) // ADR-0089
  return password
}

export async function change_password(o: { employee: Employee; current_password: string; new_password: string }): Promise<void> {
  require_mock_adapter()
  const user = o.employee.identity_user_id ? await userRow(o.employee.identity_user_id) : null
  if (!user || !checkPassword(o.current_password, user.password).ok) {
    throw validationError({ current_password: 'Mật khẩu hiện tại không đúng.' })
  }
  validate_new_password(o.new_password, user)
  await currentDb().query('UPDATE auth_user SET password = $1 WHERE id = $2', [makePassword(o.new_password), user.id])
  await setMustChange(o.employee, false)
}

/** SessionStore.get_decoded() of a row this deployment signed (the signature is not re-checked; {} when unreadable). */
function decodeSession(sessionData: string): Record<string, unknown> {
  try {
    const value = sessionData.slice(0, sessionData.lastIndexOf(':'))
    const payload = value.slice(0, value.lastIndexOf(':'))
    const raw = payload.startsWith('.') ? inflateSync(b64Decode(payload.slice(1))) : b64Decode(payload)
    const data = JSON.parse(raw.toString('latin1'))
    return data && typeof data === 'object' ? data : {}
  } catch { return {} }
}

export async function set_account_active(o: { employee: Employee; active: boolean }): Promise<void> {
  require_mock_adapter()
  if (!o.employee.identity_user_id) throw validationError({ account: 'Employee chưa có tài khoản.' })
  const db = currentDb()
  await db.query('UPDATE auth_user SET is_active = $1 WHERE id = $2', [o.active, o.employee.identity_user_id])
  if (!o.active && people_settings().IDENTITY_MODE === 'native') {
    const rows = (await db.query<{ session_key: string; session_data: string }>(
      'SELECT session_key, session_data FROM django_session WHERE expire_date > $1', [now()])).rows
    const keys: string[] = []
    for (const s of rows) {
      const data = decodeSession(s.session_data)
      if (data._auth_user_id === String(o.employee.identity_user_id)) keys.push(s.session_key)
    }
    if (keys.length) await db.query('DELETE FROM django_session WHERE session_key = ANY($1::text[])', [keys])
  }
}

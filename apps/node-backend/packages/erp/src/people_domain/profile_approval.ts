// 26/12/2026 (docs/decisions/20261226-duyet-ho-so-truoc-khi-dung-app.md): once per person, the app stays shut until the
// profile is complete, the person has ticked it and one of the company's HCNS (the same list that follows leave
// requests) has approved it. platform/identity.ts refuses every other API call until then.
import { type AuthUser, type Ctx, atomic, currentDb, defineView, now, permissionDenied, validationError } from '@mrerp/core'
import { hr_followers_for } from '../leave_domain/routing.js'
import { get_actor_employee } from './access.js'
import type { Employee } from './models.js'
import { DATE } from './serializers.js'
import { audit } from './services.js'

/** Everything a profile must have; the same list as profileLabels in the frontend's ProfileFields.tsx. */
const REQUIRED = { display_name: 'họ và tên', date_of_birth: 'ngày sinh', phone: 'số điện thoại', email: 'email', address: 'địa chỉ', bank_name: 'ngân hàng', bank_account: 'số tài khoản', bank_qr: 'mã QR ngân hàng' } as const
type Need = keyof typeof REQUIRED

export function missing_fields(e: Employee): Need[] {
  return (Object.keys(REQUIRED) as Need[]).filter(key => !String((key === 'bank_qr' ? e.bank_qr_storage_key : e[key]) ?? '').trim())
}
export const missing_text = (keys: Need[]): string => `Còn thiếu: ${keys.map(key => REQUIRED[key]).join(', ')}.`

/** May this person use the app? CEO, Admin and the approving HCNS always may, or nobody could let the others in. */
export async function profile_ready(employee: Pick<Employee, 'uuid' | 'rank' | 'profile_approved_at'>, user: { is_superuser?: boolean }): Promise<boolean> {
  return !!employee.profile_approved_at || employee.rank === 'ceo' || !!user.is_superuser || await approves_profiles(employee.uuid)
}

export async function approves_profiles(uuid: string): Promise<boolean> {
  return (await hr_followers_for(null)).some(person => person.uuid === uuid)
}
export const approver_names = async (): Promise<string[]> => (await hr_followers_for(null)).map(person => person.display_name.trim() || person.employee_code)

/** What a person waiting at the door may still call: their own profile, sign-out and public pages. */
export function open_before_approval(path: string, uuid: string): boolean {
  const me = '/api/v1/people/employees/me/'
  return !path.startsWith('/api/') || path.startsWith('/api/v1/public/')
    || ['/api/v1/auth/session/', '/api/v1/auth/logout/', me, `${me}confirm/`, `${me}bank-qr/`, `${me}change-password/`, `/api/v1/people/employees/${uuid}/bank-qr/`].includes(path)
}

// ---------------------------------------------------------------- Nhân sự → Duyệt hồ sơ
async function require_approver(user: AuthUser): Promise<Employee> {
  const actor = await get_actor_employee(user)
  if (!(await approves_profiles(actor.uuid))) throw permissionDenied('Chỉ HCNS được duyệt hồ sơ.')
  return actor
}

type Row = Employee & { team_name: string | null; approver_name: string | null }
const iso = (value: unknown) => value ? new Date(value as string).toISOString() : null

async function rows() {
  const approvers = (await hr_followers_for(null)).map(person => person.uuid)
  const people = (await currentDb().query<Row>(
    `SELECT e.*, t.name AS team_name, COALESCE(NULLIF(a.display_name, ''), a.employee_code) AS approver_name
       FROM people_domain_employee e JOIN auth_user u ON u.id = e.identity_user_id
       LEFT JOIN people_domain_team t ON t.uuid = e.team_id LEFT JOIN people_domain_employee a ON a.uuid = e.profile_approved_by_id
      WHERE e.employment_status IN ('probation', 'official') AND u.is_active AND NOT u.is_superuser AND e.rank <> 'ceo' AND NOT (e.uuid = ANY($1::uuid[]))
      ORDER BY e.profile_confirmed_at NULLS LAST, e.employee_code`, [approvers])).rows
  return people.map(e => {
    const missing = missing_fields(e)
    return {
      uuid: String(e.uuid), employee_code: e.employee_code, display_name: e.display_name, team_name: e.team_name ?? '',
      state: e.profile_approved_at ? 'approved' : e.profile_confirmed_at && !missing.length ? 'waiting' : 'filling', missing,
      date_of_birth: DATE(e.date_of_birth), phone: e.phone, email: e.email, address: e.address, bank_name: e.bank_name, bank_account: e.bank_account,
      bank_qr_url: e.bank_qr_storage_key ? `/api/v1/people/employees/${e.uuid}/bank-qr/?v=${encodeURIComponent(e.bank_qr_storage_key.split('/').pop() ?? '')}` : null,
      confirmed_at: iso(e.profile_confirmed_at), approved_at: iso(e.profile_approved_at), approved_by: e.approver_name ?? '', return_note: e.profile_return_note ?? '',
    }
  })
}

/** The people named, locked for the decision; refuses the whole request when one of them is not waiting any more. */
async function waiting(uuids: string[]): Promise<Employee[]> {
  const people = (await currentDb().query<Employee>(`SELECT * FROM people_domain_employee WHERE uuid::text = ANY($1::text[]) AND employment_status IN ('probation', 'official') ORDER BY uuid FOR UPDATE`, [uuids])).rows
  if (people.length !== uuids.length) throw validationError({ uuids: 'Có hồ sơ không còn trong danh sách. Hãy tải lại.' })
  const open = people.filter(e => !e.profile_approved_at)
  const early = open.filter(e => !e.profile_confirmed_at || missing_fields(e).length)
  if (early.length) throw validationError({ uuids: `Chưa gửi duyệt hoặc còn thiếu thông tin: ${early.map(e => e.display_name || e.employee_code).join(', ')}.` })
  return open
}

async function list(ctx: Ctx) {
  const actor = await require_approver(ctx.user as AuthUser)
  if (ctx.method === 'POST') {
    const uuids = (ctx.data as { uuids?: unknown } | null)?.uuids
    if (!Array.isArray(uuids) || !uuids.length || uuids.length > 500 || uuids.some(id => typeof id !== 'string')) throw validationError({ uuids: 'Hãy chọn hồ sơ cần duyệt.' })
    await atomic(async () => {
      for (const person of await waiting([...new Set(uuids as string[])])) {
        await currentDb().query(`UPDATE people_domain_employee SET profile_approved_at = $1, profile_approved_by_id = $2, profile_return_note = '' WHERE uuid = $3`, [now(), actor.uuid, person.uuid])
        await audit({ actor: ctx.user, action: 'people.employee.profile_approved', target: person, changes: {} })
      }
    })
  }
  return rows()
}

async function send_back(ctx: Ctx) {
  await require_approver(ctx.user as AuthUser)
  const value = (ctx.data as { note?: unknown } | null)?.note, note = typeof value === 'string' ? value.trim() : ''
  if (note.length < 3 || note.length > 300) throw validationError({ note: 'Hãy ghi cần sửa gì (3 đến 300 ký tự).' })
  await atomic(async () => {
    const [person] = await waiting([ctx.params.pk])
    if (!person) throw validationError({ uuids: 'Hồ sơ này đã được duyệt.' })
    await currentDb().query('UPDATE people_domain_employee SET profile_confirmed_at = NULL, profile_return_note = $1 WHERE uuid = $2', [note, person.uuid])
    await audit({ actor: ctx.user, action: 'people.employee.profile_returned', target: person, changes: {} })
  })
  return rows()
}

export const ProfileApprovalsView = defineView({ get: list, post: list })
export const ProfileReturnView = defineView({ post: send_back })

// ADR-0178: personal permission grants (list, grant, revoke) for individual employees.
import { randomUUID } from 'node:crypto'
import { apiError, atomic, currentDb, drfDateTime, localDate, notFound, now, permissionDenied, validationError } from '@mrerp/core'
import { MANAGE_ACCESS, VIEW_ADMIN_PANEL } from './capabilities.js'
import type { UserLike } from './models.js'
import { catalogByCode } from './permission_catalog.js'
import { assert_may_add_rights } from './roles.js'
import { audit } from './services.js'

const db = () => currentDb()
const hasPerm = (user: UserLike, perm: string) => !!user && typeof (user as any).hasPerm === 'function' && (user as any).hasPerm(perm)
const DATE_RE = /^\d{4}-\d{2}-\d{2}$/

interface GrantRow {
  uuid: string
  employee_id: string
  employee_code: string
  display_name: string
  team_name: string | null
  code: string
  expires_at: string | null
  note: string
  granted_by_name: string | null
  created_at: string
  revoked_at: string | null
}

function toExpiresOn(expiresAt: string | null): string | null {
  if (!expiresAt) return null
  const ms = new Date(expiresAt).getTime() - 1000
  return localDate(new Date(ms))
}

function parseExpiresOn(raw: unknown): { expiresOn: string | null; expiresAt: Date | null } {
  if (raw === undefined || raw === null || raw === '') return { expiresOn: null, expiresAt: null }
  if (typeof raw !== 'string' || !DATE_RE.test(raw)) throw validationError({ expires_on: 'Ngày hết hạn phải có dạng YYYY-MM-DD.' })
  const d = new Date(`${raw}T00:00:00+07:00`)
  if (Number.isNaN(d.getTime()) || localDate(d) !== raw) throw validationError({ expires_on: 'Ngày hết hạn không hợp lệ.' })
  if (raw < localDate(now())) throw validationError({ expires_on: 'Ngày hết hạn phải từ hôm nay trở đi.' })
  return { expiresOn: raw, expiresAt: new Date(d.getTime() + 86400_000) }
}

function grantOut(r: GrantRow) {
  const cat = catalogByCode(r.code)
  const t = now()
  const status = r.revoked_at !== null ? 'revoked' : (r.expires_at !== null && new Date(r.expires_at) <= t ? 'expired' : 'active')
  return {
    uuid: r.uuid,
    employee: {
      uuid: r.employee_id,
      employee_code: r.employee_code,
      display_name: r.display_name,
      team_name: r.team_name ?? '',
    },
    code: r.code,
    label: cat?.label ?? r.code,
    module: cat?.module ?? '',
    expires_on: toExpiresOn(r.expires_at),
    note: r.note,
    status,
    granted_by: r.granted_by_name ?? '',
    created_at: drfDateTime(r.created_at),
    revoked_at: r.revoked_at ? drfDateTime(r.revoked_at) : null,
  }
}

const GRANT_SELECT = `
  SELECT g.uuid, g.employee_id, e.employee_code, e.display_name, t.name AS team_name,
    g.code, g.expires_at, g.note,
    COALESCE(NULLIF(ge.display_name, ''), ge.employee_code, gu.username) AS granted_by_name,
    g.created_at, g.revoked_at
  FROM people_domain_permissiongrant g
  JOIN people_domain_employee e ON e.uuid = g.employee_id
  LEFT JOIN people_domain_team t ON t.uuid = e.team_id
  LEFT JOIN auth_user gu ON gu.id = g.granted_by_id
  LEFT JOIN people_domain_employee ge ON ge.identity_user_id = gu.id
`

async function loadGrant(uuid: string): Promise<GrantRow | undefined> {
  return (await db().query<GrantRow>(`${GRANT_SELECT} WHERE g.uuid = $1`, [uuid])).rows[0]
}

export async function list_grants(o: { actor: UserLike; status?: string; employee?: string | null }) {
  if (!hasPerm(o.actor, VIEW_ADMIN_PANEL)) throw permissionDenied('Bạn không có quyền xem quản trị.')
  const status = o.status === undefined || o.status === '' ? 'active' : o.status
  if (status !== 'active' && status !== 'all') throw validationError({ status: 'Trạng thái lọc không hợp lệ.' })

  const where: string[] = ['TRUE']
  const params: unknown[] = []
  if (status === 'active') {
    where.push(`g.revoked_at IS NULL AND (g.expires_at IS NULL OR g.expires_at > $${params.push(now())})`)
  }
  if (o.employee) {
    where.push(`g.employee_id = $${params.push(o.employee)}`)
  }
  const rows = (await db().query<GrantRow>(
    `${GRANT_SELECT} WHERE ${where.join(' AND ')} ORDER BY g.created_at DESC, g.uuid DESC`,
    params,
  )).rows
  return rows.map(grantOut)
}

export async function create_grant(o: { actor: UserLike; employee_uuid: string; code: string; expires_on?: unknown; note?: unknown }) {
  if (!hasPerm(o.actor, MANAGE_ACCESS)) throw permissionDenied('Bạn không có quyền quản lý phân quyền.')
  if (!catalogByCode(o.code)) throw validationError({ code: 'Mã quyền không tồn tại trong danh mục.' })
  const { expiresOn, expiresAt } = parseExpiresOn(o.expires_on)
  let note = ''
  if (o.note !== undefined && o.note !== null) {
    if (typeof o.note !== 'string') throw validationError({ note: 'Ghi chú không hợp lệ.' })
    note = o.note.trim()
    if (note.length > 500) throw validationError({ note: 'Ghi chú tối đa 500 ký tự.' })
  }

  const uuid = randomUUID()
  const t = now()
  await atomic(async () => {
    const emp = (await db().query<{ uuid: string; employment_status: string; identity_user_id: number | null }>(
      'SELECT uuid, employment_status, identity_user_id FROM people_domain_employee WHERE uuid = $1 FOR UPDATE',
      [o.employee_uuid],
    )).rows[0]
    if (!emp || !['probation', 'official'].includes(emp.employment_status) || !emp.identity_user_id) {
      throw validationError({ employee_uuid: 'Nhân sự phải đang làm việc và có tài khoản.' })
    }
    const userActive = (await db().query<{ is_active: boolean }>('SELECT is_active FROM auth_user WHERE id = $1', [emp.identity_user_id])).rows[0]?.is_active
    if (!userActive) throw validationError({ employee_uuid: 'Tài khoản của nhân sự đang bị khóa.' })

    await assert_may_add_rights(o.actor, [o.code], emp.uuid)

    const dup = (await db().query(
      `SELECT 1 FROM people_domain_permissiongrant
       WHERE employee_id = $1 AND code = $2 AND revoked_at IS NULL AND (expires_at IS NULL OR expires_at > $3) LIMIT 1`,
      [emp.uuid, o.code, t],
    )).rows[0]
    if (dup) throw validationError({ code: 'Nhân sự đang có quyền riêng này.' })

    await db().query(
      `INSERT INTO people_domain_permissiongrant (uuid, employee_id, code, expires_at, note, granted_by_id, created_at, revoked_at, revoked_by_id)
       VALUES ($1, $2, $3, $4, $5, $6, $7, NULL, NULL)`,
      [uuid, emp.uuid, o.code, expiresAt, note, (o.actor as any).id ?? null, t],
    )
    await audit({
      actor: o.actor,
      action: 'people.access.grant_added',
      target: { ...emp, __class__: 'Employee' },
      target_type: 'Employee',
      changes: { employee_uuid: emp.uuid, code: o.code, expires_on: expiresOn },
    })
  })
  return grantOut((await loadGrant(uuid))!)
}

export async function revoke_all_grants(actor: UserLike, employee_uuid: string): Promise<void> {
  const t = now()
  const rows = (await db().query<{ uuid: string; code: string; expires_at: string | null }>(
    `UPDATE people_domain_permissiongrant SET revoked_at = $1, revoked_by_id = $2
     WHERE employee_id = $3 AND revoked_at IS NULL
     RETURNING uuid, code, expires_at`,
    [t, (actor as any)?.id ?? null, employee_uuid],
  )).rows
  for (const r of rows) {
    await audit({
      actor,
      action: 'people.access.grant_revoked',
      target: { uuid: employee_uuid, __class__: 'Employee' },
      target_type: 'Employee',
      changes: { employee_uuid, code: r.code, expires_on: toExpiresOn(r.expires_at) },
    })
  }
}

export async function revoke_grant(o: { actor: UserLike; grant_uuid: string }) {
  if (!hasPerm(o.actor, MANAGE_ACCESS)) throw permissionDenied('Bạn không có quyền quản lý phân quyền.')
  await atomic(async () => {
    const row = (await db().query<{ uuid: string; employee_id: string; code: string; expires_at: string | null; revoked_at: string | null }>(
      'SELECT uuid, employee_id, code, expires_at, revoked_at FROM people_domain_permissiongrant WHERE uuid = $1 FOR UPDATE',
      [o.grant_uuid],
    )).rows[0]
    if (!row) throw notFound('Không tìm thấy quyền riêng.')
    if (row.revoked_at !== null) throw apiError(409, 'Quyền riêng này đã được thu hồi.', 'conflict')

    const t = now()
    await db().query(
      'UPDATE people_domain_permissiongrant SET revoked_at = $1, revoked_by_id = $2 WHERE uuid = $3',
      [t, (o.actor as any).id ?? null, row.uuid],
    )
    await audit({
      actor: o.actor,
      action: 'people.access.grant_revoked',
      target: { uuid: row.employee_id, __class__: 'Employee' },
      target_type: 'Employee',
      changes: { employee_uuid: row.employee_id, code: row.code, expires_on: toExpiresOn(row.expires_at) },
    })
  })
  return grantOut((await loadGrant(o.grant_uuid))!)
}

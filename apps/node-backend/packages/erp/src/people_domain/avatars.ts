// ADR-0179 (22/12/2026): ảnh đại diện. The browser crops and re-encodes the picked photo; the server accepts only that
// result (a square JPEG of AVATAR_SIDE px), so every avatar has one size and carries no camera data. The person sets
// their own; HR/CEO may take one down with a reason. Any working employee may see them, as they already see names.
import { type Ctx, charField, currentDb, defineView, noContent, notFound, now, permissionDenied, validationError } from '@mrerp/core'
import type { Errors } from '@mrerp/core'
import { FileNotFoundError, delete_stored_file, protected_file_response, save_upload } from '../config/file_storage.js'
import { pyUuid } from '../../../core/src/extra/crm-sales-py.js'
import { notify } from '../dashboard_domain/services.js'
import { get_actor_employee, is_full_editor } from './access.js'
import { CHANGE_OWN_PROFILE } from './capabilities.js'
import type { Employee } from './models.js'
import { audit } from './services.js'
import { require_capability } from './views.js'

export const AVATAR_SIDE = 400
export const AVATAR_MAX = 512 * 1024

interface AvatarRow { employee_id: string; storage_key: string; removed_reason: string }

/** Width and height from the JPEG frame header; null when the data is not a readable JPEG. */
export function jpegSize(data: Buffer): { width: number; height: number } | null {
  if (data.length < 4 || data[0] !== 0xff || data[1] !== 0xd8) return null
  let i = 2
  while (i + 9 <= data.length) {
    if (data[i] !== 0xff) return null
    const marker = data[i + 1]
    if (marker === 0xff) { i += 1; continue } // fill byte
    // SOF0..SOF15 except DHT (C4), JPG (C8) and DAC (CC)
    if (marker >= 0xc0 && marker <= 0xcf && ![0xc4, 0xc8, 0xcc].includes(marker)) return { height: data.readUInt16BE(i + 5), width: data.readUInt16BE(i + 7) }
    if (marker === 0xd9 || marker === 0xda) return null
    const length = data.readUInt16BE(i + 2)
    if (length < 2) return null
    i += 2 + length
  }
  return null
}

const fileName = (key: string) => (key.split('/').pop() ?? '').replace(/\.[^.]+$/, '')
/** The file name changes with every upload, so the link can be kept by the browser. */
const avatarUrl = (uuid: string, key: string) => `/api/v1/people/employees/${uuid}/avatar/?v=${fileName(key)}`

async function avatarOf(uuid: string): Promise<AvatarRow | undefined> {
  return (await currentDb().query<AvatarRow>('SELECT * FROM people_domain_employeeavatar WHERE employee_id = $1', [uuid])).rows[0]
}

async function store(uuid: string, key: string, reason = ''): Promise<void> {
  await currentDb().query(
    `INSERT INTO people_domain_employeeavatar (employee_id, storage_key, removed_reason, updated_at) VALUES ($1, $2, $3, $4)
     ON CONFLICT (employee_id) DO UPDATE SET storage_key = EXCLUDED.storage_key, removed_reason = EXCLUDED.removed_reason, updated_at = EXCLUDED.updated_at`,
    [uuid, key, reason, now()])
}

/** GET: every avatar in one small list (the app looks people up by uuid or code), plus why mine was taken down. */
export const AvatarListView = defineView({
  async get(ctx) {
    const me = await get_actor_employee(ctx.user)
    const rows = (await currentDb().query<{ uuid: string; employee_code: string; storage_key: string }>(
      `SELECT e.uuid, e.employee_code, a.storage_key FROM people_domain_employeeavatar a
       JOIN people_domain_employee e ON e.uuid = a.employee_id WHERE a.storage_key <> '' ORDER BY e.employee_code`)).rows
    return {
      photos: rows.map(r => ({ uuid: String(r.uuid), code: r.employee_code, url: avatarUrl(r.uuid, r.storage_key) })),
      removed_reason: (await avatarOf(me.uuid))?.removed_reason ?? '',
    }
  },
})

/** Own avatar: POST (field "file") replaces it, DELETE removes it. */
async function myAvatar(ctx: Ctx) {
  const me = await get_actor_employee(ctx.user)
  await require_capability(ctx.user, CHANGE_OWN_PROFILE)
  const old = await avatarOf(me.uuid)
  if (ctx.method === 'DELETE') {
    if (!old?.storage_key) return noContent()
    await store(me.uuid, '')
    await delete_stored_file(old.storage_key)
    await audit({ actor: ctx.user, action: 'people.employee.avatar_removed', target: me, changes: {} })
    return noContent()
  }
  const uploads = ctx.files.filter(f => f.field === 'file')
  if (uploads.length !== 1) throw validationError({ file: 'Hãy chọn một ảnh đại diện.' })
  const size = jpegSize(uploads[0].data)
  if (!size || size.width !== AVATAR_SIDE || size.height !== AVATAR_SIDE) throw validationError({ file: `Ảnh đại diện phải là ảnh JPG vuông ${AVATAR_SIDE} × ${AVATAR_SIDE}.` })
  const stored = await save_upload(uploads[0], 'avatars', { max_file_size: AVATAR_MAX })
  await store(me.uuid, stored.storage_key)
  if (old?.storage_key) await delete_stored_file(old.storage_key)
  await audit({ actor: ctx.user, action: 'people.employee.avatar_changed', target: me, changes: { size: stored.size } })
  return { url: avatarUrl(me.uuid, stored.storage_key) }
}

async function target(ctx: Ctx): Promise<Employee> {
  let uuid: string | null = null
  try { uuid = pyUuid(ctx.params.pk) } catch { /* not a uuid: same answer as an unknown person */ }
  const employee = uuid ? (await currentDb().query<Employee>('SELECT * FROM people_domain_employee WHERE uuid = $1', [uuid])).rows[0] : undefined
  if (!employee) throw notFound()
  return employee
}

async function avatarFile(ctx: Ctx) {
  await get_actor_employee(ctx.user)
  const employee = await target(ctx)
  const row = await avatarOf(employee.uuid)
  if (!row?.storage_key) throw notFound()
  try {
    const out = await protected_file_response(row.storage_key, `avatar-${employee.employee_code}.jpg`, 'image/jpeg')
    // Shown dozens of times per screen; a new photo has a new link, so one week in this person's own browser is safe.
    out.headers['cache-control'] = 'private, max-age=604800'
    return out
  } catch (e) { if (e instanceof FileNotFoundError) throw notFound(); throw e }
}

/** POST {reason}: HR/CEO take down a photo that breaks the rules; the person is told why. */
async function takeDown(ctx: Ctx) {
  await get_actor_employee(ctx.user)
  if (!is_full_editor(ctx.user)) throw permissionDenied('Chỉ HCNS hoặc CEO được gỡ ảnh đại diện của người khác.')
  const employee = await target(ctx)
  const errors: Errors = {}
  const reason = charField(ctx.data, 'reason', errors, { minLength: 3, maxLength: 200 })
  if (Object.keys(errors).length) throw validationError(errors as any)
  const row = await avatarOf(employee.uuid)
  if (!row?.storage_key) throw notFound('Người này chưa có ảnh đại diện.')
  await store(employee.uuid, '', reason as string)
  await delete_stored_file(row.storage_key)
  await audit({ actor: ctx.user, action: 'people.employee.avatar_removed', target: employee, changes: { reason } })
  await notify({ recipient: employee, kind: 'account', title: 'Ảnh đại diện của bạn đã bị gỡ', body: `Lý do: ${reason}`, target_type: 'profile', target_uuid: null, deduplication_key: `avatar-removed:${fileName(row.storage_key)}` })
  return noContent()
}

export const MyAvatarView = defineView({ post: myAvatar, delete: myAvatar })
export const AvatarView = defineView({ get: avatarFile })
export const AvatarTakeDownView = defineView({ post: takeDown })

// Port of leave_domain/team_attendance.py: private HR publications (Team attendance boards) with optional atomic
// attendance import. Same paths, JSON, status codes and messages as the DRF TeamAttendanceViewSet.
import { randomUUID } from 'node:crypto'
import {
  ApiError, type Ctx, type Errors, type ViewDef, atomic, boolField, charField, currentDb, defineView, drfDateTime, localDate,
  noContent, notFound, now, respond, uuidField, validationError,
} from '@mrerp/core'
import { onCommit, withOnCommit } from '../../../core/src/extra/crm-cpqc-oncommit.js'
import { PyDecimal } from '../../../core/src/extra/erp-leave-a-pydecimal.js'
import { zipInfolist } from '../../../core/src/extra/erp-leave-a-xlsx.js'
import { FileNotFoundError, delete_stored_file, protected_file_response, save_upload, validate_upload } from '../config/file_storage.js'
import { get_actor_employee } from '../people_domain/access.js'
import type { Employee, Team } from '../people_domain/models.js'
import { audit } from '../people_domain/services.js'
import { require_capability } from '../people_domain/views.js'
import {
  COMPANY as ACTUAL_COMPANY, CommitSerializer, IMPORT, ImportConflict, TEAM, commit_batch, fileField, isIntegrityError, prepare_batch,
  preview_payload, regexField, runUuid, uuidOr500, withPk,
} from './actual_attendance.js'
import { parse_workbook } from './attendance_parser.js'
import { board_period, board_periods } from './board_periods.js'
import type { AttendanceImport, TeamAttendanceBoard, TeamAttendancePublication } from './models.js'
import { month_bounds } from './services.js'
import { expires_at, retained_preview, source_available } from './source_retention.js'

export const VIEW = 'leave_domain.view_team_attendance_board'
export const COMPANY = 'leave_domain.view_company_attendance_board'
export const PUBLISH = 'leave_domain.publish_team_attendance_board'

type User = Ctx['user']
const userId = (user: any): number | null => (user?.id ?? null)

/** class BoardConflict(APIException): 409 (APIException default_code "error"). */
export const BoardConflict = (detail = 'Team/kỳ này đã có phiên bản mới. Hãy quay lại và xem trước file lần nữa.') => new ApiError(409, detail, 'error')
/** class SourceExpired(APIException): 410. */
export const SourceExpired = () => new ApiError(410, 'File gốc đã hết thời gian lưu 3 tháng. Số công đã nhập và lịch sử vẫn được giữ.', 'attendance_source_expired')

const noMatch = (model: string) => new ApiError(404, `No ${model} matches the given query.`, 'not_found')

/** Active Teams the user may read boards of (Team Meta.ordering: name). */
export async function visible_teams(user: User): Promise<Team[]> {
  const actor = await get_actor_employee(user)
  await require_capability(user, VIEW)
  if (user.hasPerm(COMPANY)) {
    return (await currentDb().query<Team>('SELECT * FROM people_domain_team WHERE is_active ORDER BY name')).rows
  }
  return (await currentDb().query<Team>(
    `SELECT * FROM people_domain_team WHERE is_active AND (uuid = $1 OR uuid IN (SELECT team_id FROM people_domain_teamleadership WHERE leader_id = $2))
     ORDER BY name`, [actor.team_id, actor.uuid])).rows
}

// ---------------------------------------------------------------- serializers

export interface BoardUpload {
  team_uuid: string; month: string; period: string; title: string; note: string
  file: NonNullable<ReturnType<typeof fileField>>; read_attendance: boolean; replaces_uuid?: string
}

/** BoardUploadSerializer (multipart). */
export function BoardUploadSerializer(ctx: Ctx): BoardUpload {
  const errors: Errors = {}, data = ctx.data
  const team_uuid = uuidField(data, 'team_uuid', errors)
  const month = regexField(data, 'month', errors, /^\p{Nd}{4}-\p{Nd}{2}$/u)
  const period = charField(data, 'period', errors, { maxLength: 16, default: 'month' })
  const title = charField(data, 'title', errors, { maxLength: 200 })
  const note = charField(data, 'note', errors, { maxLength: 2000, required: false, allowBlank: true, default: '' })
  const file = fileField(ctx, 'file', errors)
  const read_attendance = boolField(data, 'read_attendance', errors, { default: false })
  let replaces_uuid: string | null | undefined
  if (!(data && data.replaces_uuid === '')) replaces_uuid = uuidField(data, 'replaces_uuid', errors, { required: false })
  if (Object.keys(errors).length) throw validationError(errors as any)
  const out: BoardUpload = {
    team_uuid: team_uuid as string, month: month as string, period: period as string, title: title as string, note: note as string,
    file: file!, read_attendance: read_attendance as boolean,
  }
  if (replaces_uuid) out.replaces_uuid = replaces_uuid
  return out
}

/** A publication row with the board/team/author columns BoardSerializer reads. */
export type BoardRow = TeamAttendancePublication & {
  b_team_id: string; b_month: string; b_period: string; b_version: number; team_name: string; author_name: string | null
}

const ROW_SQL = `SELECT p.*, b.team_id AS b_team_id, b.month AS b_month, b.period AS b_period, b.version AS b_version,
    t.name AS team_name, a.display_name AS author_name
  FROM leave_domain_teamattendancepublication p
  JOIN leave_domain_teamattendanceboard b ON b.uuid = p.board_id
  JOIN people_domain_team t ON t.uuid = b.team_id
  LEFT JOIN people_domain_employee a ON a.identity_user_id = p.created_by_id`

async function loadRow(pk: string): Promise<BoardRow> {
  return (await currentDb().query<BoardRow>(`${ROW_SQL} WHERE p.uuid = $1`, [pk])).rows[0]
}

/** DRF DateTimeField-free method value: expires_at() keeps the source microseconds, rendered as local isoformat. */
function expiresIso(obj: BoardRow): string | null {
  const raw = String(obj.published_at || obj.created_at)
  const micro = (/\.(\d{1,6})/.exec(raw)?.[1] ?? '').padEnd(6, '0')
  const d = expires_at(obj)
  return drfDateTime(`${d.toISOString().slice(0, 19)}.${micro}Z`)
}

/** BoardSerializer(obj, context={'request': request}).data; summary: BoardSummarySerializer (no preview fields). */
export async function BoardSerializer(obj: BoardRow, user: User | null, o: { summary?: boolean } = {}): Promise<Record<string, any>> {
  const month = String(obj.b_month).slice(0, 7)
  const period = board_period(month, obj.b_period)
  const out: Record<string, any> = {
    uuid: String(obj.uuid), team_uuid: String(obj.b_team_id), team_name: obj.team_name, month, period: obj.b_period,
    period_label: period.label, start_date: period.start_date, end_date: period.end_date, title: obj.title, note: obj.note,
    filename: obj.filename, file_kind: obj.filename.toLowerCase().endsWith('.xlsx') ? 'sheet' : 'image', size: obj.size,
    version: obj.version, created_at: drfDateTime(obj.created_at), published_at: drfDateTime(obj.published_at),
    author: obj.author_name ?? 'HR', is_latest: !!(obj.version && obj.version === obj.b_version),
    download_url: `/api/v1/leave/team-boards/${obj.uuid}/download/`, preview_url: `/api/v1/leave/team-boards/${obj.uuid}/preview-file/`,
  }
  if (!o.summary) {
    out.preview = source_available(obj) ? obj.preview : retained_preview(obj)
    out.attendance_preview = await get_attendance_preview(obj, user)
  }
  out.file_available = source_available(obj)
  out.file_expires_at = expiresIso(obj)
  return out
}

async function get_attendance_preview(obj: BoardRow, user: User | null) {
  const { can_view_attendance_code } = await import('../people_domain/attendance_access.js')
  if (!(await can_view_attendance_code(user as any))) return null
  if (source_available(obj) && !obj.published_at && obj.attendance_import_id && user && obj.created_by_id === userId(user) && user.hasPerm(IMPORT)) {
    const batch = (await currentDb().query<AttendanceImport>('SELECT * FROM leave_domain_attendanceimport WHERE uuid = $1', [obj.attendance_import_id])).rows[0]
    return preview_payload(batch)
  }
  return null
}

export const BoardSummarySerializer = (obj: BoardRow, user: User | null) => BoardSerializer(obj, user, { summary: true })

/** monthly_grid(source, mappings=None) */
export async function monthly_grid(source: any, mappings: Record<string, string> | null = null): Promise<Record<string, any>[]> {
  const map = mappings ?? {}
  const ids = Object.values(map)
  const rows = ids.length ? (await currentDb().query<Employee>('SELECT * FROM people_domain_employee WHERE uuid = ANY($1::uuid[])', [ids])).rows : []
  const employees = new Map(rows.map(e => [String(e.uuid), e]))
  const result: Record<string, any>[] = []
  for (const item of source.employees) {
    const employee = employees.get(map[item.code])
    const days = item.rows.map((r: any) => ({ date: r.date, workdays: r.workdays ?? null }))
    const numbers = days.filter((d: any) => d.workdays !== null).map((d: any) => PyDecimal.from(d.workdays))
    result.push({
      code: employee ? employee.employee_code : item.code, name: employee ? employee.display_name : item.name, days,
      total: numbers.length ? numbers.reduce((s: PyDecimal, n: PyDecimal) => s.add(n), PyDecimal.of(0n)).toString() : null,
    })
  }
  return result
}

export async function sheet_preview(content: Buffer): Promise<Record<string, any>> {
  try {
    const entries = await zipInfolist(content)
    if (entries.length > 1000 || entries.reduce((n, i) => n + i.file_size, 0) > 100 * 1024 * 1024) {
      throw validationError({ file: 'Excel quá lớn sau giải nén.' })
    }
    const names = new Set(entries.map(item => item.name.toLowerCase()))
    if ([...names].some(name => name.includes('vbaproject') || name.startsWith('xl/embeddings/'))) {
      throw validationError({ file: 'Không nhận file có macro hoặc nội dung nhúng.' })
    }
    if (!names.has('[content_types].xml') || !names.has('xl/workbook.xml')) throw validationError({ file: 'File không phải workbook XLSX hợp lệ.' })
    const { formatted_preview } = await import('./sheet_viewer.js')
    const preview: Record<string, any> = await formatted_preview(content)
    if (!preview.sheets?.length) throw validationError({ file: 'Workbook không có sheet hiển thị.' })
    return preview
  } catch (exc) {
    if (exc instanceof ApiError && exc.status === 400) throw exc
    throw validationError({ file: 'Không đọc được Excel. Hãy kiểm tra và lưu lại dưới dạng XLSX.' })
  }
}

// ---------------------------------------------------------------- TeamAttendanceViewSet

/** get_queryset(): rows of visible Teams; drafts only for their HR author (Meta.ordering -published_at, -created_at). */
async function queryset(ctx: Ctx, extra = '', extraParams: unknown[] = [], order = 'p.published_at DESC, p.created_at DESC'): Promise<BoardRow[]> {
  const teams = (await visible_teams(ctx.user)).map(t => t.uuid)
  const params: unknown[] = [teams]
  let visible = 'p.published_at IS NOT NULL'
  if (ctx.user.hasPerm(PUBLISH)) { params.push(userId(ctx.user)); visible = `(${visible} OR p.created_by_id = $2)` }
  const shift = params.length
  const cond = extra.replace(/\$(\d+)/g, (_, n) => `$${Number(n) + shift}`)
  return (await currentDb().query<BoardRow>(
    `${ROW_SQL} WHERE b.team_id = ANY($1::uuid[]) AND ${visible} ${cond ? `AND ${cond}` : ''} ORDER BY ${order}`, [...params, ...extraParams])).rows
}

/** GenericAPIView.get_object(): DRF get_object_or_404 (an invalid UUID is a plain 404). */
async function get_object(ctx: Ctx): Promise<BoardRow> {
  let pk: string
  try { pk = uuidOr500(ctx.params.pk) } catch {
    await queryset(ctx, 'FALSE')
    throw notFound()
  }
  const row = (await queryset(ctx, 'p.uuid = $1', [pk]))[0]
  if (!row) throw noMatch('TeamAttendancePublication')
  return row
}

async function teamOr404(user: User, team_id: string): Promise<Team> {
  const team = (await visible_teams(user)).find(t => t.uuid === team_id)
  if (!team) throw noMatch('Team')
  return team
}

async function options(ctx: Ctx) {
  const teams = await visible_teams(ctx.user)
  return {
    teams: teams.map(team => ({ uuid: String(team.uuid), name: team.name, code: team.code })),
    can_publish: ctx.user.hasPerm(PUBLISH),
    periods: board_periods(ctx.query.month ?? localDate(now()).slice(0, 7)),
  }
}

async function roster(ctx: Ctx) {
  const actor = await get_actor_employee(ctx.user)
  const team_id = runUuid(ctx.query.team_uuid)
  const team = await teamOr404(ctx.user, team_id)
  const db = currentDb()
  const can_read_roster = ctx.user.hasPerm(ACTUAL_COMPANY) || (ctx.user.hasPerm(TEAM) &&
    (await db.query('SELECT 1 FROM people_domain_teamleadership WHERE team_id = $1 AND leader_id = $2 LIMIT 1', [team.uuid, actor.uuid])).rows.length > 0)
  const params: unknown[] = [team.uuid]
  let only = ''
  if (!can_read_roster) { params.push(actor.uuid); only = 'AND uuid = $2' }
  const employees = (await db.query<Employee>(
    `SELECT * FROM people_domain_employee WHERE team_id = $1 AND employment_status IN ('official', 'probation') ${only} ORDER BY employee_code`, params)).rows
  return employees.map(e => ({ code: e.employee_code, name: e.display_name, days: [], total: null }))
}

async function list(ctx: Ctx) {
  const [month] = month_bounds(ctx.query.month ?? '')
  const period = board_period(month.slice(0, 7), ctx.query.period ?? 'month')
  const team_id = runUuid(ctx.query.team_uuid)
  await teamOr404(ctx.user, team_id)
  const rows = await queryset(ctx, 'b.team_id = $1 AND b.month = $2 AND b.period = $3 AND p.published_at IS NOT NULL', [team_id, month, period.key], 'p.version DESC')
  const out = []
  for (const row of rows) out.push(await BoardSummarySerializer(row, ctx.user))
  return out
}

async function retrieve(ctx: Ctx) {
  return BoardSerializer(await get_object(ctx), ctx.user)
}

const IMAGES = new Set(['.png', '.jpg', '.jpeg'])

async function upload_preview(ctx: Ctx) {
  const user = ctx.user
  await get_actor_employee(user)
  await require_capability(user, PUBLISH)
  const values = BoardUploadSerializer(ctx)
  const team = await teamOr404(user, values.team_uuid)
  const [month] = month_bounds(values.month)
  const period = board_period(values.month, values.period)
  let replacement: BoardRow | null = null
  if (values.replaces_uuid) {
    replacement = (await queryset(ctx, 'p.uuid = $1 AND p.published_at IS NOT NULL', [values.replaces_uuid]))[0] ?? null
    if (!replacement) throw noMatch('TeamAttendancePublication')
    if (replacement.b_team_id !== team.uuid || replacement.b_month !== month || replacement.b_period !== period.key ||
        replacement.filename.toLowerCase().endsWith('.xlsx')) {
      throw validationError('Chỉ thay ảnh trong đúng Team, tháng và kỳ của ảnh hiện tại.')
    }
    if (replacement.version !== replacement.b_version) throw BoardConflict('Ảnh này không còn là bản mới nhất. Hãy mở lại bảng công.')
  }
  const upload = values.file
  const [, extension] = validate_upload(upload)
  if (replacement && !IMAGES.has(extension)) throw validationError({ file: 'Thay ảnh chỉ nhận PNG/JPG tối đa 10 MB.' })
  if (period.key !== 'month' && !IMAGES.has(extension)) throw validationError({ file: 'Kỳ tuần chỉ nhận ảnh PNG/JPG. Chọn Cả tháng để nhập Excel.' })
  if (ctx.data && Object.prototype.hasOwnProperty.call(ctx.data, 'period') && period.key === 'month' && extension !== '.xlsx' && !replacement) {
    throw validationError({ file: 'Cả tháng nhận Excel XLSX. Chọn một tuần để đăng ảnh.' })
  }
  if (!IMAGES.has(extension) && extension !== '.xlsx') throw validationError({ file: 'Chỉ nhận PNG, JPG hoặc XLSX tối đa 10 MB.' })
  const content = extension === '.xlsx' ? upload.data : null
  const preview: Record<string, any> = content ? await sheet_preview(content) : {}
  let parsed: any = null
  if (content && values.read_attendance) {
    await require_capability(user, IMPORT)
    try {
      parsed = await parse_workbook(content)
    } catch (exc) {
      if (!(exc instanceof ApiError) || exc.status !== 400) throw exc
      if (!JSON.stringify(exc.data).includes('Không tìm thấy sheet Chi Tiet')) throw exc
      preview.attendance_notice = 'Excel này chỉ đăng nguyên bảng, chưa cập nhật số công cá nhân. Mẫu đọc công cần sheet Chi Tiet.'
    }
    if (parsed) {
      if (parsed.format === 'hr-month-v1') {
        throw validationError('File công toàn công ty: dùng Nhập Excel trong bảng công tháng để ghép nhân sự; không đăng file này cho cả Team.')
      }
      if (parsed.month !== values.month) throw validationError(`File thuộc tháng ${parsed.month}, khác tháng đã chọn.`)
      preview.monthly_grid = await monthly_grid(parsed)
    }
  }
  const stored = await save_upload(upload, 'attendance-team')
  let itemUuid: string
  try {
    itemUuid = await atomic(async () => {
      const db = currentDb()
      if (!(await db.query('SELECT uuid FROM people_domain_team WHERE uuid = $1 AND is_active FOR UPDATE', [team.uuid])).rows.length) throw noMatch('Team')
      let board = (await db.query<TeamAttendanceBoard>(
        'SELECT * FROM leave_domain_teamattendanceboard WHERE team_id = $1 AND month = $2 AND period = $3', [team.uuid, month, period.key])).rows[0]
      if (!board) {
        const ts = now()
        board = (await db.query<TeamAttendanceBoard>(
          `INSERT INTO leave_domain_teamattendanceboard (created_at, updated_at, uuid, month, version, team_id, period)
           VALUES ($1, $1, $2, $3, 0, $4, $5) RETURNING *`, [ts, randomUUID(), month, team.uuid, period.key])).rows[0]
      }
      if (replacement && replacement.version !== board.version) throw BoardConflict()
      const batch = parsed ? await prepare_batch(user, upload.filename, content!, parsed, team, values.month) : null
      const ts = now()
      const item = (await db.query<TeamAttendancePublication>(
        `INSERT INTO leave_domain_teamattendancepublication (created_at, updated_at, uuid, title, note, filename, storage_key, content_type, size,
           preview, published_at, baseline_version, version, board_id, created_by_id, attendance_import_id, file_deleted_at)
         VALUES ($1, $1, $2, $3, $4, $5, $6, $7, $8, $9, NULL, $10, 0, $11, $12, $13, NULL) RETURNING *`,
        [ts, randomUUID(), values.title, values.note, stored.original_name, stored.storage_key, stored.content_type, stored.size,
          JSON.stringify(preview), board.version, board.uuid, userId(user), batch ? batch.uuid : null])).rows[0]
      await audit({
        actor: user, action: 'attendance.board.previewed', target: item, target_type: 'TeamAttendancePublication',
        changes: { team_uuid: String(team.uuid), month: values.month, period: period.key, ...(replacement ? { replaces_uuid: String(replacement.uuid) } : {}) },
      })
      return item.uuid
    })
  } catch (exc) {
    await delete_stored_file(stored.storage_key)
    throw exc
  }
  const row = await loadRow(itemUuid)
  // The in-memory instance keeps the preview dict as built (jsonb would reorder its keys).
  row.preview = preview
  return respond(201, await BoardSerializer(row, user))
}

async function publish(ctx: Ctx) {
  try {
    return await _publish(ctx)
  } catch (exc) {
    if (isIntegrityError(exc)) throw ImportConflict()
    throw exc
  }
}

async function _publish(ctx: Ctx) {
  const user = ctx.user
  await get_actor_employee(user)
  await require_capability(user, PUBLISH)
  const found = await get_object(ctx)
  if (found.created_by_id !== userId(user)) throw notFound()
  let preview: Record<string, any> | null = null
  const uuid = await atomic(async () => {
    const db = currentDb()
    const board = (await db.query<TeamAttendanceBoard>('SELECT * FROM leave_domain_teamattendanceboard WHERE uuid = $1 FOR UPDATE', [found.board_id])).rows[0]
    if (!board) throw new Error('TeamAttendanceBoard matching query does not exist.')
    const item = (await db.query<TeamAttendancePublication>('SELECT * FROM leave_domain_teamattendancepublication WHERE uuid = $1 FOR UPDATE', [found.uuid])).rows[0]
    if (!item) throw new Error('TeamAttendancePublication matching query does not exist.')
    if (!item.published_at) {
      if (!source_available(item)) throw SourceExpired()
      if (board.version !== item.baseline_version) throw BoardConflict()
      if (item.attendance_import_id) {
        const payload = CommitSerializer(ctx.data)
        const batch = await commit_batch(user, item.attendance_import_id, payload.mappings, payload.replace_existing, payload.summary_mappings, payload.selected_codes ?? null)
        preview = { ...item.preview, monthly_grid: await monthly_grid(batch.source, batch.mappings) }
      }
      const version = board.version + 1
      await db.query('UPDATE leave_domain_teamattendanceboard SET version = $2, updated_at = $3 WHERE uuid = $1', [board.uuid, version, now()])
      const published = (await db.query<TeamAttendancePublication>(
        `UPDATE leave_domain_teamattendancepublication SET version = $2, published_at = $3, preview = $4, updated_at = $3 WHERE uuid = $1 RETURNING *`,
        [item.uuid, version, now(), JSON.stringify(preview ?? item.preview)])).rows[0]
      await audit({
        actor: user, action: 'attendance.board.published', target: published, target_type: 'TeamAttendancePublication',
        changes: { team_uuid: String(board.team_id), month: String(board.month).slice(0, 7), period: board.period, version: published.version },
      })
    }
    return item.uuid
  })
  const row = await loadRow(uuid)
  if (preview) row.preview = preview
  return BoardSerializer(row, user)
}

async function destroy(ctx: Ctx) {
  await require_capability(ctx.user, PUBLISH)
  const found = await get_object(ctx)
  if (found.created_by_id !== userId(ctx.user)) throw notFound()
  await withOnCommit(() => atomic(async () => {
    const db = currentDb()
    await db.query('SELECT uuid FROM leave_domain_teamattendanceboard WHERE uuid = $1 FOR UPDATE', [found.board_id])
    const item = (await db.query<TeamAttendancePublication>('SELECT * FROM leave_domain_teamattendancepublication WHERE uuid = $1 FOR UPDATE', [found.uuid])).rows[0]
    if (!item) throw new Error('TeamAttendancePublication matching query does not exist.')
    if (item.published_at) throw validationError('Không xóa bảng công đã đăng.')
    const key = item.storage_key
    await db.query('DELETE FROM leave_domain_teamattendancepublication WHERE uuid = $1', [item.uuid])
    await onCommit(() => delete_stored_file(key))
  }))
  return noContent()
}

async function download(ctx: Ctx) {
  const item = await get_object(ctx)
  if (!source_available(item)) throw SourceExpired()
  try {
    return await protected_file_response(item.storage_key, item.filename, item.content_type)
  } catch (exc) {
    if (exc instanceof FileNotFoundError) throw notFound()
    throw exc
  }
}

async function preview_file(ctx: Ctx) {
  const item = await get_object(ctx)
  const response = await download(ctx)
  if (!item.filename.toLowerCase().endsWith('.xlsx')) response.headers['content-disposition'] = 'inline'
  return response
}

export const TeamAttendanceViewSet = {
  list: defineView({ get: list }),
  options: defineView({ get: options }),
  roster: defineView({ get: roster }),
  upload_preview: defineView({ post: upload_preview }),
  detail: defineView({ get: withPk(retrieve), delete: withPk(destroy) }),
  publish: defineView({ post: withPk(publish) }),
  download: defineView({ get: withPk(download) }),
  preview_file: defineView({ get: withPk(preview_file) }),
} satisfies Record<string, ViewDef>

export type { AttendanceImport }

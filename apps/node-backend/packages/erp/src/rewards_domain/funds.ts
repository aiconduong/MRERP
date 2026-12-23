// ADR-0169 (user 19/12/2026): "Quỹ" tab of Đổi thưởng. Seen and edited only by the HR, the accountants and the Leader of
// BackOffice, plus the CEO. A fund is a name, the money left, a photo (ready-made or uploaded) and who keeps it, for whom,
// from what money; no income/expense book, so budget and max_spend only inform.
import { randomUUID } from 'node:crypto'
import {
  type Ctx, type Errors, atomic, charField, currentDb, defineView, drfDateTime, intField, noContent, notFound, now,
  permissionDenied, respond, validationError,
} from '@mrerp/core'
import { FileNotFoundError, type StoredFile, delete_stored_file, protected_file_response, save_upload } from '../config/file_storage.js'
import { get_actor_employee, not_admin_sql } from '../people_domain/access.js'
import { ACCOUNTANT, HR, is_backoffice, titles_of } from '../people_domain/job_titles.js'
import type { Employee } from '../people_domain/models.js'
import { audit } from '../people_domain/services.js'
import { require_capability } from '../people_domain/views.js'
import { VIEW_REWARDS } from './capabilities.js'
import { record_fund_entry } from './fund_ledger.js'
import { ensure_mapping } from './serializers.js'

/** Ready-made photos the screen ships in public/gifts/<id>.webp. */
const PHOTOS = new Set(['milk-tea', 'coffee', 'lunch', 'gift', 'travel', 'sport'])
const PHOTO_TYPES = new Set(['image/png', 'image/jpeg', 'image/webp'])
const PHOTO_MAX = 5 * 1024 * 1024
const AMOUNT_MAX = 999_999_999_999
const PERIODS = ['', 'month', 'quarter', 'once'], SOURCES = ['', 'company', 'staff', 'both'], STATUSES = ['active', 'paused', 'closed']
const UUID = /^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i

interface Fund {
  uuid: string; created_at: string; updated_at: string; name: string; amount: number; note: string
  photo: string; photo_storage_key: string; photo_content_type: string; updated_by_id: string | null
  keeper_id: string | null; budget: number; max_spend: number; period: string; source: string; status: string; team_ids: string[]
}
type Keeper = { uuid: string; employee_code: string; display_name: string; team_name: string | null }
type FundRow = Fund & { updated_by_name: string | null; keeper: Keeper | null; teams: { uuid: string; name: string }[] }

const LEADS_BACKOFFICE = `SELECT 1 FROM people_domain_teamleadership l JOIN people_domain_team t ON t.uuid = l.team_id
  WHERE l.leader_id = $1 AND upper(t.code) = 'BACKOFFICE' LIMIT 1`
const IS_DIRECTOR = `SELECT 1 FROM approval_domain_approvalposition WHERE employee_id = $1 AND position = 'director' LIMIT 1`

export async function can_manage_funds(e: Employee): Promise<boolean> {
  if (e.rank === 'ceo') return true
  if (titles_of(e).some(title => title === HR || title === ACCOUNTANT) && await is_backoffice(e)) return true
  if ((await currentDb().query(LEADS_BACKOFFICE, [e.uuid])).rows.length > 0) return true
  return (await currentDb().query(IS_DIRECTOR, [e.uuid])).rows.length > 0
}

export async function is_fund_keeper(e: Pick<Employee, 'uuid' | 'employment_status'>): Promise<boolean> {
  if (!['probation', 'official'].includes(e.employment_status)) return false
  return (await currentDb().query('SELECT 1 FROM rewards_domain_fund WHERE keeper_id = $1 AND deleted_at IS NULL LIMIT 1', [e.uuid])).rows.length > 0
}

export { manager as fund_manager }
async function manager(request: Ctx): Promise<Employee> {
  const e = await get_actor_employee(request.user)
  await require_capability(request.user, VIEW_REWARDS)
  if (!await can_manage_funds(e)) throw permissionDenied('Bạn không có quyền xem quỹ.')
  return e
}

/** Manager sees any fund; a keeper outside BackOffice sees only the funds they keep. */
export async function fund_viewer(request: Ctx, fundUuid: string): Promise<Employee> {
  const e = await get_actor_employee(request.user)
  await require_capability(request.user, VIEW_REWARDS)
  if (await can_manage_funds(e)) return e
  if (!await is_fund_keeper(e)) throw permissionDenied('Bạn không có quyền xem quỹ.')
  const row = (await currentDb().query<{ keeper_id: string | null }>('SELECT keeper_id FROM rewards_domain_fund WHERE uuid = $1 AND deleted_at IS NULL', [fundUuid])).rows[0]
  if (!row) throw notFound()
  if (row.keeper_id !== e.uuid) throw permissionDenied('Bạn không có quyền xem quỹ này.')
  return e
}

/** Who can be picked as keeper: anyone working, not a system account. */
const KEEPERS = `e.employment_status IN ('probation', 'official') AND ${not_admin_sql()}`

const tagged = (f: Fund) => ({ uuid: f.uuid, _model: 'RewardFund' })

const SELECT = `SELECT f.*, e.display_name AS updated_by_name,
    (SELECT json_build_object('uuid', k.uuid, 'employee_code', k.employee_code, 'display_name', k.display_name, 'team_name', kt.name)
       FROM people_domain_employee k LEFT JOIN people_domain_team kt ON kt.uuid = k.team_id WHERE k.uuid = f.keeper_id) AS keeper,
    (SELECT coalesce(json_agg(json_build_object('uuid', t.uuid, 'name', t.name) ORDER BY t.name), '[]') FROM people_domain_team t WHERE t.uuid = ANY(f.team_ids)) AS teams
  FROM rewards_domain_fund f
  LEFT JOIN people_domain_employee e ON e.uuid = f.updated_by_id WHERE f.deleted_at IS NULL`

/** The stored file name in the address changes with the picture, so a browser never shows the old one. */
const FundSerializer = (f: FundRow) => ({
  uuid: f.uuid, name: f.name, amount: f.amount, note: f.note, photo: f.photo,
  photo_url: f.photo_storage_key ? `/api/v1/rewards/funds/${f.uuid}/photo/?v=${encodeURIComponent(f.photo_storage_key.split('/').pop()!.split('.')[0])}` : null,
  updated_at: drfDateTime(f.updated_at), updated_by_name: f.updated_by_name ?? '',
  keeper: f.keeper, budget: f.budget, max_spend: f.max_spend, period: f.period, source: f.source, status: f.status, teams: f.teams,
})
const fund_row = async (uuid: string) => (await currentDb().query<FundRow>(`${SELECT} AND f.uuid = $1`, [uuid])).rows[0]
const locked = async (uuid: string) => {
  const row = (await currentDb().query<Fund>('SELECT * FROM rewards_domain_fund WHERE uuid = $1 AND deleted_at IS NULL FOR UPDATE', [uuid])).rows[0]
  if (!row) throw notFound()
  return row
}

type Details = Pick<Fund, 'keeper_id' | 'budget' | 'max_spend' | 'period' | 'source' | 'status' | 'team_ids'>
const BLANK: Details = { keeper_id: null, budget: 0, max_spend: 0, period: '', source: '', status: 'active', team_ids: [] }

function uuid_list(raw: unknown): string[] | null {
  let list = raw
  if (typeof raw === 'string') { try { list = JSON.parse(raw) } catch { return null } }
  return Array.isArray(list) && list.length <= 200 && list.every(x => typeof x === 'string' && UUID.test(x)) ? [...new Set(list.map(x => x.toLowerCase()))] : null
}

/** The details sent, over those of `old`; a field left out keeps its value. A new fund needs a keeper. */
async function DetailsInput(raw: unknown, old?: Details): Promise<Details> {
  const data = ensure_mapping(raw), errors: Errors = {}, base = old ?? BLANK, db = currentDb()
  const pick = (name: 'period' | 'source' | 'status', allowed: string[]) => {
    if (!(name in data)) return base[name]
    if (!allowed.includes(data[name] as string)) errors[name] = ['Lựa chọn không hợp lệ.']
    return data[name] as string
  }
  const money = (name: 'budget' | 'max_spend') => name in data ? intField(data, name, errors, { min: 0, max: AMOUNT_MAX }) ?? 0 : base[name]
  const out: Details = { ...base, budget: money('budget'), max_spend: money('max_spend'), period: pick('period', PERIODS), source: pick('source', SOURCES), status: pick('status', STATUSES) }
  if (!old || 'keeper_uuid' in data) {
    const id = typeof data.keeper_uuid === 'string' ? data.keeper_uuid.toLowerCase() : ''
    if (!UUID.test(id)) errors.keeper_uuid = ['Hãy chọn người giữ quỹ.']
    else if (id !== base.keeper_id && !(await db.query(`SELECT 1 FROM people_domain_employee e WHERE e.uuid = $1 AND ${KEEPERS}`, [id])).rows.length) errors.keeper_uuid = ['Người giữ quỹ phải là nhân sự đang làm việc.']
    else out.keeper_id = id
  }
  if ('team_uuids' in data) {
    const ids = uuid_list(data.team_uuids)
    const fresh = (ids ?? []).filter(x => !base.team_ids.includes(x))
    const known = fresh.length ? (await db.query('SELECT uuid FROM people_domain_team WHERE is_active AND uuid = ANY($1::uuid[])', [fresh])).rows.length : 0
    if (!ids || known !== fresh.length) errors.team_uuids = ['Team không hợp lệ.']
    else out.team_ids = ids
  }
  if (Object.keys(errors).length) throw validationError(errors as Record<string, unknown>)
  return out
}

function FundInput(raw: unknown, allowNegative = false) {
  const data = ensure_mapping(raw), errors: Errors = {}
  const name = charField(data, 'name', errors, { maxLength: 120 })
  const amount = intField(data, 'amount', errors, { min: allowNegative ? -AMOUNT_MAX : 0, max: AMOUNT_MAX })
  const note = charField(data, 'note', errors, { maxLength: 1000, allowBlank: true, required: false }) ?? ''
  const photo = charField(data, 'photo', errors, { maxLength: 32, allowBlank: true, required: false }) ?? ''
  if (photo && !PHOTOS.has(photo)) errors.photo = ['Ảnh có sẵn không hợp lệ.']
  if (Object.keys(errors).length) throw validationError(errors as Record<string, unknown>)
  return { name: name!, amount: amount!, note, photo, updated_at: data.updated_at as unknown }
}

/** Runs `work` with the uploaded picture stored; the new file is removed again when the request fails. */
async function with_photo<T>(request: Ctx, work: (file: StoredFile | null) => Promise<T>): Promise<T> {
  const upload = request.files.find(f => f.field === 'file')
  const file = upload ? await save_upload(upload, 'funds', { max_file_size: PHOTO_MAX }) : null
  try {
    if (file && !PHOTO_TYPES.has(file.content_type)) throw validationError({ file: 'Chỉ nhận ảnh PNG, JPG hoặc WebP.' })
    return await work(file)
  } catch (e) {
    if (file) await delete_stored_file(file.storage_key)
    throw e
  }
}

export const FundsView = defineView({
  async get(request) {
    const e = await get_actor_employee(request.user)
    await require_capability(request.user, VIEW_REWARDS)
    if (await can_manage_funds(e)) return (await currentDb().query<FundRow>(`${SELECT} ORDER BY f.created_at, f.uuid`)).rows.map(FundSerializer)
    if (await is_fund_keeper(e)) return (await currentDb().query<FundRow>(`${SELECT} AND f.keeper_id = $1 ORDER BY f.created_at, f.uuid`, [e.uuid])).rows.map(FundSerializer)
    throw permissionDenied('Bạn không có quyền xem quỹ.')
  },
  async post(request) {
    const me = await manager(request), d = FundInput(request.data)
    const x = await DetailsInput(request.data)
    return with_photo(request, async file => {
      if (!file && !d.photo) throw validationError({ photo: 'Hãy chọn ảnh.' })
      const uuid = randomUUID()
      await atomic(async () => {
        const row = (await currentDb().query<Fund>(
          `INSERT INTO rewards_domain_fund (uuid, created_at, updated_at, name, amount, note, photo, photo_storage_key, photo_content_type, updated_by_id,
             keeper_id, budget, max_spend, period, source, status, team_ids)
           VALUES ($1, $2, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13, $14, $15, $16::uuid[]) RETURNING *`,
          [uuid, now(), d.name, d.amount, d.note, file ? '' : d.photo, file?.storage_key ?? '', file?.content_type ?? '', me.uuid,
            x.keeper_id, x.budget, x.max_spend, x.period, x.source, x.status, x.team_ids])).rows[0]
        await audit({ actor: request.user, action: 'rewards.fund.created', target: tagged(row), changes: { name: d.name, amount: d.amount } })
        if (d.amount > 0) {
          await record_fund_entry({ fund_uuid: uuid, delta: d.amount, balance_after: d.amount, kind: 'manual', note: 'Số tiền khi tạo quỹ', actor_id: me.uuid })
        }
      })
      return respond(201, FundSerializer(await fund_row(uuid)))
    })
  },
})

export const FundDetailView = defineView({
  async patch(request) {
    const me = await manager(request), d = FundInput(request.data, true), uuid = request.params.uuid
    return with_photo(request, async file => {
      const dropped = await atomic(async () => {
        const old = await locked(uuid)
        if (d.updated_at !== drfDateTime(old.updated_at)) throw validationError('Quỹ vừa được người khác sửa. Tải lại trước khi sửa tiếp.')
        if (!file && !d.photo && !old.photo_storage_key) throw validationError({ photo: 'Hãy chọn ảnh.' })
        const x = await DetailsInput(request.data, old)
        // No new picture and no ready-made one picked: the uploaded picture stays.
        const keep = !file && !d.photo
        const key = keep ? old.photo_storage_key : file?.storage_key ?? '', type = keep ? old.photo_content_type : file?.content_type ?? ''
        const row = (await currentDb().query<Fund>(
          `UPDATE rewards_domain_fund SET updated_at = $2, name = $3, amount = $4, note = $5, photo = $6, photo_storage_key = $7, photo_content_type = $8, updated_by_id = $9,
             keeper_id = $10, budget = $11, max_spend = $12, period = $13, source = $14, status = $15, team_ids = $16::uuid[]
           WHERE uuid = $1 RETURNING *`,
          [uuid, now(), d.name, d.amount, d.note, file ? '' : d.photo, key, type, me.uuid,
            x.keeper_id, x.budget, x.max_spend, x.period, x.source, x.status, x.team_ids])).rows[0]
        const changes: Record<string, unknown> = {}
        for (const k of ['name', 'amount', 'note', 'keeper_id', 'budget', 'max_spend', 'period', 'source', 'status', 'team_ids'] as const) if (String(old[k] ?? '') !== String(row[k] ?? '')) changes[k] = { from: old[k], to: row[k] }
        if (old.photo !== row.photo || old.photo_storage_key !== row.photo_storage_key) changes.photo = { changed: true }
        await audit({ actor: request.user, action: 'rewards.fund.updated', target: tagged(row), changes })
        const oldAmount = Number(old.amount)
        if (d.amount !== oldAmount) {
          await record_fund_entry({ fund_uuid: uuid, delta: d.amount - oldAmount, balance_after: d.amount, kind: 'manual', note: 'Sửa số còn lại', actor_id: me.uuid })
        }
        return old.photo_storage_key !== row.photo_storage_key ? old.photo_storage_key : ''
      })
      if (dropped) await delete_stored_file(dropped)
      return FundSerializer(await fund_row(uuid))
    })
  },
  async delete(request) {
    const me = await manager(request)
    await atomic(async () => {
      const old = await locked(request.params.uuid)
      await currentDb().query('UPDATE rewards_domain_fund SET deleted_at = $2, updated_at = $2, updated_by_id = $3 WHERE uuid = $1', [old.uuid, now(), me.uuid])
      await audit({ actor: request.user, action: 'rewards.fund.deleted', target: tagged(old), changes: { name: old.name, amount: old.amount } })
    })
    return noContent()
  },
})

/** GET rewards/funds/options/: people who can keep a fund and Teams it can be for. */
export const FundOptionsView = defineView({
  async get(request) {
    await manager(request)
    const db = currentDb()
    const people = (await db.query<Keeper>(`SELECT e.uuid, e.employee_code, e.display_name, t.name AS team_name FROM people_domain_employee e
      LEFT JOIN people_domain_team t ON t.uuid = e.team_id WHERE ${KEEPERS} ORDER BY e.display_name, e.employee_code`)).rows
    const teams = (await db.query<{ uuid: string; name: string }>('SELECT uuid, name FROM people_domain_team WHERE is_active ORDER BY name')).rows
    return { people, teams }
  },
})

export const FundPhotoView = defineView({
  async get(request) {
    await fund_viewer(request, request.params.uuid)
    const row = await fund_row(request.params.uuid)
    if (!row?.photo_storage_key) throw notFound()
    try { return await protected_file_response(row.photo_storage_key, 'quy', row.photo_content_type) }
    catch (e) { if (e instanceof FileNotFoundError) throw notFound(); throw e }
  },
})

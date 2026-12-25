// ADR-0169 (user 19/12/2026): "Quỹ" tab of Đổi thưởng. Seen by the HR, the accountants and the Leader of BackOffice, plus
// the CEO; a keeper sees the funds they keep. ADR-0202 (24/12/2026): only the holder of the "Sếp duyệt" position (director)
// changes funds, and the money left moves only through Chuyển, Điều chỉnh and the ledger (fund_ledger.ts).
// budget and max_spend only inform.
// ADR 20261225-quy-rieng-cho-yeu-cau: the same screens and rules serve two separate sets of funds, `rewards` (Đổi thưởng) and
// `requests` (Yêu cầu, under approvals/funds/). The address decides the scope; a fund of the other side is a 404.
import { randomUUID } from 'node:crypto'
import {
  type Ctx, type Errors, atomic, charField, currentDb, defineView, drfDateTime, intField, noContent, notFound, now,
  permissionDenied, respond, uuidField, validationError,
} from '@mrerp/core'
import { FileNotFoundError, type StoredFile, delete_stored_file, protected_file_response, save_upload } from '../config/file_storage.js'
import { get_actor_employee, not_admin_sql } from '../people_domain/access.js'
import { ACCOUNTANT, HR, is_backoffice, titles_of } from '../people_domain/job_titles.js'
import type { Employee } from '../people_domain/models.js'
import { audit } from '../people_domain/services.js'
import { require_capability } from '../people_domain/views.js'
import { VIEW_REWARDS } from './capabilities.js'
import { post_fund_entry } from './fund_ledger.js'
import { ensure_mapping } from './serializers.js'

/** Ready-made photos the screen ships in public/gifts/<id>.webp. */
const PHOTOS = new Set(['milk-tea', 'coffee', 'lunch', 'gift', 'travel', 'sport'])
const PHOTO_TYPES = new Set(['image/png', 'image/jpeg', 'image/webp'])
const EVIDENCE_TYPES = new Set([...PHOTO_TYPES, 'application/pdf'])
const FILE_MAX = 5 * 1024 * 1024
const NOTE_MAX = 300 // rewards_domain_fundentry.note
const AMOUNT_MAX = 999_999_999_999
const PERIODS = ['', 'month', 'quarter', 'once'], SOURCES = ['', 'company', 'staff', 'both'], STATUSES = ['active', 'paused', 'closed'], ROLES = ['', 'root', 'material', 'admin']
const UUID = /^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i

interface Fund {
  uuid: string; created_at: string; updated_at: string; name: string; amount: number; note: string
  photo: string; photo_storage_key: string; photo_content_type: string; updated_by_id: string | null
  keeper_id: string | null; budget: number; max_spend: number; period: string; source: string; status: string; team_ids: string[]; role: string; scope: FundScope
}
export type FundScope = 'rewards' | 'requests'
export const FUNDS_URL: Record<FundScope, string> = { rewards: '/api/v1/rewards/funds/', requests: '/api/v1/approvals/funds/' }
type Keeper = { uuid: string; employee_code: string; display_name: string; team_name: string | null }
type FundRow = Fund & { updated_by_name: string | null; keeper: Keeper | null; teams: { uuid: string; name: string }[] }

const LEADS_BACKOFFICE = `SELECT 1 FROM people_domain_teamleadership l JOIN people_domain_team t ON t.uuid = l.team_id
  WHERE l.leader_id = $1 AND upper(t.code) = 'BACKOFFICE' LIMIT 1`
const IS_DIRECTOR = `SELECT 1 FROM approval_domain_approvalposition WHERE employee_id = $1 AND position = 'director' LIMIT 1`

/** What the checks below read of a person, so the approvals module can ask with its own Employee type. */
type Viewer = Pick<Employee, 'uuid' | 'rank'> & Parameters<typeof titles_of>[0] & Parameters<typeof is_backoffice>[0]
const is_director = async (e: Pick<Employee, 'uuid'>) => (await currentDb().query(IS_DIRECTOR, [e.uuid])).rows.length > 0

/** Sees every fund. Changing one takes editor(). */
export async function can_manage_funds(e: Viewer): Promise<boolean> {
  if (e.rank === 'ceo') return true
  if (titles_of(e).some(title => title === HR || title === ACCOUNTANT) && await is_backoffice(e)) return true
  if ((await currentDb().query(LEADS_BACKOFFICE, [e.uuid])).rows.length > 0) return true
  return is_director(e)
}

export async function is_fund_keeper(e: Pick<Employee, 'uuid' | 'employment_status'>, scope: FundScope): Promise<boolean> {
  if (!['probation', 'official'].includes(e.employment_status)) return false
  return (await currentDb().query('SELECT 1 FROM rewards_domain_fund WHERE keeper_id = $1 AND scope = $2 AND deleted_at IS NULL LIMIT 1', [e.uuid, scope])).rows.length > 0
}

/** The signed-in person. The funds of Đổi thưởng are part of that module, so they need its capability; those of Yêu cầu do not. */
async function person_in(request: Ctx, scope: FundScope): Promise<Employee> {
  const e = await get_actor_employee(request.user)
  if (scope === 'rewards') await require_capability(request.user, VIEW_REWARDS)
  return e
}

export { manager as fund_manager }
async function manager(request: Ctx, scope: FundScope): Promise<Employee> {
  const e = await person_in(request, scope)
  if (!await can_manage_funds(e)) throw permissionDenied('Bạn không có quyền xem quỹ.')
  return e
}

async function editor(request: Ctx, scope: FundScope): Promise<Employee> {
  const e = await person_in(request, scope)
  if (!await is_director(e)) throw permissionDenied('Chỉ Sếp duyệt được thay đổi quỹ.')
  return e
}

/** Manager sees any fund; a keeper outside BackOffice sees only the funds they keep. */
export async function fund_viewer(request: Ctx, fundUuid: string, scope: FundScope): Promise<Employee> {
  const e = await person_in(request, scope), all = await can_manage_funds(e)
  if (!all && !await is_fund_keeper(e, scope)) throw permissionDenied('Bạn không có quyền xem quỹ.')
  const row = (await currentDb().query<{ keeper_id: string | null }>('SELECT keeper_id FROM rewards_domain_fund WHERE uuid = $1 AND scope = $2 AND deleted_at IS NULL', [fundUuid, scope])).rows[0]
  if (!row) throw notFound()
  if (!all && row.keeper_id !== e.uuid) throw permissionDenied('Bạn không có quyền xem quỹ này.')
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
const FundSerializer = (f: FundRow, can_edit: boolean) => ({
  uuid: f.uuid, name: f.name, amount: f.amount, note: f.note, photo: f.photo,
  photo_url: f.photo_storage_key ? `${FUNDS_URL[f.scope]}${f.uuid}/photo/?v=${encodeURIComponent(f.photo_storage_key.split('/').pop()!.split('.')[0])}` : null,
  updated_at: drfDateTime(f.updated_at), updated_by_name: f.updated_by_name ?? '',
  keeper: f.keeper, budget: f.budget, max_spend: f.max_spend, period: f.period, source: f.source, status: f.status, teams: f.teams,
  role: f.role, can_edit,
})
const fund_row = async (uuid: string) => (await currentDb().query<FundRow>(`${SELECT} AND f.uuid = $1`, [uuid])).rows[0]
const locked = async (uuid: string, scope: FundScope) => {
  const row = (await currentDb().query<Fund>('SELECT * FROM rewards_domain_fund WHERE uuid = $1 AND scope = $2 AND deleted_at IS NULL FOR UPDATE', [uuid, scope])).rows[0]
  if (!row) throw notFound()
  return row
}

type Details = Pick<Fund, 'keeper_id' | 'budget' | 'max_spend' | 'period' | 'source' | 'status' | 'team_ids' | 'role'>
const BLANK: Details = { keeper_id: null, budget: 0, max_spend: 0, period: '', source: '', status: 'active', team_ids: [], role: '' }

function uuid_list(raw: unknown): string[] | null {
  let list = raw
  if (typeof raw === 'string') { try { list = JSON.parse(raw) } catch { return null } }
  return Array.isArray(list) && list.length <= 200 && list.every(x => typeof x === 'string' && UUID.test(x)) ? [...new Set(list.map(x => x.toLowerCase()))] : null
}

/** The details sent, over those of `old`; a field left out keeps its value. A new fund needs a keeper. Only a fund of Yêu cầu has a role. */
async function DetailsInput(raw: unknown, scope: FundScope, old?: Details): Promise<Details> {
  const data = ensure_mapping(raw), errors: Errors = {}, base = old ?? BLANK, db = currentDb()
  const pick = (name: 'period' | 'source' | 'status' | 'role', allowed: string[]) => {
    if (!(name in data)) return base[name]
    if (!allowed.includes(data[name] as string)) errors[name] = ['Lựa chọn không hợp lệ.']
    return data[name] as string
  }
  const money = (name: 'budget' | 'max_spend') => name in data ? intField(data, name, errors, { min: 0, max: AMOUNT_MAX }) ?? 0 : base[name]
  const out: Details = { ...base, budget: money('budget'), max_spend: money('max_spend'), period: pick('period', PERIODS), source: pick('source', SOURCES), status: pick('status', STATUSES), role: pick('role', scope === 'requests' ? ROLES : ['']) }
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

/** `amount` is only read to refuse a change: see the callers. */
function FundInput(raw: unknown) {
  const data = ensure_mapping(raw), errors: Errors = {}
  const name = charField(data, 'name', errors, { maxLength: 120 })
  const amount = intField(data, 'amount', errors, { required: false })
  const note = charField(data, 'note', errors, { maxLength: 1000, allowBlank: true, required: false }) ?? ''
  const photo = charField(data, 'photo', errors, { maxLength: 32, allowBlank: true, required: false }) ?? ''
  if (photo && !PHOTOS.has(photo)) errors.photo = ['Ảnh có sẵn không hợp lệ.']
  if (Object.keys(errors).length) throw validationError(errors as Record<string, unknown>)
  return { name: name!, amount, note, photo, updated_at: data.updated_at as unknown }
}

/** Two funds never hold one role: the unique index decides, also when two people save at once. */
async function one_per_role<T>(work: () => Promise<T>): Promise<T> {
  try { return await atomic(work) }
  catch (e: any) {
    if (e?.code === '23505' && e.constraint === 'rewards_fund_one_per_role') throw validationError('Đã có quỹ giữ vai trò này.')
    throw e
  }
}

const PHOTO = { namespace: 'funds', types: PHOTO_TYPES, refusal: 'Chỉ nhận ảnh PNG, JPG hoặc WebP.' }
const EVIDENCE = { namespace: 'fund-evidence', types: EVIDENCE_TYPES, refusal: 'Chỉ nhận ảnh PNG, JPG, WebP hoặc PDF.' }

/** Runs `work` with the uploaded file stored; the new file is removed again when the request fails. */
async function with_file<T>(request: Ctx, o: typeof PHOTO, work: (file: StoredFile | null) => Promise<T>): Promise<T> {
  const upload = request.files.find(f => f.field === 'file')
  const file = upload ? await save_upload(upload, o.namespace, { max_file_size: FILE_MAX }) : null
  try {
    if (file && !o.types.has(file.content_type)) throw validationError({ file: o.refusal })
    return await work(file)
  } catch (e) {
    if (file) await delete_stored_file(file.storage_key)
    throw e
  }
}

export const FundsView = (scope: FundScope) => defineView({
  async get(request) {
    const e = await person_in(request, scope)
    const can_edit = await is_director(e)
    if (await can_manage_funds(e)) return (await currentDb().query<FundRow>(`${SELECT} AND f.scope = $1 ORDER BY f.created_at, f.uuid`, [scope])).rows.map(f => FundSerializer(f, can_edit))
    if (await is_fund_keeper(e, scope)) return (await currentDb().query<FundRow>(`${SELECT} AND f.scope = $1 AND f.keeper_id = $2 ORDER BY f.created_at, f.uuid`, [scope, e.uuid])).rows.map(f => FundSerializer(f, can_edit))
    throw permissionDenied('Bạn không có quyền xem quỹ.')
  },
  async post(request) {
    const me = await editor(request, scope), d = FundInput(request.data)
    if (d.amount) throw validationError('Quỹ mới bắt đầu bằng 0. Dùng Chuyển hoặc Điều chỉnh.')
    const x = await DetailsInput(request.data, scope)
    return with_file(request, PHOTO, async file => {
      if (scope === 'rewards' && !file && !d.photo) throw validationError({ photo: 'Hãy chọn ảnh.' })
      const uuid = randomUUID()
      await one_per_role(async () => {
        const row = (await currentDb().query<Fund>(
          `INSERT INTO rewards_domain_fund (uuid, created_at, updated_at, name, amount, note, photo, photo_storage_key, photo_content_type, updated_by_id,
             keeper_id, budget, max_spend, period, source, status, team_ids, role, scope)
           VALUES ($1, $2, $2, $3, 0, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13, $14, $15::uuid[], $16, $17) RETURNING *`,
          [uuid, now(), d.name, d.note, file ? '' : d.photo, file?.storage_key ?? '', file?.content_type ?? '', me.uuid,
            x.keeper_id, x.budget, x.max_spend, x.period, x.source, x.status, x.team_ids, x.role, scope])).rows[0]
        await audit({ actor: request.user, action: 'rewards.fund.created', target: tagged(row), changes: { name: d.name, role: x.role, scope } })
      })
      return respond(201, FundSerializer(await fund_row(uuid), true))
    })
  },
})

export const FundDetailView = (scope: FundScope) => defineView({
  async patch(request) {
    const me = await editor(request, scope), d = FundInput(request.data), uuid = request.params.uuid
    return with_file(request, PHOTO, async file => {
      const dropped = await one_per_role(async () => {
        const old = await locked(uuid, scope)
        if (d.updated_at !== drfDateTime(old.updated_at)) throw validationError('Quỹ vừa được người khác sửa. Tải lại trước khi sửa tiếp.')
        if (d.amount !== undefined && d.amount !== Number(old.amount)) throw validationError('Số dư chỉ đổi bằng Chuyển hoặc Điều chỉnh.')
        if (scope === 'rewards' && !file && !d.photo && !old.photo_storage_key) throw validationError({ photo: 'Hãy chọn ảnh.' })
        const x = await DetailsInput(request.data, scope, old)
        if (old.role === 'root' && x.role !== 'root' && Number(old.amount) < 0) throw validationError('Quỹ đang âm nên chưa bỏ được vai trò quỹ gốc.')
        // No new picture and no ready-made one picked: the uploaded picture stays.
        const keep = !file && !d.photo
        const key = keep ? old.photo_storage_key : file?.storage_key ?? '', type = keep ? old.photo_content_type : file?.content_type ?? ''
        // The form of Yêu cầu sends no photo: the one the fund had stays.
        const photo = file ? '' : d.photo || (scope === 'requests' ? old.photo : '')
        const row = (await currentDb().query<Fund>(
          `UPDATE rewards_domain_fund SET updated_at = $2, name = $3, note = $4, photo = $5, photo_storage_key = $6, photo_content_type = $7, updated_by_id = $8,
             keeper_id = $9, budget = $10, max_spend = $11, period = $12, source = $13, status = $14, team_ids = $15::uuid[], role = $16
           WHERE uuid = $1 RETURNING *`,
          [uuid, now(), d.name, d.note, photo, key, type, me.uuid,
            x.keeper_id, x.budget, x.max_spend, x.period, x.source, x.status, x.team_ids, x.role])).rows[0]
        const changes: Record<string, unknown> = {}
        for (const k of ['name', 'note', 'keeper_id', 'budget', 'max_spend', 'period', 'source', 'status', 'team_ids', 'role'] as const) if (String(old[k] ?? '') !== String(row[k] ?? '')) changes[k] = { from: old[k], to: row[k] }
        if (old.photo !== row.photo || old.photo_storage_key !== row.photo_storage_key) changes.photo = { changed: true }
        await audit({ actor: request.user, action: 'rewards.fund.updated', target: tagged(row), changes })
        return old.photo_storage_key !== row.photo_storage_key ? old.photo_storage_key : ''
      })
      if (dropped) await delete_stored_file(dropped)
      return FundSerializer(await fund_row(uuid), true)
    })
  },
  async delete(request) {
    const me = await editor(request, scope)
    await atomic(async () => {
      const old = await locked(request.params.uuid, scope)
      if (old.role) throw validationError('Quỹ đang giữ vai trò nên không xoá được. Bỏ vai trò của quỹ trước.')
      if (Number(old.amount) !== 0) throw validationError('Quỹ còn số dư khác 0 nên không xoá được. Chuyển hoặc điều chỉnh về 0 trước.')
      const waiting = await currentDb().query("SELECT 1 FROM approval_domain_officialrequest WHERE fund_id = $1 AND status IN ('in_review', 'rejected') LIMIT 1", [old.uuid])
      if (waiting.rows.length) throw validationError('Còn yêu cầu đang duyệt hoặc chờ trình lại dùng quỹ này nên không xoá được.')
      await currentDb().query('UPDATE rewards_domain_fund SET deleted_at = $2, updated_at = $2, updated_by_id = $3 WHERE uuid = $1', [old.uuid, now(), me.uuid])
      await audit({ actor: request.user, action: 'rewards.fund.deleted', target: tagged(old), changes: { name: old.name, amount: old.amount } })
    })
    return noContent()
  },
})

/** POST …/funds/transfer/ {from_uuid, to_uuid, amount, note}: moves money between two funds of one side; also how the root fund allots. */
export const FundTransferView = (scope: FundScope) => defineView({
  async post(request) {
    const me = await editor(request, scope), data = ensure_mapping(request.data), errors: Errors = {}
    const from = uuidField(data, 'from_uuid', errors)!, to = uuidField(data, 'to_uuid', errors)!
    const amount = intField(data, 'amount', errors, { min: 1, max: AMOUNT_MAX })!
    const note = charField(data, 'note', errors, { maxLength: NOTE_MAX })!
    if (from && from === to) errors.to_uuid = ['Hãy chọn hai quỹ khác nhau.']
    if (Object.keys(errors).length) throw validationError(errors as Record<string, unknown>)
    await atomic(async () => {
      const rows: Record<string, Fund> = {}
      for (const uuid of [from, to].sort()) rows[uuid] = await locked(uuid, scope) // one order for everybody: no deadlock
      if (rows[from].status !== 'active' || rows[to].status !== 'active') throw validationError('Chỉ chuyển giữa hai quỹ đang dùng.')
      await post_fund_entry({ fund_uuid: from, delta: -amount, kind: 'transfer_out', note, actor_id: me.uuid })
      await post_fund_entry({ fund_uuid: to, delta: amount, kind: 'transfer_in', note, actor_id: me.uuid })
      await audit({ actor: request.user, action: 'rewards.fund.transferred', target: tagged(rows[from]), changes: { to_uuid: to, from: rows[from].name, to: rows[to].name, amount, note } })
    })
    return { from: FundSerializer(await fund_row(from), true), to: FundSerializer(await fund_row(to), true) }
  },
})

/** POST …/funds/<uuid>/adjust/ (multipart: delta, note, file): the only way to correct the money left by hand. */
export const FundAdjustView = (scope: FundScope) => defineView({
  async post(request) {
    const me = await editor(request, scope), data = ensure_mapping(request.data), errors: Errors = {}, uuid = request.params.uuid
    const delta = intField(data, 'delta', errors, { min: -AMOUNT_MAX, max: AMOUNT_MAX })!
    const note = charField(data, 'note', errors, { maxLength: NOTE_MAX })!
    if (delta === 0) errors.delta = ['Số điều chỉnh phải khác 0.']
    if (Object.keys(errors).length) throw validationError(errors as Record<string, unknown>)
    return with_file(request, EVIDENCE, async file => {
      if (!file) throw validationError({ file: 'Hãy đính kèm chứng từ.' })
      await atomic(async () => {
        const fund = await locked(uuid, scope)
        const { balance_after } = (await post_fund_entry({ fund_uuid: uuid, delta, kind: 'adjust', note, actor_id: me.uuid, evidence: file }))!
        await audit({ actor: request.user, action: 'rewards.fund.adjusted', target: tagged(fund), changes: { delta, note, amount: { from: Number(fund.amount), to: balance_after } } })
      })
      return FundSerializer(await fund_row(uuid), true)
    })
  },
})

/** GET …/funds/options/: people who can keep a fund, Teams it can be for, and whether this person changes funds. */
export const FundOptionsView = (scope: FundScope) => defineView({
  async get(request) {
    const e = await manager(request, scope)
    const db = currentDb()
    const people = (await db.query<Keeper>(`SELECT e.uuid, e.employee_code, e.display_name, t.name AS team_name FROM people_domain_employee e
      LEFT JOIN people_domain_team t ON t.uuid = e.team_id WHERE ${KEEPERS} ORDER BY e.display_name, e.employee_code`)).rows
    const teams = (await db.query<{ uuid: string; name: string }>('SELECT uuid, name FROM people_domain_team WHERE is_active ORDER BY name')).rows
    return { people, teams, can_edit: await is_director(e) }
  },
})

export const FundPhotoView = (scope: FundScope) => defineView({
  async get(request) {
    await fund_viewer(request, request.params.uuid, scope)
    const row = await fund_row(request.params.uuid)
    if (!row?.photo_storage_key) throw notFound()
    try { return await protected_file_response(row.photo_storage_key, 'quy', row.photo_content_type) }
    catch (e) { if (e instanceof FileNotFoundError) throw notFound(); throw e }
  },
})

// Port of approval_domain/services.py: state changes for official requests (ADR-0093). Every change: row lock,
// re-check, audit, notify.
//
// Notes on the port:
// - transaction.on_commit(fn) -> the callbacks are collected while the service's atomic() block runs and are
//   awaited after it commits (the services are always called outside any other transaction).
// - An OfficialRequest built in memory (R(...)) carries `_adding: true` until it is inserted, like _state.adding.
// - Timestamps written here are ISO strings of now() (millisecond precision; Python keeps microseconds).
import { createHash, randomUUID } from 'node:crypto'
import { realpathSync, statSync } from 'node:fs'
import { readFile } from 'node:fs/promises'
import { join, resolve, sep } from 'node:path'
import JSZip from 'jszip'
import {
  type AuthUser, type UploadedFile, ApiError, atomic, currentDb, localDate, notFound, now, permissionDenied, validationError,
} from '@mrerp/core'
import { delete_stored_file, save_upload } from '../config/file_storage.js'
import { settings } from '../config/settings.js'
import { get_actor_employee } from '../people_domain/access.js'
import { ACCOUNTANT, is_backoffice, titles_of } from '../people_domain/job_titles.js'
import { audit } from '../people_domain/services.js'
import type { Employee } from '../platform/identity.js'
import { post_fund_entry } from '../rewards_domain/fund_ledger.js'
import { can_manage_funds } from '../rewards_domain/funds.js'
import * as access from './access.js'
import { send_whatsapp } from './channels.js'
import {
  ApprovalPosition, BUY_KINDS, FLOWS, type CeoDelegation, MAX_QUOTES, OfficialRequest, OfficialRequest_code, OfficialRequest_current_key, OfficialRequest_current_label,
  OfficialRequest_flow, OfficialRequest_key_at, OfficialRequest_last_step, OfficialRequest_refusable_at, OfficialRequest_requester,
  OfficialRequest_returnable_at, OfficialRequest_status_text, OfficialRequest_step_keys, OfficialRequest_step_label_at,
  OfficialRequest_title, SIGNER_STEPS, type Signer, type BuyKind, is_buy_kind, is_money_kind, is_new_flow, type PurchaseCategory, type Recurring, REPEATABLE_KINDS, type RepeatPeriod, RequestDecision, type RequestFile, type RequestQuote,
  type ResourceType, next_period, py_slice, py_strip,
} from './models.js'
import { working_minutes } from './worktime.js'

type User = AuthUser
type Req = OfficialRequest
const R = OfficialRequest

export let MAX_FILE_SIZE = 20 * 1024 * 1024
export const MAX_FILES_PER_ROUND = 5
export const ZIP_MAX_FILES = 300

/** mock.patch.object(services, "MAX_FILE_SIZE", n) */
export function _set_max_file_size(n: number | null): void { MAX_FILE_SIZE = n ?? 20 * 1024 * 1024 }

/** class Conflict(APIException): 409 "conflict". */
export const Conflict = (detail = 'Yêu cầu đã thay đổi. Tải lại rồi thử lại.') => new ApiError(409, detail, 'conflict')

type NotifyFn = (o: {
  recipient: Employee; kind: string; title: string; body: string; target_type: string; target_uuid?: string | null; deduplication_key?: string | null
}) => Promise<unknown>

/** Test seam: dashboard_domain.services.notify and allow_retired for legacy tests. */
export const _deps: { notify: NotifyFn | null; allow_retired: boolean } = { notify: null, allow_retired: false }

async function notify_fn(): Promise<NotifyFn> {
  if (_deps.notify) return _deps.notify
  const mod: any = await import('../dashboard_domain/services.js')
  return mod.notify as NotifyFn
}

// ---------------------------------------------------------------- small Python helpers
const nowIso = () => now().toISOString()

/** uuid.UUID(str(value)) -> canonical text, or null when Python raises ValueError. */
export function py_uuid(value: unknown): string | null {
  if (typeof value !== 'string') return null
  let hex = value.replace(/urn:/g, '').replace(/uuid:/g, '')
  hex = hex.replace(/^[{}]+|[{}]+$/g, '').replace(/-/g, '')
  if (!/^[0-9a-fA-F]{32}$/.test(hex)) return null
  hex = hex.toLowerCase()
  return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-${hex.slice(12, 16)}-${hex.slice(16, 20)}-${hex.slice(20)}`
}

/** Python truthiness of a JSON value (bool(x)). */
const py_bool = (v: unknown) => !(v === null || v === undefined || v === false || v === 0 || v === '' || (Array.isArray(v) && !v.length)
  || (typeof v === 'object' && !Array.isArray(v) && v !== null && !Object.keys(v as object).length))

/** f"{n:,}" */
const thousands = (n: number) => String(n).replace(/\B(?=(\d{3})+(?!\d))/g, ',')

/** 1.234.567 ₫ */
const vnd = (n: number) => `${thousands(n).replace(/,/g, '.')} ₫`

/** Postgres IntegrityError (class 23). */
const isIntegrityError = (e: unknown): boolean => typeof (e as any)?.code === 'string' && (e as any).code.startsWith('23')

/** django.utils.text.slugify */
export function slugify(value: unknown): string {
  let s = String(value).normalize('NFKD').replace(/[^\x00-\x7f]/g, '')
  s = s.toLowerCase().replace(/[^\w\s-]/g, '')
  return s.replace(/[-\s]+/g, '-').replace(/^[-_]+|[-_]+$/g, '')
}

/** "%d/%m/%Y" of an ISO date. */
const dmy = (d: string) => `${d.slice(8, 10)}/${d.slice(5, 7)}/${d.slice(0, 4)}`

async function employees_in(ids: string[]): Promise<Employee[]> {
  if (!ids.length) return []
  return (await currentDb().query<Employee>('SELECT * FROM people_domain_employee WHERE uuid = ANY($1::uuid[])', [[...new Set(ids)]])).rows
}

/** run fn inside atomic(); the on_commit callbacks it registers run after the commit. */
async function with_on_commit<T>(fn: (on_commit: (cb: () => unknown) => void) => Promise<T>): Promise<T> {
  const callbacks: (() => unknown)[] = []
  const out = await atomic(() => fn(cb => { callbacks.push(cb) }))
  for (const cb of callbacks) await cb()
  return out
}

// ---------------------------------------------------------------- row writes
const REQUEST_COLUMNS = [
  'uuid', 'number', 'kind', 'group', 'quantity', 'amount', 'due_date', 'level', 'content', 'status', 'current_step', 'furthest_step',
  'round', 'rejected_step', 'sent_at', 'step_started_at', 'rejected_at', 'paused_minutes', 'closed_at', 'version', 'requester_id',
  'requester_team_id', 'resource_type_id', 'parent_id', 'voucher_no', 'category_id', 'chosen_quote_id', 'paid_amount', 'fund_id',
  'already_paid', 'signer', 'advance_for_id', 'recipient_id', 'beneficiary_team_id', 'beneficiary_company', 'has_vat',
  'mismatch_pending', 'mismatch_reason', 'mismatch_by_id', 'mismatch_return_note', 'recurring_id',
] as const

async function insert_request(r: Req): Promise<void> {
  const stamp = nowIso()
  r.created_at = stamp
  r.updated_at = stamp
  const cols = ['created_at', 'updated_at', ...REQUEST_COLUMNS]
  await currentDb().query(
    `INSERT INTO approval_domain_officialrequest (${cols.map(c => `"${c}"`).join(', ')}) VALUES (${cols.map((_, i) => `$${i + 1}`).join(', ')})`,
    cols.map(c => (r as any)[c]))
  r._adding = false
}

/** request.save() (all fields) or save(update_fields=[...]); updated_at is auto_now. */
async function save_request(r: Req, update_fields?: string[]): Promise<void> {
  const fields = update_fields ?? [...REQUEST_COLUMNS.filter(c => c !== 'uuid'), 'updated_at']
  if (fields.includes('updated_at')) r.updated_at = nowIso()
  await currentDb().query(
    `UPDATE approval_domain_officialrequest SET ${fields.map((c, i) => `"${c}" = $${i + 2}`).join(', ')} WHERE uuid = $1`,
    [r.uuid, ...fields.map(c => (r as any)[c])])
}

async function get_request(pk: string, for_update = false): Promise<Req | null> {
  return (await currentDb().query<Req>(
    `SELECT * FROM approval_domain_officialrequest WHERE uuid = $1${for_update ? ' FOR UPDATE' : ''}`, [pk])).rows[0] ?? null
}

/** OfficialRequest(...) built in memory (unsaved). */
export function new_request(fields: Partial<Req> & Pick<Req, 'kind' | 'requester_id'>): Req {
  return {
    created_at: '', updated_at: '', uuid: randomUUID(), number: 0, group: null, quantity: null, amount: null, due_date: null, level: null,
    content: '', status: 'in_review', current_step: 0, furthest_step: 0, round: 1, rejected_step: null, sent_at: '', step_started_at: '',
    rejected_at: null, paused_minutes: 0, closed_at: null, version: 1, requester_team_id: null, resource_type_id: null, parent_id: null,
    voucher_no: '', category_id: null, chosen_quote_id: null, paid_amount: null, fund_id: null,
    already_paid: false, signer: null, advance_for_id: null, recipient_id: null, beneficiary_team_id: null, beneficiary_company: false, has_vat: null,
    mismatch_pending: false, mismatch_reason: null, mismatch_by_id: null, mismatch_return_note: null, recurring_id: null,
    _adding: true, ...fields,
  } as Req
}

// ---------------------------------------------------------------- notifications
export async function _employees(ids: string[]): Promise<Employee[]> {
  return employees_in(ids)
}

export async function _notify(ids: string[], o: { title: string; body: string; request: Pick<Req, 'uuid'>; key: string }): Promise<void> {
  const notify = await notify_fn()
  for (const person of await _employees(ids)) {
    // A savepoint per notice: a duplicate key (already reminded) must not poison an outer transaction.
    const created = await atomic(() => notify({
      recipient: person, kind: 'approval', title: o.title, body: o.body, target_type: 'approval',
      target_uuid: o.request.uuid, deduplication_key: py_slice(`${o.key}:${person.uuid}`, 160),
    }))
    if (created !== null && created !== undefined) await send_whatsapp(person, `${o.title}\n${o.body}`)
  }
}

/** Tells the holders of the current step, and those who may already decide in their place (ADR-0209). */
async function _notify_step(request: Req, o: { title: string; body: string; key: string }): Promise<void> {
  await _notify(await access.step_holder_ids(request), { ...o, request })
  await notify_substitutes(request)
}

/** ADR-0209: told once when they may decide. A differing amount sent again is a new wait at the same step, so its key has the version. */
export async function notify_substitutes(request: Req, at: Date = now()): Promise<void> {
  const ids = await access.substitute_ids(request, at)
  if (!ids.length) return
  await _notify(ids, {
    title: `${OfficialRequest_code(request)} cần bạn duyệt thay`, body: `${await OfficialRequest_title(request)} · ${OfficialRequest_current_label(request)}`, request,
    key: `approval-standin:${request.uuid}:${request.round}:${request.current_step}${request.mismatch_pending ? `:v${request.version}` : ''}`,
  })
}

export function _due_text(request: Pick<Req, 'kind' | 'due_date'> & Partial<Pick<Req, 'already_paid'>>): string {
  if (request.already_paid) return `đã chi ${dmy(String(request.due_date))}`
  if (request.kind === 'payment_approval') return 'đã chi trước'
  return request.due_date ? `cần xử lý ${dmy(String(request.due_date))}` : ''
}

/** Who hears of a new request before it reaches them. Not the payer of a purchase: they cannot open it until hr_pay, and are told then. */
export async function chain_ids(request: Req): Promise<string[]> {
  let ids: string[] = []
  const newFlow = is_new_flow(request)
  for (let step = 0; step <= OfficialRequest_last_step(request); step++) {
    if (OfficialRequest_key_at(request, step) === 'hr_pay') continue
    if (newFlow && (await _skip_reason(request, step)) !== null) continue
    ids = ids.concat(await access.role_holders(request, step))
  }
  return ids.filter(pk => pk !== request.requester_id)
}

// ---------------------------------------------------------------- routing
export async function _log(request: Req, o: { step: number; action: string; actor?: Employee | null; user?: User | null; note?: string; via?: string; day?: string | null }) {
  const row = {
    uuid: randomUUID(), round: request.round, step: o.step, action: o.action, via: o.via ?? 'direct', delegation_day: o.day ?? null,
    note: o.note ?? '', created_at: nowIso(), actor_id: o.actor ? o.actor.uuid : null, actor_user_id: o.user ? o.user.id : null,
    request_id: request.uuid,
  }
  const cols = Object.keys(row)
  await currentDb().query(
    `INSERT INTO approval_domain_requestdecision (${cols.join(', ')}) VALUES (${cols.map((_, i) => `$${i + 1}`).join(', ')})`,
    cols.map(c => (row as any)[c]))
  return row as RequestDecision
}

// Steps that are never skipped: money cannot leave or be locked, nor a quote be made, by "nobody".
export const NEVER_SKIPPED = new Set(['leader_quote', 'buyer', 'cashier', 'lock', 'hr_pay'])
export const LIMIT_STAFF = 500_000
export const LIMIT_LEADER = 1_000_000

/** ADR-0205: up to this amount the boss step is skipped. */
export async function limit_for(kind: string, requester: Employee): Promise<number> {
  if (!is_buy_kind(kind)) return 0
  const role = await access.creator_role(requester)
  if (role === 'director') return 0 // not used: their own request never has a boss step
  if (role === 'hr') return kind === 'buy_admin' ? LIMIT_STAFF : 0
  if (role === 'lead') return LIMIT_LEADER
  // Nobody checked it before the boss step: a Team with no Leader has no limit of its own.
  if ((kind === 'buy_material' || kind === 'buy_other') && !(await access.leader_ids(requester.team_id)).length) return 0
  return LIMIT_STAFF
}

export async function usable_funds_for(employee_uuid: string): Promise<{ uuid: string; name: string; amount: number }[]> {
  const rows = (await currentDb().query<{ uuid: string; name: string; amount: string | number }>(
    `SELECT uuid, name, amount FROM rewards_domain_fund
      WHERE scope = 'requests' AND keeper_id = $1 AND status = 'active' AND deleted_at IS NULL
      ORDER BY created_at, uuid`,
    [employee_uuid],
  )).rows
  return rows.map(r => ({ uuid: r.uuid, name: r.name, amount: Number(r.amount) }))
}

/** ADR-0203: where the fund of a purchase comes from: the fund of a role, or a choice at creation or at hr_check. */
export type FundRule = { from: 'role'; role: 'material' | 'admin' | 'root' } | { from: 'creator' | 'hr_check'; root: boolean }
const ROLE_OF_KIND = { buy_material: 'material', buy_admin: 'admin', buy_device: 'root' } as const
export async function fund_rule(kind: BuyKind, requester: Employee): Promise<FundRule> {
  const role = await access.creator_role(requester)
  if (role === 'director') return { from: 'creator', root: true }
  if (kind === 'buy_other') return { from: role === 'hr' ? 'creator' : 'hr_check', root: false }
  return { from: 'role', role: ROLE_OF_KIND[kind] }
}

/** The fund a new purchase takes by its role, or null: no such fund ready, or somebody chooses it. */
export async function role_fund_id(kind: string, requester: Employee): Promise<string | null> {
  if (!is_buy_kind(kind)) return null
  const rule = await fund_rule(kind, requester)
  if (rule.from !== 'role') return null
  // The root fund pays Thiết bị, which HCNS buys: it needs no keeper.
  return (await fund_rows({ role: rule.role, keeper: rule.role !== 'root' }))[0]?.uuid ?? null
}

interface FundRow { uuid: string; name: string; amount: string | number; keeper_id: string | null }
/** Funds of Yêu cầu in use. `keeper`: only those whose keeper can sign in, so somebody can pay. `root: false`: without the root fund. */
async function fund_rows(o: { role?: string; keeper?: boolean; root?: boolean; except?: string | null }): Promise<FundRow[]> {
  return (await currentDb().query<FundRow>(
    `SELECT f.uuid, f.name, f.amount, f.keeper_id FROM rewards_domain_fund f
      WHERE f.scope = 'requests' AND f.status = 'active' AND f.deleted_at IS NULL AND ($1::text IS NULL OR f.role = $1) AND ($2::uuid IS NULL OR f.uuid <> $2)
        ${o.root === false ? "AND f.role <> 'root'" : ''}
        ${o.keeper ? `AND EXISTS (SELECT 1 FROM people_domain_employee e WHERE e.uuid = f.keeper_id AND ${access.usable_sql('e')})` : ''}
      ORDER BY f.created_at, f.uuid`, [o.role ?? null, o.except ?? null])).rows
}

export interface FundChoice { uuid: string; name: string; amount: number | null }
/** The funds a purchase may be paid from (`root`), or a tạm ứng taken from (`except`: the receiving fund).
 * The money left is told only to those who see the fund in the Quỹ tab. */
export async function fund_choices(viewer: Employee, o: { root: boolean } | { except: string | null }): Promise<FundChoice[]> {
  const all = await can_manage_funds(viewer)
  return (await fund_rows('root' in o ? { root: o.root, keeper: true } : o))
    .map(f => ({ uuid: f.uuid, name: f.name, amount: all || f.keeper_id === viewer.uuid ? Number(f.amount) : null }))
}

const FUND_UNUSABLE = { fund_uuid: 'Quỹ không dùng được. Chọn quỹ khác.' }
type LockedFund = { uuid: string; keeper_id: string | null; amount: string | number; role: string; scope: string }
/** Not only a fund of Yêu cầu: a request made before the two sides were apart is still paid from the fund it has. */
async function lock_fund(fund_uuid: string): Promise<LockedFund | null> {
  const row = (await currentDb().query<LockedFund & { status: string; deleted_at: string | null }>(
    'SELECT uuid, keeper_id, amount, role, scope, status, deleted_at FROM rewards_domain_fund WHERE uuid = $1 FOR UPDATE', [fund_uuid])).rows[0]
  return row && row.deleted_at === null && row.status === 'active' ? row : null
}

/** The chosen fund, locked and checked again against what the chooser may pick. */
async function pick_fund(fund_uuid: string | null | undefined, root: boolean): Promise<string> {
  if (!fund_uuid) throw validationError({ fund_uuid: 'Chọn quỹ.' })
  if (!await lock_fund(fund_uuid) || !(await fund_rows({ root, keeper: true })).some(f => f.uuid === fund_uuid)) throw validationError(FUND_UNUSABLE)
  return fund_uuid
}

async function _record_fund_impact(request: Req, actorId: string, sourceFundUuid: string | null): Promise<void> {
  const note = `${OfficialRequest_code(request)} · ${await OfficialRequest_title(request)}`
  if (is_buy_kind(request.kind)) {
    await post_fund_entry({ fund_uuid: request.fund_id!, delta: -Number(request.paid_amount!), kind: 'request_out', note, actor_id: actorId, request_id: request.uuid })
  } else if (request.kind === 'advance') {
    await post_fund_entry({ fund_uuid: sourceFundUuid!, delta: -Number(request.amount!), kind: 'advance_out', note, actor_id: actorId, request_id: request.uuid })
    await post_fund_entry({ fund_uuid: request.fund_id!, delta: Number(request.amount!), kind: 'advance_in', note, actor_id: actorId, request_id: request.uuid })
  }
}

// ---------------------------------------------------------------- tạm ứng made by the app (ADR-0204)
/** Purchases waiting at hr_pay, whose step number differs by kind. */
const WAITING_TO_PAY = `r.status = 'in_review' AND (${BUY_KINDS.map(kind =>
  `(r.kind = '${kind}' AND r.current_step = ${FLOWS[kind].findIndex(([key]) => key === 'hr_pay')})`).join(' OR ')})`
const is_waiting_to_pay = (r: Req) => is_buy_kind(r.kind) && r.status === 'in_review' && OfficialRequest_current_key(r) === 'hr_pay'
const OPEN_ADVANCE = "r.kind = 'advance' AND r.status IN ('in_review', 'rejected')"

/** What this purchase takes from its fund: the approved amount, or the paid one that waits for Sếp duyệt (ADR-0208). */
const to_pay = (r: Req) => Number(r.mismatch_pending ? r.paid_amount : r.amount)
const TO_PAY = 'CASE WHEN r.mismatch_pending THEN r.paid_amount ELSE r.amount END'

interface ShortFund { uuid: string; name: string; keeper_id: string; missing: number }
/**
 * What the fund of this purchase lacks, at most the amount of the purchase, or null. Everything waiting to be paid from the
 * fund counts, and every tạm ứng still open for it. The root fund may go below 0, and a fund not in use receives nothing.
 * `lock` takes the fund row first, so two purchases reaching hr_pay together do not count the same money twice.
 */
export async function short_fund(request: Req, lock = true): Promise<ShortFund | null> {
  if (!is_waiting_to_pay(request) || !request.fund_id) return null
  const db = currentDb()
  const fund = (await db.query<{ uuid: string; name: string; amount: string | number; keeper_id: string | null; role: string; status: string; deleted_at: string | null }>(
    `SELECT uuid, name, amount, keeper_id, role, status, deleted_at FROM rewards_domain_fund WHERE uuid = $1${lock ? ' FOR UPDATE' : ''}`, [request.fund_id])).rows[0]
  if (!fund?.keeper_id || fund.role === 'root' || fund.status !== 'active' || fund.deleted_at !== null) return null
  const sum = (await db.query<{ waiting: string | number; coming: string | number }>(
    `SELECT coalesce(sum(${TO_PAY}) FILTER (WHERE ${WAITING_TO_PAY}), 0) AS waiting, coalesce(sum(r.amount) FILTER (WHERE ${OPEN_ADVANCE}), 0) AS coming
       FROM approval_domain_officialrequest r WHERE r.fund_id = $1`, [fund.uuid])).rows[0]
  const missing = Math.min(to_pay(request), Number(sum.waiting) - Number(fund.amount) - Number(sum.coming))
  return missing > 0 ? { uuid: fund.uuid, name: fund.name, keeper_id: fund.keeper_id, missing } : null
}

export async function has_open_advance(request: Pick<Req, 'uuid'>): Promise<boolean> {
  return (await currentDb().query(`SELECT 1 FROM approval_domain_officialrequest r WHERE r.advance_for_id = $1 AND ${OPEN_ADVANCE} LIMIT 1`, [request.uuid])).rows.length > 0
}

/**
 * The purchase reached hr_pay (saved, its row locked): when its fund is short, a tạm ứng in the keeper's name goes straight to
 * Sếp duyệt. Never through _enter: a Sếp duyệt who keeps the fund would skip their own step and approve it unseen.
 */
export async function auto_advance(waiting: Req, user: User | null, on_commit: (cb: () => unknown) => void): Promise<Req | null> {
  if (!is_waiting_to_pay(waiting) || await has_open_advance(waiting)) return null
  const fund = await short_fund(waiting)
  if (!fund) return null
  const keeper = (await employees_in([fund.keeper_id]))[0]
  const db = currentDb()
  for (let attempt = 0; attempt < 3; attempt++) {
    try {
      const stamp = nowIso()
      const item = await atomic(async () => {
        const top = (await db.query<{ top: number | null }>('SELECT MAX(number) AS top FROM approval_domain_officialrequest')).rows[0].top
        const item = new_request({
          number: (top || 0) + 1, kind: 'advance', requester_id: keeper.uuid, requester: keeper, requester_team_id: keeper.team_id, fund_id: fund.uuid,
          amount: fund.missing, due_date: localDate(now()), advance_for_id: waiting.uuid, sent_at: stamp, step_started_at: stamp,
          content: `Tự tạo: ${fund.name} thiếu tiền cho ${OfficialRequest_code(waiting)}`,
        })
        await insert_request(item)
        return item
      })
      await audit({
        actor: user, action: 'approval.request.created', target: item, target_type: 'OfficialRequest',
        changes: { code: OfficialRequest_code(item), kind: item.kind, amount: item.amount, fund_uuid: fund.uuid, advance_for: OfficialRequest_code(waiting) },
      })
      on_commit(() => _after_create(item, false))
      return item
    } catch (e) {
      if (!isIntegrityError(e)) throw e
    }
  }
  throw Conflict('Không cấp được mã cho đề nghị tạm ứng. Thử lại.')
}

/** The purchase stops waiting without being paid: its open tạm ứng is no longer needed. The purchase row is locked first, then the tạm ứng. */
async function close_advance(waiting: Req, user: User, actor: Employee): Promise<void> {
  const items = (await currentDb().query<Req>(
    `SELECT r.* FROM approval_domain_officialrequest r WHERE r.advance_for_id = $1 AND ${OPEN_ADVANCE} FOR UPDATE`, [waiting.uuid])).rows
  for (const item of items) await _cancel(item, user, actor, { advance_for: OfficialRequest_code(waiting) })
}

/** The payer asks again after Sếp duyệt refused, or when money left the fund meanwhile. */
export async function request_advance(o: { user: User; request: Pick<Req, 'uuid'>; expected_version?: number | null }): Promise<void> {
  const actor = await get_actor_employee(o.user) as Employee
  await with_on_commit(async on_commit => {
    const locked = await _locked(o.request, o.expected_version)
    if (!is_waiting_to_pay(locked)) throw Conflict('Yêu cầu không ở bước chi.')
    if (locked.mismatch_pending) throw Conflict(MISMATCH_PENDING)
    if (!(await access.step_actor_ids(locked)).includes(actor.uuid)) throw permissionDenied('Chỉ người chi của đơn này được xin tạm ứng.')
    if (await has_open_advance(locked)) throw Conflict('Đơn này đã có đề nghị tạm ứng đang chờ duyệt.')
    if (!await auto_advance(locked, o.user, on_commit)) throw validationError('Quỹ không còn thiếu.')
  })
}

const WITHIN_LIMIT = 'Trong hạn mức.'
const DIRECTOR_CREATED = 'Sếp duyệt tự tạo.'
const CEO_CREATED = 'CEO tự tạo.'

export async function _skip_reason(request: Req, step: number): Promise<string | null> {
  const key = OfficialRequest_key_at(request, step)
  const holders = await access.role_holders(request, step)
  const newFlow = is_new_flow(request)
  if (is_buy_kind(request.kind) && key !== 'hr_pay') {
    const role = await access.creator_role(await OfficialRequest_requester(request))
    if (role === 'director') return (await access.position_holders('director')).includes(request.requester_id) ? DIRECTOR_CREATED : CEO_CREATED
    if (role === 'hr' && (key === 'leader' || key === 'hr_check')) return 'HCNS tạo, không qua bước này.'
  }
  if (OfficialRequest_flow(request) === 'internal') {
    // ADR-0205: exactly the chosen step, never skipped, so nobody's own request approves itself.
    if (request.signer) return SIGNER_STEPS[request.signer] === key ? null : 'Người tạo chọn người duyệt khác.'
    return holders.includes(request.requester_id) ? 'Người tạo giữ vị trí của bước này.' : null // the form, before choosing
  }
  // User-confirmed 19/11/2026: anyone may create; a CEO's or Admin's own request skips the Leader and CEO steps.
  if ((key === 'leader' || key === 'ceo') && await access.is_ceo_or_admin(await OfficialRequest_requester(request))) return 'Yêu cầu của CEO hoặc Admin.'
  if (key === 'leader') {
    if (holders.includes(request.requester_id)) return 'Người tạo là Leader của Team.'
    if (!request.requester_team_id) return newFlow ? 'Team chưa có Leader.' : 'Người tạo không thuộc Team nào.'
    if (newFlow && !holders.length) return 'Team chưa có Leader.'
    return null
  }
  if (key === 'boss' && is_buy_kind(request.kind) && request.amount !== null && request.amount !== undefined) {
    if (request.amount <= await limit_for(request.kind, await OfficialRequest_requester(request))) return WITHIN_LIMIT
  }
  if (NEVER_SKIPPED.has(key)) return null
  if (!(await access.step_holder_ids(request, step)).length && holders.includes(request.requester_id)) return 'Người tạo giữ vị trí của bước này.'
  return null
}

/** Move to the first step that someone (other than the creator) can decide; skip steps the creator holds. */
export async function _enter(request: Req, user: User): Promise<boolean> {
  const last = OfficialRequest_last_step(request)
  while (request.current_step <= last) {
    const reason = await _skip_reason(request, request.current_step)
    if (reason) {
      await _log(request, { step: request.current_step, action: 'skip', actor: await OfficialRequest_requester(request), user, note: reason })
      if (request.current_step === last) break
      request.current_step += 1
      continue
    }
    request.furthest_step = Math.max(request.furthest_step, request.current_step)
    request.step_started_at = nowIso()
    return false
  }
  request.status = 'approved'
  request.closed_at = nowIso()
  request.furthest_step = last
  return true
}

export const MISSING: Record<string, string> = {
  leader: 'Team của bạn chưa có Leader.',
  treasurer: 'Chưa có Thủ quỹ hoặc Kế toán thanh toán.',
  ceo: 'Chưa có CEO hoặc Trợ lý.',
  assistant: 'Chưa có Trợ lý.',
  chief: 'Chưa có Kế toán trưởng.',
  lock: 'Chưa có Kế toán trưởng.',
  buyer: 'Nhóm hàng này chưa có người phụ trách mua.',
  purchase_head: 'Chưa có Trưởng bộ phận mua.',
  receive: 'Chưa có Kế toán thanh toán.',
  payment_acc: 'Chưa có Kế toán thanh toán.',
  general_acc: 'Chưa có Kế toán tổng hợp.',
  cashier: 'Chưa có Thủ quỹ chi tiền (khác người tạo).',
  boss: 'Chưa chọn Sếp duyệt trong Cài đặt.',
  hr_check: 'Chưa chọn HCNS mua hàng trong Cài đặt.',
  hr_pay: 'Chưa chọn HCNS mua hàng trong Cài đặt.', // Thiết bị only; the other kinds: missing_payer
}
const MISSING_FUND = {
  material: 'Chưa có quỹ nguyên liệu dùng được. Báo Sếp duyệt.',
  admin: 'Chưa có quỹ hành chính dùng được. Báo Sếp duyệt.',
  root: 'Chưa có quỹ gốc dùng được. Báo Sếp duyệt.',
}

/** A text that says to tell Sếp duyệt, or that nobody is Sếp duyệt yet. */
const tell_boss = async (text: string) => ((await access.position_holders('director')).length ? text : MISSING.boss)

/** ADR-0203: why nobody could pay this purchase, or null. A fund somebody still has to choose is not missing. */
async function missing_payer(request: Req): Promise<string | null> {
  if (!request.fund_id) {
    const rule = await fund_rule(request.kind as BuyKind, await OfficialRequest_requester(request))
    return rule.from === 'role' ? tell_boss(MISSING_FUND[rule.role]) : null
  }
  return (await access.payer_ids(request)).length ? null : MISSING.hr_pay
}

export interface MissingStep { key: string; label: string; text: string }

/** Steps nobody could decide for this creator. User 27/11/2026: the creator picks who handles each of them
 * (RequestStandIn) instead of being blocked. `probe`: the form before an item group is chosen. */
export async function missing_steps(request: Req, o: { probe?: boolean } = {}): Promise<MissingStep[]> {
  const out: MissingStep[] = [], seen = new Set<string>()
  for (let step = 0; step <= OfficialRequest_last_step(request); step++) {
    const key = OfficialRequest_key_at(request, step)
    if (seen.has(key) || (o.probe && key === 'buyer' && !request.category_id)) continue // the buyer depends on the item group chosen in the form
    if ((await _skip_reason(request, step)) !== null) continue
    const text = key === 'hr_pay' ? await missing_payer(request)
      : (await access.step_holder_ids(request, step)).length ? null : MISSING[key] ?? 'Thiếu người duyệt.'
    if (text !== null) {
      seen.add(key)
      // The new flows have no stand-in per step, so one empty position (HCNS at hr_check and hr_pay) is said once.
      if (is_new_flow(request) && out.some(m => m.text === text)) continue
      out.push({ key, label: OfficialRequest_step_label_at(request, step), text })
    }
  }
  return out
}

/** Texts of the steps nobody could decide (kept for the form's notice). */
export async function missing_positions(request: Req): Promise<string[]> {
  return (await missing_steps(request, { probe: true })).map(m => m.text)
}

/** User 27/11/2026 ("quy trình phải ngắn gọn"): ONE person, picked by the creator, handles every step nobody
 * could decide for this request. Anyone working, never the creator. Not asked when no step is empty. */
export async function _stand_ins(raw: unknown, request: Req, actor: Employee): Promise<Record<string, string>> {
  const value = py_strip(raw === null || raw === undefined || raw === '' ? '' : String(raw))
  if (is_new_flow(request)) {
    if (value) throw validationError({ stand_in: 'Loại yêu cầu này không chọn người xử lý thay.' })
    return {}
  }
  const needed = await missing_steps(request)
  if (!needed.length) {
    if (value) throw validationError({ stand_in: 'Yêu cầu này đã đủ người xử lý, không cần chọn.' })
    return {}
  }
  if (!value) throw validationError({ stand_in: 'Chọn người xử lý thay cho: ' + needed.map(m => m.label).join(', ') + '.' })
  const pk = py_uuid(value)
  if (pk === null) throw validationError({ stand_in: 'Người xử lý không hợp lệ.' })
  if (pk === actor.uuid) throw validationError({ stand_in: 'Không tự chọn mình xử lý yêu cầu của mình.' })
  if (!(await access._usable({ pks: [pk] })).length) throw validationError({ stand_in: 'Người được chọn không còn làm việc hoặc chưa có tài khoản.' })
  const out: Record<string, string> = {}
  for (const m of needed) out[m.key] = pk
  return out
}

// User 01/12/2026 ("ở yêu cầu đề nghị thanh toán thay vì chỉ chọn 1 người để xử lý, hãy cho chọn y hệt như trong
// phần cài đặt này … ngoại trừ leader và CEO"): the creator of a Đề nghị thanh toán sees every position of Cài đặt,
// filled with its holders, and may pick other people for this request. Row -> (step keys it covers, most people).
export const PAYMENT_ROWS: Record<string, readonly [readonly string[], number]> = {
  purchase_head: [['purchase_head'], 1], payment_acc: [['payment_acc'], 1], general_acc: [['general_acc'], 1],
  chief: [['chief', 'lock'], 1], assistant: [['assistant'], 5], cashier: [['cashier'], 2],
  leader: [['leader'], 1], // leader: only when the creator's Team has no Leader (as before, ADR-0110)
}

export interface PaymentRow { step: number; keys: readonly string[]; people: string[]; skipped: boolean; label: string }

/** Per row: the people Cài đặt gives this creator (never the creator), whether the row is skipped, whether
 * someone must be picked. Computed before any pick of this request. */
export async function payment_defaults(request: Req): Promise<Record<string, PaymentRow>> {
  const rows: Record<string, PaymentRow> = {}
  for (const [row, [keys]] of Object.entries(PAYMENT_ROWS)) {
    const step = OfficialRequest_step_keys(request).indexOf(keys[0])
    if (step < 0) throw new Error(`ValueError: '${keys[0]}' is not in list`)
    const skipped = (await _skip_reason(request, step)) !== null
    const people = skipped ? [] : (await access.holders_for_key(request, keys[0])).filter(pk => pk !== request.requester_id)
    if (row === 'leader' && (skipped || people.length)) continue // the Leader of the creator decides, or the step is skipped: nothing to pick
    rows[row] = { step, keys, people, skipped, label: OfficialRequest_step_label_at(request, step) }
  }
  return rows
}

/** The people the creator picked per position. A row left as Cài đặt gives it (or empty) follows Cài đặt; a row
 * with other people is stored for this request only (RequestStandIn). Same limits as ADR-0110: never the creator,
 * only people working with an account. */
export async function _payment_handlers(raw: unknown, request: Req, actor: Employee): Promise<Record<string, string[]>> {
  let picks: unknown
  if (typeof raw === 'string') {
    try { picks = JSON.parse(raw) } catch { picks = null }
  } else picks = raw
  if (typeof picks !== 'object' || picks === null || Array.isArray(picks) || Object.keys(picks).some(k => !(k in PAYMENT_ROWS))) {
    throw validationError({ handlers: 'Danh sách người xử lý không hợp lệ.' })
  }
  const defaults = await payment_defaults(request)
  const chosen: Record<string, string[]> = {}
  for (const [row, value] of Object.entries(picks as Record<string, unknown>)) {
    if (!(row in defaults)) throw validationError({ handlers: 'Bước Leader do Leader của Team bạn xử lý.' })
    const most = PAYMENT_ROWS[row][1]
    if (!Array.isArray(value) || value.length > most) throw validationError({ handlers: `${defaults[row].label}: chọn tối đa ${most} người.` })
    const parsed = value.map(v => py_uuid(v))
    if (parsed.some(v => v === null)) throw validationError({ handlers: 'Người xử lý không hợp lệ.' })
    const ids = [...new Set(parsed as string[])]
    if (ids.includes(actor.uuid)) throw validationError({ handlers: 'Không tự chọn mình xử lý yêu cầu của mình.' })
    if ((await access._usable({ pks: ids })).length !== ids.length) {
      throw validationError({ handlers: 'Người được chọn không còn làm việc hoặc chưa có tài khoản.' })
    }
    const defaultSet = new Set(defaults[row].people)
    const same = ids.length === defaultSet.size && ids.every(pk => defaultSet.has(pk))
    if (ids.length && !same) for (const key of PAYMENT_ROWS[row][0]) chosen[key] = ids
  }
  request._stand_ins = chosen
  const empty = (await missing_steps(request)).map(m => m.label)
  if (empty.length) throw validationError({ handlers: 'Chọn người cho: ' + empty.join(', ') + '.' })
  return chosen
}

// ---------------------------------------------------------------- files
const sha256 = (data: Buffer) => createHash('sha256').update(data).digest('hex')

/**
 * ADR-0208: a bill already used on another request that is not cancelled or refused is not taken again. Two people sending the
 * same file wait for each other on its hash. Call it after the fund is locked and before a request number is taken or a file
 * is stored: every path has that order (no deadlock), and a refused bill leaves nothing behind.
 */
async function _claim_bills(uploads: UploadedFile[], own: string | null): Promise<void> {
  const hashes = [...new Set(uploads.map(u => sha256(u.data)))].sort()
  if (!hashes.length) return
  const db = currentDb()
  for (const hash of hashes) await db.query('SELECT pg_advisory_xact_lock(hashtextextended($1, 0))', [hash])
  const used = (await db.query<{ number: number }>(
    `SELECT r.number FROM approval_domain_requestfile f JOIN approval_domain_officialrequest r ON r.uuid = f.request_id
      WHERE f.bill_sha256 = ANY($1::text[]) AND ($2::uuid IS NULL OR r.uuid <> $2) AND r.status NOT IN ('cancelled', 'refused')
      ORDER BY r.number LIMIT 1`, [hashes, own])).rows[0]
  if (used) throw validationError({ files: `Ảnh bill này đã dùng ở yêu cầu ${OfficialRequest_code(used)}.` })
}

/** Writes files and rows; `stored` collects keys so the caller can delete them if the transaction fails. */
export async function _store_files(request: Req, uploads: UploadedFile[], actor: Employee, stored: string[], is_bill = false): Promise<void> {
  for (const upload of uploads) {
    const meta = await save_upload(upload, 'approvals', { max_file_size: MAX_FILE_SIZE, any_type: true })
    stored.push(meta.storage_key)
    await insert_file(request, actor, meta, is_bill ? sha256(upload.data) : null)
  }
}

async function insert_file(request: Req, actor: Employee, meta: { original_name: string; storage_key: string; content_type: string; size: number }, bill_sha256: string | null = null): Promise<RequestFile> {
  const stamp = nowIso()
  const row: RequestFile = {
    created_at: stamp, updated_at: stamp, uuid: randomUUID(), round: request.round, original_name: meta.original_name,
    storage_key: meta.storage_key, content_type: meta.content_type, size: meta.size, request_id: request.uuid, uploaded_by_id: actor.uuid,
    is_bill: bill_sha256 !== null, bill_sha256,
  }
  const cols = Object.keys(row)
  await currentDb().query(
    `INSERT INTO approval_domain_requestfile (${cols.join(', ')}) VALUES (${cols.map((_, i) => `$${i + 1}`).join(', ')})`,
    cols.map(c => (row as any)[c]))
  return row
}

export function _check_uploads(uploads: unknown[], o: { required: boolean; missing?: string }): void {
  if (o.required && !uploads.length) throw validationError({ files: o.missing ?? 'Cần ít nhất 1 tệp bằng chứng.' })
  if (uploads.length > MAX_FILES_PER_ROUND) throw validationError({ files: `Tối đa ${MAX_FILES_PER_ROUND} tệp mỗi lần trình.` })
}

// ---------------------------------------------------------------- create
export interface CreateData {
  kind: string; category?: string | null; parent?: string | null; group?: string | null; resource_type?: string; quantity?: number | null
  amount?: number | null; due_date?: string | null; level?: string | null; content?: string; stand_in?: string | null; handlers?: unknown
  fund_uuid?: string | null; already_paid?: boolean; signer?: Signer | null
  recipient?: string | null; beneficiary?: string | null; has_vat?: boolean | null; repeat?: RepeatPeriod | '' | null
}

/** CreateData.beneficiary when the purchase is for the whole company, not one Team. */
const COMPANY = 'company'

/** ADR-0207: a purchase names who receives the item, who it is for and whether it has VAT; the other kinds have none of these. */
async function _purchase_field_errors(data: CreateData): Promise<Record<string, string>> {
  const errors: Record<string, string> = {}
  if (!is_buy_kind(data.kind)) {
    for (const field of ['recipient', 'beneficiary', 'has_vat'] as const) {
      if (data[field] != null && data[field] !== '') errors[field] = 'Loại yêu cầu này không có trường này.'
    }
    return errors
  }
  if (!data.recipient) errors.recipient = 'Chọn người nhận.'
  else if (!(await access._usable({ pks: [data.recipient] })).length) errors.recipient = 'Người nhận không còn làm việc.'
  if (!data.beneficiary) errors.beneficiary = 'Chọn Team thụ hưởng.'
  else if (data.beneficiary !== COMPANY) {
    const team = py_uuid(data.beneficiary)
    if (!team || !(await currentDb().query('SELECT 1 FROM people_domain_team WHERE uuid = $1 AND is_active', [team])).rows.length) {
      errors.beneficiary = 'Team không còn dùng được.'
    }
  }
  if (data.has_vat == null) errors.has_vat = 'Chọn có VAT hay không.'
  return errors
}

/** ADR-0205: who may create Đồ dùng hành chính. */
export async function can_buy_admin(actor: Employee): Promise<boolean> {
  return ['hr', 'director'].includes(await access.creator_role(actor))
}

export async function _validate_fields(data: CreateData, actor?: Employee): Promise<void> {
  const kind = data.kind
  const allowed = _deps.allow_retired
    ? [...R.CREATABLE, 'purchase', 'payment', 'signature', 'other']
    : [...R.CREATABLE, ...(kind === 'payment' && data.parent ? ['payment'] : [])]
  if (!allowed.includes(kind)) throw validationError({ kind: 'Loại này không còn tạo mới.' })
  if (kind === 'buy_admin' && actor) {
    if (!(await can_buy_admin(actor))) throw permissionDenied('Chỉ HCNS, CEO hoặc Sếp duyệt được tạo Đồ dùng hành chính.')
  }
  if (kind === 'advance' && actor) {
    if ((await access.position_holders('director')).includes(actor.uuid)) {
      throw permissionDenied('Sếp duyệt không được tạo Đề nghị tạm ứng.')
    }
  }
  const errors: Record<string, string> = {}
  // User 27/11/2026: with no item group set up yet, the creator picks who buys (stand-in) instead of being blocked.
  if (kind === 'purchase' && !data.category
      && (await currentDb().query('SELECT 1 FROM approval_domain_purchasecategory WHERE is_active LIMIT 1')).rows.length) {
    errors.category = 'Chọn nhóm hàng.'
  }
  if (kind === 'payment' || is_money_kind(kind)) {
    if (!data.amount || data.amount < 1) errors.amount = 'Nhập số tiền.'
  }
  if (kind === 'advance') {
    if (actor && !(await usable_funds_for(actor.uuid)).length) errors.fund_uuid = 'Bạn chưa được giao quỹ nào.'
    else if (!data.fund_uuid) errors.fund_uuid = 'Chọn quỹ.'
  } else if (is_buy_kind(kind) && actor && (await fund_rule(kind, actor)).from === 'creator') {
    if (!data.fund_uuid) errors.fund_uuid = 'Chọn quỹ.'
  } else if (data.fund_uuid) {
    errors.fund_uuid = 'Loại yêu cầu này không chọn quỹ khi tạo.'
  }
  if (data.repeat && (!REPEATABLE_KINDS.includes(kind) || data.already_paid)) errors.repeat = 'Loại này không lặp lại được.'
  if (data.already_paid && !is_buy_kind(kind)) errors.already_paid = 'Loại yêu cầu này không có lựa chọn đã chi.'
  if (OfficialRequest_flow({ kind }) === 'internal') {
    if (!data.signer) errors.signer = 'Chọn người duyệt.'
    else if (actor && await access.holds_signer(data.signer, actor.uuid)) errors.signer = 'Không được chọn chính mình.'
  } else if (data.signer) errors.signer = 'Loại yêu cầu này không chọn người duyệt.'
  Object.assign(errors, await _purchase_field_errors(data))
  if (!data.due_date) errors.due_date = 'Chọn ngày.'
  else if (data.already_paid) {
    if (data.due_date > localDate(now())) errors.due_date = 'Ngày đã chi không được ở tương lai.'
  } else if (data.due_date < localDate(now())) errors.due_date = 'Ngày cần xử lý không được ở quá khứ.'
  if (!data.level && !is_new_flow({ kind })) errors.level = 'Chọn mức độ.'
  if (!py_strip(data.content || '')) errors.content = 'Ghi nội dung.'
  if (Object.keys(errors).length) throw validationError(errors)
}

/** ADR-0100: a payment linked to a chủ trương needs the creator's own approved one, paid once, within its amount.
 * ADR-0117 (user 28/11/2026): the link is optional; without it the payment goes on its own. */
export async function _purchase_to_pay(actor: Employee, parent_uuid: string, amount: number, lock = false): Promise<Req> {
  const db = currentDb()
  const parent = (await db.query<Req>(
    `SELECT * FROM approval_domain_officialrequest WHERE uuid = $1 AND kind = 'purchase' ORDER BY sent_at DESC, number DESC LIMIT 1${lock ? ' FOR UPDATE' : ''}`,
    [parent_uuid])).rows[0]
  if (!parent || parent.requester_id !== actor.uuid) throw validationError({ parent: 'Không tìm thấy chủ trương của bạn.' })
  if (parent.status !== 'approved') throw validationError({ parent: 'Chủ trương chưa được duyệt nên chưa thanh toán được.' })
  const paid = await db.query(
    `SELECT 1 FROM approval_domain_officialrequest WHERE parent_id = $1 AND NOT (status IN ('cancelled', 'refused')) LIMIT 1`, [parent.uuid])
  if (paid.rows.length) throw validationError({ parent: 'Chủ trương này đã có đề nghị thanh toán.' })
  if (amount > (parent.amount || 0)) {
    if (parent.amount === null) throw new TypeError("unsupported format string passed to NoneType.__format__")
    throw validationError({ amount: `Số tiền vượt số đã duyệt (${thousands(parent.amount)} ₫).`.replace(/,/g, '.') })
  }
  return parent
}

export async function create_request(o: { user: User; data: CreateData; uploads: UploadedFile[] }): Promise<Req> {
  const { user, data, uploads } = o
  let actor = await get_actor_employee(user) as Employee
  await _validate_fields(data, actor)
  const kind = data.kind
  const already_paid = !!data.already_paid
  // Required files: the bill of something already paid, the document to sign, and the legacy non-purchase kinds.
  const fileRequired = already_paid || kind === 'doc_sign' || (!is_new_flow({ kind }) && kind !== 'purchase')
  _check_uploads(uploads, { required: fileRequired, missing: already_paid ? 'Cần ít nhất 1 bill mua.' : undefined })
  let category: PurchaseCategory | null = null
  if (kind === 'purchase' && data.category) {
    category = (await currentDb().query<PurchaseCategory>(
      'SELECT * FROM approval_domain_purchasecategory WHERE uuid = $1 AND is_active ORDER BY sort, name LIMIT 1', [data.category])).rows[0] ?? null
    if (!category) throw validationError({ category: 'Nhóm hàng không còn dùng được.' })
    category.buyer = category.buyer_id
      ? (await currentDb().query<Employee>('SELECT * FROM people_domain_employee WHERE uuid = $1', [category.buyer_id])).rows[0] ?? null
      : null
  }
  let stored: string[] = []
  for (let attempt = 0; attempt < 3; attempt++) {
    try {
      const callbacks: (() => unknown)[] = []
      const request = await atomic(async () => {
        const db = currentDb()
        actor = (await db.query<Employee>('SELECT * FROM people_domain_employee WHERE uuid = $1 FOR NO KEY UPDATE', [actor.uuid])).rows[0] // not FOR UPDATE: a tạm ứng made in their name meanwhile only refers to them
        const parent = kind === 'payment' && data.parent ? await _purchase_to_pay(actor, data.parent, data.amount as number, true) : null
        // The fund is locked before the number is taken, the order auto_advance has too: no deadlock.
        let fund_id: string | null = null
        if (kind === 'advance') {
          const fund = await lock_fund(data.fund_uuid!)
          if (fund?.keeper_id !== actor.uuid || fund.scope !== 'requests') throw validationError(FUND_UNUSABLE)
          fund_id = fund.uuid
        } else if (is_buy_kind(kind)) {
          const rule = await fund_rule(kind, actor)
          fund_id = rule.from === 'creator' ? await pick_fund(data.fund_uuid, rule.root) : await role_fund_id(kind, actor)
          if (fund_id && rule.from === 'role') await lock_fund(fund_id)
        }
        if (already_paid) await _claim_bills(uploads, null)
        const stamp = nowIso()
        const top = (await db.query<{ top: number | null }>('SELECT MAX(number) AS top FROM approval_domain_officialrequest')).rows[0].top
        const team = actor.team_id ? (await db.query<{ uuid: string; name: string }>('SELECT * FROM people_domain_team WHERE uuid = $1', [actor.team_id])).rows[0] ?? null : null
        const cat = category ?? (parent ? (parent.category_id ? (await db.query<PurchaseCategory>('SELECT * FROM approval_domain_purchasecategory WHERE uuid = $1', [parent.category_id])).rows[0] ?? null : null) : null)
        const request = new_request({
          number: (top || 0) + 1, kind, category_id: cat ? cat.uuid : null, category: cat, parent_id: parent ? parent.uuid : null, parent,
          amount: kind === 'payment' || is_money_kind(kind) ? (data.amount ?? null) : null,
          due_date: data.due_date ?? null, level: data.level ?? null,
          content: py_strip(data.content || ''), requester_id: actor.uuid, requester: actor, requester_team_id: actor.team_id, requester_team: team,
          sent_at: stamp, step_started_at: stamp, already_paid, signer: data.signer ?? null, fund_id,
          recipient_id: data.recipient ?? null, beneficiary_company: data.beneficiary === COMPANY,
          beneficiary_team_id: data.beneficiary && data.beneficiary !== COMPANY ? py_uuid(data.beneficiary) : null, has_vat: data.has_vat ?? null,
        })
        let chosen: Record<string, string[]>
        if (kind === 'payment' && data.handlers !== undefined && data.handlers !== null && data.handlers !== '') {
          chosen = await _payment_handlers(data.handlers, request, actor)
        } else {
          chosen = {}
          for (const [key, pk] of Object.entries(await _stand_ins(data.stand_in, request, actor))) chosen[key] = [pk]
        }
        request._stand_ins = chosen
        const problems = (await missing_steps(request)).map(m => m.text)
        if (problems.length) throw validationError({ route: problems })
        await insert_request(request)
        if (data.repeat) request.recurring_id = await _insert_recurring(request, data.repeat) // saved below
        for (const [key, ids] of Object.entries(chosen)) {
          for (const pk of ids) {
            await db.query('INSERT INTO approval_domain_requeststandin (key, created_at, employee_id, request_id) VALUES ($1, $2, $3, $4)',
              [key, nowIso(), pk, request.uuid])
          }
        }
        await _store_files(request, uploads, actor, stored, already_paid)
        const done = await _enter(request, user)
        await save_request(request)
        const stand_ins: Record<string, string[]> = {}
        for (const [k, ids] of Object.entries(chosen)) stand_ins[k] = ids.map(String)
        await audit({
          actor: user, action: 'approval.request.created', target: request, target_type: 'OfficialRequest',
          changes: {
            code: OfficialRequest_code(request), kind, category: category ? category.name : null,
            parent: parent ? OfficialRequest_code(parent) : null, amount: request.amount, files: uploads.length, stand_ins,
            already_paid, signer: request.signer, fund_uuid: request.fund_id,
            recipient_uuid: request.recipient_id, beneficiary_team_uuid: request.beneficiary_team_id,
            beneficiary_company: request.beneficiary_company, has_vat: request.has_vat, repeat: data.repeat || null,
          },
        })
        callbacks.push(() => _after_create(request, done))
        await auto_advance(request, user, cb => { callbacks.push(cb) })
        return request
      })
      for (const cb of callbacks) await cb()
      return request
    } catch (e) {
      for (const key of stored) await delete_stored_file(key)
      stored = []
      if (!isIntegrityError(e)) throw e
      if (attempt === 2) throw Conflict('Không cấp được mã yêu cầu. Thử lại.')
    }
  }
  throw new Error('unreachable')
}

/** A purchase that skipped the boss step: Sếp duyệt and Kế toán BackOffice are told (only the latter when Sếp duyệt created it). */
async function _notify_within_limit_info(request: Req): Promise<void> {
  if (!is_buy_kind(request.kind) || request.status !== 'in_review' || OfficialRequest_current_key(request) !== 'hr_pay') return
  const reason = await _skip_reason(request, OfficialRequest_step_keys(request).indexOf('boss'))
  if (reason !== WITHIN_LIMIT && reason !== DIRECTOR_CREATED && reason !== CEO_CREATED) return
  const directors = reason === DIRECTOR_CREATED ? [] : await access.position_holders('director')
  const bo: string[] = []
  for (const e of await access._usable()) {
    if (titles_of(e).includes(ACCOUNTANT) && await is_backoffice(e)) bo.push(e.uuid)
  }
  const recipients = [...new Set([...directors, ...bo])].filter(pk => pk !== request.requester_id)
  if (!recipients.length) return
  const requester = await OfficialRequest_requester(request)
  await _notify(recipients, {
    title: `Thông tin ${OfficialRequest_code(request)}`,
    body: `${await OfficialRequest_title(request)} · ${requester.display_name} · ${thousands(request.amount!).replace(/,/g, '.')} ₫`,
    request,
    key: `approval-info:${request.uuid}`,
  })
}

export async function _after_create(request: Req, done: boolean): Promise<void> {
  const requester = await OfficialRequest_requester(request)
  const title = await OfficialRequest_title(request)
  await _notify(await chain_ids(request), {
    title: `Yêu cầu mới ${OfficialRequest_code(request)}`, body: `${title} · ${requester.display_name} · ${_due_text(request)}`,
    request, key: `approval-new:${request.uuid}`,
  })
  if (!done) {
    await _notify_step(request, {
      title: `${OfficialRequest_code(request)} chờ bạn: ${OfficialRequest_step_label_at(request, request.current_step)}`, body: title,
      key: `approval-step:${request.uuid}:${request.round}:${request.current_step}`,
    })
    await _notify_within_limit_info(request)
  }
}

// ---------------------------------------------------------------- decide
export async function _locked(request: Pick<Req, 'uuid'>, expected_version: number | null | undefined): Promise<Req> {
  const locked = await get_request(request.uuid, true)
  if (!locked) throw new Error('OfficialRequest matching query does not exist.')
  if (expected_version !== null && expected_version !== undefined && locked.version !== expected_version) throw Conflict()
  return locked
}

const MISMATCH_PENDING = 'Đơn đang chờ Sếp duyệt xử bill lệch.'

/** ADR-0208: the payer paid another amount than the approved one. The request stays at hr_pay, with no decision and no ledger entry yet. */
async function _park_mismatch(locked: Req, paid: number, reason: string, user: User, actor: Employee, on_commit: (cb: () => unknown) => void): Promise<Req> {
  Object.assign(locked, { mismatch_pending: true, mismatch_reason: reason, mismatch_by_id: actor.uuid, mismatch_return_note: null, paid_amount: paid, step_started_at: nowIso() })
  locked.version += 1
  await save_request(locked)
  await audit({
    actor: user, action: 'approval.request.mismatch', target: locked, target_type: 'OfficialRequest',
    changes: { step: locked.current_step, round: locked.round, amount: locked.amount, paid_amount: paid, reason },
  })
  on_commit(async () => _notify_step(locked, {
    title: `${OfficialRequest_code(locked)} chờ bạn xử bill lệch`,
    body: `${await OfficialRequest_title(locked)} · duyệt ${vnd(Number(locked.amount))}, thực chi ${vnd(paid)}`,
    key: `approval-mismatch:${locked.uuid}:${locked.version}`,
  }))
  return locked
}

/** Sếp duyệt sends a differing amount back to the payer, who pays again. Not a decision of the step, so the next one is not blocked. */
async function _return_mismatch(locked: Req, note: string, via: string, user: User, actor: Employee, on_commit: (cb: () => unknown) => void): Promise<Req> {
  const changes = { step: locked.current_step, round: locked.round, paid_amount: locked.paid_amount, note, via }
  Object.assign(locked, { mismatch_pending: false, mismatch_reason: null, mismatch_by_id: null, mismatch_return_note: note, paid_amount: null, step_started_at: nowIso() })
  locked.version += 1
  await save_request(locked)
  await audit({ actor: user, action: 'approval.request.mismatch_returned', target: locked, target_type: 'OfficialRequest', changes })
  on_commit(async () => _notify(await access.step_actor_ids(locked), {
    title: `${OfficialRequest_code(locked)} bị trả lại bill lệch`, body: `${actor.display_name}: ${py_slice(note, 200)}`,
    request: locked, key: `approval-mismatch-returned:${locked.uuid}:${locked.version}`,
  }))
  return locked
}

/** approve / reject (send back to the creator) / refuse (close permanently). While a differing amount waits for Sếp duyệt
 * (ADR-0208), approve pays it and reject sends it back to the payer. */
export async function decide(o: {
  user: User; request: Pick<Req, 'uuid'> & Partial<Pick<Req, 'mismatch_pending'>>; decision: string; note?: string | null; expected_version?: number | null; quote?: string | null
  voucher_no?: string | null; confirm_lock?: boolean; paid_amount?: number | null; mismatch_reason?: string | null; uploads?: UploadedFile[]; fund_uuid?: string | null
}): Promise<Req> {
  const { user, request, decision } = o
  const actor = await get_actor_employee(user) as Employee
  const note = py_strip(o.note || '')
  const voucher_no = py_slice(py_strip(o.voucher_no || ''), 60)
  const reason = py_strip(o.mismatch_reason || '')
  const uploads = o.uploads ?? []
  if (!['approve', 'reject', 'refuse'].includes(decision)) throw validationError({ decision: 'Chọn Đồng ý hoặc Từ chối.' })
  if ((decision === 'reject' || decision === 'refuse') && !note) {
    throw validationError({ note: request.mismatch_pending ? 'Ghi lý do để người chi biết cần sửa gì.' : decision === 'reject' ? 'Ghi lý do để người tạo biết cần bổ sung gì.' : 'Ghi lý do không duyệt.' })
  }
  const stored: string[] = []
  try {
    return await with_on_commit(async on_commit => {
      const db = currentDb()
      const locked = await _locked(request, o.expected_version)
      if (locked.status !== 'in_review') throw Conflict('Yêu cầu không còn ở bước chờ duyệt.')
      if (await access.decided_by(locked, actor.uuid)) throw Conflict('Bạn đã quyết ở bước này trong lần trình này.')
      if (!(await access.can_decide(user, locked))) {
        if (locked.mismatch_pending && (await access.payer_ids(locked)).includes(actor.uuid)) throw Conflict(MISMATCH_PENDING)
        throw permissionDenied('Bạn không phải người duyệt của bước này.')
      }
      const step = locked.current_step, key = OfficialRequest_current_key(locked)
      const [via, day] = await access.via_for(locked, actor.uuid, step) // before mismatch_pending changes below
      const needsFund = decision === 'approve' && ((locked.kind === 'buy_other' && key === 'hr_check') || (locked.kind === 'advance' && key === 'boss'))
      if (!needsFund && o.fund_uuid) {
        throw validationError({ fund_uuid: 'Bước này không chọn quỹ.' })
      }
      if ((uploads.length > 0 || o.paid_amount != null) && key !== 'hr_pay') {
        throw validationError({ paid_amount: 'Chỉ bước chi mới nhập số thực chi và bill.' })
      }
      if (reason && key !== 'hr_pay') throw validationError({ mismatch_reason: 'Chỉ bước chi mới ghi lý do lệch số.' })
      if (locked.mismatch_pending && (uploads.length > 0 || o.paid_amount != null || reason)) throw validationError({ paid_amount: MISMATCH_PENDING })
      if (decision === 'reject' && locked.advance_for_id) throw validationError({ decision: 'Tạm ứng tự tạo không trả về được. Chọn Đồng ý hoặc Từ chối hẳn.' })
      if (decision === 'reject' && !OfficialRequest_returnable_at(locked, step)) throw validationError({ decision: 'Bước này không trả về được.' })
      if (decision === 'refuse' && !(locked.kind === 'purchase' && key === 'ceo') && !OfficialRequest_refusable_at(locked, step)) {
        throw validationError({ decision: 'Bước này không từ chối hẳn được.' })
      }
      if (decision === 'reject' && locked.mismatch_pending) return _return_mismatch(locked, note, via, user, actor, on_commit)
      const changes: Record<string, unknown> = {}
      if (decision === 'approve') {
        if (key === 'buyer' && !(await db.query('SELECT 1 FROM approval_domain_requestquote WHERE request_id = $1 LIMIT 1', [locked.uuid])).rows.length) {
          throw validationError({ quotes: 'Thêm ít nhất 1 báo giá.' })
        }
        if (key === 'leader_quote') {
          const chosen = o.quote
            ? (await db.query<RequestQuote>('SELECT * FROM approval_domain_requestquote WHERE request_id = $1 AND uuid = $2 ORDER BY created_at LIMIT 1',
              [locked.uuid, o.quote])).rows[0] ?? null
            : null
          if (!chosen) throw validationError({ quote: 'Chọn một báo giá.' })
          locked.chosen_quote_id = chosen.uuid
          locked.amount = chosen.price
          changes.quote = { vendor: chosen.vendor, price: chosen.price }
        }
        if (key === 'cashier') {
          if (!voucher_no) throw validationError({ voucher_no: 'Ghi số phiếu chi.' })
          locked.voucher_no = voucher_no
          changes.voucher_no = voucher_no
        }
        if (key === 'lock' && !o.confirm_lock) {
          throw validationError({ confirm_lock: 'Đối chiếu đủ hoá đơn, phiếu chi và hạch toán trước khi khoá.' })
        }
        if (locked.kind === 'buy_other' && key === 'hr_check') {
          locked.fund_id = await pick_fund(o.fund_uuid, false)
          changes.fund_uuid = locked.fund_id
        }
        if (key === 'hr_pay') {
          if (!locked.fund_id) throw validationError('Đơn chưa có quỹ chi.')
          const settles = locked.mismatch_pending // Sếp duyệt accepts what the payer already sent
          const paid = settles ? Number(locked.paid_amount) : o.paid_amount
          if (!settles) _check_uploads(uploads, { required: true })
          if (paid == null || !Number.isInteger(paid) || paid < 1) throw validationError({ paid_amount: 'Nhập số thực chi.' })
          const differs = paid !== Number(locked.amount)
          let waits = false
          if (!settles) {
            if (differs && !reason) throw validationError({ mismatch_reason: 'Ghi lý do lệch số.' })
            if (!differs && reason) throw validationError({ mismatch_reason: 'Số thực chi bằng số đã duyệt, không cần lý do.' })
            if (differs) {
              const directors = await access.position_holders('director')
              if (!directors.length) throw validationError(MISSING.boss)
              waits = !directors.includes(actor.uuid)
            }
          }
          // Who may pay was checked by can_decide: HCNS pays Thiết bị from a fund they do not keep.
          const fund = await lock_fund(locked.fund_id)
          if (!fund) throw validationError(await tell_boss('Quỹ của đơn không còn dùng được. Báo Sếp duyệt.'))
          if (settles) {
            const missing = paid - Number(fund.amount)
            if (fund.role !== 'root' && missing > 0) throw validationError(`Quỹ còn thiếu ${vnd(missing)}. Chuyển tiền vào quỹ rồi đồng ý lại.`)
            locked.mismatch_pending = false
          } else {
            await _claim_bills(uploads, locked.uuid)
            await _store_files(locked, uploads, actor, stored, true)
            if (waits) return _park_mismatch(locked, paid, reason, user, actor, on_commit)
            if (differs) Object.assign(locked, { mismatch_reason: reason, mismatch_by_id: actor.uuid })
            locked.paid_amount = paid
            locked.mismatch_return_note = null
          }
          changes.paid_amount = paid
          changes.fund_uuid = locked.fund_id
          if (differs) Object.assign(changes, { mismatch: true, mismatch_reason: locked.mismatch_reason })
        }
        if (locked.kind === 'advance' && key === 'boss') {
          if (!o.fund_uuid) throw validationError({ fund_uuid: 'Chọn quỹ.' })
          if (o.fund_uuid === locked.fund_id) throw validationError({ fund_uuid: 'Quỹ cấp phải khác quỹ nhận.' })
          // Lock both funds in UUID order to prevent deadlocks.
          const funds: Record<string, Awaited<ReturnType<typeof lock_fund>>> = {}
          for (const uuid of [o.fund_uuid, locked.fund_id!].sort()) funds[uuid] = await lock_fund(uuid)
          if (funds[o.fund_uuid]?.scope !== 'requests') throw validationError(FUND_UNUSABLE)
          // One the app made is for the fund, whoever keeps it by now.
          const target = funds[locked.fund_id!]
          if (!target || (target.keeper_id !== locked.requester_id && !locked.advance_for_id)) throw validationError({ fund_uuid: 'Quỹ nhận không còn hoạt động.' })
          changes.source_fund_uuid = o.fund_uuid
        }
      }
      try {
        await atomic(() => _log(locked, { step, action: decision, actor, user, note, via, day }))
      } catch (e) {
        if (isIntegrityError(e)) throw Conflict('Bạn đã quyết ở bước này trong lần trình này.')
        throw e
      }
      let done = false
      if (decision === 'approve') {
        if (step === OfficialRequest_last_step(locked)) {
          locked.status = 'approved'
          locked.closed_at = nowIso()
          done = true
        } else {
          locked.current_step = step + 1
          done = await _enter(locked, user)
        }
        if (key === 'hr_pay' || (locked.kind === 'advance' && key === 'boss')) {
          await _record_fund_impact(locked, locked.mismatch_by_id ?? actor.uuid, o.fund_uuid ?? null)
        }
      } else if (decision === 'refuse') {
        locked.status = 'refused'
        locked.closed_at = nowIso()
      } else {
        locked.status = 'rejected'
        locked.rejected_step = step
        locked.mismatch_return_note = null
        locked.rejected_at = nowIso()
      }
      locked.version += 1
      await save_request(locked)
      const action = ({ approve: 'approved_step', reject: 'rejected', refuse: 'refused' } as Record<string, string>)[decision]
      await audit({
        actor: user, action: `approval.request.${action}`, target: locked, target_type: 'OfficialRequest',
        changes: { step, key, round: locked.round, via, note: note ? 'provided' : 'empty', ...changes },
      })
      on_commit(() => _after_decide(locked, decision, done, actor))
      if (decision === 'approve') await auto_advance(locked, user, on_commit)
      else await close_advance(locked, user, actor)
      return locked
    })
  } catch (e) {
    for (const key of stored) await delete_stored_file(key)
    throw e
  }
}

/** A tạm ứng the app made was decided: the payer of the waiting purchase is told, on that purchase. Nobody once it is paid. */
async function _after_advance(advance: Req, decision: string, actor: Employee): Promise<void> {
  const waiting = await get_request(advance.advance_for_id!)
  if (!waiting || !is_waiting_to_pay(waiting) || waiting.mismatch_pending) return // pending: it waits for Sếp duyệt, who just decided this one
  const code = OfficialRequest_code(waiting), title = await OfficialRequest_title(waiting)
  await _notify(await access.step_actor_ids(waiting), decision === 'approve'
    ? { title: `${code} đã đủ tiền, chi tiếp`, body: title, request: waiting, key: `approval-funded:${advance.uuid}` }
    : { title: `${code} chưa được cấp tạm ứng`, body: `${actor.display_name} từ chối ${OfficialRequest_code(advance)}. Xin lại hoặc chờ quỹ có tiền.`, request: waiting, key: `approval-not-funded:${advance.uuid}` })
}

export async function _after_decide(request: Req, decision: string, done: boolean, actor: Employee): Promise<void> {
  const code = OfficialRequest_code(request)
  if (request.advance_for_id) return _after_advance(request, decision, actor)
  if (decision === 'reject') {
    await _notify([request.requester_id], {
      title: `${code} bị trả về`, body: `${actor.display_name}: bổ sung rồi trình lại, hoặc huỷ yêu cầu.`,
      request, key: `approval-rejected:${request.uuid}:${request.round}`,
    })
  } else if (decision === 'refuse') {
    const body = is_new_flow(request) ? `${actor.display_name} từ chối yêu cầu này.` : `${actor.display_name} không duyệt chủ trương này.`
    await _notify([request.requester_id], {
      title: `${code} không được duyệt`, body, request, key: `approval-refused:${request.uuid}`,
    })
  } else if (done) {
    const body = request.kind === 'purchase' ? 'Đã duyệt chủ trương. Bạn tạo được Đề nghị thanh toán.'
      : request.kind === 'payment' ? 'Đã khoá hoàn tất.' : await OfficialRequest_title(request)
    await _notify([request.requester_id], {
      title: `${code} ${OfficialRequest_status_text(request).toLowerCase()}`, body, request, key: `approval-done:${request.uuid}`,
    })
  } else {
    await _notify_step(request, {
      title: `${code} chờ bạn: ${OfficialRequest_step_label_at(request, request.current_step)}`, body: await OfficialRequest_title(request),
      key: `approval-step:${request.uuid}:${request.round}:${request.current_step}`,
    })
    await _notify_within_limit_info(request)
  }
}

// ---------------------------------------------------------------- quotes (ADR-0100)
export async function _quote_step(user: User, request: Pick<Req, 'uuid'>, expected_version: number | null | undefined): Promise<Req> {
  const locked = await _locked(request, expected_version)
  if (locked.status !== 'in_review' || OfficialRequest_current_key(locked) !== 'buyer') throw Conflict('Yêu cầu không ở bước gửi báo giá.')
  if (!(await access.can_decide(user, locked))) throw permissionDenied('Chỉ người phụ trách mua của nhóm hàng này được gửi báo giá.')
  return locked
}

export async function add_quote(o: {
  user: User; request: Pick<Req, 'uuid'>; vendor: string; description?: string | null; price: number | null; upload?: UploadedFile | null
  expected_version?: number | null
}): Promise<[Req, RequestQuote]> {
  const { user, request } = o
  const actor = await get_actor_employee(user) as Employee
  const vendor = py_slice(py_strip(o.vendor || ''), 120), description = py_slice(py_strip(o.description || ''), 240)
  const errors: Record<string, string> = {}
  if (!vendor) errors.vendor = 'Ghi nhà cung cấp.'
  if (!o.price || o.price <= 0) errors.price = 'Nhập giá.'
  if (Object.keys(errors).length) throw validationError(errors)
  const stored: string[] = []
  try {
    return await atomic(async () => {
      const db = currentDb()
      const locked = await _quote_step(user, request, o.expected_version)
      const n = Number((await db.query<{ n: number }>('SELECT count(*)::int AS n FROM approval_domain_requestquote WHERE request_id = $1', [locked.uuid])).rows[0].n)
      if (n >= MAX_QUOTES) throw validationError({ quotes: `Tối đa ${MAX_QUOTES} báo giá.` })
      let file: RequestFile | null = null
      if (o.upload) {
        const meta = await save_upload(o.upload, 'approvals', { max_file_size: MAX_FILE_SIZE, any_type: true })
        stored.push(meta.storage_key)
        file = await insert_file(locked, actor, meta)
      }
      const stamp = nowIso()
      const item: RequestQuote = {
        created_at: stamp, updated_at: stamp, uuid: randomUUID(), vendor, description, price: o.price as number,
        created_by_id: actor.uuid, file_id: file ? file.uuid : null, request_id: locked.uuid, file,
      }
      await db.query(
        `INSERT INTO approval_domain_requestquote (created_at, updated_at, uuid, vendor, description, price, created_by_id, file_id, request_id)
         VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9)`,
        [item.created_at, item.updated_at, item.uuid, item.vendor, item.description, item.price, item.created_by_id, item.file_id, item.request_id])
      locked.version += 1
      await save_request(locked, ['version', 'updated_at'])
      await audit({ actor: user, action: 'approval.quote.added', target: locked, target_type: 'OfficialRequest', changes: { vendor, price: o.price, file: !!file } })
      return [locked, item] as [Req, RequestQuote]
    })
  } catch (e) {
    for (const key of stored) await delete_stored_file(key)
    throw e
  }
}

export async function remove_quote(o: { user: User; request: Pick<Req, 'uuid'>; quote_uuid: string; expected_version?: number | null }): Promise<Req> {
  const { user, request } = o
  return with_on_commit(async on_commit => {
    const db = currentDb()
    const locked = await _quote_step(user, request, o.expected_version)
    const quote_pk = py_uuid(o.quote_uuid)
    if (quote_pk === null) throw new Error(`ValidationError: "${o.quote_uuid}" is not a valid UUID.`)
    const item = (await db.query<RequestQuote>(
      'SELECT * FROM approval_domain_requestquote WHERE request_id = $1 AND uuid = $2 ORDER BY created_at LIMIT 1', [locked.uuid, quote_pk])).rows[0]
    if (!item) throw notFound('Không tìm thấy báo giá.')
    let key: string | null = null
    if (item.file_id) {
      const file = (await db.query<RequestFile>('SELECT * FROM approval_domain_requestfile WHERE uuid = $1', [item.file_id])).rows[0]
      key = file ? file.storage_key : null
      // item.file.delete(): the quote's file link is SET_NULL first.
      await db.query('UPDATE approval_domain_requestquote SET file_id = NULL WHERE file_id = $1', [item.file_id])
      await db.query('DELETE FROM approval_domain_requestfile WHERE uuid = $1', [item.file_id])
    }
    // item.delete(): OfficialRequest.chosen_quote is SET_NULL.
    await db.query('UPDATE approval_domain_officialrequest SET chosen_quote_id = NULL WHERE chosen_quote_id = $1', [item.uuid])
    await db.query('DELETE FROM approval_domain_requestquote WHERE uuid = $1', [item.uuid])
    if (locked.chosen_quote_id === item.uuid) locked.chosen_quote_id = null
    locked.version += 1
    await save_request(locked, ['version', 'updated_at'])
    await audit({ actor: user, action: 'approval.quote.removed', target: locked, target_type: 'OfficialRequest', changes: { vendor: item.vendor, price: item.price } })
    if (key) { const k = key; on_commit(() => delete_stored_file(k)) }
    return locked
  })
}

// ---------------------------------------------------------------- resubmit / cancel
export async function resubmit(o: { user: User; request: Pick<Req, 'uuid'>; note: string; uploads: UploadedFile[]; expected_version?: number | null }): Promise<Req> {
  const { user, request, uploads } = o
  const actor = await get_actor_employee(user) as Employee
  const note = py_strip(o.note || '')
  if (!note) throw validationError({ note: 'Ghi phần bổ sung.' })
  _check_uploads(uploads, { required: false })
  const stored: string[] = []
  try {
    return await with_on_commit(async on_commit => {
      const locked = await _locked(request, o.expected_version)
      if (locked.requester_id !== actor.uuid) throw permissionDenied('Chỉ người tạo được trình lại.')
      if (locked.status !== 'rejected') throw Conflict('Chỉ yêu cầu bị từ chối mới trình lại được.')
      const stamp = nowIso()
      locked.paused_minutes += await working_minutes(locked.rejected_at, stamp)
      locked.round += 1
      locked.status = 'in_review'
      locked.current_step = locked.rejected_step || 0
      locked.rejected_at = null
      locked.step_started_at = stamp
      await _log(locked, { step: locked.current_step, action: 'resubmit', actor, user, note })
      if (locked.already_paid) {
        if (locked.fund_id) await lock_fund(locked.fund_id) // before the bills, as everywhere else
        await _claim_bills(uploads, locked.uuid)
      }
      await _store_files(locked, uploads, actor, stored, locked.already_paid)
      locked.version += 1
      await save_request(locked)
      await audit({
        actor: user, action: 'approval.request.resubmitted', target: locked, target_type: 'OfficialRequest',
        changes: { round: locked.round, step: locked.current_step, files: uploads.length },
      })
      on_commit(async () => _notify_step(locked, {
        title: `${OfficialRequest_code(locked)} trình lại lần ${locked.round}`, body: py_slice(note, 200),
        key: `approval-step:${locked.uuid}:${locked.round}:${locked.current_step}`,
      }))
      await auto_advance(locked, user, on_commit)
      return locked
    })
  } catch (e) {
    for (const key of stored) await delete_stored_file(key)
    throw e
  }
}

export async function cancel(o: { user: User; request: Pick<Req, 'uuid'>; expected_version?: number | null }): Promise<Req> {
  const { user, request } = o
  const actor = await get_actor_employee(user) as Employee
  return atomic(async () => {
    const locked = await _locked(request, o.expected_version)
    if (locked.requester_id !== actor.uuid) throw permissionDenied('Chỉ người tạo được huỷ yêu cầu.')
    if (locked.advance_for_id) throw permissionDenied('Tạm ứng tự tạo không tự huỷ được. Sếp duyệt quyết, hoặc nó tự đóng cùng đơn chờ chi.')
    if (locked.status !== 'in_review' && locked.status !== 'rejected') throw Conflict('Yêu cầu đã kết thúc.')
    if (locked.mismatch_pending) throw Conflict(MISMATCH_PENDING)
    await _cancel(locked, user, actor)
    await close_advance(locked, user, actor)
    return locked
  })
}

async function _cancel(locked: Req, user: User, actor: Employee, changes: Record<string, unknown> = {}): Promise<void> {
  await _log(locked, { step: locked.current_step, action: 'cancel', actor, user })
  locked.status = 'cancelled'
  locked.closed_at = nowIso()
  locked.version += 1
  await save_request(locked)
  await audit({
    actor: user, action: 'approval.request.cancelled', target: locked, target_type: 'OfficialRequest',
    changes: { step: locked.current_step, round: locked.round, ...changes },
  })
}

// ---------------------------------------------------------------- khoản định kỳ (ADR-0210)
export const RECURRING_DAYS_BEFORE = 5
const RECURRING_APPROVED = 'Khoản định kỳ đã duyệt.'
const RECURRING_FROM = `FROM approval_domain_recurring c JOIN approval_domain_officialrequest r ON r.uuid = c.source_request_id
  LEFT JOIN rewards_domain_fund f ON f.uuid = r.fund_id WHERE c.stopped_at IS NULL AND r.status = 'approved'`

async function _insert_recurring(source: Req, period: RepeatPeriod): Promise<string> {
  const uuid = randomUUID(), anchor = String(source.due_date).slice(0, 10)
  await currentDb().query(
    `INSERT INTO approval_domain_recurring (created_at, updated_at, uuid, source_request_id, period, anchor_date, next_due)
     VALUES ($1, $1, $2, $3, $4, $5, $6)`, [nowIso(), uuid, source.uuid, period, anchor, next_period(anchor, anchor, period)])
  return uuid
}

/** What was really paid for the newest period paid so far; the first request is always one of them. */
async function _last_paid(recurring_uuid: string): Promise<number> {
  return Number((await currentDb().query<{ paid_amount: string | number }>(
    `SELECT paid_amount FROM approval_domain_officialrequest WHERE recurring_id = $1 AND status = 'approved'
      ORDER BY due_date DESC LIMIT 1`, [recurring_uuid])).rows[0].paid_amount)
}

export interface RecurringRow { uuid: string; title: string; period: RepeatPeriod; amount: number; next_due: string; requester: Employee; can_stop: boolean }
/** Those already running that this person sees, the nearest first. */
export async function recurring_list(user: User): Promise<RecurringRow[]> {
  const actor = await get_actor_employee(user) as Employee
  const scope = await access.recurring_scope(user)
  const items = (await currentDb().query<Recurring>(`SELECT c.* ${RECURRING_FROM} AND ${scope.where} ORDER BY c.next_due, c.created_at`, scope.params)).rows
  const out: RecurringRow[] = []
  for (const item of items) {
    const source = (await get_request(item.source_request_id))!
    out.push({
      uuid: item.uuid, title: await OfficialRequest_title(source), period: item.period, amount: await _last_paid(item.uuid), next_due: String(item.next_due).slice(0, 10),
      requester: await OfficialRequest_requester(source), can_stop: await access.can_stop_recurring(source, actor.uuid),
    })
  }
  return out
}

const lock_recurring = async (uuid: string) => (await currentDb().query<Recurring>('SELECT * FROM approval_domain_recurring WHERE uuid = $1 FOR UPDATE', [uuid])).rows[0]

async function _stop(item: Recurring, source: Req, by: Employee | null, user: User | null): Promise<void> {
  await currentDb().query('UPDATE approval_domain_recurring SET stopped_at = $2, updated_at = $2, stopped_by_id = $3 WHERE uuid = $1', [item.uuid, nowIso(), by?.uuid ?? null])
  await audit({
    actor: user, action: 'approval.recurring.stopped', target: source, target_type: 'OfficialRequest',
    changes: { recurring_uuid: item.uuid, code: OfficialRequest_code(source), period: item.period, next_due: String(item.next_due).slice(0, 10), reason: by ? 'by_hand' : 'requester_left' },
  })
}

/** No more periods are made; the requests already made stay as they are. There is no way back. */
export async function stop_recurring(o: { user: User; uuid: string }): Promise<void> {
  const actor = await get_actor_employee(o.user) as Employee
  await atomic(async () => {
    const scope = await access.recurring_scope(o.user)
    const seen = await currentDb().query(`SELECT 1 ${RECURRING_FROM} AND ${scope.where} AND c.uuid = $${scope.params.length + 1}`, [...scope.params, o.uuid])
    if (!seen.rows.length) throw notFound('Không tìm thấy khoản định kỳ đang chạy.')
    const item = await lock_recurring(o.uuid)
    if (!item || item.stopped_at) throw Conflict('Khoản này đã dừng.')
    const source = (await get_request(item.source_request_id))!
    if (!(await access.can_stop_recurring(source, actor.uuid))) throw permissionDenied('Chỉ người tạo, người chi hoặc Sếp duyệt được dừng khoản này.')
    await _stop(item, source, actor, o.user)
  })
}

const days_before = (day: string, days: number) => new Date(Date.parse(`${day}T00:00:00Z`) - days * 86_400_000).toISOString().slice(0, 10)

/** Makes the request of the next period when it is time. Whether one was made: there may be another one due already. */
async function _make_period(recurring_uuid: string, today: string): Promise<boolean> {
  return with_on_commit(async on_commit => {
    const db = currentDb()
    const item = await lock_recurring(recurring_uuid)
    if (!item || item.stopped_at) return false
    const due = String(item.next_due).slice(0, 10)
    if (days_before(due, RECURRING_DAYS_BEFORE) > today) return false
    const source = (await get_request(item.source_request_id))!
    const requester = await OfficialRequest_requester(source)
    if (!access.ACTIVE.has(requester.employment_status)) {
      await _stop(item, source, null, null)
      on_commit(async () => _notify(await access.position_holders('director'), {
        title: `Đã dừng khoản định kỳ ${OfficialRequest_code(source)}`, body: `${await OfficialRequest_title(source)} · ${requester.display_name} không còn làm việc.`,
        request: source, key: `approval-recurring-stopped:${item.uuid}`,
      }))
      return false
    }
    const user = requester.identity_user_id ? { id: requester.identity_user_id } as User : null
    if (source.fund_id) await lock_fund(source.fund_id) // before the number, as in create_request
    const usable = (await fund_rows({ keeper: true })).some(f => f.uuid === source.fund_id)
    const top = (await db.query<{ top: number | null }>('SELECT MAX(number) AS top FROM approval_domain_officialrequest')).rows[0].top
    const stamp = nowIso(), last = OfficialRequest_last_step(source)
    const made = new_request({
      number: (top || 0) + 1, kind: source.kind, requester_id: requester.uuid, requester, requester_team_id: source.requester_team_id, content: source.content,
      amount: await _last_paid(item.uuid), due_date: due, fund_id: source.fund_id, recipient_id: source.recipient_id, beneficiary_team_id: source.beneficiary_team_id,
      beneficiary_company: source.beneficiary_company, has_vat: source.has_vat, recurring_id: item.uuid,
      sent_at: stamp, step_started_at: stamp, current_step: last, furthest_step: last, // hr_pay is the last step of every purchase
    })
    await insert_request(made)
    for (let step = 0; step < last; step++) await _log(made, { step, action: 'skip', actor: requester, user, note: RECURRING_APPROVED })
    await db.query('UPDATE approval_domain_recurring SET next_due = $2, updated_at = $3 WHERE uuid = $1',
      [item.uuid, next_period(String(item.anchor_date).slice(0, 10), due, item.period), stamp])
    await audit({
      actor: user, action: 'approval.request.created', target: made, target_type: 'OfficialRequest',
      changes: { code: OfficialRequest_code(made), kind: made.kind, amount: made.amount, fund_uuid: made.fund_id, recurring_uuid: item.uuid, due_date: due },
    })
    on_commit(async () => {
      const code = OfficialRequest_code(made), title = await OfficialRequest_title(made)
      await _notify_step(made, { title: `${code} chờ bạn: ${OfficialRequest_current_label(made)}`, body: title, key: `approval-step:${made.uuid}:1:${last}` })
      if (!(await access.step_holder_ids(made)).includes(requester.uuid)) {
        await _notify([requester.uuid], { title: `${code} tạo cho kỳ ${dmy(due)}`, body: title, request: made, key: `approval-recurring:${made.uuid}` })
      }
      if (!usable) {
        await _notify(await access.position_holders('director'), {
          title: `${code}: quỹ không dùng được`, body: `${title} · khoản định kỳ đang chờ chi.`, request: made, key: `approval-recurring-fund:${made.uuid}`,
        })
      }
    })
    await auto_advance(made, user, on_commit)
    return true
  })
}

/** Every period due within 5 days, also those missed while the worker was down. One khoản that fails does not hold the others. */
export async function make_recurring_requests(at: Date = now()): Promise<{ created: number; failed: number }> {
  const today = localDate(at)
  const ids = (await currentDb().query<{ uuid: string }>(
    `SELECT c.uuid ${RECURRING_FROM} AND c.next_due - ${RECURRING_DAYS_BEFORE} <= $1::date ORDER BY c.next_due, c.created_at`, [today])).rows.map(r => r.uuid)
  let created = 0, failed = 0
  for (const uuid of ids) {
    for (let attempt = 0; ;) {
      try {
        if (!(await _make_period(uuid, today))) break
        created += 1
        attempt = 0
      } catch (e) {
        if (isIntegrityError(e) && ++attempt < 3) continue // the number was taken meanwhile
        failed += 1
        console.error(JSON.stringify({ logger: 'mrerp.approvals', level: 'ERROR', message: 'Recurring request failed', recurring_uuid: uuid, error: String((e as Error)?.message ?? e) }))
        break
      }
    }
  }
  return { created, failed }
}

/** User-confirmed 20/11/2026: the Admin (superuser) deletes a request for good: the request, its decisions,
 * its file records, the stored evidence files and its ERP notifications. Only an audit line remains. */
export async function delete_request(o: { user: User; request: Pick<Req, 'uuid'>; reason: string; expected_version?: number | null }): Promise<number> {
  const { user, request } = o
  const actor = await get_actor_employee(user) as Employee
  if (!user.is_superuser) throw permissionDenied('Chỉ Admin được xoá yêu cầu.')
  const reason = py_strip(o.reason || '')
  if (!reason) throw validationError({ reason: 'Ghi lý do xoá.' })
  let count = 0
  await with_on_commit(async on_commit => {
    const db = currentDb()
    const locked = await _locked(request, o.expected_version)
    const keys = (await db.query<{ storage_key: string }>(
      'SELECT storage_key FROM approval_domain_requestfile WHERE request_id = $1 ORDER BY round, created_at', [locked.uuid])).rows.map(x => x.storage_key)
    const requester = await OfficialRequest_requester(locked)
    await audit({
      actor: user, action: 'approval.request.deleted', target: locked, target_type: 'OfficialRequest',
      changes: {
        code: OfficialRequest_code(locked), status: locked.status, requester: requester.employee_code,
        files: keys.length, reason: py_slice(reason, 1000), by: actor.employee_code,
      },
    })
    if ((await db.query('SELECT 1 FROM approval_domain_officialrequest WHERE parent_id = $1 LIMIT 1', [locked.uuid])).rows.length) {
      throw validationError({ reason: 'Chủ trương này đã có đề nghị thanh toán. Xoá đề nghị thanh toán trước.' })
    }
    await close_advance(locked, user, actor)
    await db.query("DELETE FROM dashboard_domain_notification WHERE target_type = 'approval' AND target_uuid = $1", [locked.uuid])
    locked.chosen_quote_id = null
    await save_request(locked, ['chosen_quote_id'])
    // locked.delete(): decisions, quotes, file records and stand-ins cascade.
    await db.query('DELETE FROM approval_domain_requeststandin WHERE request_id = $1', [locked.uuid])
    await db.query('DELETE FROM approval_domain_requestdecision WHERE request_id = $1', [locked.uuid])
    await db.query('DELETE FROM approval_domain_requestquote WHERE request_id = $1', [locked.uuid])
    await db.query('DELETE FROM approval_domain_requestfile WHERE request_id = $1', [locked.uuid])
    await db.query('DELETE FROM approval_domain_officialrequest WHERE uuid = $1', [locked.uuid])
    // Stored files go only once the database change is committed.
    on_commit(async () => { for (const key of keys) await delete_stored_file(key) })
    count = keys.length
  })
  return count
}

// ---------------------------------------------------------------- settings
export async function set_positions(o: {
  user: User; treasurers: string[] | null | undefined; payment_accountant: string | null | undefined; chief_accountant: string | null | undefined
  assistants: string[] | null | undefined; general_accountant?: string | null; purchase_head?: string | null; director?: string | null; hr_buyer?: string | null
}): Promise<void> {
  const { user } = o
  if (!(await access.can_manage_settings(user))) throw permissionDenied('Chỉ CEO hoặc Admin được đổi người duyệt.')
  const treasurers = [...new Set(o.treasurers || [])]
  if (treasurers.length > ApprovalPosition.MAX_TREASURERS) throw validationError({ treasurers: 'Tối đa 2 Thủ quỹ.' })
  const wanted: Record<string, string[]> = {
    treasurer: treasurers,
    payment_accountant: o.payment_accountant ? [o.payment_accountant] : [],
    chief_accountant: o.chief_accountant ? [o.chief_accountant] : [],
    ceo_assistant: [...new Set(o.assistants || [])],
    general_accountant: o.general_accountant ? [o.general_accountant] : [],
    purchase_head: o.purchase_head ? [o.purchase_head] : [],
    director: o.director ? [o.director] : [],
    hr_buyer: o.hr_buyer ? [o.hr_buyer] : [],
  }
  const ids = [...new Set(Object.values(wanted).flat())]
  const found = new Map((await access._usable({ pks: ids })).map(e => [e.uuid, e]))
  const missing = ids.filter(pk => !found.has(pk))
  if (missing.length) throw validationError({ employees: 'Nhân sự không còn hợp lệ hoặc chưa có tài khoản.' })
  const { ACCOUNTANT } = await import('../people_domain/job_titles.js')
  for (const position of ApprovalPosition.ACCOUNTING) {
    for (const pk of wanted[position]) {
      if (found.get(pk)!.job_title !== ACCOUNTANT) {
        throw validationError({ [position]: `${ApprovalPosition.Position[position]} phải có chức danh "${ACCOUNTANT}" trong hồ sơ ERP.` })
      }
    }
  }
  await atomic(async () => {
    const db = currentDb()
    const before: Record<string, string[]> = {}
    for (const p of Object.keys(wanted)) {
      before[p] = (await db.query<{ code: string }>(
        `SELECT e.employee_code AS code FROM approval_domain_approvalposition p JOIN people_domain_employee e ON e.uuid = p.employee_id
         WHERE p.position = $1 ORDER BY p.position, p.created_at`, [p])).rows.map(x => x.code)
    }
    await db.query('DELETE FROM approval_domain_approvalposition')
    for (const [position, values] of Object.entries(wanted)) {
      for (const pk of values) {
        const stamp = nowIso()
        await db.query(
          'INSERT INTO approval_domain_approvalposition (created_at, updated_at, uuid, position, employee_id) VALUES ($1, $2, $3, $4, $5)',
          [stamp, stamp, randomUUID(), position, pk])
      }
    }
    const after: Record<string, string[]> = {}
    for (const [p, values] of Object.entries(wanted)) after[p] = values.map(pk => found.get(pk)!.employee_code)
    const actor = await get_actor_employee(user)
    await audit({ actor: user, action: 'approval.positions.changed', target: actor, target_type: 'Employee', changes: { before, after } })
  })
}

export async function save_resource_type(o: { user: User; code?: unknown; name?: unknown; is_active?: unknown; instance?: ResourceType | null }): Promise<ResourceType> {
  const { user } = o
  if (!(await access.can_manage_settings(user))) throw permissionDenied('Chỉ CEO hoặc Admin được sửa loại tài nguyên.')
  return atomic(async () => {
    const db = currentDb()
    let instance = o.instance ?? null
    if (instance === null) {
      if (o.name !== undefined && o.name !== null && typeof o.name !== 'string') throw new TypeError("'name' has no attribute 'strip'")
      const name = py_strip((o.name as string) || '')
      if (!name) throw validationError({ name: 'Nhập tên loại tài nguyên.' })
      const code = slugify(py_bool(o.code) ? o.code : name).slice(0, 40) || null
      if (!code || (await db.query('SELECT 1 FROM approval_domain_resourcetype WHERE code = $1 LIMIT 1', [code])).rows.length) {
        throw validationError({ code: 'Mã loại tài nguyên đã có hoặc không hợp lệ.' })
      }
      const m = (await db.query<{ m: number | null }>('SELECT MAX(sort) AS m FROM approval_domain_resourcetype')).rows[0].m
      const stamp = nowIso()
      instance = (await db.query<ResourceType>(
        `INSERT INTO approval_domain_resourcetype (created_at, updated_at, uuid, code, name, is_active, sort) VALUES ($1, $2, $3, $4, $5, true, $6) RETURNING *`,
        [stamp, stamp, randomUUID(), code, py_slice(name, 80), (m || 0) + 10])).rows[0]
    } else {
      if (o.name !== undefined && o.name !== null) {
        if (typeof o.name !== 'string') throw new TypeError("'name' has no attribute 'strip'")
        instance.name = py_slice(py_strip(o.name), 80) || instance.name
      }
      if (o.is_active !== undefined && o.is_active !== null) instance.is_active = py_bool(o.is_active)
      instance = (await db.query<ResourceType>(
        'UPDATE approval_domain_resourcetype SET code = $2, name = $3, is_active = $4, sort = $5, updated_at = $6 WHERE uuid = $1 RETURNING *',
        [instance.uuid, instance.code, instance.name, instance.is_active, instance.sort, nowIso()])).rows[0]
    }
    await audit({
      actor: user, action: 'approval.resource_type.saved', target: instance!, target_type: 'ResourceType',
      changes: { code: instance!.code, active: instance!.is_active },
    })
    return instance!
  })
}

/** ADR-0100: item groups of Duyệt chủ trương and their buyer. CEO and Admin only. */
export async function save_category(o: {
  user: User; name?: string | null; buyer_uuid?: string | null; is_active?: boolean | null; instance?: PurchaseCategory | null; clear_buyer?: boolean
}): Promise<PurchaseCategory> {
  const { user } = o
  if (!(await access.can_manage_settings(user))) throw permissionDenied('Chỉ CEO hoặc Admin được sửa nhóm hàng.')
  let buyer: Employee | null = null
  if (o.buyer_uuid) {
    buyer = (await access._usable({ pks: [o.buyer_uuid] }))[0] ?? null
    if (!buyer) throw validationError({ buyer_uuid: 'Người phụ trách không hợp lệ hoặc chưa có tài khoản.' })
  }
  return atomic(async () => {
    const db = currentDb()
    let instance = o.instance ?? null
    if (instance === null) {
      const name = py_slice(py_strip(o.name || ''), 80)
      if (!name) throw validationError({ name: 'Nhập tên nhóm hàng.' })
      if ((await db.query('SELECT 1 FROM approval_domain_purchasecategory WHERE UPPER(name::text) = UPPER($1) LIMIT 1', [name])).rows.length) {
        throw validationError({ name: 'Nhóm hàng này đã có.' })
      }
      const m = (await db.query<{ m: number | null }>('SELECT MAX(sort) AS m FROM approval_domain_purchasecategory')).rows[0].m
      const stamp = nowIso()
      instance = (await db.query<PurchaseCategory>(
        `INSERT INTO approval_domain_purchasecategory (created_at, updated_at, uuid, name, is_active, sort, buyer_id)
         VALUES ($1, $2, $3, $4, true, $5, $6) RETURNING *`,
        [stamp, stamp, randomUUID(), name, (m || 0) + 10, buyer ? buyer.uuid : null])).rows[0]
      instance.buyer = buyer
    } else {
      if (o.name !== null && o.name !== undefined && py_strip(o.name)) {
        if ((await db.query('SELECT 1 FROM approval_domain_purchasecategory WHERE UPPER(name::text) = UPPER($1) AND NOT (uuid = $2) LIMIT 1',
          [py_strip(o.name), instance.uuid])).rows.length) {
          throw validationError({ name: 'Nhóm hàng này đã có.' })
        }
        instance.name = py_slice(py_strip(o.name), 80)
      }
      if (buyer !== null || o.clear_buyer) {
        instance.buyer_id = buyer ? buyer.uuid : null
        instance.buyer = buyer
      }
      if (o.is_active !== null && o.is_active !== undefined) instance.is_active = !!o.is_active
      const keep = instance.buyer
      instance = (await db.query<PurchaseCategory>(
        'UPDATE approval_domain_purchasecategory SET name = $2, is_active = $3, sort = $4, buyer_id = $5, updated_at = $6 WHERE uuid = $1 RETURNING *',
        [instance.uuid, instance.name, instance.is_active, instance.sort, instance.buyer_id, nowIso()])).rows[0]
      instance.buyer = keep
    }
    let buyer_row = instance.buyer
    if (buyer_row === undefined) {
      buyer_row = instance.buyer_id ? (await db.query<Employee>('SELECT * FROM people_domain_employee WHERE uuid = $1', [instance.buyer_id])).rows[0] ?? null : null
      instance.buyer = buyer_row
    }
    await audit({
      actor: user, action: 'approval.category.saved', target: instance, target_type: 'PurchaseCategory',
      changes: { name: instance.name, buyer: instance.buyer_id ? buyer_row!.employee_code : null, active: instance.is_active },
    })
    return instance
  })
}

export async function delegate_today(o: { user: User; delegate_uuid: string }): Promise<CeoDelegation> {
  const { user } = o
  if (!(await access.can_delegate(user))) throw permissionDenied('Chỉ CEO được uỷ quyền.')
  const actor = await get_actor_employee(user) as Employee
  const delegate = (await access._usable({ pks: [o.delegate_uuid], exclude: [actor.uuid] }))[0] ?? null
  if (!delegate) throw validationError({ delegate_uuid: 'Người nhận không hợp lệ.' })
  const item = await atomic(async () => {
    const db = currentDb()
    const today = localDate(now())
    await db.query('UPDATE approval_domain_ceodelegation SET revoked_at = $2 WHERE day = $1 AND revoked_at IS NULL', [today, nowIso()])
    const stamp = nowIso()
    const row = (await db.query<CeoDelegation>(
      `INSERT INTO approval_domain_ceodelegation (created_at, updated_at, uuid, day, revoked_at, created_by_id, delegate_id)
       VALUES ($1, $2, $3, $4, NULL, $5, $6) RETURNING *`, [stamp, stamp, randomUUID(), localDate(now()), actor.uuid, delegate.uuid])).rows[0]
    row.day = String(row.day).slice(0, 10)
    await audit({
      actor: user, action: 'approval.delegation.created', target: row, target_type: 'CeoDelegation',
      changes: { delegate: delegate.employee_code, day: row.day },
    })
    return row
  })
  const notify = await notify_fn()
  await notify({
    recipient: delegate, kind: 'approval', title: 'CEO uỷ quyền duyệt hôm nay',
    body: `Bạn duyệt bước CEO tới 23:59 ngày ${item.day.slice(8, 10)}/${item.day.slice(5, 7)}.`,
    target_type: 'approval', deduplication_key: `approval-delegation:${item.uuid}`,
  })
  return item
}

export async function revoke_delegation(o: { user: User }): Promise<void> {
  const { user } = o
  if (!(await access.can_delegate(user))) throw permissionDenied('Chỉ CEO được thu hồi uỷ quyền.')
  await atomic(async () => {
    const db = currentDb()
    const items = (await db.query<CeoDelegation>(
      'SELECT * FROM approval_domain_ceodelegation WHERE day = $1 AND revoked_at IS NULL ORDER BY day DESC, created_at DESC FOR UPDATE',
      [localDate(now())])).rows
    for (const item of items) {
      const stamp = nowIso()
      item.revoked_at = stamp
      item.updated_at = stamp
      await db.query('UPDATE approval_domain_ceodelegation SET revoked_at = $2, updated_at = $3 WHERE uuid = $1', [item.uuid, stamp, stamp])
      await audit({
        actor: user, action: 'approval.delegation.revoked', target: item, target_type: 'CeoDelegation',
        changes: { day: String(item.day).slice(0, 10) },
      })
    }
  })
}

// ---------------------------------------------------------------- archive zip
/** `requests`: a SQL subquery returning the uuids of the requests (Django `request__in=requests`). */
export async function build_zip(o: { user: User; requests: { sql: string; params: unknown[] } }): Promise<Buffer> {
  const { user, requests } = o
  const db = currentDb()
  const n = requests.params.length
  const files = (await db.query<RequestFile & { number: number }>(
    `SELECT f.*, r.number FROM approval_domain_requestfile f JOIN approval_domain_officialrequest r ON r.uuid = f.request_id
     WHERE f.request_id IN (${requests.sql}) ORDER BY r.number, f.round, f.created_at LIMIT $${n + 1}`,
    [...requests.params, ZIP_MAX_FILES + 1])).rows
  if (!files.length) throw notFound('Không có tệp bằng chứng trong kỳ này.')
  if (files.length > ZIP_MAX_FILES) throw validationError({ files: `Kỳ này có hơn ${ZIP_MAX_FILES} tệp. Chọn kỳ nhỏ hơn.` })
  let media = resolve(settings().MEDIA_ROOT)
  try { media = realpathSync(media) } catch { /* keep the absolute path */ }
  const archive = new JSZip()
  const used = new Set<string>()
  for (const item of files) {
    let path = resolve(join(media, item.storage_key))
    try { path = realpathSync(path) } catch { /* missing: skipped below */ }
    let isFile = false
    try { isFile = statSync(path).isFile() } catch { isFile = false }
    if (!path.startsWith(media.endsWith(sep) ? media : media + sep) || !isFile) continue
    const code = OfficialRequest_code(item)
    let name = `${code}/${item.original_name}`
    while (used.has(name)) {
      name = `${code}/${item.round}-${item.original_name}`
      if (used.has(name)) name = `${code}/${item.uuid.replace(/-/g, '').slice(0, 6)}-${item.original_name}`
    }
    used.add(name)
    archive.file(name, await readFile(path), { createFolders: false })
  }
  const handle = await archive.generateAsync({ type: 'nodebuffer', compression: 'DEFLATE' })
  await audit({
    actor: user, action: 'approval.archive.zip_downloaded', target: await get_actor_employee(user), target_type: 'Employee',
    changes: { files: files.length },
  })
  return handle
}

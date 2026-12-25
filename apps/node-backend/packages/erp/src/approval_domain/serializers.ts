// Port of approval_domain/serializers.py.
// Read side: the plain dicts views return (person, category, linked, summary, detail, positions_view, sla_used).
// Those dicts hold raw datetimes in Python, rendered by DRF's JSONEncoder: database datetimes (UTC) become
// isoformat with "Z", local ones (add_working_minutes) "+07:00", dates "YYYY-MM-DD".
// Write side: each input serializer is an object with validate(data) -> validated_data (throws the DRF 400 like
// is_valid(raise_exception=True)). File fields are read by the views from ctx.files.
import {
  type AuthUser, type Errors, MSG, boolField, charField, choiceField, currentDb, dateField, intField, listField, now, uuidField, validationError,
} from '@mrerp/core'
import type { Employee } from '../platform/identity.js'
import { get_actor_employee } from '../people_domain/access.js'
import { ACCOUNTANT } from '../people_domain/job_titles.js'
import { can_manage_funds } from '../rewards_domain/funds.js'
import * as access from './access.js'
import {
  ApprovalPosition, MAX_QUOTES, OfficialRequest, type OfficialRequest as Req, OfficialRequest_category, OfficialRequest_code,
  OfficialRequest_current_key, OfficialRequest_current_label, OfficialRequest_get_group_display, OfficialRequest_get_kind_display, OfficialRequest_parent,
  OfficialRequest_refusable_at, OfficialRequest_requester, OfficialRequest_requester_team, OfficialRequest_resource_type, OfficialRequest_returnable_at,
  OfficialRequest_status_text, OfficialRequest_step_label_at, OfficialRequest_step_labels, OfficialRequest_title,
  OFFICIAL_REQUEST_KIND_CHOICES, is_new_flow, type PurchaseCategory, REPEAT_PERIODS, type RepeatPeriod, type RequestDecision as Decision, type RequestFile, RequestFile_is_image,
  type RequestQuote, type ResourceType, SIGNERS, type Signer,
} from './models.js'
import { readable_for } from './views.js' // circular, used only inside detail()
import { LIMIT_MINUTES, REMIND_EVERY_MINUTES, type When, add_working_minutes, iso_utc, working_minutes } from './worktime.js'

type User = AuthUser
const R = OfficialRequest

export const DECISION_CHOICES: [string, string][] = [['approve', 'Đồng ý'], ['reject', 'Từ chối / trả về'], ['refuse', 'Không duyệt']]

export interface Person { uuid: string; code: string; name: string }

export function person(employee: Employee | null | undefined): Person | null {
  if (employee == null) return null
  return { uuid: String(employee.uuid), code: employee.employee_code, name: employee.display_name || employee.employee_code }
}

async function employee_by_pk(pk: string | null | undefined): Promise<Employee | null> {
  if (!pk) return null
  return (await currentDb().query<Employee>('SELECT * FROM people_domain_employee WHERE uuid = $1', [pk])).rows[0] ?? null
}

/** Employee.objects.filter(pk__in=ids).order_by("employee_code") */
async function employees_in(ids: string[]): Promise<Employee[]> {
  if (!ids.length) return []
  return (await currentDb().query<Employee>('SELECT * FROM people_domain_employee WHERE uuid = ANY($1::uuid[]) ORDER BY employee_code', [ids])).rows
}

/** ResourceTypeSerializer(item).data */
export function ResourceTypeSerializer(item: ResourceType) {
  return { uuid: String(item.uuid), code: item.code, name: item.name, is_active: item.is_active, sort: item.sort }
}

/** category(item): loads the buyer unless preloaded. */
export async function category(item: PurchaseCategory | null | undefined) {
  if (!item) return null
  const buyer = item.buyer !== undefined ? item.buyer : await employee_by_pk(item.buyer_id)
  return { uuid: String(item.uuid), name: item.name, buyer: person(buyer), is_active: item.is_active }
}

export async function _decision(item: Decision, request: Req) {
  const actor = item.actor !== undefined ? item.actor : await employee_by_pk(item.actor_id)
  return {
    round: item.round, step: item.step, step_label: OfficialRequest_step_label_at(request, item.step), action: item.action, via: item.via,
    delegation_day: item.delegation_day, actor: person(actor), note: item.note, created_at: iso_utc(item.created_at),
  }
}

export function _file(item: RequestFile) {
  return {
    uuid: String(item.uuid), name: item.original_name, size: item.size, content_type: item.content_type, round: item.round,
    is_bill: !!item.is_bill,
    download_url: `/api/v1/approvals/files/${item.uuid}/download/`,
    preview_url: RequestFile_is_image(item) ? `/api/v1/approvals/files/${item.uuid}/preview/` : null,
  }
}

export async function linked(item: Req) {
  return {
    uuid: String(item.uuid), code: OfficialRequest_code(item), title: await OfficialRequest_title(item), amount: item.amount,
    status: item.status, status_label: OfficialRequest_status_text(item),
  }
}

export async function summary(item: Req, file_count: number | null = null) {
  const title = await OfficialRequest_title(item)
  const resource_type = item.resource_type_id ? await OfficialRequest_resource_type(item) : null
  const cat = item.category_id ? await OfficialRequest_category(item) : null
  const parent = item.parent_id ? await OfficialRequest_parent(item) : null
  const requester = await OfficialRequest_requester(item)
  const team = item.requester_team_id ? await OfficialRequest_requester_team(item) : null
  let count = file_count
  if (count === null || count === undefined) {
    count = Number((await currentDb().query<{ n: number }>('SELECT count(*)::int AS n FROM approval_domain_requestfile WHERE request_id = $1', [item.uuid])).rows[0].n)
  }
  return {
    uuid: String(item.uuid), code: OfficialRequest_code(item), title, kind: item.kind, kind_label: OfficialRequest_get_kind_display(item),
    group: item.group, group_label: item.group ? OfficialRequest_get_group_display(item) : null,
    resource_type: resource_type ? ResourceTypeSerializer(resource_type) : null,
    quantity: item.quantity, amount: item.amount, due_date: item.due_date, level: item.level, content: item.content,
    category_name: cat ? cat.name : null, parent_code: parent ? OfficialRequest_code(parent) : null,
    step_key: OfficialRequest_current_key(item),
    requester: person(requester), team_name: team ? team.name : null,
    status: item.status, status_label: OfficialRequest_status_text(item), current_step: item.current_step,
    step_label: OfficialRequest_current_label(item), round: item.round, rejected_step: item.rejected_step,
    sent_at: iso_utc(item.sent_at), closed_at: iso_utc(item.closed_at), version: item.version,
    file_count: count, already_paid: !!item.already_paid, signer: item.signer ?? null,
  }
}

export async function sla_used(item: Req, at: When | null = null): Promise<number> {
  const current = at ?? now()
  const end = item.closed_at ?? (item.status === 'rejected' ? item.rejected_at : current)
  return Math.max(0, (await working_minutes(item.sent_at, end)) - item.paused_minutes)
}

export async function detail(item: Req, user: User) {
  const actor = await get_actor_employee(user) as Employee
  const data: Record<string, unknown> = await summary(item)
  const db = currentDb()
  const decisions = (await db.query<Decision>(
    'SELECT * FROM approval_domain_requestdecision WHERE request_id = $1 ORDER BY created_at', [item.uuid])).rows
  const open_ = item.status === 'in_review'
  const actor_ids = open_ ? await access.step_actor_ids(item) : []
  const mine = open_ ? await access.decided_by(item, actor.uuid) : null
  const blocked = !!(open_ && !item.mismatch_pending && !actor_ids.includes(actor.uuid) && actor.uuid !== item.requester_id
    && (await access.role_holders(item, item.current_step)).includes(actor.uuid)
    && decisions.some(d => d.actor_id === actor.uuid && d.action === 'approve' && d.step !== item.current_step))
  let next_at: string | null = null
  if (open_) {
    const done = await working_minutes(item.step_started_at, now())
    next_at = await add_working_minutes(item.step_started_at, (Math.floor(done / REMIND_EVERY_MINUTES) + 1) * REMIND_EVERY_MINUTES)
  }
  const { _skip_reason, fund_choices, has_open_advance, short_fund } = await import('./services.js')
  const labels = OfficialRequest_step_labels(item)
  if (item.mismatch_pending) labels[item.current_step] = OfficialRequest_current_label(item)
  // Later steps of an open request that will be skipped (e.g. a CEO's own request skips the CEO step), with the reason.
  const skips: (string | null)[] = []
  for (let step = 0; step < labels.length; step++) {
    skips.push(open_ && step > item.current_step ? ((await _skip_reason(item, step)) ?? null) : null)
  }
  const can = !!(open_ && await access.can_decide(user, item))
  const quotes = (await db.query<RequestQuote>(
    'SELECT * FROM approval_domain_requestquote WHERE request_id = $1 ORDER BY created_at', [item.uuid])).rows
  for (const q of quotes) {
    q.file = q.file_id ? (await db.query<RequestFile>('SELECT * FROM approval_domain_requestfile WHERE uuid = $1', [q.file_id])).rows[0] ?? null : null
  }
  const payments = item.kind === 'purchase'
    ? (await db.query<Req>(`SELECT * FROM approval_domain_officialrequest WHERE parent_id = $1 ORDER BY ${R.ORDERING}`, [item.uuid])).rows
    : []
  const files = (await db.query<RequestFile>(
    'SELECT * FROM approval_domain_requestfile WHERE request_id = $1 ORDER BY round, created_at', [item.uuid])).rows
  const decisionData = []
  for (const d of decisions) decisionData.push(await _decision(d, item))
  const step_actors: (Person | null)[][] = []
  for (let step = 0; step < labels.length; step++) {
    step_actors.push(open_ && step > item.current_step && !skips[step]
      ? (await employees_in(await access.step_actor_ids(item, step))).map(person) : [])
  }
  const cat = item.category_id ? await OfficialRequest_category(item) : null
  const parent = item.parent_id ? await OfficialRequest_parent(item) : null
  const paymentData = []
  for (const x of payments) paymentData.push(await linked(x))
  const current_key = OfficialRequest_current_key(item)
  const fundRow = item.fund_id
    ? (await db.query<{ uuid: string; name: string; amount: string | number; role: string; keeper_id: string | null }>(
      'SELECT uuid, name, amount, role, keeper_id FROM rewards_domain_fund WHERE uuid = $1', [item.fund_id])).rows[0] ?? null
    : null
  const beneficiaryTeam = item.beneficiary_team_id
    ? (await db.query<{ name: string }>('SELECT name FROM people_domain_team WHERE uuid = $1', [item.beneficiary_team_id])).rows[0]
    : undefined
  // The money left is told only to those who see the fund in the Quỹ tab, as in fund_choices.
  const seesFund = !!fundRow && (fundRow.keeper_id === actor.uuid || await can_manage_funds(actor))
  const sourceFundRow = item.kind === 'advance' && item.status === 'approved'
    ? (await db.query<{ uuid: string; name: string }>(
      `SELECT f.uuid, f.name FROM rewards_domain_fundentry e JOIN rewards_domain_fund f ON f.uuid = e.fund_id
        WHERE e.request_id = $1 AND e.kind = 'advance_out' LIMIT 1`, [item.uuid])).rows[0] ?? null
    : null
  // ADR-0204: the newest tạm ứng the app made for this purchase, and the purchase a tạm ứng was made for.
  const advance = (await db.query<Req>(
    'SELECT * FROM approval_domain_officialrequest WHERE advance_for_id = $1 ORDER BY number DESC LIMIT 1', [item.uuid])).rows[0]
  const advanceFor = item.advance_for_id
    ? (await db.query<Req>('SELECT * FROM approval_domain_officialrequest WHERE uuid = $1', [item.advance_for_id])).rows[0]
    : undefined
  // Whether the reader may open the linked request: the same rule as opening it.
  const linkedIds = [advance, advanceFor].flatMap(r => (r ? [r.uuid] : []))
  const openable = new Set<string>()
  if (linkedIds.length) {
    const q = await readable_for(user)
    const rows = (await db.query<{ uuid: string }>(
      `SELECT r.uuid FROM approval_domain_officialrequest r WHERE (${q.where}) AND r.uuid = ANY($${q.params.length + 1}::uuid[])`, [...q.params, linkedIds])).rows
    for (const row of rows) openable.add(row.uuid)
  }
  // ADR-0203: HCNS chooses the fund of Khoản khác, Sếp duyệt the one a tạm ứng is taken from.
  const fundChoices = can && item.kind === 'buy_other' && current_key === 'hr_check' ? await fund_choices(actor, { root: false })
    : can && item.kind === 'advance' && current_key === 'boss' ? await fund_choices(actor, { except: item.fund_id })
    : undefined
  Object.assign(data, {
    files: files.map(_file),
    decisions: decisionData,
    actors: (await employees_in(actor_ids)).map(person),
    can_decide: can,
    can_resubmit: item.status === 'rejected' && item.requester_id === actor.uuid,
    can_cancel: !item.mismatch_pending && (item.status === 'in_review' || item.status === 'rejected') && item.requester_id === actor.uuid && !item.advance_for_id,
    can_delete: !!user.is_superuser,
    can_return: !!(can && !item.advance_for_id && OfficialRequest_returnable_at(item, item.current_step)),
    can_refuse: !!(can && ((item.kind === 'purchase' && current_key === 'ceo') || (is_new_flow(item) && OfficialRequest_refusable_at(item, item.current_step)))),
    can_add_quote: !!(can && current_key === 'buyer' && quotes.length < MAX_QUOTES),
    can_pay: !!(item.kind === 'purchase' && item.status === 'approved' && item.requester_id === actor.uuid
      && !payments.some(x => x.status !== 'cancelled' && x.status !== 'refused')),
    step_labels: labels,
    // Who would decide each later step of an open request; the current step is in "actors".
    step_skips: skips,
    step_actors,
    step_started_at: open_ ? iso_utc(item.step_started_at) : null,
    category: cat ? await category(cat) : null,
    parent: parent ? await linked(parent) : null,
    payments: paymentData,
    quotes: quotes.map(q => ({
      uuid: String(q.uuid), vendor: q.vendor, description: q.description, price: q.price,
      file: q.file_id && q.file ? _file(q.file) : null, chosen: q.uuid === item.chosen_quote_id,
    })),
    max_quotes: MAX_QUOTES,
    voucher_no: item.voucher_no,
    paid_amount: item.paid_amount ?? null,
    mismatch: item.mismatch_reason ? {
      pending: item.mismatch_pending, reason: item.mismatch_reason, difference: Number(item.paid_amount) - Number(item.amount),
      by: person(await employee_by_pk(item.mismatch_by_id)),
    } : null,
    mismatch_return_note: item.mismatch_return_note ?? null,
    repeat: item.recurring_id
      ? (await db.query<{ period: RepeatPeriod }>('SELECT period FROM approval_domain_recurring WHERE uuid = $1', [item.recurring_id])).rows[0]?.period ?? null : null,
    recipient: person(await employee_by_pk(item.recipient_id)),
    beneficiary_name: item.beneficiary_company ? 'Toàn công ty' : beneficiaryTeam?.name ?? null,
    has_vat: item.has_vat ?? null,
    fund: fundRow ? { uuid: fundRow.uuid, name: fundRow.name, amount: seesFund ? Number(fundRow.amount) : null, root: fundRow.role === 'root' } : null,
    source_fund: sourceFundRow,
    advance: advance ? { uuid: advance.uuid, code: OfficialRequest_code(advance), amount: advance.amount, status: advance.status, can_open: openable.has(advance.uuid) } : null,
    advance_for: advanceFor ? { uuid: advanceFor.uuid, code: OfficialRequest_code(advanceFor), can_open: openable.has(advanceFor.uuid) } : null,
    can_request_advance: can && !item.mismatch_pending && current_key === 'hr_pay' && !(await has_open_advance(item)) && (await short_fund(item, false)) !== null,
    ...(fundChoices !== undefined ? { fund_choices: fundChoices } : {}),
    my_decision: mine ? await _decision(mine, item) : null,
    blocked_by_other_step: blocked,
    sla_used_minutes: await sla_used(item), sla_limit_minutes: LIMIT_MINUTES, next_reminder_at: next_at,
  })
  return data
}

/** Whether a request of the old flows (purchase, payment, legacy) can still move: being decided, sent back, or an approved
 *  purchase that can still get its Đề nghị thanh toán (same rule as can_pay, whoever created it). */
async function old_flow_open(): Promise<boolean> {
  const old = OFFICIAL_REQUEST_KIND_CHOICES.map(([kind]) => kind).filter(kind => !is_new_flow({ kind }))
  return (await currentDb().query<{ open: boolean }>(
    `SELECT EXISTS (SELECT 1 FROM approval_domain_officialrequest r WHERE r.kind = ANY($1::text[]) AND (r.status IN ('in_review', 'rejected')
       OR (r.kind = 'purchase' AND r.status = 'approved' AND NOT EXISTS (
         SELECT 1 FROM approval_domain_officialrequest p WHERE p.parent_id = r.uuid AND p.status NOT IN ('cancelled', 'refused'))))) AS open`, [old])).rows[0].open
}

export async function positions_view(_user: User | null = null) {
  const db = currentDb()
  const holders: Record<string, (Person | null)[]> = {}
  for (const p of ApprovalPosition.POSITION_VALUES) holders[p] = []
  const rows = (await db.query<Employee & { position: string }>(
    `SELECT e.*, p.position FROM approval_domain_approvalposition p JOIN people_domain_employee e ON e.uuid = p.employee_id
     ORDER BY p.position, p.created_at`)).rows
  for (const item of rows) (holders[item.position] ??= []).push(person(item))
  const delegation = await access.delegation_today()
  const candidates = await access._usable()
  return {
    treasurers: holders.treasurer, payment_accountant: (holders.payment_accountant.length ? holders.payment_accountant : [null])[0],
    chief_accountant: (holders.chief_accountant.length ? holders.chief_accountant : [null])[0], assistants: holders.ceo_assistant,
    general_accountant: (holders.general_accountant.length ? holders.general_accountant : [null])[0],
    purchase_head: (holders.purchase_head.length ? holders.purchase_head : [null])[0],
    director: (holders.director.length ? holders.director : [null])[0],
    hr_buyer: (holders.hr_buyer.length ? holders.hr_buyer : [null])[0],
    ceo: (await employees_in(await access.ceo_ids())).map(person),
    candidates: candidates.map(person),
    accountant_candidates: candidates.filter(e => e.job_title === ACCOUNTANT).map(person),
    old_flow_open: await old_flow_open(),
    delegation: delegation ? { day: delegation.day, delegate: person(delegation.delegate) } : null,
  }
}

// ---------------------------------------------------------------- input serializers

function raise(errors: Errors) {
  if (Object.keys(errors).length) throw validationError(errors)
}

/** BlankUUIDField: multipart forms send an empty box as "": read it as not chosen (prod 27/11). */
function blankUuidField(data: any, name: string, errors: Errors, o: { required?: boolean; allowNull?: boolean } = {}) {
  if (data != null && typeof data === 'object' && data[name] === '') return null
  return uuidField(data, name, errors, o)
}

function put(out: Record<string, unknown>, name: string, value: unknown) {
  if (value !== undefined) out[name] = value
}

/** ListField(child=UUIDField(), max_length=n) */
function uuidList(data: any, name: string, errors: Errors, o: { required?: boolean; max?: number }) {
  const value = listField(data, name, errors, (v, i, errs) => uuidField({ [i]: v }, String(i), errs), { required: o.required })
  if (value && o.max !== undefined && value.length > o.max) {
    errors[name] = [MSG['ListField.max_length'].replace('{max_length}', String(o.max))]
    return undefined
  }
  return value
}

export const CategoryWriteSerializer = {
  validate(data: any) {
    const errors: Errors = {}, out: Record<string, unknown> = {}
    put(out, 'name', charField(data, 'name', errors, { required: false, maxLength: 80 }))
    put(out, 'buyer_uuid', uuidField(data, 'buyer_uuid', errors, { required: false, allowNull: true }))
    put(out, 'is_active', boolField(data, 'is_active', errors, { required: false }))
    raise(errors)
    return out as { name?: string; buyer_uuid?: string | null; is_active?: boolean }
  },
}

export const QuoteCreateSerializer = {
  /** `file` (write-only FileField) is read by the view from ctx.files. */
  validate(data: any) {
    const errors: Errors = {}, out: Record<string, unknown> = {}
    put(out, 'vendor', charField(data, 'vendor', errors, { maxLength: 120 }))
    put(out, 'description', charField(data, 'description', errors, { required: false, allowBlank: true, maxLength: 240 }))
    put(out, 'price', intField(data, 'price', errors, { min: 1, max: 10_000_000_000_000 }))
    put(out, 'expected_version', intField(data, 'expected_version', errors, { required: false }))
    raise(errors)
    return out as { vendor: string; description?: string; price: number; expected_version?: number }
  },
}

export const RequestCreateSerializer = {
  /** `files` (write-only ListField of files) is read by the view from ctx.files. */
  validate(data: any) {
    const errors: Errors = {}, out: Record<string, unknown> = {}
    put(out, 'kind', choiceField(data, 'kind', errors, Object.keys(R.Kind)))
    put(out, 'category', blankUuidField(data, 'category', errors, { required: false, allowNull: true }))
    put(out, 'parent', blankUuidField(data, 'parent', errors, { required: false, allowNull: true }))
    put(out, 'group', choiceField(data, 'group', errors, Object.keys(R.Group), { required: false, allowNull: true, allowBlank: true }))
    put(out, 'resource_type', charField(data, 'resource_type', errors, { required: false, allowBlank: true, maxLength: 40 }))
    put(out, 'quantity', intField(data, 'quantity', errors, { required: false, allowNull: true, min: 1, max: 100000 }))
    put(out, 'amount', intField(data, 'amount', errors, { required: false, allowNull: true, min: 1, max: 10_000_000_000_000 }))
    put(out, 'due_date', dateField(data, 'due_date', errors, { required: false, allowNull: true }))
    put(out, 'level', choiceField(data, 'level', errors, Object.keys(R.Level), { required: false, allowNull: true, allowBlank: true }))
    put(out, 'content', charField(data, 'content', errors, { required: false, allowBlank: true, maxLength: 4000 }))
    put(out, 'stand_in', blankUuidField(data, 'stand_in', errors, { required: false, allowNull: true }))
    put(out, 'handlers', charField(data, 'handlers', errors, { required: false, allowBlank: true, maxLength: 4000 }))
    put(out, 'fund_uuid', blankUuidField(data, 'fund_uuid', errors, { required: false, allowNull: true }))
    put(out, 'already_paid', boolField(data, 'already_paid', errors, { required: false }))
    put(out, 'signer', choiceField(data, 'signer', errors, SIGNERS, { required: false, allowNull: true, allowBlank: true }))
    put(out, 'recipient', blankUuidField(data, 'recipient', errors, { required: false, allowNull: true }))
    put(out, 'beneficiary', charField(data, 'beneficiary', errors, { required: false, allowNull: true, allowBlank: true, maxLength: 40 }))
    put(out, 'repeat', choiceField(data, 'repeat', errors, REPEAT_PERIODS, { required: false, allowNull: true, allowBlank: true }))
    put(out, 'has_vat', boolField(data, 'has_vat', errors, { required: false, allowNull: true }))
    raise(errors)
    return out as {
      kind: string; category?: string | null; parent?: string | null; group?: string | null; resource_type?: string; quantity?: number | null
      amount?: number | null; due_date?: string | null; level?: string | null; content?: string; stand_in?: string | null; handlers?: string
      fund_uuid?: string | null; already_paid?: boolean; signer?: Signer | null
      recipient?: string | null; beneficiary?: string | null; has_vat?: boolean | null; repeat?: RepeatPeriod | '' | null
    }
  },
}

export const DecideSerializer = {
  validate(data: any) {
    const errors: Errors = {}, out: Record<string, unknown> = {}
    put(out, 'decision', charField(data, 'decision', errors, { maxLength: 10 }))  // validated in services.decide
    put(out, 'quote', uuidField(data, 'quote', errors, { required: false, allowNull: true }))
    put(out, 'voucher_no', charField(data, 'voucher_no', errors, { required: false, allowBlank: true, maxLength: 60 }))
    put(out, 'confirm_lock', boolField(data, 'confirm_lock', errors, { required: false, default: false }))
    put(out, 'note', charField(data, 'note', errors, { required: false, allowBlank: true, maxLength: 2000 }))
    put(out, 'paid_amount', intField(data, 'paid_amount', errors, { required: false, allowNull: true, min: 1, max: 10_000_000_000_000 }))
    put(out, 'mismatch_reason', charField(data, 'mismatch_reason', errors, { required: false, allowNull: true, allowBlank: true, maxLength: 500 }))
    put(out, 'fund_uuid', blankUuidField(data, 'fund_uuid', errors, { required: false, allowNull: true }))
    put(out, 'expected_version', intField(data, 'expected_version', errors, { required: false }))
    raise(errors)
    return out as { decision: string; quote?: string | null; voucher_no?: string; confirm_lock: boolean; note?: string; paid_amount?: number | null; mismatch_reason?: string | null; fund_uuid?: string | null; expected_version?: number }
  },
}

export const ResubmitSerializer = {
  /** `files` is read by the view from ctx.files. */
  validate(data: any) {
    const errors: Errors = {}, out: Record<string, unknown> = {}
    put(out, 'note', charField(data, 'note', errors, { maxLength: 2000 }))
    put(out, 'expected_version', intField(data, 'expected_version', errors, { required: false }))
    raise(errors)
    return out as { note: string; expected_version?: number }
  },
}

export const VersionSerializer = {
  validate(data: any) {
    const errors: Errors = {}, out: Record<string, unknown> = {}
    put(out, 'expected_version', intField(data, 'expected_version', errors, { required: false }))
    raise(errors)
    return out as { expected_version?: number }
  },
}

export const DeleteSerializer = {
  validate(data: any) {
    const errors: Errors = {}, out: Record<string, unknown> = {}
    put(out, 'reason', charField(data, 'reason', errors, { maxLength: 1000, allowBlank: true }))
    put(out, 'expected_version', intField(data, 'expected_version', errors, { required: false }))
    raise(errors)
    return out as { reason: string; expected_version?: number }
  },
}

export const PositionsSerializer = {
  validate(data: any) {
    const errors: Errors = {}, out: Record<string, unknown> = {}
    put(out, 'treasurers', uuidList(data, 'treasurers', errors, { required: false, max: 2 }))
    put(out, 'payment_accountant', uuidField(data, 'payment_accountant', errors, { allowNull: true }))
    put(out, 'chief_accountant', uuidField(data, 'chief_accountant', errors, { allowNull: true }))
    put(out, 'assistants', uuidList(data, 'assistants', errors, { required: false }))
    put(out, 'general_accountant', uuidField(data, 'general_accountant', errors, { allowNull: true, required: false }))
    put(out, 'purchase_head', uuidField(data, 'purchase_head', errors, { allowNull: true, required: false }))
    put(out, 'director', uuidField(data, 'director', errors, { allowNull: true, required: false }))
    put(out, 'hr_buyer', uuidField(data, 'hr_buyer', errors, { allowNull: true, required: false }))
    raise(errors)
    return out as {
      treasurers?: string[]; payment_accountant: string | null; chief_accountant: string | null; assistants?: string[]
      general_accountant?: string | null; purchase_head?: string | null; director?: string | null; hr_buyer?: string | null
    }
  },
}

export const DelegationSerializer = {
  validate(data: any) {
    const errors: Errors = {}, out: Record<string, unknown> = {}
    put(out, 'delegate_uuid', uuidField(data, 'delegate_uuid', errors))
    raise(errors)
    return out as { delegate_uuid: string }
  },
}

// Response-only serializers (OfficialRequestSerializer, OfficialRequestDetailSerializer, FormOptionsSerializer,
// PositionsViewSerializer, ArchiveSerializer, RouteStepSerializer, PaymentRowSerializer, MissingStepSerializer,
// PersonSerializer, CategorySerializer, RequestFileSerializer, DecisionSerializer, LinkedRequestSerializer,
// QuoteSerializer) only describe the OpenAPI schema in Python; the dict builders above produce the JSON.

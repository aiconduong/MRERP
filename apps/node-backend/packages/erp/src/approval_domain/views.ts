// Port of approval_domain/views.py (ADR-0093 Yêu cầu chính thức). Same paths (see urls.ts), JSON, status codes and
// messages as Django. Querysets are SQL conditions on approval_domain_officialrequest aliased `r`.
import {
  type AuthUser, type Ctx, type UploadedFile, currentDb, defineView, localDate, noContent, notFound, now, pageWindow, permissionDenied, rawResponse,
  respond, validationError,
} from '@mrerp/core'
import { FileNotFoundError, content_disposition_header, protected_file_response } from '../config/file_storage.js'
import { get_actor_employee } from '../people_domain/access.js'
import type { Employee } from '../platform/identity.js'
import * as access from './access.js'
import * as services from './services.js'
import {
  BUY_KINDS, FLOWS, OfficialRequest, type OfficialRequest as Req, OfficialRequest_key_at, OfficialRequest_last_step, OfficialRequest_step_label_at,
  type PurchaseCategory, type RequestFile, RequestFile_is_image, type ResourceType, SIGNERS, type Signer,
} from './models.js'
import {
  CategoryWriteSerializer, DecideSerializer, DelegationSerializer, DeleteSerializer, PositionsSerializer, QuoteCreateSerializer,
  RequestCreateSerializer, ResourceTypeSerializer, ResubmitSerializer, VersionSerializer, category, detail, linked, person, positions_view, summary,
} from './serializers.js'

type User = AuthUser
const R = OfficialRequest
const ORDERING = 'r.sent_at DESC, r.number DESC'

export const LOCK_STEP = FLOWS.payment.map(([key]) => key).indexOf('lock')

const DJANGO_404 = '<!doctype html>\n<html lang="en">\n<head>\n  <title>Not Found</title>\n</head>\n<body>\n  <h1>Not Found</h1><p>The requested resource was not found on this server.</p>\n</body>\n</html>\n'
const html404 = () => rawResponse(404, DJANGO_404, 'text/html; charset=utf-8')

const user_of = (ctx: Ctx) => ctx.user as User

// ---------------------------------------------------------------- query helpers
export interface Query { where: string; params: unknown[] }

/** Re-number $n placeholders of a condition by `offset`. */
const shift = (where: string, offset: number) => (offset ? where.replace(/\$(\d+)/g, (_, n) => `$${Number(n) + offset}`) : where)

/** q AND cond, where cond uses $1.. for its own params. */
function and(q: Query, cond: string, params: unknown[] = []): Query {
  return { where: `(${q.where}) AND (${shift(cond, q.params.length)})`, params: [...q.params, ...params] }
}

async function rows_of(q: Query, order = ORDERING, extra = ''): Promise<Req[]> {
  return (await currentDb().query<Req>(`SELECT r.* FROM approval_domain_officialrequest r WHERE ${q.where} ORDER BY ${order}${extra}`, q.params)).rows
}

/** Open requests the caller can decide now (covers a CEO delegate who otherwise sees nothing). */
/** Requests waiting for this person. Their own only where access.decides_own lets them act on it. */
export async function actionable_ids(user: User): Promise<string[]> {
  const actor = await get_actor_employee(user) as Employee
  const ids: string[] = []
  const items = await rows_of({ where: "r.status = 'in_review'", params: [] })
  for (const item of items) {
    if (item.requester_id === actor.uuid && !access.decides_own(item, OfficialRequest_key_at(item, item.current_step))) continue
    if ((await access.step_actor_ids(item)).includes(actor.uuid) && !(await access.decided_by(item, actor.uuid))) ids.push(item.uuid)
  }
  return ids
}

export async function visible_for(user: User): Promise<Query> {
  const base = await access.visible_queryset(user)
  const extra = await actionable_ids(user)
  if (!extra.length) return base
  return { where: `((${base.where}) OR r.uuid = ANY($${base.params.length + 1}::uuid[]))`, params: [...base.params, extra] }
}

/** Detail and files: what the caller may see in lists, plus the whole archive for the finance group. */
export async function readable_for(user: User): Promise<Query> {
  const actor = await get_actor_employee(user) as Employee
  if (await access.is_finance(user, actor)) return { where: 'TRUE', params: [] }
  return visible_for(user)
}

export function _files(ctx: Ctx): UploadedFile[] {
  return ctx.files.filter(f => f.field === 'files')
}

/** request.data without some keys (QueryDict items(): the last value of each key). */
function data_without(ctx: Ctx, key: string): Record<string, unknown> {
  const data = ctx.data && typeof ctx.data === 'object' && !Array.isArray(ctx.data) ? ctx.data : {}
  return Object.fromEntries(Object.entries(data).filter(([k]) => k !== key))
}

/** GenericAPIView.get_object(): 404 outside readable_for(user). */
async function get_object(ctx: Ctx): Promise<Req> {
  const pk = services.py_uuid(ctx.params.pk)
  const q = await readable_for(user_of(ctx))
  if (pk === null) throw notFound()
  const item = (await rows_of(and(q, 'r.uuid = $1', [pk]))).at(0)
  if (!item) throw notFound()
  return item
}

async function reload(pk: string): Promise<Req> {
  return (await currentDb().query<Req>('SELECT * FROM approval_domain_officialrequest WHERE uuid = $1', [pk])).rows[0]
}

// ---------------------------------------------------------------- OfficialRequestViewSet
const lookup_ok = (ctx: Ctx) => !ctx.params.pk.includes('.')

export const OfficialRequestList = defineView({
  async get(ctx) {
    const user = user_of(ctx)
    const actor = await get_actor_employee(user) as Employee
    const scope = ctx.query.scope ?? 'all'
    let q: Query, order = ORDERING
    if (scope === 'todo') {
      const ids = await actionable_ids(user)
      q = { where: "(r.uuid = ANY($1::uuid[]) OR (r.requester_id = $2 AND r.status = 'rejected'))", params: [ids, actor.uuid] }
      order = 'r.due_date ASC, r.sent_at ASC'
    } else if (scope === 'mine') {
      q = { where: 'r.requester_id = $1', params: [actor.uuid] }
    } else {
      q = await visible_for(user)
    }
    const db = currentDb()
    const count = Number((await db.query<{ n: number }>(`SELECT count(*)::int AS n FROM approval_domain_officialrequest r WHERE ${q.where}`, q.params)).rows[0].n)
    const page = pageWindow({ absoluteUrl: ctx.absoluteUrl(), query: ctx.query }, count)
    const items = (await db.query<Req & { n_files: number }>(
      `SELECT r.*, (SELECT count(DISTINCT f.uuid)::int FROM approval_domain_requestfile f WHERE f.request_id = r.uuid) AS n_files
       FROM approval_domain_officialrequest r WHERE ${q.where} ORDER BY ${order} LIMIT ${page.limit} OFFSET ${page.offset}`, q.params)).rows
    const results = []
    for (const item of items) results.push(await summary(item, Number(item.n_files)))
    return page.body(results)
  },
  async post(ctx) {
    const user = user_of(ctx)
    const v = RequestCreateSerializer.validate(data_without(ctx, 'files'))
    const clean = Object.fromEntries(Object.entries(v).filter(([, x]) => x !== null && x !== undefined && x !== '')) as typeof v
    const item = await services.create_request({ user, data: clean, uploads: _files(ctx) })
    return respond(201, await detail(await reload(item.uuid), user))
  },
})

export const OfficialRequestDetail = defineView({
  async get(ctx) {
    if (!lookup_ok(ctx)) return html404()
    return detail(await get_object(ctx), user_of(ctx))
  },
})

export const OfficialRequestDecide = defineView({
  async post(ctx) {
    if (!lookup_ok(ctx)) return html404()
    const user = user_of(ctx)
    const item = await get_object(ctx)
    const v = DecideSerializer.validate(data_without(ctx, 'files'))
    const updated = await services.decide({
      user, request: item, decision: v.decision, note: v.note ?? '', expected_version: v.expected_version ?? null, quote: v.quote ?? null,
      voucher_no: v.voucher_no ?? '', confirm_lock: v.confirm_lock ?? false, paid_amount: v.paid_amount ?? null, mismatch_reason: v.mismatch_reason ?? '', fund_uuid: v.fund_uuid ?? null, uploads: _files(ctx),
    })
    return detail(updated, user)
  },
})

export const OfficialRequestResubmit = defineView({
  async post(ctx) {
    if (!lookup_ok(ctx)) return html404()
    const user = user_of(ctx)
    const item = await get_object(ctx)
    const v = ResubmitSerializer.validate(data_without(ctx, 'files'))
    const updated = await services.resubmit({ user, request: item, note: v.note, uploads: _files(ctx), expected_version: v.expected_version ?? null })
    return detail(updated, user)
  },
})

export const OfficialRequestCancel = defineView({
  async post(ctx) {
    if (!lookup_ok(ctx)) return html404()
    const user = user_of(ctx)
    const item = await get_object(ctx)
    const v = VersionSerializer.validate(ctx.data)
    const updated = await services.cancel({ user, request: item, expected_version: v.expected_version ?? null })
    return detail(updated, user)
  },
})

/** ADR-0204: the payer asks Sếp duyệt for the money the fund lacks. */
export const OfficialRequestAdvance = defineView({
  async post(ctx) {
    if (!lookup_ok(ctx)) return html404()
    const user = user_of(ctx)
    const item = await get_object(ctx)
    const v = VersionSerializer.validate(ctx.data)
    await services.request_advance({ user, request: item, expected_version: v.expected_version ?? null })
    return detail(await reload(item.uuid), user)
  },
})

/** ADR-0100: the buyer of the item group adds a quote (max 3) at the quoting step. */
export const OfficialRequestAddQuote = defineView({
  async post(ctx) {
    if (!lookup_ok(ctx)) return html404()
    const user = user_of(ctx)
    const item = await get_object(ctx)
    const v = QuoteCreateSerializer.validate(data_without(ctx, 'file'))
    const upload = ctx.files.filter(f => f.field === 'file').at(-1) ?? null
    const [updated] = await services.add_quote({
      user, request: item, vendor: v.vendor, description: v.description ?? '', price: v.price, upload, expected_version: v.expected_version ?? null,
    })
    return detail(await reload(updated.uuid), user)
  },
})

export const OfficialRequestRemoveQuote = defineView({
  async post(ctx) {
    if (!lookup_ok(ctx) || !/^[0-9a-f-]+$/.test(ctx.params.quote_uuid)) return html404()
    const user = user_of(ctx)
    const item = await get_object(ctx)
    const v = VersionSerializer.validate(ctx.data)
    const updated = await services.remove_quote({ user, request: item, quote_uuid: ctx.params.quote_uuid, expected_version: v.expected_version ?? null })
    return detail(await reload(updated.uuid), user)
  },
})

/** Admin only (20/11/2026): hide the request everywhere; the record stays for audit. */
export const OfficialRequestRemove = defineView({
  async post(ctx) {
    if (!lookup_ok(ctx)) return html404()
    const user = user_of(ctx)
    const item = await get_object(ctx)
    const v = DeleteSerializer.validate(ctx.data)
    await services.delete_request({ user, request: item, reason: v.reason, expected_version: v.expected_version ?? null })
    return noContent()
  },
})

/** ADR-0210: khoản định kỳ already running. */
export const RecurringListView = defineView({
  async get(ctx) {
    return { results: (await services.recurring_list(user_of(ctx))).map(r => ({ ...r, requester: person(r.requester) })) }
  },
})

export const RecurringStopView = defineView({
  async post(ctx) {
    await services.stop_recurring({ user: user_of(ctx), uuid: ctx.params.recurring_uuid })
    return noContent()
  },
})

/** DefaultRouter API root of this urlconf. */
export const ApprovalsRoot = defineView({
  get(ctx) {
    return { requests: `${ctx.secure ? 'https' : 'http'}://${ctx.host}/api/v1/approvals/requests/` }
  },
})

// ---------------------------------------------------------------- form options
export async function _route(probe: Req) {
  const route = []
  for (let step = 0; step <= OfficialRequest_last_step(probe); step++) {
    const skipped = (await services._skip_reason(probe, step)) !== null
    const ids = skipped ? [] : await access.step_actor_ids(probe, step)
    const people = ids.length
      ? (await currentDb().query<Employee>('SELECT * FROM people_domain_employee WHERE uuid = ANY($1::uuid[]) ORDER BY employee_code', [ids])).rows
      : []
    route.push({ step, key: OfficialRequest_key_at(probe, step), label: OfficialRequest_step_label_at(probe, step), skipped, people: people.map(person) })
  }
  return route
}

/** by_code: [int(t) if t.isdigit() else t for t in re.split(r"(\d+)", code.upper())] + [display_name], compared like Python lists. */
function by_code_key(e: Employee): (string | number)[] {
  const parts = (e.employee_code || '').toUpperCase().split(/(\d+)/)
  return [...parts.map(t => (/^\d+$/.test(t) ? Number(t) : t)), e.display_name]
}
function py_cmp(a: (string | number)[], b: (string | number)[]): number {
  for (let i = 0; i < Math.min(a.length, b.length); i++) {
    const x = a[i], y = b[i]
    if (x === y) continue
    if (typeof x !== typeof y) throw new TypeError("'<' not supported between instances of 'int' and 'str'")
    return x < y ? -1 : 1
  }
  return a.length - b.length
}

export const FormOptionsView = defineView({
  async get(ctx) {
    const user = user_of(ctx)
    const actor = await get_actor_employee(user) as Employee
    const db = currentDb()
    const team = actor.team_id ? (await db.query<{ uuid: string; name: string }>('SELECT * FROM people_domain_team WHERE uuid = $1', [actor.team_id])).rows[0] ?? null : null
    const probes: Record<string, Req> = {}
    for (const kind of [...R.CREATABLE, 'payment']) {
      probes[kind] = services.new_request({ kind, requester_id: actor.uuid, requester: actor, requester_team_id: actor.team_id, requester_team: team })
      probes[kind].fund_id = await services.role_fund_id(kind, actor)
    }
    const funds = await services.usable_funds_for(actor.uuid)
    const canBuyAdmin = await services.can_buy_admin(actor)
    const canAdvance = !(await access.position_holders('director')).includes(actor.uuid) && funds.length > 0
    const creatable = R.CREATABLE.filter(k => (k !== 'buy_admin' || canBuyAdmin) && (k !== 'advance' || canAdvance))
    const create_fund_choices: Record<string, services.FundChoice[]> = {}
    for (const kind of BUY_KINDS) {
      if (!creatable.includes(kind)) continue
      const rule = await services.fund_rule(kind, actor)
      if (rule.from === 'creator') create_fund_choices[kind] = await services.fund_choices(actor, { root: rule.root })
    }
    const limits: Record<string, number> = {}
    for (const k of BUY_KINDS) limits[k] = await services.limit_for(k, actor)
    const signer_options: Signer[] = []
    for (const signer of SIGNERS) if (!(await access.holds_signer(signer, actor.uuid))) signer_options.push(signer)
    const routes: Record<string, unknown> = {}
    for (const [kind, probe] of Object.entries(probes)) routes[kind] = await _route(probe)
    const missing: Record<string, string[]> = {}
    for (const [kind, probe] of Object.entries(probes)) missing[kind] = await services.missing_positions(probe)
    // User 27/11/2026: a step nobody can decide gets a picker; anyone working may be picked, never the creator.
    const missing_steps: Record<string, unknown> = {}
    for (const [kind, probe] of Object.entries(probes)) missing_steps[kind] = await services.missing_steps(probe, { probe: true })
    missing_steps.purchase_no_buyer = [{ key: 'buyer', label: FLOWS.purchase[1][1], text: services.MISSING.buyer }]
    // User 28/11/2026: "nên sắp xếp theo mã nhân sự từ 1 đến n" — MRE001, MRE002 … MRE010 (numbers as numbers).
    const usable = await access._usable({ exclude: [actor.uuid] })
    const keyed = usable.map(e => ({ e, k: by_code_key(e) }))
    keyed.sort((a, b) => py_cmp(a.k, b.k))
    const pickable = keyed.map(x => person(x.e))
    // User 01/12/2026: Đề nghị thanh toán shows every position of Cài đặt, filled with its holders, to pick from.
    const rows = await services.payment_defaults(probes.payment)
    const all_pks = [...new Set(Object.values(rows).flatMap(r => r.people))]
    const people_by_pk = new Map((all_pks.length
      ? (await db.query<Employee>('SELECT * FROM people_domain_employee WHERE uuid = ANY($1::uuid[])', [all_pks])).rows : []).map(e => [e.uuid, e]))
    const payment_rows = Object.entries(rows).sort((a, b) => a[1].step - b[1].step).map(([row, r]) => ({
      row, label: r.label, skipped: r.skipped, most: services.PAYMENT_ROWS[row][1],
      people: r.people.filter(pk => people_by_pk.has(pk)).map(pk => person(people_by_pk.get(pk))),
    }))
    const visible = await visible_for(user)
    const others = await db.query(
      `SELECT 1 FROM approval_domain_officialrequest r WHERE (${visible.where}) AND NOT (r.requester_id = $${visible.params.length + 1}) LIMIT 1`,
      [...visible.params, actor.uuid])
    const sees_others = others.rows.length > 0
    const rejected = Number((await db.query<{ n: number }>(
      "SELECT count(*)::int AS n FROM approval_domain_officialrequest WHERE requester_id = $1 AND status = 'rejected'", [actor.uuid])).rows[0].n)
    const todo = (await actionable_ids(user)).length + rejected
    const payable_rows = (await db.query<Req>(
      `SELECT r.* FROM approval_domain_officialrequest r WHERE r.kind = 'purchase' AND r.status = 'approved' AND r.requester_id = $1
       AND NOT EXISTS (SELECT 1 FROM approval_domain_officialrequest p WHERE p.parent_id = r.uuid AND p.status IN ('in_review', 'rejected', 'approved'))
       ORDER BY r.sent_at DESC`, [actor.uuid])).rows
    const payable = []
    for (const p of payable_rows) payable.push(await linked(p))
    let pending_lock = 0
    for (const item of await rows_of({ where: "r.kind = 'payment' AND r.status = 'in_review' AND r.current_step = $1", params: [LOCK_STEP] })) {
      if ((await access.step_actor_ids(item)).includes(actor.uuid)) pending_lock += 1
    }
    const resource_types = (await db.query<ResourceType>('SELECT * FROM approval_domain_resourcetype WHERE is_active ORDER BY sort, name')).rows
    const categories = (await db.query<PurchaseCategory>('SELECT * FROM approval_domain_purchasecategory WHERE is_active ORDER BY sort, name')).rows
    const teams = (await db.query<{ uuid: string; name: string }>('SELECT uuid, name FROM people_domain_team WHERE is_active ORDER BY name')).rows
    const category_data = []
    for (const c of categories) category_data.push(await category(c))
    return {
      creatable, limits, funds, create_fund_choices, signer_options,
      resource_types: resource_types.map(ResourceTypeSerializer),
      route: routes.general, missing: missing.general, routes, missing_by_kind: missing,
      missing_steps_by_kind: missing_steps, stand_in_people: pickable, payment_rows,
      categories: category_data, teams,
      payable, pending_lock,
      me: person(actor), team_uuid: actor.team_id ?? null, team_name: team ? team.name : null, stock_connected: false,
      can_view_archive: await access.is_finance(user, actor), can_manage_settings: await access.can_manage_settings(user),
      can_delegate: await access.can_delegate(user), todo_count: todo, sees_others,
    }
  },
})

// ---------------------------------------------------------------- files
export async function _file_for(ctx: Ctx, file_uuid: string): Promise<RequestFile> {
  const q = await readable_for(user_of(ctx))
  const item = (await currentDb().query<RequestFile>(
    `SELECT f.* FROM approval_domain_requestfile f WHERE f.uuid = $${q.params.length + 1}
     AND f.request_id IN (SELECT r.uuid FROM approval_domain_officialrequest r WHERE ${q.where}) ORDER BY f.round, f.created_at LIMIT 1`,
    [...q.params, file_uuid])).rows[0]
  if (!item) throw notFound()
  return item
}

export const FileDownloadView = defineView({
  async get(ctx) {
    const item = await _file_for(ctx, ctx.params.file_uuid)
    try {
      return await protected_file_response(item.storage_key, item.original_name, item.content_type)
    } catch (e) {
      if (e instanceof FileNotFoundError) throw notFound()
      throw e
    }
  },
})

export const FilePreviewView = defineView({
  async get(ctx) {
    const item = await _file_for(ctx, ctx.params.file_uuid)
    if (!RequestFile_is_image(item)) throw notFound()
    let response
    try {
      response = await protected_file_response(item.storage_key, item.original_name, item.content_type)
    } catch (e) {
      if (e instanceof FileNotFoundError) throw notFound()
      throw e
    }
    response.headers['content-disposition'] = 'inline'
    return response
  },
})

// ---------------------------------------------------------------- archive
/** sent_at in Asia/Bangkok (fixed +07:00) as a timestamp without time zone. */
const LOCAL_SENT = "(r.sent_at AT TIME ZONE 'UTC' + interval '7 hours')"

/** Python int(str): optional sign, digits with single underscores, surrounding whitespace. */
function py_int(raw: string): number {
  const s = raw.trim()
  if (!/^[+-]?\d+(_\d+)*$/.test(s)) throw new RangeError('invalid literal for int()')
  return Number(s.replace(/_/g, ''))
}

const month_days = (year: number, month: number) => {
  if (year < 1 || year > 9999) throw new RangeError('year out of range')
  return new Date(Date.UTC(year, month, 0)).getUTCDate()
}

/** Django icontains pattern: %value% with \ % _ escaped. */
const like = (value: string) => `%${value.replace(/\\/g, '\\\\').replace(/%/g, '\\%').replace(/_/g, '\\_')}%`

/** The filtered archive: `joins` when the search needs the employee/file/resource-type joins (as Django builds them). */
export interface ArchiveSql { joins: boolean; where: string; params: unknown[] }

const JOINS = `LEFT JOIN people_domain_employee e ON e.uuid = r.requester_id
  LEFT JOIN approval_domain_requestfile f ON f.request_id = r.uuid
  LEFT JOIN approval_domain_resourcetype rt ON rt.uuid = r.resource_type_id`

/** SELECT r.uuid of a filtered set (a subquery usable in IN (...)). */
const ids_sql = (s: ArchiveSql) => `SELECT r.uuid FROM approval_domain_officialrequest r ${s.joins ? JOINS : ''} WHERE ${s.where}`

export async function _archive_filter(ctx: Ctx) {
  const user = user_of(ctx)
  const qs = await access.archive_queryset(user)
  const params = ctx.query
  let year: number, month: number | null, day: number | null
  try {
    // date.today(): Django sets os.environ["TZ"] = TIME_ZONE (Asia/Bangkok) at start-up, so the local date is +07:00.
    year = py_int(params.year || localDate(now()).slice(0, 4))
    month = params.month ? py_int(params.month) : null
    day = params.day ? py_int(params.day) : null
    if ((month !== null && !(month >= 1 && month <= 12)) || (day !== null && (month === null || !(day >= 1 && day <= month_days(year, month))))) {
      throw new RangeError()
    }
  } catch {
    throw validationError({ period: 'Kỳ không hợp lệ.' })
  }
  if (year < 1 || year > 9999) throw new Error(`ValueError: year ${year} is out of range`)
  const p: unknown[] = [...qs.params]
  const add = (v: unknown) => { p.push(v); return `$${p.length}` }
  const conds = [`(${qs.where})`, `EXTRACT(YEAR FROM ${LOCAL_SENT}) = ${add(year)}`]
  if (month) conds.push(`EXTRACT(MONTH FROM ${LOCAL_SENT}) = ${add(month)}`)
  if (day) conds.push(`EXTRACT(DAY FROM ${LOCAL_SENT}) = ${add(day)}`)
  const st = params.status, q = (params.q || '').trim()
  if (st === 'open') conds.push("r.status IN ('in_review', 'rejected')")
  else if (st === 'approved' || st === 'cancelled' || st === 'refused') conds.push(`r.status = ${add(st)}`)
  let joins = false
  if (q) {
    joins = true
    let number = q.toUpperCase()
    if (number.startsWith('YC-')) number = number.slice(3)
    number = number.replace(/^0+/, '')
    const ors = [
      `UPPER(r.content::text) LIKE UPPER(${add(like(q))})`,
      `UPPER(e.display_name::text) LIKE UPPER(${add(like(q))})`,
      `UPPER(e.employee_code::text) = UPPER(${add(q)})`,
      `UPPER(f.original_name::text) LIKE UPPER(${add(like(q))})`,
      `UPPER(rt.name::text) LIKE UPPER(${add(like(q))})`,
    ]
    if (/^[0-9]+$/.test(number)) ors.push(`r.number = ${add(Number(number))}`)
    conds.push(`(${ors.join(' OR ')})`)
  }
  const period: ArchiveSql = { joins, where: conds.join(' AND '), params: p }
  const kind = params.kind
  const rows: ArchiveSql = kind !== undefined && kind in R.Kind
    ? { joins, where: `${period.where} AND r.kind = $${p.length + 1}`, params: [...p, kind] }
    : period
  return { qs, period, rows, year, month, day }
}

const num = (v: unknown) => (v === null || v === undefined ? null : Number(v))

export const ArchiveView = defineView({
  async get(ctx) {
    const { qs, period, rows, year, month } = await _archive_filter(ctx)
    const db = currentDb()
    const agg = async (s: ArchiveSql, cond: string, value: string) => {
      const r = (await db.query<{ count: number; amount: unknown }>(
        `SELECT count(r.uuid)::int AS count, SUM(r.amount) AS amount FROM approval_domain_officialrequest r
         WHERE r.uuid IN (${ids_sql(s)}) AND ${cond} = $${s.params.length + 1}`, [...s.params, value])).rows[0]
      return { count: Number(r.count), amount: num(r.amount) }
    }
    const by_kind = []
    for (const [k, label] of Object.entries(R.Kind)) by_kind.push({ kind: k, label, ...await agg(period, 'r.kind', k) })
    const money: ArchiveSql = { ...rows, where: `${rows.where} AND r.kind IN ('payment_request', 'payment_approval')` } // by group: old money kinds only
    const by_group = []
    for (const [g, label] of Object.entries(R.Group)) by_group.push({ group: g, label, ...await agg(money, 'r."group"', g) })
    const resources = (await db.query<{ code: string | null; name: string | null; quantity: unknown }>(
      `SELECT rt2.code, rt2.name, SUM(r.quantity) AS quantity FROM approval_domain_officialrequest r
       ${money.joins ? JOINS : ''} LEFT JOIN approval_domain_resourcetype rt2 ON rt2.uuid = r.resource_type_id
       WHERE ${money.where} AND r."group" = 'resource' GROUP BY rt2.code, rt2.name ORDER BY quantity DESC LIMIT 6`, money.params)).rows
    // Calendar: days of the month in month/day mode, months of the year in year mode. Tone marks open or refused items.
    const base = and(qs, `EXTRACT(YEAR FROM ${LOCAL_SENT}) = $1`, [year])
    const cells: { key: number; count: number; tone: string }[] = []
    if (month) {
      const days = (await db.query<{ d: number; n: number; bad: boolean; open: boolean }>(
        `SELECT EXTRACT(DAY FROM ${LOCAL_SENT})::int AS d, count(*)::int AS n,
                bool_or(r.status IN ('cancelled', 'refused', 'rejected')) AS bad, bool_or(r.status = 'in_review') AS open
         FROM approval_domain_officialrequest r WHERE ${base.where} AND EXTRACT(MONTH FROM ${LOCAL_SENT}) = $${base.params.length + 1}
         GROUP BY 1 ORDER BY 1`, [...base.params, month])).rows
      for (const d of days) {
        if (d.n) cells.push({ key: Number(d.d), count: Number(d.n), tone: d.bad ? 'bad' : d.open ? 'open' : 'ok' })
      }
    } else {
      const months = (await db.query<{ m: number; n: number }>(
        `SELECT EXTRACT(MONTH FROM ${LOCAL_SENT})::int AS m, count(*)::int AS n FROM approval_domain_officialrequest r
         WHERE ${base.where} GROUP BY 1 ORDER BY 1`, base.params)).rows
      for (const m of months) if (m.n) cells.push({ key: Number(m.m), count: Number(m.n), tone: 'ok' })
    }
    const items = rows.joins
      ? (await db.query<Req & { n_files: number }>(
        `SELECT r.*, count(DISTINCT f.uuid)::int AS n_files FROM approval_domain_officialrequest r ${JOINS}
         WHERE ${rows.where} GROUP BY r.uuid ORDER BY r.sent_at DESC LIMIT 501`, rows.params)).rows
      : (await db.query<Req & { n_files: number }>(
        `SELECT r.*, (SELECT count(DISTINCT f.uuid)::int FROM approval_domain_requestfile f WHERE f.request_id = r.uuid) AS n_files
         FROM approval_domain_officialrequest r WHERE ${rows.where} ORDER BY r.sent_at DESC LIMIT 501`, rows.params)).rows
    const years = new Set((await db.query<{ y: number }>(
      `SELECT DISTINCT EXTRACT(YEAR FROM ${LOCAL_SENT})::int AS y FROM approval_domain_officialrequest r WHERE ${qs.where}`, qs.params)).rows.map(x => Number(x.y)))
    years.add(year)
    const results = []
    for (const i of items.slice(0, 500)) results.push(await summary(i, Number(i.n_files)))
    return {
      summary: {
        by_kind, by_group,
        resources: resources.map(r => ({ code: r.code, name: r.name, quantity: num(r.quantity) })),
        years: [...years].sort((a, b) => a - b),
      },
      calendar: cells, results, truncated: items.length > 500,
    }
  },
})

export const ArchiveZipView = defineView({
  async get(ctx) {
    const { rows, year, month, day } = await _archive_filter(ctx)
    const handle = await services.build_zip({ user: user_of(ctx), requests: { sql: ids_sql(rows), params: rows.params } })
    const pad = (n: number) => String(n).padStart(2, '0')
    const name = `bang-chung-${year}${month ? `-${pad(month)}` : ''}${day ? `-${pad(day)}` : ''}.zip`
    return rawResponse(200, handle, 'application/zip', {
      'content-length': String(handle.length),
      'content-disposition': content_disposition_header(true, name),
      'cache-control': 'private, no-store',
    })
  },
})

// ---------------------------------------------------------------- settings
export const PositionsView = defineView({
  async get(ctx) {
    if (!(await access.can_manage_settings(user_of(ctx)))) throw permissionDenied('Chỉ CEO hoặc Admin được xem cài đặt người duyệt.')
    return positions_view(user_of(ctx))
  },
  async put(ctx) {
    const v = PositionsSerializer.validate(ctx.data)
    await services.set_positions({
      user: user_of(ctx), treasurers: v.treasurers ?? null, payment_accountant: v.payment_accountant ?? null, chief_accountant: v.chief_accountant ?? null,
      assistants: v.assistants ?? null, general_accountant: v.general_accountant ?? null, purchase_head: v.purchase_head ?? null, director: v.director ?? null, hr_buyer: v.hr_buyer ?? null,
    })
    return positions_view(user_of(ctx))
  },
})

const data_get = (ctx: Ctx, key: string): unknown => {
  const data = ctx.data
  if (data === null || typeof data !== 'object' || Array.isArray(data)) throw new TypeError("'list' object has no attribute 'get'")
  return data[key] ?? null
}

export const ResourceTypesView = defineView({
  async get(ctx) {
    if (!(await access.can_manage_settings(user_of(ctx)))) throw permissionDenied('Chỉ CEO hoặc Admin được sửa loại tài nguyên.')
    return (await currentDb().query<ResourceType>('SELECT * FROM approval_domain_resourcetype ORDER BY sort, name')).rows.map(ResourceTypeSerializer)
  },
  async post(ctx) {
    const item = await services.save_resource_type({ user: user_of(ctx), code: data_get(ctx, 'code'), name: data_get(ctx, 'name') })
    return respond(201, ResourceTypeSerializer(item))
  },
})

export const ResourceTypeDetailView = defineView({
  async patch(ctx) {
    if (!(await access.can_manage_settings(user_of(ctx)))) throw permissionDenied('Chỉ CEO hoặc Admin được sửa loại tài nguyên.')
    const found = (await currentDb().query<ResourceType>(
      'SELECT * FROM approval_domain_resourcetype WHERE uuid = $1 ORDER BY sort, name LIMIT 1', [ctx.params.type_uuid])).rows[0]
    if (!found) throw notFound()
    const item = await services.save_resource_type({ user: user_of(ctx), instance: found, name: data_get(ctx, 'name'), is_active: data_get(ctx, 'is_active') })
    return ResourceTypeSerializer(item)
  },
})

export const DelegationView = defineView({
  async post(ctx) {
    const v = DelegationSerializer.validate(ctx.data)
    await services.delegate_today({ user: user_of(ctx), delegate_uuid: v.delegate_uuid })
    return { delegation: (await positions_view(user_of(ctx))).delegation }
  },
  async delete(ctx) {
    await services.revoke_delegation({ user: user_of(ctx) })
    return noContent()
  },
})

/** ADR-0100: item groups of Duyệt chủ trương and who buys each. CEO and Admin. */
export const CategoriesView = defineView({
  async get(ctx) {
    if (!(await access.can_manage_settings(user_of(ctx)))) throw permissionDenied('Chỉ CEO hoặc Admin được sửa nhóm hàng.')
    const out = []
    for (const c of (await currentDb().query<PurchaseCategory>('SELECT * FROM approval_domain_purchasecategory ORDER BY sort, name')).rows) out.push(await category(c))
    return out
  },
  async post(ctx) {
    const v = CategoryWriteSerializer.validate(ctx.data)
    const item = await services.save_category({ user: user_of(ctx), name: v.name ?? null, buyer_uuid: v.buyer_uuid ?? null })
    return respond(201, await category(item))
  },
})

export const CategoryDetailView = defineView({
  async patch(ctx) {
    if (!(await access.can_manage_settings(user_of(ctx)))) throw permissionDenied('Chỉ CEO hoặc Admin được sửa nhóm hàng.')
    const found = (await currentDb().query<PurchaseCategory>(
      'SELECT * FROM approval_domain_purchasecategory WHERE uuid = $1 ORDER BY sort, name LIMIT 1', [ctx.params.category_uuid])).rows[0]
    if (!found) throw notFound()
    const v = CategoryWriteSerializer.validate(ctx.data)
    const item = await services.save_category({
      user: user_of(ctx), instance: found, name: v.name ?? null, buyer_uuid: v.buyer_uuid ?? null,
      is_active: v.is_active ?? null, clear_buyer: 'buyer_uuid' in v && v.buyer_uuid === null,
    })
    return category(item)
  },
})

// Port of recruitment_domain/serializers.py.
// Output serializers: `XSerializer.to_representation(row, context)` (+ `.many`); context is DRF's {request} where only
// request.user is read. Input serializers: `XSerializer.validate(data, opts)` returns validated_data (keys in field
// order, only the fields DRF would put there) or throws the DRF 400 ValidationError.
import {
  type Errors, MSG, type RequestUser, boolField, charField, choiceField, currentDb, dateField, drfDateTime, intField, localDate, now,
  uuidField, validationError,
} from '@mrerp/core'
import { domainToASCII } from 'node:url'
import { drfJsonDateTime } from '../../../core/src/extra/crm-facebook-helpers.js'
import { EmployeeHRSerializer } from '../people_domain/serializers.js'
import { account_username, normalize_employee_code } from '../people_domain/employee_codes.js'
import { MANAGE_CANDIDATES } from './capabilities.js'
import {
  type Application, Application_Stage, type ApplicationTransition, ApplicationTransition_get_to_stage_display, Application_get_stage_display,
  type CandidateAttachment, type HiringRequest, HiringRequest_get_status_display, type JobOpening, JobOpening_get_status_display,
} from './models.js'

export interface SerializerContext { request?: { user: RequestUser } | null }
type Row = Record<string, unknown>

// ---------------------------------------------------------------- DRF field helpers not in core

/** Serializer.to_internal_value on a non-dict body. */
export function requireMapping(data: unknown): Record<string, any> {
  if (data === null || data === undefined) throw validationError({ non_field_errors: [MSG['Field.null']] })
  if (typeof data !== 'object' || Array.isArray(data)) {
    const type = Array.isArray(data) ? 'list' : typeof data === 'string' ? 'str' : typeof data === 'boolean' ? 'bool' : Number.isInteger(data) ? 'int' : 'float'
    throw validationError({ non_field_errors: [MSG['Serializer.invalid'].replace('{datatype}', type)] })
  }
  return data as Record<string, any>
}

const fmt = (key: string, vars: Record<string, unknown> = {}) => MSG[key].replace(/\{(\w+)\}/g, (_, k) => String(vars[k]))
const push = (errors: Errors, name: string, msg: string) => { ((errors[name] as string[] | undefined) ?? (errors[name] = [] as string[]) as string[]).push(msg) }

/** django.core.validators.EmailValidator (dot-atom/quoted user part; domain labels, localhost or a [literal]). */
export function isValidEmail(value: string): boolean {
  if (!value || !value.includes('@') || value.length > 320) return false
  const at = value.lastIndexOf('@')
  const user = value.slice(0, at), domain = value.slice(at + 1)
  const userOk = /^[-!#$%&'*+/=?^_`{}|~0-9A-Z]+(\.[-!#$%&'*+/=?^_`{}|~0-9A-Z]+)*$/i.test(user)
    || /^"([\x01-\x08\x0b\x0c\x0e-\x1f!#-[\]-\x7f]|\\[\x01-\x09\x0b\x0c\x0d-\x7f])*"$/i.test(user)
  if (!userOk) return false
  if (domain === 'localhost') return true
  const ascii = /[^\x00-\x7f]/.test(domain) ? domainToASCII(domain) : domain
  if (/^((?:[A-Z0-9](?:[A-Z0-9-]{0,61}[A-Z0-9])?\.)+)(?:[A-Z0-9-]{2,63})$/i.test(ascii) && !ascii.endsWith('-')) return true
  const lit = /^\[([A-F0-9:.]+)\]$/i.exec(domain)
  if (lit) return /^(\d{1,3}\.){3}\d{1,3}$/.test(lit[1]) ? lit[1].split('.').every(n => Number(n) <= 255) : /^[A-F0-9:.]+$/i.test(lit[1]) && lit[1].includes(':')
  return false
}

/** serializers.EmailField: CharField + EmailValidator. */
export function emailField(data: any, name: string, errors: Errors, o: { required?: boolean; allowBlank?: boolean; default?: unknown; partial?: boolean } = {}): string | null | undefined {
  const before = (errors[name] as string[] | undefined)?.length ?? 0
  const v = charField(data, name, errors, o)
  if (typeof v !== 'string' || v === '') return v
  if (((errors[name] as string[] | undefined)?.length ?? 0) > before) return undefined
  if (!isValidEmail(v)) { push(errors, name, fmt('EmailField.invalid')); return undefined }
  return v
}

const DATETIME_FORMAT = 'YYYY-MM-DDThh:mm[:ss[.uuuuuu]][+HH:MM|-HH:MM|Z]'

/**
 * serializers.DateTimeField input (ISO 8601 via django.utils.dateparse.parse_datetime; naive values are made aware in
 * Asia/Bangkok). Returns the instant as "YYYY-MM-DDTHH:MM:SS.ffffff+00:00" (UTC, microseconds kept).
 */
export function parseDateTime(value: unknown): string | null {
  if (typeof value !== 'string') return null
  const s = value
  const m = /^(\d{4})-(\d{1,2})-(\d{1,2})(?:[T ](\d{1,2}):(\d{1,2})(?::(\d{1,2})(?:[.,](\d{1,6})\d{0,6})?)?\s*(Z|[+-]\d{2}(?::?\d{2})?)?)?$/.exec(s)
  if (!m) return null
  const [y, mo, d, H = '0', M = '0', S = '0'] = [m[1], m[2], m[3], m[4], m[5], m[6]]
  const dateOnly = m[4] === undefined
  if (dateOnly && !/^\d{4}-\d{2}-\d{2}$/.test(s)) return null
  const Y = Number(y), MO = Number(mo), D = Number(d), h = Number(H), mi = Number(M), se = Number(S)
  if (MO < 1 || MO > 12 || D < 1 || h > 23 || mi > 59 || se > 59) return null
  const base = Date.UTC(Y, MO - 1, D, h, mi, se)
  if (new Date(Date.UTC(Y, MO - 1, D)).getUTCDate() !== D) return null
  let offsetMin = 7 * 60
  const tz = m[8]
  if (tz === 'Z') offsetMin = 0
  else if (tz) {
    const sign = tz[0] === '-' ? -1 : 1
    const digits = tz.slice(1).replace(':', '')
    offsetMin = sign * (Number(digits.slice(0, 2)) * 60 + Number(digits.slice(2, 4) || '0'))
  }
  const ms = base - offsetMin * 60_000
  const micro = (m[7] ?? '').padEnd(6, '0')
  const t = new Date(ms)
  const p = (n: number, w = 2) => String(n).padStart(w, '0')
  return `${p(t.getUTCFullYear(), 4)}-${p(t.getUTCMonth() + 1)}-${p(t.getUTCDate())}T${p(t.getUTCHours())}:${p(t.getUTCMinutes())}:${p(t.getUTCSeconds())}.${micro}+00:00`
}

export function dateTimeField(data: any, name: string, errors: Errors, o: { required?: boolean; allowNull?: boolean; partial?: boolean } = {}): string | null | undefined {
  const has = data != null && typeof data === 'object' && Object.prototype.hasOwnProperty.call(data, name)
  if (!has) {
    if (o.partial) return undefined
    if (o.required ?? true) push(errors, name, fmt('DateTimeField.required'))
    return undefined
  }
  const v = data[name]
  if (v === null || (v === '' && o.allowNull)) {
    if (!o.allowNull) { push(errors, name, fmt('DateTimeField.null')); return undefined }
    return null
  }
  const parsed = parseDateTime(v)
  if (parsed === null) { push(errors, name, fmt('DateTimeField.invalid', { format: DATETIME_FORMAT })); return undefined }
  return parsed
}

/** Keeps only defined values (DRF validated_data holds the fields that were sent or have a default). */
function compact<T extends Row>(row: T): T {
  return Object.fromEntries(Object.entries(row).filter(([, v]) => v !== undefined)) as T
}

function raise(errors: Errors) { if (Object.keys(errors).length) throw validationError(errors) }

// ---------------------------------------------------------------- relation lookups

async function teamRow(uuid: string | null): Promise<{ uuid: string; code: string; name: string } | null> {
  if (!uuid) return null
  return (await currentDb().query('SELECT uuid, code, name FROM people_domain_team WHERE uuid = $1', [uuid])).rows[0] ?? null
}

async function openingOf(hiring_request_id: string): Promise<JobOpening | null> {
  return (await currentDb().query<JobOpening>('SELECT * FROM recruitment_domain_jobopening WHERE hiring_request_id = $1', [hiring_request_id])).rows[0] ?? null
}

async function hiringRequestRow(uuid: string): Promise<HiringRequest> {
  return (await currentDb().query<HiringRequest>('SELECT * FROM recruitment_domain_hiringrequest WHERE uuid = $1', [uuid])).rows[0]
}

const many = <T>(one: (x: T, c?: SerializerContext) => Promise<Row>) => async (rows: T[], context?: SerializerContext) => {
  const out: Row[] = []
  for (const r of rows) out.push(await one(r, context))
  return out
}

// ---------------------------------------------------------------- HiringRequest

export const HiringRequestSerializer = {
  fields: [
    'uuid', 'team', 'team_name', 'title', 'headcount', 'justification', 'utilization_plan', 'jd_document', 'jd_url',
    'requester_name', 'status', 'status_label', 'review_note', 'reviewed_at',
    'opening_uuid', 'created_at', 'updated_at', 'location', 'employment_type', 'description', 'requirements', 'benefits', 'deadline',
  ],
  async to_representation(item: HiringRequest): Promise<Row> {
    const db = currentDb()
    const team = await teamRow(item.team_id)
    const requester = (await db.query<{ display_name: string }>('SELECT display_name FROM people_domain_employee WHERE uuid = $1', [item.requester_id])).rows[0]
    const opening = await openingOf(item.uuid)
    return {
      uuid: item.uuid,
      team: item.team_id,
      team_name: team?.name,
      title: item.title,
      headcount: item.headcount,
      justification: item.justification,
      utilization_plan: item.utilization_plan,
      jd_document: item.jd_document_id ?? null,
      jd_url: item.jd_url,
      requester_name: requester?.display_name,
      status: item.status,
      status_label: HiringRequest_get_status_display(item),
      review_note: item.review_note,
      reviewed_at: drfDateTime(item.reviewed_at),
      opening_uuid: opening ? opening.uuid : null,
      created_at: drfDateTime(item.created_at),
      updated_at: drfDateTime(item.updated_at),
      location: item.location,
      employment_type: item.employment_type,
      description: item.description,
      requirements: item.requirements,
      benefits: item.benefits,
      deadline: item.deadline ?? null,
    }
  },
  get many() { return many<HiringRequest>(x => this.to_representation(x)) },
}

export interface HiringRequestCreateData {
  submit: boolean; jd_document?: string | null; team_uuid: string; title: string; headcount: number; justification?: string; utilization_plan?: string
}

export const HiringRequestCreateSerializer = {
  validate(raw: unknown): HiringRequestCreateData {
    const data = requireMapping(raw)
    const errors: Errors = {}
    const out = compact({
      submit: boolField(data, 'submit', errors, { required: false, default: false }),
      jd_document: uuidField(data, 'jd_document', errors, { required: false, allowNull: true }),
      team_uuid: uuidField(data, 'team_uuid', errors),
      title: charField(data, 'title', errors, { minLength: 1, maxLength: 160 }),
      headcount: intField(data, 'headcount', errors, { min: 1, max: 100 }),
      justification: charField(data, 'justification', errors, { required: false, allowBlank: true, maxLength: 3000 }),
      utilization_plan: charField(data, 'utilization_plan', errors, { required: false, allowBlank: true, maxLength: 3000 }),
    })
    raise(errors)
    return out as unknown as HiringRequestCreateData
  },
}

export const HiringRequestContentSerializer = {
  /** partial=True in HiringRequestViewSet.partial_update: only the fields sent are validated and returned. */
  validate(raw: unknown, o: { partial?: boolean } = {}): Record<string, unknown> {
    const data = requireMapping(raw)
    const partial = !!o.partial
    const errors: Errors = {}
    const out = compact({
      jd_document: uuidField(data, 'jd_document', errors, { required: false, allowNull: true, partial }),
      title: charField(data, 'title', errors, { maxLength: 160, partial }),
      headcount: intField(data, 'headcount', errors, { min: 1, max: 100, partial }),
      justification: charField(data, 'justification', errors, { required: false, allowBlank: true, maxLength: 3000, partial }),
      utilization_plan: charField(data, 'utilization_plan', errors, { required: false, allowBlank: true, maxLength: 3000, partial }),
      location: charField(data, 'location', errors, { maxLength: 240, allowBlank: true, partial }),
      employment_type: charField(data, 'employment_type', errors, { maxLength: 120, allowBlank: true, partial }),
      description: charField(data, 'description', errors, { maxLength: 10000, allowBlank: true, partial }),
      requirements: charField(data, 'requirements', errors, { maxLength: 10000, allowBlank: true, partial }),
      benefits: charField(data, 'benefits', errors, { maxLength: 10000, allowBlank: true, partial }),
      deadline: dateField(data, 'deadline', errors, { allowNull: true, partial }),
    })
    // A null jd_document is kept (the key was sent).
    if (Object.prototype.hasOwnProperty.call(data, 'jd_document') && data.jd_document === null) out.jd_document = null
    if (Object.prototype.hasOwnProperty.call(data, 'deadline') && data.deadline === null) out.deadline = null
    raise(errors)
    return reorder(out, ['jd_document', 'title', 'headcount', 'justification', 'utilization_plan', 'location', 'employment_type', 'description', 'requirements', 'benefits', 'deadline'])
  },
}

function reorder(row: Row, order: string[]): Row {
  const out: Row = {}
  for (const k of order) if (Object.prototype.hasOwnProperty.call(row, k)) out[k] = row[k]
  return out
}

export const HiringRequestReviewSerializer = {
  validate(raw: unknown): { decision: 'approved' | 'rejected'; note?: string } {
    const data = requireMapping(raw)
    const errors: Errors = {}
    const out = compact({
      decision: choiceField(data, 'decision', errors, ['approved', 'rejected'] as const),
      note: charField(data, 'note', errors, { required: false, allowBlank: true, maxLength: 500 }),
    })
    raise(errors)
    return out as { decision: 'approved' | 'rejected'; note?: string }
  },
}

export const OpeningRenewSerializer = {
  validate(raw: unknown): { deadline: string; expected_updated_at: string } {
    const data = requireMapping(raw)
    const errors: Errors = {}
    const out = {
      deadline: dateField(data, 'deadline', errors) as string,
      expected_updated_at: dateTimeField(data, 'expected_updated_at', errors) as string,
    }
    raise(errors)
    return out
  },
}

// ---------------------------------------------------------------- JobOpening

/** OpeningSerializer.get_public_available */
export function public_available(item: JobOpening, hiring: HiringRequest, today: string = localDate(now())): boolean {
  const eligible = hiring.deadline ? hiring.deadline >= today : !!(hiring.jd_document_id && hiring.jd_url)
  return !!(item.status === 'open' && item.published_at && item.slug && hiring.status === 'approved' && eligible)
}

export const OpeningSerializer = {
  fields: ['uuid', 'hiring_request', 'team', 'team_name', 'title', 'status', 'status_label', 'created_at', 'slug', 'published_at', 'closed_at',
    'hiring_request_deadline', 'updated_at', 'public_available', 'content'],
  async to_representation(item: JobOpening): Promise<Row> {
    const hiring = await hiringRequestRow(item.hiring_request_id)
    const team = await teamRow(item.team_id)
    return {
      uuid: item.uuid,
      hiring_request: item.hiring_request_id,
      team: item.team_id,
      team_name: team?.name,
      title: item.title,
      status: item.status,
      status_label: JobOpening_get_status_display(item),
      created_at: drfDateTime(item.created_at),
      slug: item.slug,
      published_at: drfDateTime(item.published_at),
      closed_at: drfDateTime(item.closed_at),
      hiring_request_deadline: hiring.deadline ?? null,
      updated_at: drfDateTime(item.updated_at),
      public_available: public_available(item, hiring),
      content: await HiringRequestSerializer.to_representation(hiring),
    }
  },
  get many() { return many<JobOpening>(x => this.to_representation(x)) },
}

// ---------------------------------------------------------------- attachments

export const CandidateAttachmentSerializer = {
  fields: ['uuid', 'original_name', 'content_type', 'size', 'download_url', 'created_at'],
  get_download_url: (attachment: Pick<CandidateAttachment, 'uuid'>) => `/api/v1/recruitment/attachments/${attachment.uuid}/download/`,
  async to_representation(a: CandidateAttachment): Promise<Row> {
    return {
      uuid: a.uuid,
      original_name: a.original_name,
      content_type: a.content_type,
      size: a.size,
      download_url: this.get_download_url(a),
      created_at: drfDateTime(a.created_at),
    }
  },
  get many() { return many<CandidateAttachment>(x => this.to_representation(x)) },
}

// ---------------------------------------------------------------- Application

/** ApplicationTransitionProjectionSerializer (documentation shape of ApplicationSerializer.transitions). */
export const ApplicationTransitionProjectionSerializer = { fields: ['uuid', 'from_stage', 'to_stage', 'to_label', 'note', 'created_at'] }

const REDACTED = ['candidate_email', 'candidate_phone', 'attachments', 'introduction', 'consent_at', 'interview_at', 'interviewer_name', 'recruiter_note']

export const ApplicationSerializer = {
  fields: [
    'uuid', 'candidate_name', 'candidate_email', 'candidate_phone', 'candidate_source',
    'opening', 'opening_title', 'team_uuid', 'team_name', 'stage', 'stage_label',
    'converted_employee_uuid', 'version', 'attachments', 'transitions', 'can_manage',
    'can_convert', 'created_at', 'updated_at', 'introduction', 'consent_at', 'interview_at', 'interviewer_name', 'recruiter_note',
  ],
  _full_projection(context?: SerializerContext): boolean {
    const user = context?.request?.user
    return !!(user && user.hasPerm(MANAGE_CANDIDATES))
  },
  async get_transitions(application: Pick<Application, 'uuid'>): Promise<Row[]> {
    const rows = (await currentDb().query<ApplicationTransition>(
      'SELECT * FROM recruitment_domain_applicationtransition WHERE application_id = $1 ORDER BY created_at', [application.uuid])).rows
    // A datetime placed in a SerializerMethodField result is rendered by DRF's JSONEncoder (UTC isoformat, "Z").
    return rows.map(item => ({
      uuid: String(item.uuid),
      from_stage: item.from_stage,
      to_stage: item.to_stage,
      to_label: ApplicationTransition_get_to_stage_display(item),
      note: item.note,
      created_at: drfJsonDateTime(item.created_at),
    }))
  },
  get_can_convert(application: Pick<Application, 'stage' | 'converted_employee_id'>, context?: SerializerContext): boolean {
    const user = context?.request?.user
    return !!(user && user.hasPerm('recruitment_domain.convert_candidate') && application.stage === 'hired' && !application.converted_employee_id)
  },
  async to_representation(a: Application, context?: SerializerContext): Promise<Row> {
    const db = currentDb()
    const candidate = (await db.query('SELECT * FROM recruitment_domain_candidate WHERE uuid = $1', [a.candidate_id])).rows[0]
    const opening = (await db.query<JobOpening>('SELECT * FROM recruitment_domain_jobopening WHERE uuid = $1', [a.opening_id])).rows[0]
    const team = await teamRow(opening.team_id)
    const attachments = (await db.query<CandidateAttachment>(
      'SELECT * FROM recruitment_domain_candidateattachment WHERE application_id = $1 ORDER BY created_at', [a.uuid])).rows
    const data: Row = {
      uuid: a.uuid,
      candidate_name: candidate.full_name,
      candidate_email: candidate.email,
      candidate_phone: candidate.phone,
      candidate_source: candidate.source,
      opening: a.opening_id,
      opening_title: opening.title,
      team_uuid: team?.uuid,
      team_name: team?.name,
      stage: a.stage,
      stage_label: Application_get_stage_display(a),
      converted_employee_uuid: a.converted_employee_id ?? null,
      version: a.version,
      attachments: await CandidateAttachmentSerializer.many(attachments),
      transitions: await this.get_transitions(a),
      can_manage: this._full_projection(context),
      can_convert: this.get_can_convert(a, context),
      created_at: drfDateTime(a.created_at),
      updated_at: drfDateTime(a.updated_at),
      introduction: a.introduction,
      consent_at: drfDateTime(a.consent_at),
      interview_at: drfDateTime(a.interview_at),
      interviewer_name: a.interviewer_name,
      recruiter_note: a.recruiter_note,
    }
    if (!this._full_projection(context)) for (const field of REDACTED) delete data[field]
    return data
  },
  get many() { return many<Application>((x, c) => this.to_representation(x, c)) },
}

export const ApplicationCreateSerializer = {
  validate(raw: unknown): { opening_uuid: string; full_name: string; email?: string; phone?: string; source?: string } {
    const data = requireMapping(raw)
    const errors: Errors = {}
    const out = compact({
      opening_uuid: uuidField(data, 'opening_uuid', errors),
      full_name: charField(data, 'full_name', errors, { minLength: 1, maxLength: 160 }),
      email: emailField(data, 'email', errors, { required: false, allowBlank: true }),
      phone: charField(data, 'phone', errors, { required: false, allowBlank: true, maxLength: 32 }),
      source: charField(data, 'source', errors, { required: false, allowBlank: true, maxLength: 120 }),
    })
    raise(errors)
    return out as any
  },
}

export const ApplicationTransitionSerializer = {
  validate(raw: unknown): { stage: string; note?: string } {
    const data = requireMapping(raw)
    const errors: Errors = {}
    const out = compact({
      stage: choiceField(data, 'stage', errors, Object.keys(Application_Stage)),
      note: charField(data, 'note', errors, { required: false, allowBlank: true, maxLength: 500 }),
    })
    raise(errors)
    return out as { stage: string; note?: string }
  },
}

export const CandidateConvertSerializer = {
  validate(raw: unknown): { employee_code: string; create_account: boolean; username?: string } {
    const data = requireMapping(raw)
    const errors: Errors = {}
    const attrs: { employee_code: string; create_account: boolean; username?: string } = compact({
      employee_code: charField(data, 'employee_code', errors, { minLength: 1, maxLength: 64 }) as string,
      create_account: boolField(data, 'create_account', errors, { default: false }) as boolean,
      username: charField(data, 'username', errors, { required: false, allowBlank: true, maxLength: 150 }) as string | undefined,
    })
    raise(errors)
    // validate(attrs)
    attrs.employee_code = normalize_employee_code(attrs.employee_code)
    if (attrs.create_account) attrs.username = account_username(attrs.employee_code, attrs.username ?? '')
    return attrs
  },
}

export const CandidateConvertResponseSerializer = { fields: ['employee', 'temporary_password'], employee: EmployeeHRSerializer }
export const RecruitmentOptionTeamSerializer = { fields: ['uuid', 'code', 'name'] }
export const RecruitmentOptionsSerializer = { fields: ['teams', 'positions'] }
export const JDPreviewMetadataSerializer = { fields: ['uuid', 'title', 'url', 'static_ready'] }
/** CandidateAttachmentUploadSerializer (schema only; the view reads request.FILES.getlist("attachments")). */
export const CandidateAttachmentUploadSerializer = { fields: ['attachments'] }

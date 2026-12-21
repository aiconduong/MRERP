// Port of recruitment_domain/public.py: the public careers API (no authentication). Published, approved openings of
// active Teams are listed without internal fields; candidates apply with name, consent and exactly one CV
// (throttled to 5 per hour per client address).
import { randomUUID } from 'node:crypto'
import {
  ApiError, type Ctx, type Errors, MSG, type ViewDef, atomic, boolField, charField, currentCache, currentDb, defineView, drfDateTime,
  localDate, notFound, now, pageWindow, rawResponse, respond, validationError,
} from '@mrerp/core'
import { settings } from '../config/settings.js'
import { delete_stored_file } from '../config/file_storage.js'
import type { Team } from '../people_domain/models.js'
import { audit } from '../people_domain/services.js'
import { original_jd_view_url } from './jd.js'
import type { Application, Candidate, HiringRequest, JDDocument, JobOpening } from './models.js'
import { emailField } from './serializers.js'
import { catalog_entries } from './static_jds.js'
import { type CvMetadata, save_cv } from './uploads.js'

/** A JobOpening with the relations PublicOpeningSerializer reads (select_related team, hiring_request__jd_document). */
export interface PublicOpening extends JobOpening {
  team: Pick<Team, 'uuid' | 'name' | 'is_active'>
  hiring_request: HiringRequest & { jd_document: Pick<JDDocument, 'archived_at' | 'scope'> | null }
}

export const PublicOpeningSerializer = {
  fields: ['slug', 'title', 'team_name', 'location', 'employment_type', 'description', 'requirements', 'benefits', 'headcount', 'deadline',
    'published_at', 'jd_url', 'jd_content', 'jd_view_url'],
  get_jd_view_url(obj: PublicOpening): string {
    return original_jd_view_url(this.get_jd_url(obj))
  },
  get_jd_content(obj: PublicOpening): string {
    const item = obj.hiring_request
    return item.jd_document_id ? item.description : ''
  },
  get_jd_url(obj: PublicOpening): string {
    const item = obj.hiring_request
    if (item.jd_document_id && item.jd_document && !item.jd_document.archived_at && item.jd_document.scope === 'company') return item.jd_url
    return ''
  },
  to_representation(obj: PublicOpening): Record<string, unknown> {
    const hr = obj.hiring_request
    return {
      slug: obj.slug,
      title: obj.title,
      team_name: obj.team.name,
      location: hr.location,
      employment_type: hr.employment_type,
      description: hr.description,
      requirements: hr.requirements,
      benefits: hr.benefits,
      headcount: hr.headcount,
      deadline: hr.deadline ?? null,
      published_at: drfDateTime(obj.published_at),
      jd_url: this.get_jd_url(obj),
      jd_content: this.get_jd_content(obj),
      jd_view_url: this.get_jd_view_url(obj),
    }
  },
}

/** Loads the relations of an opening row (select_related("team", "hiring_request", "hiring_request__jd_document")). */
export async function load_public_opening(opening: JobOpening): Promise<PublicOpening> {
  const db = currentDb()
  const team = (await db.query<Team>('SELECT * FROM people_domain_team WHERE uuid = $1', [opening.team_id])).rows[0]
  const hr = (await db.query<HiringRequest>('SELECT * FROM recruitment_domain_hiringrequest WHERE uuid = $1', [opening.hiring_request_id])).rows[0]
  const jd_document = hr.jd_document_id
    ? (await db.query<JDDocument>('SELECT uuid, title, external_url, category, scope, archived_at, owner_id FROM documents_domain_document WHERE uuid = $1', [hr.jd_document_id])).rows[0] ?? null
    : null
  return { ...opening, team, hiring_request: { ...hr, jd_document } }
}

export const PublicApplicationSerializer = {
  /** data: the multipart/form fields (QueryDict: html input, a missing boolean is False); cv: the one uploaded CV. */
  validate(data: Record<string, any>, cv: { filename: string; data: Buffer } | undefined) {
    const errors: Errors = {}
    const out = {
      full_name: charField(data, 'full_name', errors, { maxLength: 160 }),
      email: emailField(data, 'email', errors, { required: false, allowBlank: true, default: '' }),
      phone: charField(data, 'phone', errors, { maxLength: 32, required: false, allowBlank: true, default: '' }),
      introduction: charField(data, 'introduction', errors, { maxLength: 3000, required: false, allowBlank: true, default: '' }),
      consent: Object.prototype.hasOwnProperty.call(data, 'consent') ? boolField(data, 'consent', errors) : false,
      cv: undefined as unknown,
    }
    // FileField
    if (!cv) (errors.cv as string[] | undefined)?.push(MSG['FileField.required']) ?? (errors.cv = [MSG['FileField.required']])
    else if (!cv.filename) errors.cv = [MSG['FileField.no_name']]
    else if (!cv.data.length) errors.cv = [MSG['FileField.empty']]
    else out.cv = cv
    if (Object.keys(errors).length) throw validationError(errors)
    if (!out.consent) throw validationError({ consent: 'Cần đồng ý lưu thông tin ứng tuyển.' })
    return out as { full_name: string; email: string; phone: string; introduction: string; consent: boolean; cv: any }
  },
}

export const ApplicationReceiptSerializer = { fields: ['detail'] }

/** ApplicationThrottle(SimpleRateThrottle): scope "public_applications", 5/hour, keyed by the client address. */
export const ApplicationThrottle = {
  scope: 'public_applications',
  num_requests: 5,
  duration: 3600,
  /** SimpleRateThrottle.get_ident: X-Forwarded-For (whitespace removed) when sent, else REMOTE_ADDR. */
  get_ident(ctx: Ctx): string {
    const xff = ctx.headers['x-forwarded-for']
    return xff ? xff.split(/\s+/).join('') : (ctx.req.ip ?? '')
  },
  get_cache_key(ctx: Ctx): string {
    return `throttle_${this.scope}_${this.get_ident(ctx)}`
  },
  /** allow_request + view.throttled(): raises Throttled (429) when the history is full. */
  async check(ctx: Ctx): Promise<void> {
    const cache = currentCache()
    const key = this.get_cache_key(ctx)
    const raw = await cache.get(key)
    let history: number[] = []
    try { history = raw ? JSON.parse(raw) : [] } catch { history = [] }
    const t = now().getTime() / 1000
    while (history.length && history[history.length - 1] <= t - this.duration) history.pop()
    if (history.length >= this.num_requests) {
      const remaining = history.length ? this.duration - (t - history[history.length - 1]) : this.duration
      const available = this.num_requests - history.length + 1
      const wait = available <= 0 ? null : remaining / available
      let detail = MSG['exception.Throttled']
      const headers: Record<string, string> = {}
      if (wait !== null) {
        const w = Math.ceil(wait)
        detail = `${detail} Expected available in ${w} second${w === 1 ? '' : 's'}.`
        headers['retry-after'] = String(w)
      }
      throw new ApiError(429, detail, 'throttled', headers)
    }
    history.unshift(t)
    await cache.set(key, JSON.stringify(history), this.duration)
  },
}

/** A Django Q tree as SQL over recruitment_domain_jobopening `o` (joins: team `t`, hiring_request `hr`, jd document `d`). */
export interface OpeningQuery { from: string; where: string; params: unknown[] }

export const PublicOpeningViewSet = {
  get_queryset(): OpeningQuery {
    const params: unknown[] = [localDate(now())]
    const eligible = `(hr.deadline >= $1 OR hr.deadline IS NULL)` // ADR-0153: no deadline = open until HR closes it, JD or not
    const legacy = `(hr.jd_document_id IS NULL AND hr.jd_url = '')`
    let visible_jd = `(hr.jd_document_id IS NOT NULL AND d.scope = 'company' AND d.archived_at IS NULL AND NOT (hr.jd_url = ''))`
    if (settings().MRERP_RECRUITMENT_STATIC_REQUIRED) {
      const urls = [...catalog_entries().keys()]
      // jd_url__in=[] matches nothing.
      if (urls.length) { params.push(urls); visible_jd = `(${visible_jd} AND hr.jd_url = ANY($${params.length}::text[]))` } else visible_jd = 'FALSE'
    }
    return {
      from: `recruitment_domain_jobopening o JOIN people_domain_team t ON t.uuid = o.team_id
             JOIN recruitment_domain_hiringrequest hr ON hr.uuid = o.hiring_request_id
             LEFT JOIN documents_domain_document d ON d.uuid = hr.jd_document_id`,
      where: `${eligible} AND (${legacy} OR ${visible_jd}) AND o.status = 'open' AND o.published_at IS NOT NULL AND hr.status = 'approved' AND t.is_active`,
      params,
    }
  },
}

const DJANGO_404 = '<!doctype html>\n<html lang="en">\n<head>\n  <title>Not Found</title>\n</head>\n<body>\n  <h1>Not Found</h1><p>The requested resource was not found on this server.</p>\n</body>\n</html>\n'
/** DefaultRouter lookup regex [^/.]+ */
const badLookup = (v: string | undefined) => v === undefined || v.includes('.')
const html404 = () => rawResponse(404, DJANGO_404, 'text/html; charset=utf-8')

async function openingBySlug(slug: string, o: { forUpdate?: boolean } = {}): Promise<JobOpening> {
  const q = PublicOpeningViewSet.get_queryset()
  // select_for_update(of=('self', 'team', 'hiring_request'))
  const r = await currentDb().query<JobOpening>(
    `SELECT o.* FROM ${q.from} WHERE ${q.where} AND o.slug = $${q.params.length + 1}${o.forUpdate ? ' FOR UPDATE OF o, t, hr' : ''}`,
    [...q.params, slug])
  if (!r.rows[0]) throw notFound('No JobOpening matches the given query.')
  return r.rows[0]
}

/** Django MultiPartParser keeps only uploads with a (sanitized) file name. */
const filesOf = (ctx: Ctx, field: string) =>
  ctx.files.filter(f => f.field === field && (f.filename.replace(/\\/g, '/').split('/').pop() ?? '').trim() !== '')

const NO_AUTH = { auth: 'none' as const, permission: 'any' as const }

async function applications(ctx: Ctx) {
  if (badLookup(ctx.params.slug)) return html404()
  // parser_classes = [MultiPartParser, FormParser]
  const type = (ctx.headers['content-type'] ?? '').split(';')[0].trim().toLowerCase()
  await ApplicationThrottle.check(ctx)
  if (ctx.rawBody.length && type !== 'multipart/form-data' && type !== 'application/x-www-form-urlencoded') {
    throw new ApiError(415, MSG['exception.UnsupportedMediaType'].replace('{media_type}', ctx.headers['content-type'] ?? ''), 'unsupported_media_type')
  }
  const cvs = filesOf(ctx, 'cv')
  if (cvs.length !== 1) throw validationError({ cv: 'Chỉ gửi đúng một CV.' })
  const data = PublicApplicationSerializer.validate(ctx.data ?? {}, cvs[0])
  let metadata: CvMetadata | null = null
  try {
    await atomic(async () => {
      const opening = await openingBySlug(ctx.params.slug, { forUpdate: true })
      metadata = await save_cv(cvs[0])
      const at = now()
      const db = currentDb()
      const candidate = (await db.query<Candidate>(
        `INSERT INTO recruitment_domain_candidate (created_at, updated_at, uuid, full_name, email, phone, source, anonymized_at)
         VALUES ($1, $1, $2, $3, $4, $5, $6, NULL) RETURNING *`,
        [at, randomUUID(), data.full_name, data.email, data.phone, 'Trang tuyển dụng'])).rows[0]
      const application = (await db.query<Application>(
        `INSERT INTO recruitment_domain_application (created_at, updated_at, uuid, stage, retention_until, version, candidate_id, converted_employee_id,
           created_by_id, opening_id, consent_at, introduction, interview_at, interviewer_name, recruiter_note)
         VALUES ($1, $1, $2, 'new', NULL, 1, $3, NULL, NULL, $4, $5, $6, NULL, '', '') RETURNING *`,
        [at, randomUUID(), candidate.uuid, opening.uuid, now(), data.introduction])).rows[0]
      const m = metadata as CvMetadata
      await db.query(
        `INSERT INTO recruitment_domain_candidateattachment (created_at, updated_at, uuid, original_name, storage_key, content_type, size, application_id, uploaded_by_id)
         VALUES ($1, $1, $2, $3, $4, $5, $6, $7, NULL)`,
        [now(), randomUUID(), m.original_name, m.storage_key, m.content_type, m.size, application.uuid])
      const { notify_recruitment_owners } = await import('./interviews.js')
      await notify_recruitment_owners(opening.team_id, 'Hồ sơ ứng tuyển mới', application.uuid)
      await audit({
        actor: null, action: 'recruitment.application.public_submitted', target: application, target_type: 'Application',
        changes: { opening_uuid: String(opening.uuid), consent: true },
      })
    })
  } catch (e) {
    if (metadata) await delete_stored_file((metadata as CvMetadata).storage_key)
    throw e
  }
  return respond(201, { detail: 'Đã nhận hồ sơ ứng tuyển.' })
}

export const PublicOpeningViews = {
  list: defineView({
    async get(ctx) {
      const q = PublicOpeningViewSet.get_queryset()
      const db = currentDb()
      const count = (await db.query<{ n: number }>(`SELECT count(*)::int AS n FROM ${q.from} WHERE ${q.where}`, q.params)).rows[0].n
      const page = pageWindow({ absoluteUrl: ctx.absoluteUrl(), query: ctx.query }, count)
      const rows = (await db.query<JobOpening>(
        `SELECT o.* FROM ${q.from} WHERE ${q.where} ORDER BY o.created_at DESC LIMIT ${page.limit} OFFSET ${page.offset}`, q.params)).rows
      const results = []
      for (const r of rows) results.push(PublicOpeningSerializer.to_representation(await load_public_opening(r)))
      return page.body(results)
    },
  }, NO_AUTH),
  detail: defineView({
    async get(ctx) {
      if (badLookup(ctx.params.slug)) return html404()
      return PublicOpeningSerializer.to_representation(await load_public_opening(await openingBySlug(ctx.params.slug)))
    },
  }, NO_AUTH),
  applications: defineView({ post: applications }, NO_AUTH),
} satisfies Record<string, ViewDef>

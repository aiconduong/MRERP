// Port of recruitment_domain/views.py (RecruitmentOptionsView, JDPreviewMetadataView, HiringRequestViewSet,
// OpeningViewSet, ApplicationViewSet, CandidateAttachmentDownloadView). urls.ts mounts them on the Django paths.
// Lists use DRF PageNumberPagination (20); detail lookups follow DRF get_object (an invalid UUID is a plain 404).
import { type Ctx, type ViewDef, currentDb, defineView, notFound, pageWindow, permissionDenied, rawResponse, respond, validationError } from '@mrerp/core'
import { pyUuid } from '../../../core/src/extra/crm-sales-py.js'
import { protected_file_response } from '../config/file_storage.js'
import { get_actor_employee } from '../people_domain/access.js'
import type { Team } from '../people_domain/models.js'
import { EmployeeHRSerializer } from '../people_domain/serializers.js'
import { require_capability } from '../people_domain/views.js'
import { can_view_candidate_files, visible_applications, visible_hiring_requests } from './access.js'
import { CREATE_REQUEST, MANAGE_CANDIDATES, VIEW_SCOPED_RECRUITMENT } from './capabilities.js'
import { InterviewSerializer, update_interview } from './interviews.js'
import { available_jds, jd_content, original_jd_view_url } from './jd.js'
import type { Application, CandidateAttachment, HiringRequest, JobOpening } from './models.js'
import {
  ApplicationCreateSerializer, ApplicationSerializer, ApplicationTransitionSerializer, CandidateAttachmentSerializer, CandidateConvertSerializer,
  HiringRequestContentSerializer, HiringRequestCreateSerializer, HiringRequestReviewSerializer, HiringRequestSerializer, OpeningRenewSerializer,
  OpeningSerializer, type SerializerContext,
} from './serializers.js'
import {
  add_application_attachments, close_opening, convert_application, create_application, create_hiring_request, edit_request, renew_opening,
  review_hiring_request, transition_application,
} from './services.js'
import { static_jd_ready } from './static_jds.js'

// ---------------------------------------------------------------- helpers

const DJANGO_404 = '<!doctype html>\n<html lang="en">\n<head>\n  <title>Not Found</title>\n</head>\n<body>\n  <h1>Not Found</h1><p>The requested resource was not found on this server.</p>\n</body>\n</html>\n'
/** DefaultRouter lookup regex [^/.]+: a pk with a dot does not resolve (Django HTML 404). */
const withPk = (fn: (ctx: Ctx) => Promise<unknown>) => async (ctx: Ctx) =>
  (ctx.params.pk === undefined || ctx.params.pk.includes('.') ? rawResponse(404, DJANGO_404, 'text/html; charset=utf-8') : fn(ctx))

const context = (ctx: Ctx): SerializerContext => ({ request: { user: ctx.user } })
const pageRequest = (ctx: Ctx) => ({ absoluteUrl: ctx.absoluteUrl(), query: ctx.query })

/** rest_framework.generics.get_object_or_404: a pk that is not a UUID is Http404 without a message. */
function lookupPk(pk: string): string {
  try { return pyUuid(pk) } catch { throw notFound() }
}

/** request.FILES.getlist(field): Django keeps only uploads with a (sanitized) file name. */
const filesOf = (ctx: Ctx, field: string) =>
  ctx.files.filter(f => f.field === field && (f.filename.replace(/\\/g, '/').split('/').pop() ?? '').trim() !== '')

async function paginate<T>(ctx: Ctx, from: string, where: string, params: unknown[], order: string, render: (rows: T[]) => Promise<unknown[]>) {
  const db = currentDb()
  const count = (await db.query<{ n: number }>(`SELECT count(*)::int AS n FROM ${from} WHERE ${where}`, params)).rows[0].n
  const page = pageWindow(pageRequest(ctx), count)
  const rows = (await db.query<T>(`SELECT * FROM ${from} WHERE ${where} ORDER BY ${order} LIMIT ${page.limit} OFFSET ${page.offset}`, params)).rows
  return page.body(await render(rows))
}

// ---------------------------------------------------------------- options / JD preview

/** Return only teams the current actor may use in a hiring request. */
export const RecruitmentOptionsView = defineView({
  async get(ctx) {
    const actor = await get_actor_employee(ctx.user)
    await require_capability(ctx.user, CREATE_REQUEST)
    const db = currentDb()
    const teams = ctx.user.hasPerm('recruitment_domain.view_company_recruitment')
      ? (await db.query<Team>('SELECT DISTINCT t.* FROM people_domain_team t WHERE t.is_active ORDER BY t.name')).rows
      : (await db.query<Team>(
        `SELECT DISTINCT t.* FROM people_domain_team t JOIN people_domain_teamleadership tl ON tl.team_id = t.uuid
         WHERE t.is_active AND tl.leader_id = $1 ORDER BY t.name`, [actor.uuid])).rows
    return {
      positions: await jd_options(ctx),
      teams: teams.map(team => ({ uuid: String(team.uuid), code: team.code, name: team.name })),
    }
  },
})

async function jd_options(ctx: Ctx) {
  const out = []
  for (const d of await available_jds(ctx.user)) {
    out.push({
      uuid: String(d.uuid), title: d.title, url: d.external_url,
      view_url: original_jd_view_url(d.external_url), content: await jd_content(d),
      static_ready: static_jd_ready(d.external_url),
      preview_url: static_jd_ready(d.external_url) ? `/recruitment/jd-preview/${d.uuid}` : '',
    })
  }
  return out
}

export const JDPreviewMetadataView = defineView({
  async get(ctx) {
    await get_actor_employee(ctx.user)
    await require_capability(ctx.user, CREATE_REQUEST)
    const document = (await available_jds(ctx.user, { pk: ctx.params.document_id }))[0]
    if (!document) throw notFound('No Document matches the given query.')
    return { uuid: String(document.uuid), title: document.title, url: document.external_url, static_ready: static_jd_ready(document.external_url) }
  },
})

// ---------------------------------------------------------------- HiringRequestViewSet

async function hiring_queryset(ctx: Ctx) {
  await require_capability(ctx.user, VIEW_SCOPED_RECRUITMENT)
  return visible_hiring_requests(ctx.user)
}

async function hiring_object(ctx: Ctx): Promise<HiringRequest> {
  const q = await hiring_queryset(ctx)
  const pk = lookupPk(ctx.params.pk)
  const r = await currentDb().query<HiringRequest>(
    `SELECT hr.* FROM recruitment_domain_hiringrequest hr WHERE (${q.where}) AND hr.uuid = $${q.params.length + 1}`, [...q.params, pk])
  if (!r.rows[0]) throw notFound('No HiringRequest matches the given query.')
  return r.rows[0]
}

export const HiringRequestViewSet = {
  list: defineView({
    async get(ctx) {
      const q = await hiring_queryset(ctx)
      return paginate<HiringRequest>(ctx, 'recruitment_domain_hiringrequest hr', q.where, q.params, 'hr.created_at DESC', rows => HiringRequestSerializer.many(rows))
    },
    async post(ctx) {
      await get_actor_employee(ctx.user)
      await require_capability(ctx.user, CREATE_REQUEST)
      const { team_uuid, ...validated } = HiringRequestCreateSerializer.validate(ctx.data)
      const team = (await currentDb().query<Team>('SELECT * FROM people_domain_team WHERE is_active AND uuid = $1', [team_uuid])).rows[0]
      if (!team) throw notFound('No Team matches the given query.')
      const hiring_request = await create_hiring_request({ actor_user: ctx.user as any, team, ...validated })
      return respond(201, await HiringRequestSerializer.to_representation(hiring_request))
    },
  }),
  detail: defineView({
    get: withPk(async ctx => HiringRequestSerializer.to_representation(await hiring_object(ctx))),
    patch: withPk(async ctx => {
      const item = await hiring_object(ctx)
      const data = HiringRequestContentSerializer.validate(ctx.data, { partial: true })
      return HiringRequestSerializer.to_representation(await edit_request(ctx.user as any, item, data))
    }),
  }),
  submit: defineView({
    post: withPk(async ctx => HiringRequestSerializer.to_representation(await edit_request(ctx.user as any, await hiring_object(ctx), null, true))),
  }),
  review: defineView({
    post: withPk(async ctx => {
      const hiring_request = await hiring_object(ctx)
      const data = HiringRequestReviewSerializer.validate(ctx.data)
      const updated = await review_hiring_request({ actor_user: ctx.user as any, hiring_request, decision: data.decision, note: data.note ?? '' })
      return HiringRequestSerializer.to_representation(updated)
    }),
  }),
} satisfies Record<string, ViewDef>

// ---------------------------------------------------------------- OpeningViewSet

async function opening_queryset(ctx: Ctx) {
  await require_capability(ctx.user, VIEW_SCOPED_RECRUITMENT)
  await get_actor_employee(ctx.user)
  const q = await visible_hiring_requests(ctx.user)
  return { where: `o.hiring_request_id IN (SELECT hr.uuid FROM recruitment_domain_hiringrequest hr WHERE ${q.where})`, params: q.params }
}

async function opening_object(ctx: Ctx): Promise<JobOpening> {
  const q = await opening_queryset(ctx)
  const pk = lookupPk(ctx.params.pk)
  const r = await currentDb().query<JobOpening>(
    `SELECT o.* FROM recruitment_domain_jobopening o WHERE (${q.where}) AND o.uuid = $${q.params.length + 1}`, [...q.params, pk])
  if (!r.rows[0]) throw notFound('No JobOpening matches the given query.')
  return r.rows[0]
}

export const OpeningViewSet = {
  list: defineView({
    async get(ctx) {
      const q = await opening_queryset(ctx)
      return paginate<JobOpening>(ctx, 'recruitment_domain_jobopening o', q.where, q.params, 'o.created_at DESC', rows => OpeningSerializer.many(rows))
    },
  }),
  renew: defineView({
    post: withPk(async ctx => {
      const item = await opening_object(ctx)
      const data = OpeningRenewSerializer.validate(ctx.data)
      return OpeningSerializer.to_representation(await renew_opening(ctx.user as any, item, data))
    }),
  }),
  close: defineView({
    post: withPk(async ctx => OpeningSerializer.to_representation(await close_opening(ctx.user as any, await opening_object(ctx)))),
  }),
} satisfies Record<string, ViewDef>

// ---------------------------------------------------------------- ApplicationViewSet

async function application_queryset(ctx: Ctx) {
  await require_capability(ctx.user, VIEW_SCOPED_RECRUITMENT)
  return visible_applications(ctx.user)
}

async function application_object(ctx: Ctx): Promise<Application> {
  const q = await application_queryset(ctx)
  const pk = lookupPk(ctx.params.pk)
  const r = await currentDb().query<Application>(
    `SELECT a.* FROM recruitment_domain_application a WHERE (${q.where}) AND a.uuid = $${q.params.length + 1}`, [...q.params, pk])
  if (!r.rows[0]) throw notFound('No Application matches the given query.')
  return r.rows[0]
}

export const ApplicationViewSet = {
  list: defineView({
    async get(ctx) {
      const q = await application_queryset(ctx)
      return paginate<Application>(ctx, 'recruitment_domain_application a', q.where, q.params, 'a.created_at DESC', rows => ApplicationSerializer.many(rows, context(ctx)))
    },
    async post(ctx) {
      await get_actor_employee(ctx.user)
      await require_capability(ctx.user, MANAGE_CANDIDATES)
      const { opening_uuid, ...validated } = ApplicationCreateSerializer.validate(ctx.data)
      const opening = (await currentDb().query<JobOpening>('SELECT * FROM recruitment_domain_jobopening WHERE uuid = $1', [opening_uuid])).rows[0]
      if (!opening) throw notFound('No JobOpening matches the given query.')
      const application = await create_application({ actor_user: ctx.user as any, opening, ...validated })
      return respond(201, await ApplicationSerializer.to_representation(application, context(ctx)))
    },
  }),
  detail: defineView({
    get: withPk(async ctx => ApplicationSerializer.to_representation(await application_object(ctx), context(ctx))),
  }),
  interview: defineView({
    post: withPk(async ctx => {
      const data = InterviewSerializer.validate(ctx.data)
      const updated = await update_interview(ctx.user as any, await application_object(ctx), data)
      return ApplicationSerializer.to_representation(updated, context(ctx))
    }),
  }),
  transition: defineView({
    post: withPk(async ctx => {
      const application = await application_object(ctx)
      const data = ApplicationTransitionSerializer.validate(ctx.data)
      const updated = await transition_application({ actor_user: ctx.user as any, application, to_stage: data.stage, note: data.note ?? '' })
      return ApplicationSerializer.to_representation(updated, context(ctx))
    }),
  }),
  convert_to_employee: defineView({
    post: withPk(async ctx => {
      const application = await application_object(ctx)
      const data = CandidateConvertSerializer.validate(ctx.data)
      const [employee, temporary_password] = await convert_application({ actor_user: ctx.user as any, application, ...data })
      return respond(201, { employee: await EmployeeHRSerializer.to_representation(employee, context(ctx)), temporary_password })
    }),
  }),
  attachments: defineView({
    post: withPk(async ctx => {
      const application = await application_object(ctx)
      const files = filesOf(ctx, 'attachments')
      if (!files.length) throw validationError({ attachments: 'Chọn ít nhất một file.' })
      const attachments = await add_application_attachments({ actor_user: ctx.user as any, application, uploaded_files: files })
      return respond(201, await CandidateAttachmentSerializer.many(attachments))
    }),
  }),
} satisfies Record<string, ViewDef>

// ---------------------------------------------------------------- attachment download

export const CandidateAttachmentDownloadView = defineView({
  async get(ctx) {
    await get_actor_employee(ctx.user)
    const attachment = (await currentDb().query<CandidateAttachment>(
      'SELECT * FROM recruitment_domain_candidateattachment WHERE uuid = $1', [ctx.params.attachment_uuid])).rows[0]
    if (!attachment) throw notFound('No CandidateAttachment matches the given query.')
    if (!(await can_view_candidate_files(ctx.user as any, { uuid: attachment.application_id }))) {
      throw permissionDenied('Bạn không có quyền tải file ứng viên.')
    }
    return protected_file_response(attachment.storage_key, attachment.original_name, attachment.content_type)
  },
})

// ---------------------------------------------------------------- DefaultRouter API root

export const APIRootView = defineView({
  get(ctx) {
    const base = `${ctx.secure ? 'https' : 'http'}://${ctx.host}/api/v1/recruitment/`
    return { requests: `${base}requests/`, openings: `${base}openings/`, applications: `${base}applications/` }
  },
})

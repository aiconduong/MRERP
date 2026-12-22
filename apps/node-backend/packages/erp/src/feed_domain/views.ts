// Port of feed_domain/views.py (PostViewSet + APIViews). urls.ts mounts them like urls.py (DefaultRouter "posts").
import type { Ctx, RequestUser, ViewDef } from '@mrerp/core'
import { currentDb, defineView, noContent, notFound, pageWindow, permissionDenied, rawResponse, respond, validationError } from '@mrerp/core'
import { FileNotFoundError, protected_file_response } from '../config/file_storage.js'
import { get_actor_employee } from '../people_domain/access.js'
import { employee_profile } from '../people_domain/models.js'
import { require_capability } from '../people_domain/views.js'
import { type PostQuery, count_posts, select_posts, visible_posts } from './access.js'
import { COMMENT, CREATE_POST, REACT, SHARE, VIEW_FEED } from './capabilities.js'
import { feed_highlights } from './highlights.js'
import type { Comment, Post, PostAttachment } from './models.js'
import {
  CommentCreateSerializer, CommentSerializer, PostCreateSerializer, PostEditSerializer, PostSerializer, ReactionSerializer, reaction_people,
  type SerializerContext, ShareSerializer,
} from './serializers.js'
import { add_comment, create_post, edit_post, set_pinned, set_reaction, share_post, soft_delete } from './services.js'

const DJANGO_404 = '<!doctype html>\n<html lang="en">\n<head>\n  <title>Not Found</title>\n</head>\n<body>\n  <h1>Not Found</h1><p>The requested resource was not found on this server.</p>\n</body>\n</html>\n'
const html404 = () => rawResponse(404, DJANGO_404, 'text/html; charset=utf-8')

/** uuid.UUID(value) -> canonical text, or null. */
function pyUuid(value: string): string | null {
  const hex = value.replace(/urn:/g, '').replace(/uuid:/g, '').replace(/^[{}]+|[{}]+$/g, '').replace(/-/g, '')
  if (!/^[0-9a-fA-F]{32}$/.test(hex)) return null
  const h = hex.toLowerCase()
  return `${h.slice(0, 8)}-${h.slice(8, 12)}-${h.slice(12, 16)}-${h.slice(16, 20)}-${h.slice(20)}`
}

/** filter(pk=<invalid uuid>) raises django ValidationError, which DRF leaves unhandled (HTTP 500). */
function uuidOr500(pk: string): string {
  const value = pyUuid(pk)
  if (value === null) throw new Error(`“${pk}” is not a valid UUID.`)
  return value
}

export async function serializer_context(ctx: Ctx): Promise<SerializerContext> {
  const profile = await employee_profile(ctx.user as any)
  return { request: { user: ctx.user, employee_uuid: profile?.uuid ?? null } }
}

// ---------------------------------------------------------------- PostViewSet

/** get_queryset() for the list action: pinned first (latest pin on top), then filter=official|team. */
async function list_queryset(ctx: Ctx): Promise<{ q: PostQuery; extra: string; extraParams: unknown[]; none: boolean }> {
  const q = await visible_posts(ctx.user)
  // User 03/12/2026 (ADR-0131): "Thông báo chính thức" / "Team của tôi", always inside what the actor can see.
  const wanted = ctx.query.filter ?? ''
  if (wanted === 'official') return { q, extra: 'p.is_official = true', extraParams: [], none: false }
  if (wanted === 'team') {
    const team_id = (await get_actor_employee(ctx.user)).team_id
    if (!team_id) return { q, extra: '', extraParams: [], none: true }
    return {
      q, none: false, extraParams: [team_id],
      extra: `EXISTS (SELECT 1 FROM feed_domain_post_audience_teams ft WHERE ft.post_id = p.uuid AND ft.team_id = $${q.params.length + 1})`,
    }
  }
  if (wanted) throw validationError({ filter: 'Chọn official hoặc team.' })
  return { q, extra: '', extraParams: [], none: false }
}

async function post_list(ctx: Ctx) {
  const { q, extra, extraParams, none } = await list_queryset(ctx)
  const count = none ? 0 : await count_posts(q, extra, extraParams)
  const page = pageWindow({ absoluteUrl: ctx.absoluteUrl(), query: ctx.query }, count)
  const rows = none ? [] : await select_posts(q, extra, extraParams, 'p.pinned_at DESC NULLS LAST, p.created_at DESC', page.limit, page.offset)
  return page.body(await PostSerializer.many(rows, await serializer_context(ctx)))
}

/** self.get_object(): the visible post with this pk, or 404 "No Post matches the given query.". */
async function get_object(ctx: Ctx): Promise<Post> {
  const q = await visible_posts(ctx.user)
  const pk = uuidOr500(ctx.params.pk)
  const rows = await select_posts(q, `p.uuid = $${q.params.length + 1}`, [pk])
  if (!rows[0]) throw notFound('No Post matches the given query.')
  return rows[0]
}

async function post_create(ctx: Ctx) {
  await require_capability(ctx.user, CREATE_POST)
  const data = PostCreateSerializer(ctx.data)
  const post = await create_post({ actor: ctx.user as RequestUser, uploads: ctx.files.filter(f => f.field === 'attachments'), ...data })
  return respond(201, await PostSerializer(post, await serializer_context(ctx)))
}

async function post_retrieve(ctx: Ctx) {
  const post = await get_object(ctx)
  return PostSerializer(post, await serializer_context(ctx))
}

async function post_partial_update(ctx: Ctx) {
  const post = await get_object(ctx)
  const data = PostEditSerializer(ctx.data)
  const updated = await edit_post({ actor: ctx.user, post, content: data.content })
  return PostSerializer(updated, await serializer_context(ctx))
}

async function post_pin(ctx: Ctx) {
  const post = await get_object(ctx)
  const updated = await set_pinned({ actor: ctx.user, post, pinned: ctx.method === 'PUT' })
  return PostSerializer(updated, await serializer_context(ctx))
}

async function post_destroy(ctx: Ctx) {
  const post = await get_object(ctx)
  await soft_delete({ actor: ctx.user, instance: post })
  return noContent()
}

async function post_comments(ctx: Ctx) {
  await require_capability(ctx.user, COMMENT)
  const post = await get_object(ctx)
  const data = CommentCreateSerializer(ctx.data)
  const parent_uuid = data.parent_uuid ?? null
  const parent = parent_uuid
    ? (await currentDb().query<Comment>('SELECT * FROM feed_domain_comment WHERE uuid = $1', [parent_uuid])).rows[0] ?? null
    : null
  if (parent_uuid && parent === null) throw notFound()
  const comment = await add_comment({ actor: ctx.user, post, parent, content: data.content })
  return respond(201, await CommentSerializer(comment, await serializer_context(ctx)))
}

async function post_reaction(ctx: Ctx) {
  await require_capability(ctx.user, REACT)
  const post = await get_object(ctx)
  if (ctx.method === 'DELETE') {
    const me = await employee_profile(ctx.user as any)
    await currentDb().query('DELETE FROM feed_domain_postreaction WHERE post_id = $1 AND actor_id = $2', [post.uuid, me?.uuid ?? null])
    return noContent()
  }
  const data = ReactionSerializer(ctx.data)
  const reaction = await set_reaction({ actor: ctx.user, target: post, kind: data.kind })
  return { kind: reaction.kind }
}

async function post_reaction_people(ctx: Ctx) {
  return { results: await reaction_people('feed_domain_postreaction', 'post_id', (await get_object(ctx)).uuid) }
}

async function post_share(ctx: Ctx) {
  await require_capability(ctx.user, SHARE)
  const original = await get_object(ctx)
  const data = ShareSerializer(ctx.data)
  const post = await share_post({ actor: ctx.user, original, ...data })
  return respond(201, await PostSerializer(post, await serializer_context(ctx)))
}

/** Detail routes resolve only when the pk matches the router lookup regex [^/.]+. */
const withPk = (fn: (ctx: Ctx) => Promise<unknown>) => async (ctx: Ctx) => (ctx.params.pk === undefined || ctx.params.pk.includes('.') ? html404() : fn(ctx))

export const PostViewSet = {
  list: defineView({ get: post_list, post: post_create }),
  detail: defineView({ get: withPk(post_retrieve), patch: withPk(post_partial_update), delete: withPk(post_destroy) }),
  comments: defineView({ post: withPk(post_comments) }),
  pin: defineView({ put: withPk(post_pin), delete: withPk(post_pin) }),
  reaction: defineView({ get: withPk(post_reaction_people), put: withPk(post_reaction), delete: withPk(post_reaction) }),
  share: defineView({ post: withPk(post_share) }),
} satisfies Record<string, ViewDef>

// ---------------------------------------------------------------- comments

/** CommentDetailView._comment: a comment of a visible post, or 404. */
async function _comment(ctx: Ctx, comment_uuid: string): Promise<Comment> {
  const q = await visible_posts(ctx.user)
  const comment = (await currentDb().query<Comment>(
    `SELECT c.* FROM feed_domain_comment c WHERE c.uuid = $${q.params.length + 1}
       AND c.post_id IN (SELECT p.uuid FROM feed_domain_post p WHERE ${q.where})`, [...q.params, comment_uuid])).rows[0]
  if (!comment) throw notFound()
  return comment
}

export const CommentDetailView = defineView({
  async delete(ctx) {
    await soft_delete({ actor: ctx.user, instance: await _comment(ctx, ctx.params.comment_uuid) })
    return noContent()
  },
})

export const CommentReactionView = defineView({
  async get(ctx) {
    const comment = await _comment(ctx, ctx.params.comment_uuid)
    if (comment.deleted_at) throw notFound()
    return { results: await reaction_people('feed_domain_commentreaction', 'comment_id', comment.uuid) }
  },
  async put(ctx) {
    await require_capability(ctx.user, REACT)
    const comment = await _comment(ctx, ctx.params.comment_uuid)
    if (comment.deleted_at) throw permissionDenied('Không thể reaction bình luận đã xóa.')
    const data = ReactionSerializer(ctx.data)
    const reaction = await set_reaction({ actor: ctx.user, target: comment, kind: data.kind })
    return { kind: reaction.kind }
  },
  async delete(ctx) {
    const comment = await _comment(ctx, ctx.params.comment_uuid)
    const me = await employee_profile(ctx.user as any)
    await currentDb().query('DELETE FROM feed_domain_commentreaction WHERE comment_id = $1 AND actor_id = $2', [comment.uuid, me?.uuid ?? null])
    return noContent()
  },
})

// ---------------------------------------------------------------- attachments, audience, highlights

export const AttachmentDownloadView = defineView({
  async get(ctx) {
    await get_actor_employee(ctx.user)
    const q = await visible_posts(ctx.user)
    const attachment = (await currentDb().query<PostAttachment>(
      `SELECT a.* FROM feed_domain_postattachment a JOIN feed_domain_post pp ON pp.uuid = a.post_id
       WHERE a.uuid = $${q.params.length + 1} AND a.deleted_at IS NULL AND pp.deleted_at IS NULL
         AND a.post_id IN (SELECT p.uuid FROM feed_domain_post p WHERE ${q.where})`, [...q.params, ctx.params.attachment_uuid])).rows[0]
    if (!attachment) throw notFound()
    try {
      return await protected_file_response(attachment.storage_key, attachment.original_name, attachment.content_type)
    } catch (e) {
      if (e instanceof FileNotFoundError) throw notFound()
      throw e
    }
  },
})

export const AudienceOptionsView = defineView({
  async get(ctx) {
    await get_actor_employee(ctx.user)
    const db = currentDb()
    const employees = (await db.query<{ uuid: string; employee_code: string; display_name: string; team_id: string | null; team_name: string | null }>(
      `SELECT e.uuid, e.employee_code, e.display_name, e.team_id, t.name AS team_name
       FROM people_domain_employee e LEFT JOIN people_domain_team t ON t.uuid = e.team_id
       WHERE e.employment_status IN ('probation', 'official') ORDER BY e.display_name ASC, e.employee_code ASC`)).rows
    const teams = (await db.query<{ uuid: string; code: string; name: string }>(
      'SELECT uuid, code, name FROM people_domain_team WHERE is_active = true ORDER BY name ASC')).rows
    return {
      employees: employees.map(item => ({
        uuid: item.uuid, employee_code: item.employee_code, display_name: item.display_name || item.employee_code,
        team_uuid: item.team_id ?? null, team_name: item.team_id ? item.team_name : null,
      })),
      teams: teams.map(item => ({ uuid: item.uuid, code: item.code, name: item.name })),
    }
  },
})

/** User 03/12/2026 (ADR-0131): this month's birthdays (day/month only) and the last 30 days' newcomers. */
export const FeedHighlightsView = defineView({
  async get(ctx) {
    await get_actor_employee(ctx.user)
    await require_capability(ctx.user, VIEW_FEED)
    return feed_highlights()
  },
})

/** DefaultRouter API root. */
export const APIRootView = defineView({
  get(ctx) {
    return { posts: `${ctx.secure ? 'https' : 'http'}://${ctx.host}/api/v1/feed/posts/` }
  },
})

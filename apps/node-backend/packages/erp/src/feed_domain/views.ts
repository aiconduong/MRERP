// Port of feed_domain/views.py (PostViewSet + APIViews). urls.ts mounts them like urls.py (DefaultRouter "posts").
import type { Ctx, RequestUser, ViewDef } from '@mrerp/core'
import { currentDb, defineView, localDate, noContent, notFound, now, pageWindow, permissionDenied, rawResponse, respond, validationError } from '@mrerp/core'
import { FileNotFoundError, protected_file_response } from '../config/file_storage.js'
import { get_actor_employee } from '../people_domain/access.js'
import { title_sql } from '../people_domain/job_titles.js'
import { employee_profile } from '../people_domain/models.js'
import { VIEW_REWARDS } from '../rewards_domain/capabilities.js'
import { require_capability } from '../people_domain/views.js'
import { type PostQuery, count_posts, select_posts, visible_posts } from './access.js'
import { COMMENT, CREATE_POST, REACT, SHARE, VIEW_FEED } from './capabilities.js'
import { feed_highlights } from './highlights.js'
import { mark_seen, remind_unseen, seen_people, set_saved, vote } from './interactions.js'
import type { Comment, Post, PostAttachment } from './models.js'
import {
  CommentCreateSerializer, CommentSerializer, PostCreateSerializer, PostEditSerializer, PostSerializer, ReactionSerializer, reaction_people,
  type SerializerContext, ShareSerializer,
} from './serializers.js'
import { WORKING, add_comment, create_post, edit_post, set_pinned, set_reaction, share_post, soft_delete } from './services.js'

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

// ---------------------------------------------------------------- walls (ADR-0195)

interface WallPerson {
  uuid: string; employee_code: string; display_name: string; job_title: string; team_id: string | null; team_name: string | null
  date_of_birth: string | null; joined_on: string | null; employment_status: string
}

/** The person whose wall is asked for, by uuid or staff code (people who left included), or 404. */
async function wall_person(who: string): Promise<WallPerson> {
  const uuid = pyUuid(who)
  const person = (await currentDb().query<WallPerson>(
    `SELECT e.uuid, e.employee_code, e.display_name, ${title_sql()} AS job_title, e.team_id, t.name AS team_name,
        e.date_of_birth::text AS date_of_birth, e.joined_on::text AS joined_on, e.employment_status
     FROM people_domain_employee e LEFT JOIN people_domain_team t ON t.uuid = e.team_id
     WHERE ${uuid ? 'e.uuid = $1' : 'upper(e.employee_code) = upper($1)'} LIMIT 1`, [uuid ?? who])).rows[0]
  if (!person) throw notFound('Không tìm thấy trang cá nhân này.')
  return person
}

/** What is on a wall: written on it by anyone, plus the owner's own Bảng tin posts ($n = the owner). */
const on_wall = (n: number) => `(p.wall_owner_id = $${n} OR (p.author_id = $${n} AND p.wall_owner_id IS NULL))`

/**
 * GET feed/walls/<uuid or staff code>/: the head of a person's wall. Only what every colleague may already know:
 * name, staff code, position, Team, the day they joined, birthday as day and month. Never the year of birth, phone,
 * e-mail or bank details. Stars are those received this year (the public leaderboard number), not the wallet balance.
 */
export const WallView = defineView({
  async get(ctx) {
    const actor = await get_actor_employee(ctx.user)
    const q = await visible_posts(ctx.user)
    const person = await wall_person(ctx.params.who)
    const db = currentDb()
    const n = q.params.length + 1
    const today = localDate(now())
    const working = WORKING.includes(person.employment_status)
    const is_me = person.uuid === actor.uuid
    const stars = ctx.user.hasPerm(VIEW_REWARDS)
      ? Math.max(0, Number((await db.query<{ stars: string | null }>(
        `SELECT SUM(amount) AS stars FROM rewards_domain_starledgerentry
         WHERE employee_id = $1 AND created_at >= $2 AND entry_type IN ('grant', 'adjustment', 'gift')`,
        [person.uuid, `${today.slice(0, 4)}-01-01T00:00:00+07:00`])).rows[0].stars ?? 0))
      : null
    // Stars colleagues gave this person this year, with who gave them and the note that came along (ADR-0197).
    const star_gifts = ctx.user.hasPerm(VIEW_REWARDS)
      ? (await db.query<{ uuid: string; from_uuid: string; from_name: string; from_code: string; amount: number; message: string; created_at: string }>(
        `SELECT g.uuid, s.uuid AS from_uuid, COALESCE(NULLIF(s.display_name, ''), s.employee_code) AS from_name, s.employee_code AS from_code, g.amount, g.message, g.created_at
         FROM rewards_domain_stargift g JOIN people_domain_employee s ON s.uuid = g.sender_id
         WHERE g.recipient_id = $1 AND g.created_at >= $2 ORDER BY g.created_at DESC LIMIT 500`,
        [person.uuid, `${today.slice(0, 4)}-01-01T00:00:00+07:00`])).rows.map(g => ({ ...g, amount: Number(g.amount), created_at: new Date(g.created_at).toISOString() }))
      : null
    const teammates = person.team_id
      ? (await db.query<{ uuid: string; employee_code: string; display_name: string; job_title: string }>(
        `SELECT e.uuid, e.employee_code, e.display_name, ${title_sql()} AS job_title FROM people_domain_employee e
         WHERE e.team_id = $1 AND e.uuid <> $2 AND e.employment_status = ANY($3::text[]) ORDER BY e.employee_code ASC LIMIT 8`,
        [person.team_id, person.uuid, WORKING])).rows
      : []
    return {
      person: {
        uuid: person.uuid, employee_code: person.employee_code, display_name: person.display_name || person.employee_code,
        job_title: person.job_title || '', team_name: person.team_name ?? null, stars, working,
        birthday: person.date_of_birth ? { day: Number(person.date_of_birth.slice(8, 10)), month: Number(person.date_of_birth.slice(5, 7)) } : null,
      },
      is_me,
      can_write: working && ctx.user.hasPerm(CREATE_POST),
      can_message: working && !is_me,
      counts: {
        wall: await count_posts(q, `p.wall_owner_id = $${n}`, [person.uuid]),
        own: await count_posts(q, `p.author_id = $${n} AND p.wall_owner_id IS NULL`, [person.uuid]),
        notes: await count_posts(q, `p.wall_owner_id = $${n} AND p.author_id <> $${n}`, [person.uuid]),
        wishes: await count_posts(q, `p.wall_owner_id = $${n} AND p.author_id <> $${n} AND p.created_at >= $${n + 1}`, [person.uuid, `${today}T00:00:00+07:00`]),
      },
      teammates: teammates.map(item => ({ uuid: item.uuid, employee_code: item.employee_code, display_name: item.display_name || item.employee_code, job_title: item.job_title || '' })),
      star_gifts,
    }
  },
})

// ---------------------------------------------------------------- PostViewSet

/** get_queryset() for the list action: pinned first (latest pin on top), then filter=official|team; or one wall. */
async function list_queryset(ctx: Ctx): Promise<{ q: PostQuery; extra: string; extraParams: unknown[]; none: boolean; order: string }> {
  const q = await visible_posts(ctx.user)
  const n = q.params.length + 1
  // ADR-0195: ?wall=<uuid or staff code> lists that wall, newest first. Bảng tin never lists what is on a wall.
  if (ctx.query.wall) {
    const person = await wall_person(ctx.query.wall)
    return { q, extra: on_wall(n), extraParams: [person.uuid], none: false, order: 'p.created_at DESC' }
  }
  const order = 'p.pinned_at DESC NULLS LAST, p.created_at DESC'
  const feed = 'p.wall_owner_id IS NULL'
  // User 03/12/2026 (ADR-0131): "Thông báo chính thức" / "Team của tôi", always inside what the actor can see.
  const wanted = ctx.query.filter ?? ''
  if (wanted === 'official') return { q, extra: `${feed} AND p.is_official = true`, extraParams: [], none: false, order }
  if (wanted === 'team') {
    const team_id = (await get_actor_employee(ctx.user)).team_id
    if (!team_id) return { q, extra: '', extraParams: [], none: true, order }
    return {
      q, none: false, extraParams: [team_id], order,
      extra: `${feed} AND EXISTS (SELECT 1 FROM feed_domain_post_audience_teams ft WHERE ft.post_id = p.uuid AND ft.team_id = $${n})`,
    }
  }
  // ADR-0198: what I saved, latest saved first; posts I can no longer read stay out, wall posts are included.
  if (wanted === 'saved') {
    const me = (await get_actor_employee(ctx.user)).uuid
    return { q, none: false, extraParams: [me], extra: `EXISTS (SELECT 1 FROM feed_domain_saved fs WHERE fs.post_id = p.uuid AND fs.employee_id = $${n})`,
      order: `(SELECT fs.created_at FROM feed_domain_saved fs WHERE fs.post_id = p.uuid AND fs.employee_id = $${n}) DESC` }
  }
  if (wanted) throw validationError({ filter: 'Chọn official, team hoặc saved.' })
  return { q, extra: feed, extraParams: [], none: false, order }
}

async function post_list(ctx: Ctx) {
  const { q, extra, extraParams, none, order } = await list_queryset(ctx)
  const count = none ? 0 : await count_posts(q, extra, extraParams)
  const page = pageWindow({ absoluteUrl: ctx.absoluteUrl(), query: ctx.query }, count)
  const rows = none ? [] : await select_posts(q, extra, extraParams, order, page.limit, page.offset)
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
  const updated = await edit_post({ actor: ctx.user, post, content: data.content, mentions: data.mentions })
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
  const photo = ctx.files.find(f => f.field === 'photo') ?? null
  const data = CommentCreateSerializer(ctx.data, !!photo)
  const parent_uuid = data.parent_uuid ?? null
  const parent = parent_uuid
    ? (await currentDb().query<Comment>('SELECT * FROM feed_domain_comment WHERE uuid = $1', [parent_uuid])).rows[0] ?? null
    : null
  if (parent_uuid && parent === null) throw notFound()
  const comment = await add_comment({ actor: ctx.user, post, parent, content: data.content, mentions: data.mentions, sticker: data.sticker, photo })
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

// ---------------------------------------------------------------- ADR-0198: vote, save, seen, remind

async function post_vote(ctx: Ctx) {
  await require_capability(ctx.user, REACT)
  const post = await get_object(ctx)
  const option = pyUuid(String(ctx.data?.option ?? ''))
  if (!option) throw validationError({ option: 'Lựa chọn không hợp lệ.' })
  await vote({ actor: ctx.user, post, option })
  return noContent()
}

async function post_save(ctx: Ctx) {
  await set_saved({ actor: ctx.user, post: await get_object(ctx), saved: ctx.method === 'PUT' })
  return noContent()
}

async function post_mark_seen(ctx: Ctx) {
  await mark_seen({ actor: ctx.user, post: await get_object(ctx) })
  return noContent()
}

const post_seen = async (ctx: Ctx) => seen_people({ actor: ctx.user, post: await get_object(ctx) })
const post_remind = async (ctx: Ctx) => ({ sent: await remind_unseen({ actor: ctx.user, post: await get_object(ctx) }) })

/** GET feed/fresh/?after=<created_at of the newest post on screen>&filter=: how many newer posts others wrote. */
export const FreshView = defineView({
  async get(ctx) {
    const after = new Date(ctx.query.after ?? '')
    if (Number.isNaN(after.getTime())) throw validationError({ after: 'Thời điểm không hợp lệ.' })
    const { q, extra, extraParams, none } = await list_queryset(ctx)
    if (none || ctx.query.filter === 'saved') return { count: 0 }
    const me = (await get_actor_employee(ctx.user)).uuid, n = q.params.length + extraParams.length
    return { count: await count_posts(q, `(${extra}) AND p.created_at > $${n + 1} AND p.author_id <> $${n + 2}`, [...extraParams, ctx.query.after, me]) }
  },
})

/** Detail routes resolve only when the pk matches the router lookup regex [^/.]+. */
const withPk = (fn: (ctx: Ctx) => Promise<unknown>) => async (ctx: Ctx) => (ctx.params.pk === undefined || ctx.params.pk.includes('.') ? html404() : fn(ctx))

export const PostViewSet = {
  list: defineView({ get: post_list, post: post_create }),
  detail: defineView({ get: withPk(post_retrieve), patch: withPk(post_partial_update), delete: withPk(post_destroy) }),
  comments: defineView({ post: withPk(post_comments) }),
  pin: defineView({ put: withPk(post_pin), delete: withPk(post_pin) }),
  reaction: defineView({ get: withPk(post_reaction_people), put: withPk(post_reaction), delete: withPk(post_reaction) }),
  share: defineView({ post: withPk(post_share) }),
  vote: defineView({ put: withPk(post_vote) }),
  save: defineView({ put: withPk(post_save), delete: withPk(post_save) }),
  seen: defineView({ get: withPk(post_seen), post: withPk(post_mark_seen) }),
  remind: defineView({ post: withPk(post_remind) }),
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

/** The photo of a comment, for whoever may read the post; gone once the comment is deleted. */
export const CommentPhotoView = defineView({
  async get(ctx) {
    const comment = await _comment(ctx, ctx.params.comment_uuid)
    if (comment.deleted_at || !comment.photo_key) throw notFound()
    try {
      return await protected_file_response(comment.photo_key, comment.photo_name, comment.photo_type)
    } catch (e) {
      if (e instanceof FileNotFoundError) throw notFound()
      throw e
    }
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

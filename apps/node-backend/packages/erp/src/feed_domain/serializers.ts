// Port of feed_domain/serializers.py. Output serializers are async functions (they follow relations with queries);
// input serializers validate request data with the DRF field helpers and throw the DRF 400 on failure.
import { boolField, charField, choiceField, currentDb, drfDateTime, listField, uuidField, validationError } from '@mrerp/core'
import type { Errors, RequestUser } from '@mrerp/core'
import { type FeedExtras, MAX_MENTIONS, POLL_DAYS, type PollInput, load_extras } from './interactions.js'
import type { Employee } from '../people_domain/models.js'
import { MODERATE, PUBLISH_OFFICIAL } from './capabilities.js'
import {
  type Comment, type Post, type PostAttachment, REACTION_KIND_CHOICES, type ReactionKindValue, audience_employees, audience_teams, get_post,
} from './models.js'

/** serializer context={"request": request}: the user and user.employee_profile.pk (null without a profile). */
/** wall_owner_id: set while serializing the comments of a wall post, whose owner may delete them (ADR-0195). */
export interface SerializerContext { request?: { user: RequestUser; employee_uuid: string | null }; wall_owner_id?: string | null; extras?: FeedExtras }

// ---------------------------------------------------------------- output

export function AttachmentSerializer(attachment: PostAttachment) {
  return {
    uuid: attachment.uuid,
    original_name: attachment.original_name,
    content_type: attachment.content_type,
    size: Number(attachment.size),
    download_url: `/api/v1/feed/attachments/${attachment.uuid}/download/`,
  }
}

/** ReactionSummaryMixin.get_reaction_summary over feed_domain_postreaction / feed_domain_commentreaction. */
async function reaction_summary(table: 'feed_domain_postreaction' | 'feed_domain_commentreaction', column: 'post_id' | 'comment_id', pk: string, context: SerializerContext) {
  const summary: Record<string, number> = Object.fromEntries(REACTION_KIND_CHOICES.map(k => [k, 0]))
  const actor_id = context.request?.employee_uuid ?? null
  let my_reaction: string | null = null
  const rows = (await currentDb().query<{ kind: string; actor_id: string; name: string }>(
    `SELECT r.kind, r.actor_id, coalesce(nullif(e.display_name, ''), e.employee_code) AS name FROM ${table} r JOIN people_domain_employee e ON e.uuid = r.actor_id WHERE r.${column} = $1 ORDER BY r.updated_at DESC`, [pk])).rows
  for (const reaction of rows) {
    if (!(reaction.kind in summary)) throw new Error(`KeyError: '${reaction.kind}'`)
    summary[reaction.kind] += 1
    if (reaction.actor_id === actor_id) my_reaction = reaction.kind
  }
  // ADR-0198: the two latest colleagues, the reader left out, for "Lan, Minh và 12 người khác".
  return { counts: summary, mine: my_reaction, names: rows.filter(r => r.actor_id !== actor_id).slice(0, 2).map(r => r.name) }
}

/** User 22/12/2026: who reacted, latest first. Callers check that the reader may see the post. */
export async function reaction_people(table: 'feed_domain_postreaction' | 'feed_domain_commentreaction', column: 'post_id' | 'comment_id', pk: string) {
  return (await currentDb().query<{ kind: string; employee_code: string; display_name: string; team_name: string | null }>(
    `SELECT r.kind, e.employee_code, e.display_name, t.name AS team_name FROM ${table} r
       JOIN people_domain_employee e ON e.uuid = r.actor_id LEFT JOIN people_domain_team t ON t.uuid = e.team_id
      WHERE r.${column} = $1 ORDER BY r.updated_at DESC, e.employee_code`, [pk])).rows
}

async function employee(pk: string): Promise<Employee> {
  return (await currentDb().query<Employee>('SELECT * FROM people_domain_employee WHERE uuid = $1', [pk])).rows[0]
}

export async function CommentSerializer(comment: Comment, context: SerializerContext): Promise<Record<string, unknown>> {
  const author = await employee(comment.author_id)
  const request = context.request
  let replies: Record<string, unknown>[] = []
  if (!comment.parent_id) {
    const rows = (await currentDb().query<Comment>('SELECT * FROM feed_domain_comment WHERE parent_id = $1 ORDER BY created_at ASC', [comment.uuid])).rows
    replies = await CommentSerializer.many(rows, context)
  }
  return {
    uuid: comment.uuid,
    author_name: author.display_name,
    author_code: author.employee_code,
    parent: comment.parent_id ?? null,
    content: comment.deleted_at ? 'Bình luận đã bị xóa' : comment.content,
    sticker: comment.deleted_at ? '' : comment.sticker,
    photo_url: comment.deleted_at || !comment.photo_key ? null : `/api/v1/feed/comments/${comment.uuid}/photo/`,
    mentions: comment.deleted_at ? [] : context.extras?.mentions.get(comment.uuid) ?? [],
    deleted_at: drfDateTime(comment.deleted_at),
    deletion_mode: comment.deletion_mode,
    reaction_summary: await reaction_summary('feed_domain_commentreaction', 'comment_id', comment.uuid, context),
    replies,
    can_delete: !!(request && (comment.author_id === request.employee_uuid || request.user.hasPerm(MODERATE)
      || (!!context.wall_owner_id && context.wall_owner_id === request.employee_uuid))),
    created_at: drfDateTime(comment.created_at),
  }
}
CommentSerializer.many = async (rows: Comment[], context: SerializerContext) => {
  const out: Record<string, unknown>[] = []
  for (const row of rows) out.push(await CommentSerializer(row, context))
  return out
}

export async function OriginalPostSerializer(post: Post) {
  const author = await employee(post.author_id)
  return {
    uuid: post.uuid,
    author_name: author.display_name,
    content: post.deleted_at === null ? post.content : 'Nội dung gốc không còn khả dụng',
    available: post.deleted_at === null,
    created_at: drfDateTime(post.created_at),
  }
}

export async function PostCompactSerializer(post: Post) {
  const author = await employee(post.author_id)
  // attachments.count: every attachment row, soft-deleted ones included.
  const count = (await currentDb().query<{ n: number }>('SELECT count(*)::int AS n FROM feed_domain_postattachment WHERE post_id = $1', [post.uuid])).rows[0].n
  return {
    uuid: post.uuid,
    author_name: author.display_name,
    author_code: author.employee_code,
    content: post.content,
    is_official: post.is_official,
    attachment_count: count,
    created_at: drfDateTime(post.created_at),
  }
}
PostCompactSerializer.many = async (rows: Post[]) => {
  const out = []
  for (const row of rows) out.push(await PostCompactSerializer(row))
  return out
}

export async function PostSerializer(post: Post, context: SerializerContext): Promise<Record<string, unknown>> {
  const db = currentDb()
  const request = context.request
  const author = await employee(post.author_id)
  const employees = await audience_employees(post)
  const teams = await audience_teams(post)
  const attachments = post.deleted_at
    ? []
    : (await db.query<PostAttachment>('SELECT * FROM feed_domain_postattachment WHERE post_id = $1 AND deleted_at IS NULL ORDER BY created_at ASC', [post.uuid])).rows.map(AttachmentSerializer)
  const roots = (await db.query<Comment>('SELECT * FROM feed_domain_comment WHERE post_id = $1 AND parent_id IS NULL ORDER BY created_at ASC', [post.uuid])).rows
  const shared = post.shared_from_id ? await get_post(post.shared_from_id) : null
  const wall_owner = post.wall_owner_id ? await employee(post.wall_owner_id) : null
  const official = !!request?.user.hasPerm(PUBLISH_OFFICIAL)
  const extras = context.extras ?? await load_extras([post], request?.employee_uuid ?? null, official)
  const on_my_wall = !!(request && wall_owner && wall_owner.uuid === request.employee_uuid)
  return {
    uuid: post.uuid,
    author: post.author_id,
    author_name: author.display_name,
    author_code: author.employee_code,
    content: post.content,
    company_scope: post.company_scope,
    audience_employees: employees.map(e => e.uuid),
    audience_employee_names: employees.map(e => e.display_name),
    audience_teams: teams.map(t => t.uuid),
    audience_team_names: teams.map(t => t.name),
    is_official: post.is_official,
    shared_post: shared ? await OriginalPostSerializer(shared) : null,
    attachments,
    comments: await CommentSerializer.many(roots, { ...context, extras, wall_owner_id: post.wall_owner_id ?? null }),
    reaction_summary: await reaction_summary('feed_domain_postreaction', 'post_id', post.uuid, context),
    deleted_at: drfDateTime(post.deleted_at),
    deletion_mode: post.deletion_mode,
    can_delete: !!(request && (post.author_id === request.employee_uuid || request.user.hasPerm(MODERATE) || on_my_wall)),
    pinned: post.pinned_at !== null,
    can_pin: !!(request && post.deleted_at === null && !wall_owner && request.user.hasPerm(PUBLISH_OFFICIAL)),
    can_edit: !!(request && post.deleted_at === null && post.author_id === request.employee_uuid),
    edited_at: drfDateTime(post.edited_at),
    created_at: drfDateTime(post.created_at),
    // ADR-0198
    mentions: extras.mentions.get(post.uuid) ?? [],
    poll: extras.polls.get(post.uuid) ?? null,
    saved: extras.saved.has(post.uuid),
    seen: extras.seen.get(post.uuid) ?? null,
    unseen: post.track_seen && !extras.seen_by_me.has(post.uuid) && post.author_id !== request?.employee_uuid,
    // ADR-0195: whose wall this is on; null for a Bảng tin post.
    wall_owner: wall_owner ? { uuid: wall_owner.uuid, name: wall_owner.display_name || wall_owner.employee_code, code: wall_owner.employee_code } : null,
  }
}
PostSerializer.many = async (rows: Post[], context: SerializerContext) => {
  const out: Record<string, unknown>[] = []
  const extras = await load_extras(rows, context.request?.employee_uuid ?? null, !!context.request?.user.hasPerm(PUBLISH_OFFICIAL))
  for (const row of rows) out.push(await PostSerializer(row, { ...context, extras }))
  return out
}

// ---------------------------------------------------------------- input

const fail = (errors: Errors) => { if (Object.keys(errors).length) throw validationError(errors as any) }

/**
 * serializers.JSONField(binary=True, default=list): a JSON string (form or JSON body) is parsed with json.loads;
 * any other value (a JSON list included) is "invalid". Missing -> [].
 */
function jsonBinaryField(data: any, name: string, errors: Errors): unknown {
  const has = data != null && typeof data === 'object' && Object.prototype.hasOwnProperty.call(data, name)
  if (!has) return []
  const value = data[name]
  if (value === null) { (errors[name] = ['This field may not be null.']); return undefined }
  if (typeof value !== 'string') { errors[name] = ['Giá trị bắt buộc phải là định dạng JSON.']; return undefined }
  try {
    return pyJsonLoads(value)
  } catch {
    errors[name] = ['Giá trị bắt buộc phải là định dạng JSON.']
    return undefined
  }
}

/** json.loads: like JSON.parse but also NaN/Infinity (Python accepts them). Surrounding whitespace allowed. */
function pyJsonLoads(text: string): unknown {
  const t = text.trim()
  if (t === 'NaN') return NaN
  if (t === 'Infinity') return Infinity
  if (t === '-Infinity') return -Infinity
  return JSON.parse(text)
}

const UUID_TEXT = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i
/** A list or object sent as itself (JSON body) or as JSON text (form). */
function loose(data: any, name: string): unknown {
  const value = data != null && typeof data === 'object' ? data[name] : undefined
  if (typeof value !== 'string') return value ?? undefined
  if (!value) return undefined
  try { return JSON.parse(value) } catch { return NaN }
}
/** ADR-0198: uuids of the people named with "@". */
function mentionsField(data: any, errors: Errors): string[] {
  const value = loose(data, 'mentions')
  if (value === undefined) return []
  if (!Array.isArray(value) || value.length > MAX_MENTIONS || !value.every(v => typeof v === 'string' && UUID_TEXT.test(v))) { errors.mentions = [`Nhắc tên không hợp lệ (tối đa ${MAX_MENTIONS} người).`]; return [] }
  return value.map(v => v.toLowerCase())
}
/** ADR-0198: 2–6 different choices of at most 80 characters, open for 1, 3 or 7 days. */
function pollField(data: any, errors: Errors): PollInput | null {
  const value = loose(data, 'poll') as any
  if (value === undefined) return null
  const options = Array.isArray(value?.options) && value.options.every((v: unknown) => typeof v === 'string') ? value.options.map((v: string) => v.trim()) : []
  if (options.length < 2 || options.length > 6 || options.some((v: string) => !v || Array.from(v).length > 80) || new Set(options.map((v: string) => v.toLocaleLowerCase('vi'))).size !== options.length) {
    errors.poll = ['Bình chọn cần 2 đến 6 lựa chọn khác nhau, mỗi lựa chọn tối đa 80 ký tự.']; return null
  }
  if (!POLL_DAYS.includes(value.days)) { errors.poll = ['Bình chọn kết thúc sau 1, 3 hoặc 7 ngày.']; return null }
  return { options, multiple: value.multiple === true, days: value.days }
}

export interface PostCreateData {
  mentions: string[]
  poll: PollInput | null
  wall_owner_uuid: string | null
  content?: string
  company_scope: boolean
  employee_uuids: unknown[]
  team_uuids: unknown[]
  is_official: boolean
}

/** PostCreateSerializer(data=request.data).is_valid(raise_exception=True).validated_data */
export function PostCreateSerializer(data: any): PostCreateData {
  const errors: Errors = {}
  const content = charField(data, 'content', errors, { required: false, allowBlank: true, maxLength: 12000 })
  const company_scope = boolField(data, 'company_scope', errors, { default: false })
  const employee_uuids = jsonBinaryField(data, 'employee_uuids', errors)
  if (employee_uuids !== undefined && !errors.employee_uuids && !Array.isArray(employee_uuids)) errors.employee_uuids = ['Danh sách Employee không hợp lệ.']
  const team_uuids = jsonBinaryField(data, 'team_uuids', errors)
  if (team_uuids !== undefined && !errors.team_uuids && !Array.isArray(team_uuids)) errors.team_uuids = ['Danh sách Team không hợp lệ.']
  const is_official = boolField(data, 'is_official', errors, { default: false })
  // ADR-0195: the employee whose wall the post is written on.
  const wall_owner_uuid = charField(data, 'wall_owner_uuid', errors, { required: false, allowBlank: true, maxLength: 36 })
  if (wall_owner_uuid && !/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(wall_owner_uuid)) errors.wall_owner_uuid = ['Trang cá nhân không hợp lệ.']
  const mentions = mentionsField(data, errors), poll = pollField(data, errors)
  fail(errors)
  const out: PostCreateData = { mentions, poll, wall_owner_uuid: wall_owner_uuid ? wall_owner_uuid.toLowerCase() : null, company_scope: !!company_scope, employee_uuids: employee_uuids as unknown[], team_uuids: team_uuids as unknown[], is_official: !!is_official }
  if (content !== undefined && content !== null) out.content = content
  return out
}

/** PostEditSerializer: content = CharField(allow_blank=True, max_length=12000, trim_whitespace=False) */
export function PostEditSerializer(data: any): { content: string; mentions: string[] } {
  const errors: Errors = {}
  const content = charField(data, 'content', errors, { allowBlank: true, maxLength: 12000, trim: false })
  const mentions = mentionsField(data, errors)
  fail(errors)
  return { content: content as string, mentions }
}

export interface CommentCreateData { content: string; parent_uuid?: string | null; mentions: string[]; sticker: string }
/** CommentCreateSerializer: content (1..4000, empty only beside a photo or instead of a sticker), parent_uuid (optional, nullable UUID). */
export function CommentCreateSerializer(data: any, has_photo = false): CommentCreateData {
  const errors: Errors = {}
  const sticker = charField(data, 'sticker', errors, { required: false, allowBlank: true, maxLength: 40 }) ?? ''
  const free = has_photo || !!sticker
  const content = charField(data, 'content', errors, free ? { required: false, allowBlank: true, maxLength: 4000 } : { minLength: 1, maxLength: 4000 }) ?? ''
  const parent_uuid = uuidField(data, 'parent_uuid', errors, { required: false, allowNull: true })
  const mentions = mentionsField(data, errors)
  // The same names as in Tin nhắn (ADR-0196); a sticker goes alone.
  if (sticker && (!/^[a-z0-9-]{1,40}$/.test(sticker) || content || has_photo)) errors.sticker = ['Nhãn dán không hợp lệ.']
  fail(errors)
  const out: CommentCreateData = { content, mentions, sticker }
  if (parent_uuid !== undefined) out.parent_uuid = parent_uuid
  return out
}

/** ReactionSerializer: kind = ChoiceField(ReactionKind.choices) */
export function ReactionSerializer(data: any): { kind: ReactionKindValue } {
  const errors: Errors = {}
  const kind = choiceField(data, 'kind', errors, REACTION_KIND_CHOICES)
  fail(errors)
  return { kind: kind as ReactionKindValue }
}

export interface ShareData { content?: string; company_scope: boolean; employee_uuids: string[]; team_uuids: string[] }

/** ShareSerializer: content, company_scope, employee_uuids / team_uuids = ListField(child=UUIDField(), default=list) */
export function ShareSerializer(data: any): ShareData {
  const errors: Errors = {}
  const content = charField(data, 'content', errors, { required: false, allowBlank: true, maxLength: 12000 })
  const company_scope = boolField(data, 'company_scope', errors, { default: false })
  const item = (v: unknown, i: number, errs: Errors) => {
    const one: Errors = {}
    const r = uuidField({ v }, 'v', one)
    if (one.v) { errs[i] = one.v; return undefined }
    return r as string
  }
  const employee_uuids = listField(data, 'employee_uuids', errors, item, { default: [] })
  const team_uuids = listField(data, 'team_uuids', errors, item, { default: [] })
  fail(errors)
  const out: ShareData = { company_scope: !!company_scope, employee_uuids: (employee_uuids ?? []) as string[], team_uuids: (team_uuids ?? []) as string[] }
  if (content !== undefined && content !== null) out.content = content
  return out
}

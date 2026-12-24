// Port of feed_domain/services.py.
import { randomUUID } from 'node:crypto'
import { atomic, currentDb, now, permissionDenied, validationError } from '@mrerp/core'
import type { RequestUser, UploadedFile } from '@mrerp/core'
import { MAX_FILES_PER_PARENT, delete_stored_file, save_upload } from '../config/file_storage.js'
import { Kind } from '../dashboard_domain/models.js'
import { notify, notify_many } from '../dashboard_domain/services.js'
import { type Employee, type Team, require_employee_profile } from '../people_domain/models.js'
import { audit } from '../people_domain/services.js'
import { can_moderate } from './access.js'
import { type PollInput, create_poll, notify_mentions, save_mentions } from './interactions.js'
import { type Comment, type Post, type PostReaction, type CommentReaction, get_post, set_audience } from './models.js'

/** employment_status values of people still working. */
export const WORKING = ['probation', 'official']

/** Where a notification about this post opens: the wall it is on (ADR-0195), else Bảng tin. */
export const post_target = (post: Pick<Post, 'uuid' | 'wall_owner_id'>) =>
  post.wall_owner_id ? { target_type: 'wall', target_uuid: post.wall_owner_id } : { target_type: 'post', target_uuid: post.uuid }

/** Python str.strip() */
export const py_strip = (s: string) => s.replace(/^[\s\x1c-\x1f\x85]+|[\s\x1c-\x1f\x85]+$/gu, '')
const pyHead = (s: string, n: number) => Array.from(s).slice(0, n).join('')
const pyLen = (s: string) => Array.from(s).length

/** UUIDField.to_python for a pk__in lookup value: invalid values raise (unhandled -> HTTP 500, as in Django). */
function pkValue(value: unknown): string {
  if (typeof value === 'string') {
    const hex = value.replace(/urn:/g, '').replace(/uuid:/g, '').replace(/^[{}]+|[{}]+$/g, '').replace(/-/g, '')
    if (/^[0-9a-fA-F]{32}$/.test(hex)) {
      const h = hex.toLowerCase()
      return `${h.slice(0, 8)}-${h.slice(8, 12)}-${h.slice(12, 16)}-${h.slice(16, 20)}-${h.slice(20)}`
    }
  } else if (typeof value === 'number' && Number.isInteger(value) && value >= 0 && value < 2 ** 53) {
    const h = BigInt(value).toString(16).padStart(32, '0')
    return `${h.slice(0, 8)}-${h.slice(8, 12)}-${h.slice(12, 16)}-${h.slice(16, 20)}-${h.slice(20)}`
  }
  throw new Error(`“${String(value)}” is not a valid UUID.`)
}

/** len(set(values)) on the raw request values. */
const distinctCount = (values: unknown[]) => new Set(values.map(v => (typeof v === 'string' ? `s:${v}` : `j:${JSON.stringify(v)}`))).size

export async function _audience_recipients(post: Post): Promise<Employee[]> {
  if (post.company_scope) return []
  const q = models_q_direct_or_team(post)
  return (await currentDb().query<Employee>(
    `SELECT e.* FROM people_domain_employee e WHERE (${await q}) AND e.uuid <> $2 ORDER BY e.employee_code ASC`,
    [post.uuid, post.author_id])).rows
}

/** Q(direct_feed_posts=post) | Q(team_id__in=<post teams>) as SQL on people_domain_employee `e` ($1 = post uuid). */
export async function models_q_direct_or_team(post: Pick<Post, 'uuid'>): Promise<string> {
  const direct = 'EXISTS (SELECT 1 FROM feed_domain_post_audience_employees ae WHERE ae.employee_id = e.uuid AND ae.post_id = $1)'
  const teams = (await currentDb().query('SELECT 1 FROM feed_domain_post_audience_teams WHERE post_id = $1 LIMIT 1', [post.uuid])).rows.length
  if (!teams) return direct
  return `${direct} OR e.team_id IN (SELECT at.team_id FROM feed_domain_post_audience_teams at WHERE at.post_id = $1)`
}

export async function create_post(o: {
  actor: RequestUser; content?: string; company_scope: boolean; employee_uuids: unknown[]; team_uuids: unknown[]; is_official: boolean
  uploads?: UploadedFile[]; shared_from?: Post | null; wall_owner_uuid?: string | null; mentions?: string[]; poll?: PollInput | null
}): Promise<Post> {
  const uploads = o.uploads ?? []
  const shared_from = o.shared_from ?? null
  const actor = o.actor
  const actor_employee = await require_employee_profile(actor as any)
  if (o.content === undefined) throw new TypeError("create_post() missing 1 required keyword-only argument: 'content'")
  const { company_scope, employee_uuids, team_uuids, is_official } = o
  // ADR-0195: a post on someone's wall is open to every colleague, never official, shared or narrowed.
  let wall_owner: Employee | null = null
  if (o.wall_owner_uuid) {
    if (!company_scope || employee_uuids.length || team_uuids.length || is_official || shared_from) {
      throw validationError({ wall: 'Bài trên trang cá nhân không chọn người nhận, không là thông báo chính thức và không là bài chia sẻ.' })
    }
    wall_owner = (await currentDb().query<Employee>('SELECT * FROM people_domain_employee WHERE uuid = $1', [o.wall_owner_uuid])).rows[0] ?? null
    if (!wall_owner) throw validationError({ wall_owner_uuid: 'Không tìm thấy trang cá nhân này.' })
    if (!WORKING.includes(wall_owner.employment_status)) throw validationError({ wall_owner_uuid: 'Người này không còn làm việc nên không viết lên trang được.' })
  }
  if (company_scope && (employee_uuids.length || team_uuids.length)) {
    throw validationError({ audience: 'Phạm vi toàn công ty không kết hợp với người hoặc Team.' })
  }
  if (!company_scope && !employee_uuids.length && !team_uuids.length) {
    throw validationError({ audience: 'Hãy chọn ít nhất một người, Team hoặc toàn công ty.' })
  }
  if (is_official && (!company_scope || !actor.hasPerm('feed_domain.publish_official_post'))) {
    throw permissionDenied('Chỉ HR/CEO được đăng thông báo chính thức toàn công ty.')
  }
  if (!py_strip(o.content) && !uploads.length && shared_from === null) {
    throw validationError({ content: 'Bài viết cần có nội dung hoặc file đính kèm.' })
  }
  if (o.poll && !py_strip(o.content)) throw validationError({ content: 'Bình chọn cần có câu hỏi.' })
  if (uploads.length > MAX_FILES_PER_PARENT) throw validationError({ attachments: 'Mỗi bài viết tối đa 5 file.' })
  const db = currentDb()
  const employeeKeys = employee_uuids.map(pkValue)
  const teamKeys = team_uuids.map(pkValue)
  const employees = employeeKeys.length
    ? (await db.query<Employee>('SELECT * FROM people_domain_employee WHERE uuid = ANY($1::uuid[]) ORDER BY employee_code ASC', [employeeKeys])).rows
    : []
  const teams = teamKeys.length
    ? (await db.query<Team>('SELECT * FROM people_domain_team WHERE uuid = ANY($1::uuid[]) AND is_active ORDER BY name ASC', [teamKeys])).rows
    : []
  if (employees.length !== distinctCount(employee_uuids) || teams.length !== distinctCount(team_uuids)) {
    throw validationError({ audience: 'Audience chứa Employee hoặc Team không hợp lệ.' })
  }
  const stored: string[] = []
  let named: Employee[] = []
  try {
    const post = await atomic(async () => {
      const at = now()
      const created = (await currentDb().query<Post>(
        `INSERT INTO feed_domain_post (created_at, updated_at, uuid, content, company_scope, is_official, deleted_at, deletion_mode, author_id,
           deleted_by_id, shared_from_id, edited_at, pinned_at, pinned_by_id, wall_owner_id, track_seen)
         VALUES ($1, $1, $2, $3, $4, $5, NULL, '', $6, NULL, $7, NULL, NULL, NULL, $8, $5) RETURNING *`,
        [at, randomUUID(), py_strip(o.content!), company_scope, is_official, actor_employee.uuid, shared_from?.uuid ?? null, wall_owner?.uuid ?? null])).rows[0]
      await set_audience(created, employees, teams)
      if (o.poll) await create_poll(created.uuid, o.poll)
      named = await save_mentions({ post: created, content: created.content, uuids: o.mentions ?? [] })
      for (const uploaded_file of uploads) {
        const metadata = await save_upload(uploaded_file, 'feed')
        stored.push(metadata.storage_key)
        const t = now()
        await currentDb().query(
          `INSERT INTO feed_domain_postattachment (created_at, updated_at, uuid, original_name, storage_key, content_type, size, deleted_at, post_id)
           VALUES ($1, $1, $2, $3, $4, $5, $6, NULL, $7)`,
          [t, randomUUID(), metadata.original_name, metadata.storage_key, metadata.content_type, metadata.size, created.uuid])
      }
      await audit({
        actor, action: 'feed.post.created', target: created, target_type: 'Post',
        changes: { company_scope, employee_count: employees.length, team_count: teams.length, official: is_official, attachment_count: uploads.length, shared: !!shared_from, ...(o.poll ? { poll_options: o.poll.options.length } : {}), ...(wall_owner ? { wall_owner_uuid: wall_owner.uuid } : {}) },
      })
      return created
    })
    const told = await notify_mentions({ actor: actor_employee, people: named, key: post.uuid, body: post.content, where: 'một bài viết', target: post_target(post) })
    if (wall_owner && wall_owner.uuid !== actor_employee.uuid && !told.has(wall_owner.uuid)) {
      await notify({
        recipient: { uuid: wall_owner.uuid }, kind: Kind.FEED,
        title: `${actor_employee.display_name || actor_employee.employee_code} đã viết lên trang của bạn`,
        body: pyHead(post.content, 180) || 'Bài viết có file đính kèm', ...post_target(post),
        deduplication_key: `feed-wall:${post.uuid}`,
      })
    }
    if (!company_scope) {
      await notify_many({
        recipients: (await _audience_recipients(post)).filter(e => !told.has(e.uuid)),
        kind: Kind.FEED,
        title: `${actor_employee.display_name || actor_employee.employee_code} đã chia sẻ với bạn`,
        body: pyHead(post.content, 180) || 'Bài viết có file đính kèm',
        target_type: 'post',
        target_uuid: post.uuid,
        key_prefix: `feed-post:${post.uuid}`,
      })
    }
    return post
  } catch (e) {
    for (const storage_key of stored) await delete_stored_file(storage_key)
    throw e
  }
}

export async function _validate_share_subset(original: Post, o: { company_scope: boolean; employee_uuids: string[]; team_uuids: string[] }): Promise<void> {
  if (original.company_scope) return
  if (o.company_scope) throw validationError({ audience: 'Không thể share ra phạm vi toàn công ty.' })
  const db = currentDb()
  const original_team_ids = new Set((await db.query<{ team_id: string }>('SELECT team_id FROM feed_domain_post_audience_teams WHERE post_id = $1', [original.uuid])).rows.map(r => String(r.team_id)))
  const requested_team_ids = new Set(o.team_uuids.map(String))
  if (![...requested_team_ids].every(id => original_team_ids.has(id))) {
    throw validationError({ audience: 'Team nhận share phải nằm trong audience gốc.' })
  }
  const direct_ids = new Set((await db.query<{ employee_id: string }>('SELECT employee_id FROM feed_domain_post_audience_employees WHERE post_id = $1', [original.uuid])).rows.map(r => String(r.employee_id)))
  const team_member_ids = new Set(original_team_ids.size
    ? (await db.query<{ uuid: string }>('SELECT uuid FROM people_domain_employee WHERE team_id = ANY($1::uuid[])', [[...original_team_ids]])).rows.map(r => String(r.uuid))
    : [])
  if (!o.employee_uuids.map(String).every(id => direct_ids.has(id) || team_member_ids.has(id))) {
    throw validationError({ audience: 'Người nhận share phải nằm trong audience gốc.' })
  }
}

export async function share_post(o: {
  actor: RequestUser; original: Post; content?: string; company_scope: boolean; employee_uuids: string[]; team_uuids: string[]
}): Promise<Post> {
  const canonical = (o.original.shared_from_id ? await get_post(o.original.shared_from_id) : null) ?? o.original
  if (canonical.deleted_at) throw validationError({ post: 'Nội dung gốc không còn khả dụng.' })
  if (canonical.wall_owner_id || o.original.wall_owner_id) throw validationError({ post: 'Bài trên trang cá nhân không chia sẻ được.' })
  await _validate_share_subset(canonical, { company_scope: o.company_scope, employee_uuids: o.employee_uuids, team_uuids: o.team_uuids })
  const post = await create_post({
    actor: o.actor, content: o.content, company_scope: o.company_scope, employee_uuids: o.employee_uuids, team_uuids: o.team_uuids,
    is_official: false, shared_from: canonical,
  })
  const actorEmployee = await require_employee_profile(o.actor as any)
  if (canonical.author_id !== actorEmployee.uuid) {
    await notify({
      recipient: { uuid: canonical.author_id }, kind: Kind.FEED, title: 'Bài viết của bạn vừa được chia sẻ', body: pyHead(o.content ?? '', 180),
      target_type: 'post', target_uuid: post.uuid, deduplication_key: `feed-share:${post.uuid}:${canonical.author_id}`,
    })
  }
  return post
}

const PHOTO = new Set(['image/jpeg', 'image/png', 'image/webp', 'image/gif'])

export async function add_comment(o: { actor: RequestUser; post: Post; content: string; parent?: Comment | null; mentions?: string[]; sticker?: string; photo?: UploadedFile | null }): Promise<Comment> {
  const { actor, post } = o
  const parent = o.parent ?? null
  if (post.deleted_at) throw validationError({ post: 'Bài viết đã bị xóa.' })
  if (parent && (parent.post_id !== post.uuid || parent.parent_id)) {
    throw validationError({ parent_uuid: 'Bình luận chỉ hỗ trợ một cấp trả lời.' })
  }
  const actorEmployee = await require_employee_profile(actor as any)
  if (!py_strip(o.content) && !o.sticker && !o.photo) throw validationError({ content: 'Bình luận chưa có nội dung.' })
  const photo = o.photo ? await save_upload(o.photo, 'feed') : null
  let named: Employee[] = []
  let comment: Comment
  try {
    if (photo && !PHOTO.has(photo.content_type)) throw validationError({ photo: 'Bình luận chỉ gắn được ảnh JPG, PNG, WebP hoặc GIF.' })
    comment = await atomic(async () => {
      const made = (await currentDb().query<Comment>(
        `INSERT INTO feed_domain_comment (created_at, updated_at, uuid, content, deleted_at, deletion_mode, author_id, deleted_by_id, parent_id, post_id, sticker, photo_key, photo_name, photo_type)
         VALUES ($1, $1, $2, $3, NULL, '', $4, NULL, $5, $6, $7, $8, $9, $10) RETURNING *`,
        [now(), randomUUID(), py_strip(o.content), actorEmployee.uuid, parent?.uuid ?? null, post.uuid, o.sticker ?? '', photo?.storage_key ?? '', photo?.original_name ?? '', photo?.content_type ?? ''])).rows[0]
      named = await save_mentions({ post, comment_uuid: made.uuid, content: made.content, uuids: o.mentions ?? [] })
      await audit({ actor, action: 'feed.comment.created', target: made, target_type: 'Comment', changes: { post: String(post.uuid), reply: !!parent, ...(photo ? { photo: true } : {}), ...(o.sticker ? { sticker: true } : {}) } })
      return made
    })
  } catch (e) {
    if (photo) await delete_stored_file(photo.storage_key)
    throw e
  }
  const text = comment.content || (comment.sticker ? 'Đã gửi nhãn dán' : 'Đã gửi ảnh')
  const told = await notify_mentions({ actor: actorEmployee, people: named, key: comment.uuid, body: text, where: 'một bình luận', target: post_target(post) })
  const recipient = parent ? parent.author_id : post.author_id
  if (recipient !== actorEmployee.uuid && !told.has(recipient)) {
    await notify({
      recipient: { uuid: recipient }, kind: Kind.FEED, title: post.wall_owner_id ? 'Có phản hồi mới trên trang cá nhân' : 'Có phản hồi mới trên Bảng tin', body: pyHead(text, 180),
      ...post_target(post), deduplication_key: `feed-comment:${comment.uuid}:${recipient}`,
    })
  }
  // ADR-0195: the owner of the wall also hears about comments under what others wrote there.
  if (post.wall_owner_id && post.wall_owner_id !== actorEmployee.uuid && post.wall_owner_id !== recipient && !told.has(post.wall_owner_id)) {
    await notify({
      recipient: { uuid: post.wall_owner_id }, kind: Kind.FEED, title: 'Có bình luận mới trên trang của bạn', body: pyHead(text, 180),
      ...post_target(post), deduplication_key: `feed-comment:${comment.uuid}:${post.wall_owner_id}`,
    })
  }
  return comment
}

const isPost = (instance: Post | Comment): instance is Post => 'company_scope' in instance

export async function soft_delete<T extends Post | Comment>(o: { actor: RequestUser; instance: T }): Promise<T> {
  const { actor, instance } = o
  const actorEmployee = await require_employee_profile(actor as any)
  const own_content = instance.author_id === actorEmployee.uuid
  const post = isPost(instance)
  // ADR-0195: the owner of a wall removes anything on it, posts and the comments under them.
  const wall_owner_id = post ? instance.wall_owner_id : (await get_post(instance.post_id))?.wall_owner_id ?? null
  const my_wall = !!wall_owner_id && wall_owner_id === actorEmployee.uuid
  if (!own_content && !my_wall && !can_moderate(actor)) throw permissionDenied('Bạn chỉ được xóa nội dung của mình.')
  if (instance.deleted_at) return instance
  const table = post ? 'feed_domain_post' : 'feed_domain_comment'
  const at = now()
  const mode = own_content ? 'author' : my_wall && !can_moderate(actor) ? 'wall_owner' : 'moderation'
  const updated = (await currentDb().query<T>(
    `UPDATE ${table} SET deleted_at = $1, deleted_by_id = $2, deletion_mode = $3, updated_at = $1 WHERE uuid = $4 RETURNING *`,
    [at, actor.id, mode, instance.uuid])).rows[0]
  if (post) {
    await currentDb().query('UPDATE feed_domain_postattachment SET deleted_at = $1 WHERE post_id = $2 AND deleted_at IS NULL', [updated.deleted_at, instance.uuid])
  }
  const name = post ? 'post' : 'comment'
  await audit({ actor, action: `feed.${name}.deleted`, target: updated, target_type: post ? 'Post' : 'Comment', changes: { mode } })
  return updated
}

export async function set_reaction(o: { actor: RequestUser; target: Post | Comment; kind: string }): Promise<PostReaction | CommentReaction> {
  const { actor, target, kind } = o
  const post = isPost(target)
  const table = post ? 'feed_domain_postreaction' : 'feed_domain_commentreaction'
  const column = post ? 'post_id' : 'comment_id'
  const actorEmployee = await require_employee_profile(actor as any)
  const reaction = await atomic(async () => {
    const db = currentDb()
    const found = (await db.query<{ uuid: string }>(`SELECT uuid FROM ${table} WHERE actor_id = $1 AND ${column} = $2 FOR UPDATE`, [actorEmployee.uuid, target.uuid])).rows[0]
    const at = now()
    if (found) {
      return (await db.query<PostReaction>(`UPDATE ${table} SET kind = $1, updated_at = $2 WHERE uuid = $3 RETURNING *`, [kind, at, found.uuid])).rows[0]
    }
    return (await db.query<PostReaction>(
      `INSERT INTO ${table} (created_at, updated_at, uuid, kind, actor_id, ${column}) VALUES ($1, $1, $2, $3, $4, $5) RETURNING *`,
      [at, randomUUID(), kind, actorEmployee.uuid, target.uuid])).rows[0]
  })
  if (target.author_id !== actorEmployee.uuid) {
    const onPost = post ? target : (await get_post((target as Comment).post_id)) ?? { uuid: (target as Comment).post_id, wall_owner_id: null }
    await notify({
      recipient: { uuid: target.author_id }, kind: Kind.FEED, title: 'Có cảm xúc mới trên nội dung của bạn', body: kind,
      ...post_target(onPost),
      deduplication_key: `feed-reaction:${post ? 'Post' : 'Comment'}:${target.uuid}:${actorEmployee.uuid}`,
    })
  }
  return reaction
}

export const MAX_PINNED = 3

/** User 03/12/2026 (ADR-0132): HR/CEO pin a post they can see to the top of Bảng tin; at most three at a time. */
export async function set_pinned(o: { actor: RequestUser; post: Post; pinned: boolean }): Promise<Post> {
  const { actor, pinned } = o
  if (!actor.hasPerm('feed_domain.publish_official_post')) throw permissionDenied('Chỉ HR/CEO được ghim bài.')
  return atomic(async () => {
    const db = currentDb()
    const post = (await db.query<Post>('SELECT * FROM feed_domain_post WHERE uuid = $1 FOR UPDATE', [o.post.uuid])).rows[0]
    if (!post) throw new Error('Post matching query does not exist.')
    if (pinned === (post.pinned_at !== null)) return post
    if (pinned && post.wall_owner_id) throw validationError({ pin: 'Bài trên trang cá nhân không ghim lên Bảng tin được.' })
    if (pinned) {
      const count = (await db.query<{ n: number }>('SELECT count(*)::int AS n FROM feed_domain_post WHERE pinned_at IS NOT NULL AND deleted_at IS NULL')).rows[0].n
      if (count >= MAX_PINNED) throw validationError({ pin: `Đã ghim đủ ${MAX_PINNED} bài. Bỏ ghim một bài trước.` })
    }
    const at = now()
    const updated = (await db.query<Post>(
      'UPDATE feed_domain_post SET pinned_at = $1, pinned_by_id = $2, updated_at = $3 WHERE uuid = $4 RETURNING *',
      [pinned ? at : null, pinned ? actor.id : null, at, post.uuid])).rows[0]
    await audit({ actor, action: pinned ? 'feed.post.pinned' : 'feed.post.unpinned', target: updated, target_type: 'Post', changes: {} })
    return updated
  })
}

/** User 03/12/2026 (ADR-0132): only the author edits, and only the text; audience, official flag and files stay. */
export async function edit_post(o: { actor: RequestUser; post: Post; content: string; mentions?: string[] }): Promise<Post> {
  const { actor, post } = o
  const actorEmployee = await require_employee_profile(actor as any)
  if (post.author_id !== actorEmployee.uuid) throw permissionDenied('Bạn chỉ được sửa bài của mình.')
  const content = py_strip(o.content)
  if (!content) {
    if ((await currentDb().query('SELECT 1 FROM feed_domain_poll WHERE post_id = $1', [post.uuid])).rows.length) throw validationError({ content: 'Bình chọn cần có câu hỏi.' })
    const files = (await currentDb().query('SELECT 1 FROM feed_domain_postattachment WHERE post_id = $1 AND deleted_at IS NULL LIMIT 1', [post.uuid])).rows.length
    if (!files && post.shared_from_id === null) throw validationError({ content: 'Bài viết cần có nội dung hoặc file đính kèm.' })
  }
  if (content === post.content) return post
  const before = pyLen(post.content)
  const at = now()
  const updated = (await currentDb().query<Post>(
    'UPDATE feed_domain_post SET content = $1, edited_at = $2, updated_at = $2 WHERE uuid = $3 RETURNING *', [content, at, post.uuid])).rows[0]
  await audit({ actor, action: 'feed.post.edited', target: updated, target_type: 'Post', changes: { length_before: before, length_after: pyLen(content) } })
  const named = await save_mentions({ post: updated, content, uuids: o.mentions ?? [] })
  await notify_mentions({ actor: actorEmployee, people: named, key: post.uuid, body: content, where: 'một bài viết', target: post_target(updated) })
  return updated
}

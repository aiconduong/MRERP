// Port of feed_domain/models.py: one interface per table, ReactionKind choices and the M2M relation helpers.
import { currentDb } from '@mrerp/core'
import type { Employee, Team, TimeStampedModel } from '../people_domain/models.js'

/** feed_domain_post (Meta.ordering ["-created_at"]); M2M audience_employees / audience_teams in their own tables. */
export interface Post extends TimeStampedModel {
  uuid: string
  author_id: string
  content: string
  company_scope: boolean
  is_official: boolean
  shared_from_id: string | null
  deleted_at: string | null
  deleted_by_id: number | null
  deletion_mode: string
  pinned_at: string | null
  pinned_by_id: number | null
  edited_at: string | null
  /** ADR-0195: the employee whose wall this was written on; null = a Bảng tin post. */
  wall_owner_id: string | null
  /** ADR-0198: an official post that counts who has seen it. */
  track_seen: boolean
}

/** Post.Meta.permissions */
export const Post_permissions: [string, string][] = [
  ['share_post', 'Can share feed posts'],
  ['moderate_post', 'Can moderate all feed content'],
  ['publish_official_post', 'Can publish official company announcements'],
]

/** feed_domain_postattachment (Meta.ordering ["created_at"]) */
export interface PostAttachment extends TimeStampedModel {
  uuid: string
  post_id: string
  original_name: string
  storage_key: string
  content_type: string
  size: number
  deleted_at: string | null
}

/** feed_domain_comment (Meta.ordering ["created_at"]) */
export interface Comment extends TimeStampedModel {
  uuid: string
  post_id: string
  author_id: string
  parent_id: string | null
  content: string
  /** ADR-0198: a sticker name, or one photo. */
  sticker: string
  photo_key: string
  photo_name: string
  photo_type: string
  deleted_at: string | null
  deleted_by_id: number | null
  deletion_mode: string
}

/** ReactionKind (TextChoices) */
export const ReactionKind = {
  like: 'Like',
  love: 'Love',
  celebrate: 'Celebrate',
  support: 'Support',
  insightful: 'Insightful',
} as const
export type ReactionKindValue = keyof typeof ReactionKind
export const REACTION_KIND_CHOICES = Object.keys(ReactionKind) as ReactionKindValue[]

/** feed_domain_postreaction (unique post + actor) */
export interface PostReaction extends TimeStampedModel {
  uuid: string
  post_id: string
  actor_id: string
  kind: string
}

/** feed_domain_commentreaction (unique comment + actor) */
export interface CommentReaction extends TimeStampedModel {
  uuid: string
  comment_id: string
  actor_id: string
  kind: string
}

// ---------------------------------------------------------------- relation helpers

export async function get_post(pk: string): Promise<Post | null> {
  return (await currentDb().query<Post>('SELECT * FROM feed_domain_post WHERE uuid = $1', [pk])).rows[0] ?? null
}

/** post.audience_employees.all() (Employee Meta.ordering ["employee_code"]) */
export async function audience_employees(post: Pick<Post, 'uuid'>): Promise<Employee[]> {
  return (await currentDb().query<Employee>(
    `SELECT e.* FROM people_domain_employee e JOIN feed_domain_post_audience_employees ae ON ae.employee_id = e.uuid
     WHERE ae.post_id = $1 ORDER BY e.employee_code ASC`, [post.uuid])).rows
}

/** post.audience_teams.all() (Team Meta.ordering ["name"]) */
export async function audience_teams(post: Pick<Post, 'uuid'>): Promise<Team[]> {
  return (await currentDb().query<Team>(
    `SELECT t.* FROM people_domain_team t JOIN feed_domain_post_audience_teams at ON at.team_id = t.uuid
     WHERE at.post_id = $1 ORDER BY t.name ASC`, [post.uuid])).rows
}

/** post.audience_employees.set(employees) / post.audience_teams.set(teams) on a new post. */
export async function set_audience(post: Pick<Post, 'uuid'>, employees: Pick<Employee, 'uuid'>[], teams: Pick<Team, 'uuid'>[]): Promise<void> {
  const db = currentDb()
  for (const e of employees) {
    await db.query('INSERT INTO feed_domain_post_audience_employees (post_id, employee_id) VALUES ($1, $2) ON CONFLICT DO NOTHING', [post.uuid, e.uuid])
  }
  for (const t of teams) {
    await db.query('INSERT INTO feed_domain_post_audience_teams (post_id, team_id) VALUES ($1, $2) ON CONFLICT DO NOTHING', [post.uuid, t.uuid])
  }
}

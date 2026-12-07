// Port of feed_domain/access.py. Querysets are SQL conditions: visible_posts(user) -> { where, params } on
// feed_domain_post aliased `p` (params numbered from $1; add yours after them).
import { currentDb, permissionDenied } from '@mrerp/core'
import type { RequestUser } from '@mrerp/core'
import { get_actor_employee } from '../people_domain/access.js'
import type { Employee } from '../people_domain/models.js'
import { MODERATE, VIEW_FEED } from './capabilities.js'
import type { Post } from './models.js'

export interface PostQuery { where: string; params: unknown[] }

/**
 * audience_filter(actor, prefix=""): company scope, direct audience or the actor's Team audience of the post
 * aliased `alias` (prefix "" -> the post itself, "shared_from__" -> its original). Pushes the actor values into params.
 */
export function audience_filter(actor: Pick<Employee, 'uuid' | 'team_id'>, prefix = '', params: unknown[] = [], alias = prefix ? 'sp' : 'p'): string {
  params.push(actor.uuid)
  const me = `$${params.length}`
  const parts = [
    `${alias}.company_scope = true`,
    `EXISTS (SELECT 1 FROM feed_domain_post_audience_employees ae WHERE ae.post_id = ${alias}.uuid AND ae.employee_id = ${me})`,
  ]
  if (actor.team_id) {
    params.push(actor.team_id)
    parts.push(`EXISTS (SELECT 1 FROM feed_domain_post_audience_teams at WHERE at.post_id = ${alias}.uuid AND at.team_id = $${params.length})`)
  }
  return `(${parts.join(' OR ')})`
}

/** visible_posts(user): posts the actor may read (not deleted, original visible too). Meta.ordering ["-created_at"]. */
export async function visible_posts(user: RequestUser): Promise<PostQuery> {
  const actor = await get_actor_employee(user)
  if (!user.hasPerm(VIEW_FEED)) throw permissionDenied('Bạn không có capability đọc Bảng tin.')
  const params: unknown[] = []
  const current = audience_filter(actor, '', params, 'p')
  params.push(actor.uuid)
  const author = `p.author_id = $${params.length}`
  const original = audience_filter(actor, 'shared_from__', params, 'sp')
  const where = `((${current} OR ${author})
    AND (p.shared_from_id IS NULL OR EXISTS (SELECT 1 FROM feed_domain_post sp WHERE sp.uuid = p.shared_from_id AND ${original}))
    AND p.deleted_at IS NULL)`
  return { where, params }
}

/** Shift $n placeholders of a fragment by `by` (to append it after other params). */
export const shift = (sql: string, by: number) => sql.replace(/\$(\d+)/g, (_, n) => `$${Number(n) + by}`)

/** Rows of a PostQuery with an extra condition (params of `extra` numbered after q.params). */
export async function select_posts(q: PostQuery, extra = '', extraParams: unknown[] = [], order = 'p.created_at DESC', limit?: number, offset?: number): Promise<Post[]> {
  const tail = `${limit !== undefined ? ` LIMIT ${limit}` : ''}${offset ? ` OFFSET ${offset}` : ''}`
  return (await currentDb().query<Post>(
    `SELECT p.* FROM feed_domain_post p WHERE ${q.where}${extra ? ` AND (${extra})` : ''} ORDER BY ${order}${tail}`,
    [...q.params, ...extraParams])).rows
}

export async function count_posts(q: PostQuery, extra = '', extraParams: unknown[] = []): Promise<number> {
  return (await currentDb().query<{ n: number }>(
    `SELECT count(*)::int AS n FROM feed_domain_post p WHERE ${q.where}${extra ? ` AND (${extra})` : ''}`,
    [...q.params, ...extraParams])).rows[0].n
}

export function can_moderate(user: RequestUser | { hasPerm(p: string): boolean }): boolean {
  return user.hasPerm(MODERATE)
}

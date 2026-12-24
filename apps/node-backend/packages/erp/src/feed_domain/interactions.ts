// ADR-0198 (24/12/2026): Bảng tin interactions — @names, polls, saved posts, who has seen an official post.
// Every caller has already checked that the reader may see the post (visible_posts).
import { randomUUID } from 'node:crypto'
import { atomic, currentDb, drfDateTime, localDate, now, permissionDenied, validationError } from '@mrerp/core'
import type { RequestUser } from '@mrerp/core'
import { Kind } from '../dashboard_domain/models.js'
import { notify } from '../dashboard_domain/services.js'
import { type Employee, require_employee_profile } from '../people_domain/models.js'
import { audit } from '../people_domain/services.js'
import { PUBLISH_OFFICIAL } from './capabilities.js'
import type { Post } from './models.js'

const WORKING = ['probation', 'official']
export const MAX_MENTIONS = 20
export const POLL_DAYS = [1, 3, 7]
export interface PollInput { options: string[]; multiple: boolean; days: number }

/** People (alias `e`) who may read the post: $1 = post uuid. The author always may. */
const READS_POST = `EXISTS (SELECT 1 FROM feed_domain_post rp WHERE rp.uuid = $1 AND (rp.company_scope OR rp.author_id = e.uuid
    OR EXISTS (SELECT 1 FROM feed_domain_post_audience_employees ae WHERE ae.post_id = rp.uuid AND ae.employee_id = e.uuid)
    OR EXISTS (SELECT 1 FROM feed_domain_post_audience_teams at WHERE at.post_id = rp.uuid AND at.team_id = e.team_id)))`

// ---------------------------------------------------------------- @names

/**
 * Keep the people named in the text ("@Họ tên"). Only colleagues who still work here and may read the post count, so a
 * name never tells an outsider about a post. Returns those not named before (they are the ones to notify).
 */
export async function save_mentions(o: { post: Pick<Post, 'uuid'>; comment_uuid?: string | null; content: string; uuids: string[] }): Promise<Employee[]> {
  const db = currentDb(), comment_uuid = o.comment_uuid ?? null
  const before = new Set((await db.query<{ employee_id: string }>(
    'DELETE FROM feed_domain_mention WHERE post_id = $1 AND comment_id IS NOT DISTINCT FROM $2 RETURNING employee_id', [o.post.uuid, comment_uuid])).rows.map(r => r.employee_id))
  const wanted = [...new Set([...o.uuids, ...before])]
  if (!wanted.length) return []
  const people = (await db.query<Employee>(
    `SELECT e.* FROM people_domain_employee e WHERE e.uuid = ANY($2::uuid[]) AND e.employment_status = ANY($3::text[]) AND ${READS_POST} ORDER BY e.employee_code`,
    [o.post.uuid, wanted, WORKING])).rows.filter(e => o.content.includes(`@${e.display_name || e.employee_code}`))
  for (const e of people) {
    await db.query('INSERT INTO feed_domain_mention (post_id, comment_id, employee_id, name) VALUES ($1, $2, $3, $4)', [o.post.uuid, comment_uuid, e.uuid, e.display_name || e.employee_code])
  }
  return people.filter(e => !before.has(e.uuid))
}

/** Tell the people named; `key` is the post or comment. Returns who was told, so they do not hear twice. */
export async function notify_mentions(o: { actor: Pick<Employee, 'uuid' | 'display_name' | 'employee_code'>; people: Employee[]; key: string; body: string; where: string; target: { target_type: string; target_uuid: string } }): Promise<Set<string>> {
  const told = new Set<string>()
  for (const e of o.people) {
    if (e.uuid === o.actor.uuid) continue
    told.add(e.uuid)
    await notify({
      recipient: { uuid: e.uuid }, kind: Kind.FEED, title: `${o.actor.display_name || o.actor.employee_code} đã nhắc tên bạn trong ${o.where}`,
      body: Array.from(o.body).slice(0, 180).join(''), ...o.target, deduplication_key: `feed-mention:${o.key}:${e.uuid}`,
    })
  }
  return told
}

// ---------------------------------------------------------------- polls

export async function create_poll(post_uuid: string, poll: PollInput): Promise<void> {
  const db = currentDb()
  await db.query('INSERT INTO feed_domain_poll (post_id, multiple, closes_at) VALUES ($1, $2, $3)', [post_uuid, poll.multiple, new Date(now().getTime() + poll.days * 86_400_000)])
  for (const [position, text] of poll.options.entries()) {
    await db.query('INSERT INTO feed_domain_polloption (uuid, post_id, position, text) VALUES ($1, $2, $3, $4)', [randomUUID(), post_uuid, position, text])
  }
}

/** Choosing the same option again takes the vote back; a single-choice poll moves the vote. */
export async function vote(o: { actor: RequestUser; post: Post; option: string }): Promise<void> {
  const me = await require_employee_profile(o.actor as any)
  await atomic(async () => {
    const db = currentDb()
    // One vote at a time per poll, so two quick taps never leave two single-choice votes.
    const poll = (await db.query<{ multiple: boolean; closes_at: string }>('SELECT multiple, closes_at FROM feed_domain_poll WHERE post_id = $1 FOR UPDATE', [o.post.uuid])).rows[0]
    if (!poll) throw validationError({ option: 'Bài này không có bình chọn.' })
    if (new Date(poll.closes_at).getTime() <= now().getTime()) throw validationError({ option: 'Bình chọn đã kết thúc.' })
    if (!(await db.query('SELECT 1 FROM feed_domain_polloption WHERE uuid = $1 AND post_id = $2', [o.option, o.post.uuid])).rows.length) throw validationError({ option: 'Lựa chọn không hợp lệ.' })
    const undone = (await db.query('DELETE FROM feed_domain_pollvote WHERE option_id = $1 AND employee_id = $2 RETURNING 1', [o.option, me.uuid])).rows.length
    if (undone) return
    if (!poll.multiple) await db.query('DELETE FROM feed_domain_pollvote WHERE employee_id = $1 AND option_id IN (SELECT uuid FROM feed_domain_polloption WHERE post_id = $2)', [me.uuid, o.post.uuid])
    await db.query('INSERT INTO feed_domain_pollvote (option_id, employee_id, created_at) VALUES ($1, $2, $3)', [o.option, me.uuid, now()])
  })
}

// ---------------------------------------------------------------- saved posts

export async function set_saved(o: { actor: RequestUser; post: Post; saved: boolean }): Promise<void> {
  const me = await require_employee_profile(o.actor as any)
  if (o.saved) await currentDb().query('INSERT INTO feed_domain_saved (employee_id, post_id, created_at) VALUES ($1, $2, $3) ON CONFLICT DO NOTHING', [me.uuid, o.post.uuid, now()])
  else await currentDb().query('DELETE FROM feed_domain_saved WHERE employee_id = $1 AND post_id = $2', [me.uuid, o.post.uuid])
}

// ---------------------------------------------------------------- who has seen an official post

/** Who an official post waits for: colleagues at work with a usable account, the author left out ($1 = post). */
const READERS = `people_domain_employee e JOIN auth_user u ON u.id = e.identity_user_id AND u.is_active
  JOIN feed_domain_post op ON op.uuid = $1 AND op.author_id <> e.uuid
  WHERE e.employment_status IN ('probation', 'official')`

export async function mark_seen(o: { actor: RequestUser; post: Post }): Promise<void> {
  const me = await require_employee_profile(o.actor as any)
  if (!o.post.track_seen || o.post.author_id === me.uuid) return
  await currentDb().query('INSERT INTO feed_domain_seen (post_id, employee_id, seen_at) VALUES ($1, $2, $3) ON CONFLICT DO NOTHING', [o.post.uuid, me.uuid, now()])
}

export interface SeenPerson { uuid: string; employee_code: string; display_name: string; team_uuid: string | null; team_name: string | null }
export async function seen_people(o: { actor: RequestUser; post: Post }): Promise<{ seen: SeenPerson[]; waiting: SeenPerson[] }> {
  if (!o.actor.hasPerm(PUBLISH_OFFICIAL)) throw permissionDenied('Chỉ HR/CEO xem được ai đã xem.')
  if (!o.post.track_seen) throw validationError({ post: 'Bài này không đếm người xem.' })
  const rows = (await currentDb().query<{ uuid: string; employee_code: string; display_name: string; team_id: string | null; team_name: string | null; seen_at: string | null }>(
    `SELECT r.*, t.name AS team_name FROM (SELECT e.uuid, e.employee_code, e.display_name, e.team_id, (SELECT s.seen_at FROM feed_domain_seen s WHERE s.post_id = $1 AND s.employee_id = e.uuid) AS seen_at FROM ${READERS}) r
     LEFT JOIN people_domain_team t ON t.uuid = r.team_id ORDER BY r.seen_at DESC NULLS LAST, r.employee_code`, [o.post.uuid])).rows
  const out = (list: typeof rows) => list.map(r => ({ uuid: r.uuid, employee_code: r.employee_code, display_name: r.display_name || r.employee_code, team_uuid: r.team_id, team_name: r.team_name }))
  return { seen: out(rows.filter(r => r.seen_at)), waiting: out(rows.filter(r => !r.seen_at)) }
}

/** Remind everyone who has not seen it, at most once a day each. */
export async function remind_unseen(o: { actor: RequestUser; post: Post }): Promise<number> {
  const { waiting } = await seen_people(o)
  let sent = 0
  for (const e of waiting) {
    if (await notify({
      recipient: { uuid: e.uuid }, kind: Kind.FEED, title: 'Bạn chưa xem một thông báo chính thức', body: Array.from(o.post.content).slice(0, 180).join('') || 'Bài viết có file đính kèm',
      target_type: 'post', target_uuid: o.post.uuid, deduplication_key: `feed-remind:${o.post.uuid}:${localDate(now())}:${e.uuid}`,
    })) sent += 1
  }
  await audit({ actor: o.actor, action: 'feed.post.reminded', target: o.post, target_type: 'Post', changes: { waiting: waiting.length, sent } })
  return sent
}

// ---------------------------------------------------------------- output for a page of posts, read together

export interface NamedPerson { name: string; code: string }
export interface FeedExtras {
  mentions: Map<string, NamedPerson[]> // key: post uuid, or comment uuid
  polls: Map<string, { multiple: boolean; closes_at: string | null; voters: number; options: { uuid: string; text: string; votes: number; mine: boolean }[] }>
  saved: Set<string>
  seen: Map<string, { count: number; total: number }>
  seen_by_me: Set<string>
}

export async function load_extras(posts: Pick<Post, 'uuid' | 'track_seen'>[], me: string | null, official: boolean): Promise<FeedExtras> {
  const db = currentDb(), ids = posts.map(p => p.uuid), tracked = posts.filter(p => p.track_seen).map(p => p.uuid)
  const x: FeedExtras = { mentions: new Map(), polls: new Map(), saved: new Set(), seen: new Map(), seen_by_me: new Set() }
  if (!ids.length) return x
  for (const r of (await db.query<{ key: string; name: string; code: string }>(
    `SELECT coalesce(m.comment_id, m.post_id) AS key, m.name, e.employee_code AS code FROM feed_domain_mention m JOIN people_domain_employee e ON e.uuid = m.employee_id WHERE m.post_id = ANY($1::uuid[]) ORDER BY m.id`, [ids])).rows) {
    x.mentions.set(r.key, [...(x.mentions.get(r.key) ?? []), { name: r.name, code: r.code }])
  }
  for (const r of (await db.query<{ post_id: string; multiple: boolean; closes_at: string; voters: number }>(
    `SELECT l.*, (SELECT count(DISTINCT v.employee_id)::int FROM feed_domain_pollvote v JOIN feed_domain_polloption o ON o.uuid = v.option_id WHERE o.post_id = l.post_id) AS voters FROM feed_domain_poll l WHERE l.post_id = ANY($1::uuid[])`, [ids])).rows) {
    x.polls.set(r.post_id, { multiple: r.multiple, closes_at: drfDateTime(r.closes_at), voters: r.voters, options: [] })
  }
  if (x.polls.size) {
    for (const r of (await db.query<{ uuid: string; post_id: string; text: string; votes: number; mine: boolean }>(
      `SELECT o.uuid, o.post_id, o.text, count(v.employee_id)::int AS votes, coalesce(bool_or(v.employee_id = $2::uuid), false) AS mine
       FROM feed_domain_polloption o LEFT JOIN feed_domain_pollvote v ON v.option_id = o.uuid WHERE o.post_id = ANY($1::uuid[]) GROUP BY o.uuid ORDER BY o.post_id, o.position`, [[...x.polls.keys()], me])).rows) {
      x.polls.get(r.post_id)!.options.push({ uuid: r.uuid, text: r.text, votes: r.votes, mine: r.mine })
    }
  }
  for (const r of (await db.query<{ post_id: string }>('SELECT post_id FROM feed_domain_saved WHERE employee_id = $1 AND post_id = ANY($2::uuid[])', [me, ids])).rows) x.saved.add(r.post_id)
  if (tracked.length) {
    for (const r of (await db.query<{ post_id: string }>('SELECT post_id FROM feed_domain_seen WHERE employee_id = $1 AND post_id = ANY($2::uuid[])', [me, tracked])).rows) x.seen_by_me.add(r.post_id)
    if (official) {
      for (const id of tracked) {
        x.seen.set(id, (await db.query<{ count: number; total: number }>(
          `SELECT count(*) FILTER (WHERE EXISTS (SELECT 1 FROM feed_domain_seen s WHERE s.post_id = $1 AND s.employee_id = e.uuid))::int AS count, count(*)::int AS total FROM ${READERS}`, [id])).rows[0])
      }
    }
  }
  return x
}

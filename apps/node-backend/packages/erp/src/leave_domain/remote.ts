// ADR-0164: Làm remote. A Leader (HR / CEO for anyone) opens a day for one person; that person then confirms it in
// "Xin phép" as a request of kind 'remote', approved at once by the one who opened it. clock_domain reads remoteOn().
import { randomUUID } from 'node:crypto'
import { type Ctx, type ViewDef, atomic, currentDb, defineView, notFound, now, permissionDenied, respond, validationError } from '@mrerp/core'
import { get_actor_employee, not_admin_sql } from '../people_domain/access.js'
import { HR_OPERATIONS } from '../people_domain/capabilities.js'
import type { Employee } from '../people_domain/models.js'
import { audit } from '../people_domain/services.js'
import { withPk } from './actual_attendance.js'
import { type LeaveRequest, REQUEST_KINDS } from './models.js'
import { choose_hr_follower } from './routing.js'

type UserArg = Parameters<typeof get_actor_employee>[0]
/** How far ahead a day can be opened. */
export const REMOTE_AHEAD_DAYS = 60
const db = () => currentDb()
const vnDate = (d: Date) => new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Ho_Chi_Minh' }).format(d)
const ddmm = (iso: string) => `${iso.slice(8, 10)}/${iso.slice(5, 7)}`
const isDate = (v: unknown): v is string => typeof v === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(v) && !Number.isNaN(Date.parse(`${v}T00:00:00Z`))
const dashboard = async (): Promise<any> => import('../dashboard_domain/services.js' as string)

/** How much of a day is remote: the whole day or one half. */
export const REMOTE_PARTS = ['all', 'am', 'pm'] as const
export type RemotePart = (typeof REMOTE_PARTS)[number]
/** The half alone (null for a whole day or no remote day), as the screens show it. */
export const remoteHalf = (p: RemotePart | undefined | null): 'am' | 'pm' | null => (p === 'am' || p === 'pm' ? p : null)
const halfName = (p: RemotePart) => (p === 'am' ? 'buổi sáng' : 'buổi chiều')
const dayText = (date: string, p: RemotePart) => (p === 'all' ? ddmm(date) : `${ddmm(date)} · ${halfName(p)}`)

/** `${employee}|${date}` → the part of every confirmed remote day of these people in [from, to]. */
export async function remoteDays(ids: string[], from: string, to: string): Promise<Map<string, RemotePart>> {
  const r = await db().query<{ employee_id: string; date: string; part: RemotePart }>(
    `SELECT requester_id AS employee_id, to_char(start_date, 'YYYY-MM-DD') AS date, CASE WHEN start_period = end_period THEN start_period ELSE 'all' END AS part FROM leave_domain_leaverequest
     WHERE requester_id = ANY($1) AND status = 'approved' AND kind = 'remote' AND start_date BETWEEN $2 AND $3`, [ids, from, to])
  return new Map(r.rows.map(x => [`${x.employee_id}|${x.date}`, x.part]))
}
/** The part of `date` this person confirmed as remote, null when none: the phone punch needs no office wifi in it. */
export const remoteOn = async (employee: string, date: string): Promise<RemotePart | null> => (await remoteDays([employee], date, date)).get(`${employee}|${date}`) ?? null

// ---------------------------------------------------------------- who may open a day, and for whom
async function scope(ctx: Ctx) {
  const me = await get_actor_employee(ctx.user)
  const all = me.rank === 'ceo' || ctx.user.hasPerm(HR_OPERATIONS)
  const teams = all ? [] : (await db().query<{ team_id: string }>(
    'SELECT tl.team_id FROM people_domain_teamleadership tl JOIN people_domain_team t ON t.uuid = tl.team_id WHERE tl.leader_id = $1 AND t.is_active', [me.uuid])).rows.map(r => r.team_id)
  return { me, all, teams, can: all || teams.length > 0 }
}
type Scope = Awaited<ReturnType<typeof scope>>
/** People `s` may open a day for: working, not the CEO, not the Administrator login, never oneself (params $1 me, $2 all, $3 teams). */
const REACH = `e.employment_status IN ('probation', 'official') AND ${not_admin_sql('e')} AND e.rank <> 'ceo' AND e.uuid <> $1 AND ($2::boolean OR e.team_id = ANY($3))`
const reach = (s: Scope) => [s.me.uuid, s.all, s.teams]

interface GrantRow { uuid: string; employee_id: string; employee_code: string; name: string; date: string; period: RemotePart; part: RemotePart | null; by_name: string; used: boolean }
const GRANT = `g.uuid, g.employee_id, e.employee_code, COALESCE(NULLIF(e.display_name, ''), e.employee_code) AS name, to_char(g.date, 'YYYY-MM-DD') AS date, g.period, CASE WHEN q.start_period = q.end_period THEN q.start_period WHEN q.uuid IS NOT NULL THEN 'all' END AS part,
  COALESCE(NULLIF(b.display_name, ''), b.employee_code) AS by_name, g.request_id IS NOT NULL AS used
  FROM leave_domain_remotegrant g JOIN people_domain_employee e ON e.uuid = g.employee_id JOIN people_domain_employee b ON b.uuid = g.granted_by_id
  LEFT JOIN leave_domain_leaverequest q ON q.uuid = g.request_id`
const shape = ({ employee_id: _e, ...g }: GrantRow) => g

async function list(ctx: Ctx) {
  const s = await scope(ctx), today = vnDate(now())
  const mine = (await db().query<GrantRow>(`SELECT ${GRANT} WHERE g.employee_id = $1 AND g.date >= $2 ORDER BY g.date`, [s.me.uuid, today])).rows
  const given = !s.can ? [] : (await db().query<GrantRow>(
    `SELECT ${GRANT} WHERE g.date >= $4 AND g.employee_id <> $1 AND ($2::boolean OR e.team_id = ANY($3) OR g.granted_by_id = $1) ORDER BY g.date, name`, [...reach(s), today])).rows
  const people = !s.can ? [] : (await db().query<{ code: string; name: string }>(
    `SELECT e.employee_code AS code, COALESCE(NULLIF(e.display_name, ''), e.employee_code) AS name FROM people_domain_employee e WHERE ${REACH} ORDER BY e.employee_code`, reach(s))).rows
  return { can_grant: s.can, mine: mine.map(shape), given: given.map(shape), people }
}

async function open(ctx: Ctx) {
  const s = await scope(ctx), b = ctx.data ?? {}, today = vnDate(now())
  if (!s.can) throw permissionDenied('Chỉ Leader, HR và CEO mở ngày làm remote.')
  if (!isDate(b.date)) throw validationError({ date: 'Chọn ngày.' })
  if (b.date < today) throw validationError({ date: 'Chỉ mở cho hôm nay hoặc ngày sau.' })
  if (new Date(`${b.date}T00:00:00Z`).getUTCDay() === 0) throw validationError({ date: 'Chủ nhật không cần mở.' })
  if ((Date.parse(b.date) - Date.parse(today)) / 86400000 > REMOTE_AHEAD_DAYS) throw validationError({ date: `Chỉ mở trước tối đa ${REMOTE_AHEAD_DAYS} ngày.` })
  const period = (b.period ?? 'all') as RemotePart
  if (!REMOTE_PARTS.includes(period)) throw validationError({ period: 'Chọn cả ngày, buổi sáng hoặc buổi chiều.' })
  const who = (await db().query<Employee>(`SELECT e.* FROM people_domain_employee e WHERE ${REACH} AND e.employee_code = $4`, [...reach(s), String(b.employee_code ?? '')])).rows[0]
  if (!who) throw permissionDenied(s.all ? 'Không mở được cho người này.' : 'Chỉ mở cho người trong Team mình.')
  const made = (await db().query<{ uuid: string }>(
    'INSERT INTO leave_domain_remotegrant (uuid, employee_id, date, granted_by_id, period) VALUES ($1, $2, $3, $4, $5) ON CONFLICT (employee_id, date) DO NOTHING RETURNING uuid',
    [randomUUID(), who.uuid, b.date, s.me.uuid, period])).rows[0]
  if (!made) return respond(409, { detail: 'Ngày này đã mở cho người này.' })
  await audit({ actor: ctx.user, action: 'leave.remote.opened', target: { uuid: made.uuid, __class__: 'RemoteGrant' }, changes: { employee_uuid: who.uuid, date: b.date, period } })
  const { notify } = await dashboard()
  await notify({ recipient: who, kind: 'leave', title: 'Bạn được mở làm remote', body: `${dayText(b.date, period)} · vào Xin phép để xác nhận`, target_type: 'leave', target_uuid: null, deduplication_key: `remote-opened:${made.uuid}` })
  return respond(201, { ok: true, uuid: made.uuid })
}

async function revoke(ctx: Ctx) {
  const s = await scope(ctx), pk = String(ctx.params.pk)
  if (!s.can) throw permissionDenied('Chỉ Leader, HR và CEO thu hồi ngày làm remote.')
  const g = !/^[0-9a-f-]{36}$/i.test(pk) ? undefined : (await db().query<GrantRow>(
    `SELECT ${GRANT} WHERE g.uuid = $4 AND g.employee_id <> $1 AND ($2::boolean OR e.team_id = ANY($3) OR g.granted_by_id = $1)`, [...reach(s), pk])).rows[0]
  if (!g) throw notFound()
  if (g.used) throw validationError({ detail: 'Người này đã xác nhận, không thu hồi được.' })
  if (!(await db().query('DELETE FROM leave_domain_remotegrant WHERE uuid = $1 AND request_id IS NULL RETURNING uuid', [g.uuid])).rows[0]) throw validationError({ detail: 'Người này đã xác nhận, không thu hồi được.' })
  await audit({ actor: ctx.user, action: 'leave.remote.revoked', target: { uuid: g.uuid, __class__: 'RemoteGrant' }, changes: { employee_uuid: g.employee_id, date: g.date } })
  const person = (await db().query<Employee>('SELECT * FROM people_domain_employee WHERE uuid = $1', [g.employee_id])).rows[0]
  const { notify } = await dashboard()
  await notify({ recipient: person, kind: 'leave', title: 'Ngày làm remote đã thu hồi', body: dayText(g.date, g.period), target_type: 'leave', target_uuid: null, deduplication_key: `remote-revoked:${g.uuid}` })
  return { ok: true }
}

/** "Xin phép" → Làm remote: needs a day opened for the requester and not confirmed yet. Approved at once.
 *  A whole day opened may be used whole or for one half; an opened half only as that half. */
export async function confirm_remote(o: { actor: UserArg; date: string; part: RemotePart; reason: string; hr_follower_uuid?: string | null }): Promise<LeaveRequest> {
  const me = await get_actor_employee(o.actor)
  return atomic(async () => {
    const g = (await db().query<{ uuid: string; granted_by_id: string; request_id: string | null; period: RemotePart }>(
      'SELECT uuid, granted_by_id, request_id, period FROM leave_domain_remotegrant WHERE employee_id = $1 AND date = $2 FOR UPDATE', [me.uuid, o.date])).rows[0]
    if (!g) throw validationError({ start_date: 'Leader chưa mở ngày này để làm remote.' })
    if (g.request_id) throw validationError({ start_date: REQUEST_KINDS.remote.clash })
    if (g.period !== 'all' && o.part !== g.period) throw validationError({ start_period: `Ngày này chỉ mở ${halfName(g.period)}.` })
    if (o.date < vnDate(now())) throw validationError({ start_date: 'Ngày này đã qua.' })
    const by = (await db().query<Employee>('SELECT * FROM people_domain_employee WHERE uuid = $1', [g.granted_by_id])).rows[0]
    const follower = await choose_hr_follower(o.actor, o.hr_follower_uuid ?? null)
    const ts = now()
    const made = (await db().query<LeaveRequest>(
      `INSERT INTO leave_domain_leaverequest (created_at, updated_at, uuid, start_date, end_date, reason, status, review_note, reviewed_at,
         version, requester_id, requester_team_id, reviewer_id, end_period, start_period, assigned_approver_id, hr_follower_id, kind, late_minutes)
       VALUES ($1, $1, $2, $3, $3, $4, 'approved', '', $1, 1, $5, $6, $7, $10, $11, $8, $9, 'remote', NULL) RETURNING *`,
      [ts, randomUUID(), o.date, o.reason, me.uuid, me.team_id, by.identity_user_id, by.uuid, follower?.uuid ?? null, o.part === 'am' ? 'am' : 'pm', o.part === 'pm' ? 'pm' : 'am'])).rows[0]
    await db().query('UPDATE leave_domain_remotegrant SET request_id = $2 WHERE uuid = $1', [g.uuid, made.uuid])
    await audit({ actor: o.actor, action: 'leave.request.created', target: { ...made, __class__: 'LeaveRequest' },
      changes: { kind: 'remote', start_date: o.date, part: o.part, status: 'approved', approver_uuid: by.uuid, hr_follower_uuid: follower?.uuid ?? null } })
    if (follower) {
      const { notify } = await dashboard()
      await notify({ recipient: follower, kind: 'leave', title: `${REQUEST_KINDS.remote.noun} mới (theo dõi)`, body: `${me.display_name || me.employee_code}: ${dayText(o.date, o.part)}`,
        target_type: 'leave', target_uuid: made.uuid, deduplication_key: `leave-followed:${made.uuid}` })
    }
    return made
  })
}

export const RemoteGrantViewSet = {
  list: defineView({ get: list, post: open }),
  detail: defineView({ delete: withPk(revoke) }),
} satisfies Record<string, ViewDef>

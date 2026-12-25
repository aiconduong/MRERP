// ADR 20261225 (Check-in và phân quyền báo cáo): Check-in is a link and a few lines, once per working day, to the Leader.
// It shares nothing with the reports but who leads whom and which days count.
import { randomUUID } from 'node:crypto'
import { type Ctx, type ViewDef, apiError, atomic, currentDb, defineView, drfDateTime, now } from '@mrerp/core'
import { addDaysStr } from '../calendar_domain/recurrence.js'
import { notify } from '../dashboard_domain/services.js'
import { get_actor_employee } from '../people_domain/access.js'
import { BACK, Calendar, type Member, led_by, member_of } from './duty.js'
import { bad, period_of, period_start, today } from './periods.js'

const MAX_LINK = 2000, MAX_BODY = 5000, REMIND_GAP_MS = 60 * 60_000
const db = () => currentDb()
interface Row { uuid: string; owner_id: string; day: string; link: string; body: string; first_sent_at: string | null; sent_at: string | null; due_at: string | null; reminded_at: string | null }
const ROW = 'SELECT c.*, c.day::text AS day FROM report_domain_checkin c'
const day_of = (ctx: Ctx) => period_of({ kind: 'day', date: ctx.query.date }).start
const calendar = (ids: string[], day: string) => Calendar.load(ids, [day, addDaysStr(today(), -BACK.day)].sort()[0], addDaysStr(today(), 7))
const state = (cal: Calendar, m: Member, day: string, r?: Row) => cal.state(m, 'day', day, r, 'checkin')
const sent_out = (r?: Row) => r?.sent_at ? { link: r.link, text: r.body, sent_at: drfDateTime(r.sent_at) } : null

/** For the menu: whether this person checks in at all, and still has to today. */
export async function checkin_due(m: Member, cal: Calendar): Promise<{ writes: boolean; due: boolean }> {
  const day = today(), writes = !!m.boss_id && cal.duty(m, 'checkin') === 'on'
  return { writes, due: writes && cal.due(m, 'day', day, 'checkin').owed && !(await db().query('SELECT 1 FROM report_domain_checkin WHERE owner_id = $1 AND day = $2 AND sent_at IS NOT NULL', [m.uuid, day])).rows.length }
}

async function writer_of(ctx: Ctx, day: string): Promise<{ m: Member; cal: Calendar }> {
  const m = await member_of((await get_actor_employee(ctx.user)).uuid), cal = await calendar(m ? [m.uuid] : [], day)
  if (!m?.boss_id || cal.duty(m, 'checkin') !== 'on') throw apiError(403, 'Bạn không phải gửi Check-in', 'permission_denied')
  return { m, cal }
}
async function desk(m: Member, cal: Calendar, day: string) {
  const monday = period_start('week', day), week = Array.from({ length: 7 }, (_, i) => addDaysStr(monday, i)).filter(d => d <= today())
  const rows = new Map((await db().query<Row>(`${ROW} WHERE c.owner_id = $1 AND c.day = ANY($2::date[])`, [m.uuid, week])).rows.map(r => [r.day, r])), r = rows.get(day)
  // The same sheet is used day after day, so its link is filled in.
  const last = r?.sent_at ? r.link : (await db().query<{ link: string }>('SELECT link FROM report_domain_checkin WHERE owner_id = $1 AND sent_at IS NOT NULL AND day < $2 ORDER BY day DESC LIMIT 1', [m.uuid, day])).rows[0]?.link ?? ''
  return {
    date: day, state: state(cal, m, day, r), leader: { id: m.boss_id, full_name: m.boss_name, username: m.boss_code, position: m.to === 'ceo' ? 'CEO' : 'Leader' },
    link: last, text: r?.sent_at ? r.body : '', sent: sent_out(r), history: week.map(d => ({ date: d, state: state(cal, m, d, rows.get(d)) })),
  }
}
async function send(ctx: Ctx) {
  const day = day_of(ctx), { m, cal } = await writer_of(ctx, day), link = ctx.data?.link, text = ctx.data?.text
  if (typeof link !== 'string' || typeof text !== 'string' || text.includes('\0')) throw bad('Nội dung không hợp lệ')
  const url = link.trim(), body = text.trim()
  // Readers click it: only a web address, never javascript: or a file.
  if (url.length > MAX_LINK || !/^https?:\/\/[^\s/]+\.\S+$/i.test(url) || !URL.canParse(url)) throw bad('Link phải bắt đầu bằng https://')
  if (!body) throw bad('Hãy viết nội dung Check-in')
  if (body.length > MAX_BODY) throw bad('Nội dung quá dài')
  await atomic(async () => {
    const at = cal.due(m, 'day', day, 'checkin').at
    const done = (await db().query(`INSERT INTO report_domain_checkin AS c (uuid, owner_id, day, link, body, first_sent_at, sent_at, due_at) VALUES ($1,$2,$3,$4,$5,$6,$6,$7::timestamptz)
      ON CONFLICT (owner_id, day) DO UPDATE SET link = excluded.link, body = excluded.body, first_sent_at = COALESCE(c.first_sent_at, excluded.first_sent_at), sent_at = excluded.sent_at, due_at = COALESCE(c.due_at, excluded.due_at)
      WHERE c.sent_at IS NULL OR c.day = $8 RETURNING c.uuid`, [randomUUID(), m.uuid, day, url, body, now(), at, today()])).rows
    if (!done.length) throw apiError(409, 'Ngày này đã gửi và đã đóng', 'conflict')
  })
  return desk(m, cal, day)
}

async function leader_of(ctx: Ctx) {
  const e = await get_actor_employee(ctx.user), led = await led_by(e.uuid)
  if (!led.length) throw apiError(403, 'Chỉ Leader và CEO xem được Check-in của Team', 'permission_denied')
  return { e, led }
}
/** Those who have to check in, and whoever did. */
async function team(led: Member[], day: string) {
  const cal = await calendar(led.map(m => m.uuid), day), rows = new Map((await db().query<Row>(`${ROW} WHERE c.day = $1 AND c.owner_id = ANY($2::uuid[])`, [day, led.map(m => m.uuid)])).rows.map(r => [r.owner_id, r]))
  return { rows: led.map(m => ({ m, r: rows.get(m.uuid) })).map(({ m, r }) => ({ person: { id: m.uuid, full_name: m.name, username: m.code, position: m.job_title }, state: state(cal, m, day, r), reminded_at: r?.reminded_at ? drfDateTime(r.reminded_at) : null, sent: sent_out(r), on: cal.duty(m, 'checkin') === 'on' }))
    .filter(x => x.sent || (x.on && x.state !== 'none')).map(({ on: _on, ...x }) => x) }
}
async function remind(ctx: Ctx) {
  const { e, led } = await leader_of(ctx), day = day_of(ctx), ids = ctx.data?.ids, t = now()
  if (!Array.isArray(ids)) throw bad('Người nhận không hợp lệ')
  const cal = await calendar(led.map(m => m.uuid), day)
  for (const m of led) if (ids.includes(m.uuid) && cal.due(m, 'day', day, 'checkin').owed) await atomic(async () => {
    const r = (await db().query(`INSERT INTO report_domain_checkin AS c (uuid, owner_id, day, reminded_at) VALUES ($1,$2,$3,$4) ON CONFLICT (owner_id, day) DO UPDATE SET reminded_at = excluded.reminded_at
      WHERE c.sent_at IS NULL AND (c.reminded_at IS NULL OR c.reminded_at <= $5) RETURNING c.uuid`, [randomUUID(), m.uuid, day, t, new Date(t.getTime() - REMIND_GAP_MS)])).rows[0]
    if (r) await notify({ recipient: { uuid: m.uuid }, kind: 'report', title: '⏰ Nhắc gửi Check-in', body: `${e.display_name || e.employee_code} nhắc bạn gửi Check-in ngày ${day.split('-').reverse().join('/')}`, target_type: 'checkin' })
  })
  return team(led, day)
}

export const checkin_views: [string, ViewDef][] = [
  ['checkin/', defineView({ get: async ctx => { const day = day_of(ctx), { m, cal } = await writer_of(ctx, day); return desk(m, cal, day) }, post: send })],
  ['checkin/team/', defineView({ get: async ctx => team((await leader_of(ctx)).led, day_of(ctx)) })],
  ['checkin/team/remind/', defineView({ post: remind })],
]

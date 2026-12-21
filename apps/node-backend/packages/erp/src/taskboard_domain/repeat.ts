// ADR-0172: a task that comes back. Each turn is a task of its own (same series_id); finishing one leaves the next behind.
import { randomUUID } from 'node:crypto'
import { apiError, atomic, currentDb, localDate, now } from '@mrerp/core'
import { type Recurrence, addDaysStr, occurrenceDates, parseRecurrence } from '../calendar_domain/recurrence.js'
import { load_closed_days } from '../leave_domain/closed_days.js'

/** `since`: the day the repeat counts from (its weekday for weekly, its day of the month for monthly). */
export interface TaskRepeat { freq: Recurrence['freq']; days?: number[]; since: string }
interface Row { uuid: string; due_date: string | null; repeat?: TaskRepeat | null; series_id?: string | null }
/** Longest wait for a next turn: a monthly repeat on day 31 skips short months. */
const LOOK_AHEAD = 100

const bad = (message: string) => apiError(400, message, 'validation_error')
export const is_finished = (status: string) => status === 'done' || status === 'review'

export function parse_repeat(v: unknown): TaskRepeat | null {
  if (v === null) return null
  const since = (v as Record<string, unknown> | undefined)?.since
  if (typeof since !== 'string' || !/^20\d{2}-\d{2}-\d{2}$/.test(since) || Number.isNaN(Date.parse(since)) || new Date(since).toISOString().slice(0, 10) !== since) throw bad('Ngày bắt đầu lặp không hợp lệ')
  const r = parseRecurrence(v, since)
  if (!r) throw bad('Kiểu lặp lại không hợp lệ')
  if ('error' in r) throw bad(r.error)
  return { freq: r.freq, ...(r.days ? { days: r.days } : {}), since }
}

/** The turn after this one. Days missed do not pile up: finished late, the next turn comes after today. */
async function next_turn(repeat: TaskRepeat, due: string | null): Promise<string | undefined> {
  const today = localDate(now()), day = due?.slice(0, 10) ?? today, from = addDaysStr(day > today ? day : today, 1), to = addDaysStr(from, LOOK_AHEAD)
  const dates = occurrenceDates(repeat.since, repeat, from, to)
  if (repeat.freq !== 'daily') return dates[0]
  const { closed } = await load_closed_days(from, to) // "Hằng ngày" means every working day
  return dates.find(d => !closed(d))
}

/** Called once a task is finished. Finishing the same turn twice leaves one next turn. Its steps start open; its reminder moves as many days as the due day (none if that moment is gone). */
export async function leave_next(t: Row): Promise<void> {
  if (!t.repeat || !t.series_id) return
  const date = await next_turn(t.repeat, t.due_date)
  if (!date) return
  await atomic(async () => {
    const db = currentDb(), at = now(), id = randomUUID()
    await db.query('SELECT pg_advisory_xact_lock(hashtext($1))', [`task-series:${t.series_id}`])
    if ((await db.query('SELECT 1 FROM taskboard_domain_task WHERE series_id = $1 AND uuid <> $2 AND left(due_date, 10) >= $3', [t.series_id, t.uuid, date])).rows.length) return
    await db.query(`INSERT INTO taskboard_domain_task (uuid, title, description, status, priority, due_date, created_by_id, group_id, type_id, custom_fields, repeat, series_id, todo_for, steps, remind_at, created_at, updated_at)
      SELECT $2, title, description, 'todo', priority, $3 || substr(COALESCE(due_date, ''), 11), created_by_id, group_id, type_id, custom_fields, repeat, series_id, todo_for,
        (SELECT COALESCE(jsonb_agg(s || '{"done": false}' ORDER BY n), '[]') FROM jsonb_array_elements(steps) WITH ORDINALITY AS x(s, n)),
        (SELECT CASE WHEN at > $4::timestamptz THEN at END FROM (SELECT remind_at + ($3::date - COALESCE(left(due_date, 10)::date, (remind_at AT TIME ZONE 'Asia/Ho_Chi_Minh')::date)) * interval '1 day' AS at) y),
        $4, $4 FROM taskboard_domain_task WHERE uuid = $1`, [t.uuid, id, date, at])
    await db.query(`INSERT INTO taskboard_domain_assignee (uuid, task_id, employee_id, assigned_by_id, assigned_at)
      SELECT gen_random_uuid(), $2, employee_id, assigned_by_id, assigned_at FROM taskboard_domain_assignee WHERE task_id = $1`, [t.uuid, id])
  })
}

/** Sets, changes or stops the repeat of a whole series. The turn to come, if not started, follows the new rule. */
export async function set_repeat(t: Row & { status: string }, repeat: TaskRepeat | null): Promise<void> {
  const series = t.series_id ?? randomUUID(), value = repeat && JSON.stringify(repeat)
  await atomic(async () => {
    const db = currentDb()
    await db.query('UPDATE taskboard_domain_task SET series_id = $2 WHERE uuid = $1', [t.uuid, series])
    await db.query('UPDATE taskboard_domain_task SET repeat = $2::jsonb WHERE series_id = $1', [series, value])
    await db.query("DELETE FROM taskboard_domain_task WHERE series_id = $1 AND uuid <> $2 AND status = 'todo' AND left(due_date, 10) > $3", [series, t.uuid, localDate(now())])
  })
  if (is_finished(t.status)) await leave_next({ ...t, repeat, series_id: series })
}

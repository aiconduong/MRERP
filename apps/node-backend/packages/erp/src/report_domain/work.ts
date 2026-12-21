// The checklist of a report: the person's own tasks in Quản lý Task. Nothing is copied until the report is sent.
import { currentDb, localDate } from '@mrerp/core'
import { occurrenceDates } from '../calendar_domain/recurrence.js'
import { type TaskRepeat, is_finished } from '../taskboard_domain/repeat.js'
import { type TaskRow, task_base } from '../taskboard_domain/views.js'
import type { Calendar, Who } from './duty.js'
import { type ReportKind, period_end, period_start, today } from './periods.js'

export interface Times { done: number; total: number }
type Row = TaskRow & { creator_name: string; creator_username: string }
export type WorkTask = ReturnType<typeof task_base> & { creator_name: string; creator_username: string; times?: Times }

const due_of = (t: Row) => t.due_date?.slice(0, 10) ?? null
/** When its worker finished it. A task waiting for approval has no completed_at yet. */
const finished_on = (t: Row) => localDate(new Date(t.completed_at ?? t.updated_at))

/** Work of a period: still open and due by its end, or finished in it. Work given to others is on their list, not here. */
export async function work_of(p: Who, kind: ReportKind, start: string, cal: Calendar): Promise<{ work: WorkTask[]; next: WorkTask[] }> {
  const all = (await currentDb().query<Row>(`SELECT t.*, COALESCE(NULLIF(c.display_name, ''), c.employee_code) AS creator_name, c.employee_code AS creator_username
    FROM taskboard_domain_task t JOIN people_domain_employee c ON c.uuid = t.created_by_id JOIN taskboard_domain_assignee a ON a.task_id = t.uuid AND a.employee_id = $1
    WHERE t.status NOT IN ('cancelled', 'on_hold') AND (t.status IN ('todo', 'in_progress') OR COALESCE(t.completed_at, t.updated_at) >= $2::date - 1)
      AND NOT (t.created_by_id = $1 AND EXISTS (SELECT 1 FROM taskboard_domain_assignee o WHERE o.task_id = t.uuid AND o.employee_id <> $1))
    ORDER BY t.created_at, t.uuid`, [p.uuid, start])).rows
  const now = today(), last = period_end(kind, start), current = start === period_start(kind, now), next = cal.next(p, kind, start), seen_to = now < last ? now : last
  const within = (d: string | null, from: string, to: string) => !!d && d >= from && d <= to
  const belongs = (t: Row) => is_finished(t.status)
    // a report sent afterwards also counts work of that period ticked only then
    ? within(finished_on(t), start, last) || (!current && within(due_of(t), start, last))
    : due_of(t) ? due_of(t)! <= last : current
  const picked = all.filter(belongs), times = new Map<string, Times>()
  const work = kind === 'day' ? picked : one_per_series(picked, now, (repeat, done) => {
    const days = occurrenceDates(repeat.since, repeat, start, seen_to).filter(d => repeat.freq !== 'daily' || !cal.off(p, d)).length
    return { done, total: Math.max(days, done, 1) }
  }, times)
  const late = (t: Row) => !!due_of(t) && due_of(t)! < seen_to
  const weight = (t: Row) => is_finished(t.status) ? 3 : late(t) ? 0 : t.priority === 'urgent' ? 1 : 2
  const out = (t: Row): WorkTask => ({ ...task_base(t), creator_name: t.creator_name, creator_username: t.creator_username, ...(times.has(t.uuid) ? { times: times.get(t.uuid) } : {}) })
  return {
    work: work.sort((a, b) => weight(a) - weight(b)).map(out),
    next: all.filter(t => !is_finished(t.status) && within(due_of(t), next.start, next.end) && !picked.includes(t)).map(out),
  }
}

/** A week or month shows repeating work once: the turn waiting now, else the last one finished, with how often it was done. */
function one_per_series(tasks: Row[], now: string, count: (r: TaskRepeat, done: number) => Times, times: Map<string, Times>): Row[] {
  const series = new Map<string, Row[]>(), out: Row[] = []
  for (const t of tasks) {
    if (!t.repeat || !t.series_id) { out.push(t); continue }
    const turns = series.get(t.series_id)
    if (turns) turns.push(t); else series.set(t.series_id, [t])
  }
  for (const turns of series.values()) {
    const open = turns.filter(t => !is_finished(t.status)).sort((a, b) => (due_of(a) ?? '').localeCompare(due_of(b) ?? ''))
    const done = turns.filter(t => is_finished(t.status)).sort((a, b) => finished_on(a).localeCompare(finished_on(b)))
    const show = open.find(t => (due_of(t) ?? now) <= now) ?? done.at(-1) ?? open[0], n = count(show.repeat!, done.length)
    if (n.total > 1) times.set(show.uuid, n)
    out.push(show)
  }
  return out
}

export interface SentTask { id: string; title: string; done: boolean; review: boolean; from: string | null; late: boolean; times?: Times }
/** The list as it stands now, kept in the report when it is sent. */
export function snapshot(work: WorkTask[], me: string, kind: ReportKind, start: string): SentTask[] {
  const last = period_end(kind, start), now = today(), by = now < last ? now : last
  return work.map(t => ({
    id: t.id, title: t.title, done: t.status === 'done', review: t.status === 'review', from: t.created_by === me ? null : t.creator_name,
    late: !is_finished(t.status) && !!t.due_date && t.due_date.slice(0, 10) < by, ...(t.times ? { times: t.times } : {}),
  }))
}

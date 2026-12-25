// Port of approval_domain/tasks.py. Reminders (ADR-0093): every 2 working hours to whoever holds a request, the CEO
// past 8 working hours, and the holder on the day payment is needed. Deduplicated by key, so the beat can run as
// often as it likes. Celery shared_task "approval_domain.emit_reminders"; the worker registry uses `tasks`.
import { currentDb, localDate, now as tz_now } from '@mrerp/core'
import * as access from './access.js'
import { type OfficialRequest, OfficialRequest_code, OfficialRequest_current_key, OfficialRequest_current_label, OfficialRequest_title } from './models.js'
import { _notify, make_recurring_requests, notify_substitutes } from './services.js'
import { last_week, week_report } from './views.js'
import { LIMIT_MINUTES, REMIND_EVERY_MINUTES, working_minutes } from './worktime.js'

export const EMIT_REMINDERS = 'approval_domain.emit_reminders'
export const CREATE_RECURRING = 'approval_domain.create_recurring'
export const WEEKLY_REPORT = 'approval_domain.weekly_report'

export async function emit_reminders_now(now: Date | null = null): Promise<number> {
  const at = now ?? tz_now()
  const today = localDate(at)
  let sent = 0
  const items = (await currentDb().query<OfficialRequest>(
    "SELECT * FROM approval_domain_officialrequest WHERE status = 'in_review' ORDER BY sent_at DESC, number DESC")).rows
  for (const item of items) {
    await notify_substitutes(item, at)
    const holders = await access.step_holder_ids(item)
    const step_minutes = await working_minutes(item.step_started_at, at)
    const n = Math.floor(step_minutes / REMIND_EVERY_MINUTES)
    const code = OfficialRequest_code(item)
    const label = OfficialRequest_current_label(item)
    if (n >= 1 && holders.length) {
      // hr_pay may pass to Sếp duyệt and back within one round (ADR-0208): each stretch reminds on its own.
      const stretch = OfficialRequest_current_key(item) === 'hr_pay' ? `v${item.version}:` : ''
      await _notify(holders, {
        title: `Nhắc duyệt ${code}`, body: `${await OfficialRequest_title(item)} · chờ ${label}`,
        request: item, key: `approval-remind:${item.uuid}:${item.round}:${item.current_step}:${stretch}${n}`,
      })
      sent += 1
    }
    if ((await working_minutes(item.sent_at, at)) - item.paused_minutes >= LIMIT_MINUTES) {
      await _notify(await access.ceo_ids(), {
        title: `${code} quá 8 giờ làm việc`, body: `${await OfficialRequest_title(item)} · đang ở ${label}`,
        request: item, key: `approval-overdue:${item.uuid}`,
      })
    }
    const due = item.due_date ? String(item.due_date).slice(0, 10) : null
    if (due && due <= today && holders.length) {
      await _notify(holders, {
        title: `${code} cần xử lý ${due === today ? 'hôm nay' : 'đã quá ngày'}`, body: await OfficialRequest_title(item),
        request: item, key: `approval-due:${item.uuid}:${today}`,
      })
    }
  }
  return sent
}

/** @shared_task(name="approval_domain.emit_reminders") */
export async function emit_reminders(): Promise<number> {
  return emit_reminders_now()
}

/** ADR-0210: the requests of khoản định kỳ, 5 days before each is due. */
export async function create_recurring(): Promise<{ created: number; failed: number }> {
  return make_recurring_requests()
}

/**
 * ADR-0211: from Monday 08:00, the CEO and Kế toán BackOffice hear once that the list of last week is ready. A worker that
 * was down on Monday tells them when it is back, within the week. Nothing spent, nothing told. Returns the people told or already told.
 */
export async function weekly_report_now(at: Date = tz_now()): Promise<number> {
  const local = new Date(at.getTime() + 7 * 3_600_000)
  if (local.getUTCDay() === 1 && local.getUTCHours() < 8) return 0
  const report = await week_report(last_week(localDate(at)))
  if (!report.results.length) return 0
  const ids = await access.weekly_report_ids(), dm = (day: string) => `${day.slice(8, 10)}/${day.slice(5, 7)}`
  await _notify(ids, {
    title: `Danh sách chi tuần ${dm(report.from)}–${dm(report.to)}`, body: `${report.results.length} khoản · ${report.total.toLocaleString('vi-VN')} ₫`,
    request: { uuid: null as unknown as string }, // about a week, not about one request: it opens the Yêu cầu screen
    key: `approval-weekly:${report.week.replace('-W', '-')}`,
  })
  return ids.length
}
export async function weekly_report(): Promise<number> {
  return weekly_report_now()
}

/** Task name -> function, for the worker registry. */
export const tasks: Record<string, (...args: any[]) => Promise<unknown>> = { [EMIT_REMINDERS]: emit_reminders, [CREATE_RECURRING]: create_recurring, [WEEKLY_REPORT]: weekly_report }

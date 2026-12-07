// Celery beat schedules (CELERY_BEAT_SCHEDULE) -> BullMQ job schedulers.
// CRM: crm_config/settings.py of the canonical posfix-20261204 image (TIME_ZONE Asia/Ho_Chi_Minh).
// ERP: config/settings.py of winter-20261204 (TIME_ZONE Asia/Bangkok); identity-retry-locks is dropped in native
// identity mode and rewards-ranking-sync is added when MRERP_RANKING_SYNC_ENABLED=true, exactly as settings.py does.
// Every entry today is a plain interval (`'schedule': <seconds>`); crontab entries are supported for completeness and
// are evaluated in the product timezone like Celery's crontab (app.timezone = settings.TIME_ZONE).
import { crm_settings } from '../../../packages/crm/src/config/settings.js'
import { celery_config } from '../../../packages/erp/src/config/celery.js'

export const CRM_TIMEZONE = 'Asia/Ho_Chi_Minh'
export const ERP_TIMEZONE = 'Asia/Bangkok'

/** celery.schedules.crontab fields (strings as Celery accepts them). */
export interface Crontab { minute?: string; hour?: string; day_of_week?: string; day_of_month?: string; month_of_year?: string }

/** One CELERY_BEAT_SCHEDULE entry: `schedule` is seconds (float/timedelta) or a crontab. */
export interface BeatEntry { task: string; schedule: number | Crontab; args?: unknown[] }

export type BeatSchedule = Record<string, BeatEntry>

/** BullMQ repeat options for one job scheduler. */
export interface RepeatSpec { every?: number; pattern?: string; tz?: string }

type Env = Record<string, string | undefined>

/** CRM CELERY_BEAT_SCHEDULE from crm_config/settings.py (same validation as Django startup). */
export function crmBeatSchedule(env: Env = process.env): BeatSchedule {
  return crm_settings(env).CELERY_BEAT_SCHEDULE
}

/**
 * The tasks prod crm-beat really schedules. ops/vps/facebook_celery.py (crm-beat and crm-worker run through it) keeps
 * only these two entries of CELERY_BEAT_SCHEDULE and asserts exactly this set; every other CRM periodic task
 * (purge_sources, process_webcake_receipts, ...) is not scheduled in prod.
 */
export const PROD_CRM_BEAT_TASKS: ReadonlySet<string> = new Set(['crm_domain.dispatch_collections', 'crm_domain.run_schedules', 'crm_domain.sample_api_quota']) // + ADR-0144

/** facebook_celery.py: CELERY_BEAT_SCHEDULE filtered to PROD_CRM_BEAT_TASKS, with the same assert. */
export function crmProdBeatSchedule(env: Env = process.env): BeatSchedule {
  const out: BeatSchedule = {}
  for (const [key, entry] of Object.entries(crmBeatSchedule(env))) if (PROD_CRM_BEAT_TASKS.has(entry.task)) out[key] = entry
  const tasks = new Set(Object.values(out).map(e => e.task))
  if (tasks.size !== PROD_CRM_BEAT_TASKS.size || [...PROD_CRM_BEAT_TASKS].some(t => !tasks.has(t))) {
    throw new Error(`crm-beat schedule must be exactly ${[...PROD_CRM_BEAT_TASKS].join(', ')}; got ${[...tasks].join(', ')}`)
  }
  return out
}

/** ERP CELERY_BEAT_SCHEDULE from config/settings.py. */
export function erpBeatSchedule(env: Env = process.env): BeatSchedule {
  return celery_config(env).beat_schedule
}

/** crontab(...) -> 5-field cron pattern (Celery defaults every field to '*'). */
export function crontabPattern(c: Crontab): string {
  return [c.minute ?? '*', c.hour ?? '*', c.day_of_month ?? '*', c.month_of_year ?? '*', c.day_of_week ?? '*'].join(' ')
}

/**
 * Beat entry -> repeat options. Intervals keep Celery's seconds (as milliseconds, sub-second floats rounded like
 * timedelta's microseconds would not matter here); crontabs run in the product timezone.
 */
export function repeatFor(entry: BeatEntry, tz: string): RepeatSpec {
  if (typeof entry.schedule === 'number') {
    if (!(entry.schedule > 0)) throw new Error(`Invalid beat interval for ${entry.task}: ${entry.schedule}`)
    return { every: Math.round(entry.schedule * 1000) }
  }
  return { pattern: crontabPattern(entry.schedule), tz }
}

export interface SchedulerSpec { id: string; task: string; args: unknown[]; repeat: RepeatSpec }

/** The schedulers a beat must keep, in settings order (the entry name is the scheduler id, like Celery's key). */
export function schedulerSpecs(schedule: BeatSchedule, tz: string): SchedulerSpec[] {
  return Object.entries(schedule).map(([id, entry]) => ({ id, task: entry.task, args: entry.args ?? [], repeat: repeatFor(entry, tz) }))
}

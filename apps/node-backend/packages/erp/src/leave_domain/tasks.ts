// Port of leave_domain/tasks.py (Celery beat task 'leave_domain.purge_expired_sources').
import { purge_expired_sources } from './source_retention.js'

/** @shared_task(name='leave_domain.purge_expired_sources') */
export async function expire_attendance_sources() {
  return await purge_expired_sources()
}

/** Celery task name -> function, for the worker registry. */
export const TASKS = {
  'leave_domain.purge_expired_sources': expire_attendance_sources,
} as const

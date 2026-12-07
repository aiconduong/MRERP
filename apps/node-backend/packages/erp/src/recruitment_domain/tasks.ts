// Port of recruitment_domain/tasks.py (Celery shared_task "recruitment_domain.anonymize_expired_candidates").
// The worker registry (config.celery) is owned by the workers port; it uses `tasks`.
import { anonymize_expired_candidates } from './services.js'

export const ANONYMIZE_EXPIRED_CANDIDATES = 'recruitment_domain.anonymize_expired_candidates'

export async function anonymize_expired_candidates_task(): Promise<number> {
  return anonymize_expired_candidates()
}

/** Task name -> function, for the worker registry. */
export const tasks: Record<string, (...args: any[]) => Promise<unknown>> = { [ANONYMIZE_EXPIRED_CANDIDATES]: anonymize_expired_candidates_task }

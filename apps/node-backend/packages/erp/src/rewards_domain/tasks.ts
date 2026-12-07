// Port of rewards_domain/tasks.py: Celery shared_task "rewards_domain.sync_rankings" (soft 110 s / hard 120 s,
// beat every 30 s when RANKING_SYNC_ENABLED). The worker registry uses `tasks`.
import { sync_rankings } from './ranking_sync.js'

export const SYNC_RANKINGS = 'rewards_domain.sync_rankings'

export async function refresh_rankings(): Promise<void> {
  await sync_rankings()
}

/** Task name -> function, for the worker registry. */
export const tasks: Record<string, (...args: any[]) => Promise<unknown>> = { [SYNC_RANKINGS]: refresh_rankings }

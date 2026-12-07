// Port of identity_domain/tasks.py (Celery shared_task "identity_domain.retry_locks", beat every 60 s outside
// native mode). The worker registry (config.celery) is owned by the workers port; it calls retry_locks().
import { ApiError, authUser, currentDb, userById } from '@mrerp/core'
import type { Employee } from '../platform/identity.js'
import type { IdentityLink } from './models.js'

export const RETRY_LOCKS = 'identity_domain.retry_locks'

/** retry_locks(): re-sends pending/failed lock operations (at most 50 links per run). Returns the number done. */
export async function retry_locks(): Promise<number> {
  const { operate, latest_operation } = await import('./accounts.js')
  const db = currentDb()
  let count = 0
  const links = (await db.query<IdentityLink>(
    "SELECT * FROM identity_domain_identitylink WHERE sync_state IN ('pending', 'retry_required') AND NOT desired_active LIMIT 50")).rows
  for (const link of links) {
    const employee = (await db.query<Employee>('SELECT * FROM people_domain_employee WHERE identity_user_id = $1', [link.user_id])).rows[0]
    if (!employee) throw new Error('User has no employee_profile.')
    const op = await latest_operation(employee.uuid)
    if (!op || op.action !== 'lock') continue
    const actorRow = op.actor_id === null ? null : await userById(db, op.actor_id)
    const actor = actorRow ? await authUser(db, actorRow) : null
    try {
      await operate({ actor, employee, action: 'lock', expected_operation: op.id })
      count += 1
    } catch (e) {
      if (!(e instanceof ApiError)) throw e
    }
  }
  return count
}

/** Task name -> function, for the worker registry. */
export const tasks: Record<string, (...args: any[]) => Promise<unknown>> = { [RETRY_LOCKS]: retry_locks }

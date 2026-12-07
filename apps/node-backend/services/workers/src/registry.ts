// Celery task registry: shared_task(name=...) -> ported TS function, per product (each product had its own Celery
// app and broker). Options mirror the @shared_task decorators so behaviour differences stay visible.
import { TASKS as crm_tasks } from '../../../packages/crm/src/domain/tasks.js'
import { tasks as approval_tasks } from '../../../packages/erp/src/approval_domain/tasks.js'
import { TASK_NAMES as dashboard_names, emit_deadline_notifications, purge_expired_data } from '../../../packages/erp/src/dashboard_domain/tasks.js'
import { tasks as documents_tasks } from '../../../packages/erp/src/documents_domain/tasks.js'
import { tasks as identity_tasks } from '../../../packages/erp/src/identity_domain/tasks.js'
import { TASKS as leave_tasks } from '../../../packages/erp/src/leave_domain/tasks.js'
import { tasks as recruitment_tasks } from '../../../packages/erp/src/recruitment_domain/tasks.js'
import { tasks as rewards_tasks } from '../../../packages/erp/src/rewards_domain/tasks.js'
import { tasks as task_tasks } from '../../../packages/erp/src/task_domain/tasks.js'

export type TaskFn = (...args: any[]) => unknown
export type Registry = Record<string, TaskFn>

/** crm_domain tasks (crm_domain.tasks imports + CELERY_IMPORTS crm_domain.campaign_schedule). */
export const CRM_TASKS: Registry = { ...crm_tasks }

/** ERP tasks autodiscovered from <app>/tasks.py. */
export const ERP_TASKS: Registry = {
  ...identity_tasks,
  ...task_tasks,
  [dashboard_names.emit_deadline_notifications]: emit_deadline_notifications,
  [dashboard_names.purge_expired_data]: purge_expired_data,
  ...recruitment_tasks,
  ...documents_tasks,
  ...approval_tasks,
  ...leave_tasks,
  ...rewards_tasks,
}

/** @shared_task options that matter to delivery (seconds). Not listed = Celery defaults (early ack, no limits). */
export interface TaskOptions { acks_late?: boolean; reject_on_worker_lost?: boolean; soft_time_limit?: number; time_limit?: number; max_retries?: number }

export const TASK_OPTIONS: Record<string, TaskOptions> = {
  'crm_domain.collect_campaigns': { acks_late: true, reject_on_worker_lost: true, soft_time_limit: 590, time_limit: 600 },
  'crm_domain.collect_facebook': { acks_late: true, reject_on_worker_lost: true, soft_time_limit: 590, time_limit: 600 },
  'crm_domain.advance_collection': { acks_late: true, reject_on_worker_lost: true, soft_time_limit: 650, time_limit: 660 },
  'crm_domain.run_schedules': { soft_time_limit: 540, time_limit: 570 },
  'crm_domain.sample_api_quota': { soft_time_limit: 25, time_limit: 30 },
  'crm_domain.run_one_schedule': { max_retries: 12 },
  'crm_domain.publish_scheduled_collection': { max_retries: 12 },
  'rewards_domain.sync_rankings': { soft_time_limit: 110, time_limit: 120 },
}

/** Thrown for a task name the registry does not know (Celery: "Received unregistered task"). */
export class UnregisteredTask extends Error {
  constructor(readonly task: string) { super(`Received unregistered task of type '${task}'.`); this.name = 'NotRegistered' }
}

/** Look a task up and call it with the message args (task(*args)). */
export async function dispatch(registry: Registry, task: string, args: unknown[] = []): Promise<unknown> {
  const fn = Object.prototype.hasOwnProperty.call(registry, task) ? registry[task] : undefined
  if (!fn) throw new UnregisteredTask(task)
  return await fn(...args)
}

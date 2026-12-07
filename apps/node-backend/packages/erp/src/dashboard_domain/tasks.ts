// Port of dashboard_domain/tasks.py (Celery beat: dashboard_domain.emit_deadline_notifications every 15 minutes,
// dashboard_domain.purge_expired_data daily).
import { currentDb, now } from '@mrerp/core'
import { delete_stored_file } from '../config/file_storage.js'
import { Kind } from './models.js'
import { notify, retention_cutoff } from './services.js'

/** Celery task names (shared_task(name=...)). */
export const TASK_NAMES = {
  emit_deadline_notifications: 'dashboard_domain.emit_deadline_notifications',
  purge_expired_data: 'dashboard_domain.purge_expired_data',
} as const

export async function emit_deadline_notifications(): Promise<void> {
  const current = now()
  const soon = new Date(current.getTime() + 24 * 3600_000)
  // Task.objects.filter(due_at__lte=soon, status__in=[IN_PROGRESS, REWORK]); Meta.ordering ["status", "due_at"].
  const tasks = (await currentDb().query<{ uuid: string; title: string; overdue: boolean; due_date: string; assignee_id: string }>(
    // task.due_at.date(): Django returns aware datetimes in UTC.
    `SELECT uuid, title, assignee_id, due_at < $2 AS overdue, ((due_at AT TIME ZONE 'UTC')::date)::text AS due_date FROM task_domain_task
     WHERE due_at <= $1 AND status IN ('in_progress', 'rework') ORDER BY status ASC, due_at ASC`, [soon, current])).rows
  for (const task of tasks) {
    const overdue = task.overdue
    const dueDate = task.due_date
    await notify({
      recipient: { uuid: task.assignee_id },
      kind: Kind.TASK,
      title: overdue ? 'Công việc đã quá hạn' : 'Công việc sắp đến hạn',
      body: task.title,
      target_type: 'task',
      target_uuid: task.uuid,
      deduplication_key: `task-deadline:${task.uuid}:${overdue ? 'overdue' : dueDate}`,
    })
  }
}

export async function purge_expired_data(): Promise<void> {
  const db = currentDb()
  const cutoff = retention_cutoff()
  await db.query('DELETE FROM dashboard_domain_notification WHERE created_at < $1', [cutoff])
  // PostAttachment (Meta.ordering ["created_at"]) then TaskAttachment.
  for (const [table, order] of [['feed_domain_postattachment', 'created_at'], ['task_domain_taskattachment', 'created_at']] as const) {
    const expired = (await db.query<{ uuid: string; storage_key: string }>(
      `SELECT uuid, storage_key FROM ${table} WHERE deleted_at < $1 ORDER BY ${order} ASC`, [cutoff])).rows
    for (const attachment of expired) {
      await delete_stored_file(attachment.storage_key)
      await db.query(`DELETE FROM ${table} WHERE uuid = $1`, [attachment.uuid])
    }
  }
}

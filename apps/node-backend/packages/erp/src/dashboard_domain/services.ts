// Port of dashboard_domain/services.py.
import { randomUUID } from 'node:crypto'
import { currentDb, now } from '@mrerp/core'
import type { Notification } from './models.js'

/** Anything with the Employee primary key (an Employee row). */
export interface Recipient { uuid: string }

const pyHead = (s: string, n: number) => Array.from(s).slice(0, n).join('')
const isIntegrityError = (e: unknown): boolean => typeof (e as any)?.code === 'string' && (e as any).code.startsWith('23')

/**
 * notify(*, recipient, kind, title, body, target_type, target_uuid=None, deduplication_key=None).
 * Returns the created Notification, or null when muted (social kinds) or the deduplication key already exists.
 * ON CONFLICT keeps an enclosing transaction usable (Django's IntegrityError path returns None the same way).
 */
export async function notify(o: {
  recipient: Recipient; kind: string; title: string; body: string; target_type: string
  target_uuid?: string | null; deduplication_key?: string | null
}): Promise<Notification | null> {
  const db = currentDb()
  if (o.kind === 'feed' || o.kind === 'recognition') {
    const pref = (await db.query<{ social_notifications_enabled: boolean }>(
      'SELECT social_notifications_enabled FROM preferences_domain_notificationpreference WHERE employee_id = $1 ORDER BY id LIMIT 1',
      [o.recipient.uuid])).rows[0]
    if (pref !== undefined && !pref.social_notifications_enabled) return null
  }
  try {
    const r = await db.query<Notification>(
      `INSERT INTO dashboard_domain_notification (uuid, kind, title, body, target_type, target_uuid, deduplication_key, read_at, created_at, recipient_id)
       VALUES ($1, $2, $3, $4, $5, $6, $7, NULL, $8, $9) ON CONFLICT (deduplication_key) DO NOTHING RETURNING *`,
      [randomUUID(), o.kind, o.title, pyHead(o.body, 500), o.target_type, o.target_uuid ?? null, o.deduplication_key ?? null, now(), o.recipient.uuid])
    return r.rows[0] ?? null
  } catch (e) {
    if (isIntegrityError(e)) return null
    throw e
  }
}

/** notify_many(*, recipients, kind, title, body, target_type, target_uuid=None, key_prefix=None) */
export async function notify_many(o: {
  recipients: Iterable<Recipient> | Promise<Iterable<Recipient>>; kind: string; title: string; body: string; target_type: string
  target_uuid?: string | null; key_prefix?: string | null
}): Promise<void> {
  for (const recipient of await o.recipients) {
    await notify({
      recipient,
      kind: o.kind,
      title: o.title,
      body: o.body,
      target_type: o.target_type,
      target_uuid: o.target_uuid ?? null,
      deduplication_key: o.key_prefix ? `${o.key_prefix}:${recipient.uuid}` : null,
    })
  }
}

/** retention_cutoff(): now - 30 days. */
export function retention_cutoff(): Date {
  return new Date(now().getTime() - 30 * 86_400_000)
}

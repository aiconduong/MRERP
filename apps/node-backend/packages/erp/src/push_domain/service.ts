// ADR-0184: notifications on the phone's lock screen. The bell's table is the queue: every notification, whichever
// module wrote it, is picked up here once its transaction has committed, so no module has to know about phones.
import { createCipheriv, createDecipheriv, createHash, randomBytes } from 'node:crypto'
import { currentDb, httpFetch, now } from '@mrerp/core'
import { settings } from '../config/settings.js'
import { type ServerKey, encrypt, newServerKey, vapidHeader } from './webpush.js'

/** What a person can switch on or off for the phone; the bell in the ERP always keeps everything. */
export const PUSH_GROUPS = ['requests', 'clock', 'work', 'feed', 'docs'] as const
export type PushGroup = typeof PUSH_GROUPS[number]
export const DEFAULT_GROUPS: PushGroup[] = ['requests', 'clock', 'work']

const BY_KIND: Record<string, PushGroup> = {
  leave: 'requests', approval: 'requests', recruitment: 'requests', attendance: 'clock',
  task: 'work', goal: 'work', calendar: 'work', report: 'work', performance: 'work',
  feed: 'feed', recognition: 'feed', reward: 'feed', document: 'docs',
}
/** null = always sent (account and security, private messages, being named with "@" on Bảng tin or a wall). A bill waiting to be paid is work to do, not a star given. */
export const group_of = (n: { kind: string; target_type: string; deduplication_key?: string | null }): PushGroup | null =>
  n.deduplication_key?.startsWith('feed-mention:') ? null : n.target_type === 'reward_redemption' ? 'requests' : n.target_type === 'feedback' ? 'work' : BY_KIND[n.kind] ?? null

// ---------------------------------------------------------------- the server's key
const sealKey = () => createHash('sha256').update(settings().SECRET_KEY + ':push-key', 'utf8').digest()
function seal(value: string): string {
  const iv = randomBytes(12), c = createCipheriv('aes-256-gcm', sealKey(), iv)
  const body = Buffer.concat([c.update(value, 'utf8'), c.final()])
  return Buffer.concat([iv, c.getAuthTag(), body]).toString('base64')
}
function unseal(value: string): string {
  const b = Buffer.from(value, 'base64'), d = createDecipheriv('aes-256-gcm', sealKey(), b.subarray(0, 12))
  d.setAuthTag(b.subarray(12, 28))
  return Buffer.concat([d.update(b.subarray(28)), d.final()]).toString('utf8')
}

/** Made once, on first use. If MRERP_SECRET_KEY changes it is made again and phones re-register when the ERP is opened. */
export async function server_key(): Promise<ServerKey> {
  const db = currentDb()
  const read = async () => (await db.query<{ public_key: string; private_key_sealed: string }>('SELECT public_key, private_key_sealed FROM push_domain_key WHERE id = 1')).rows[0]
  const row = await read()
  if (row) {
    try { return { publicKey: row.public_key, privatePem: unseal(row.private_key_sealed) } } catch {
      await db.query('DELETE FROM push_domain_key WHERE id = 1 AND public_key = $1', [row.public_key])
    }
  }
  const made = newServerKey()
  await db.query('INSERT INTO push_domain_key (id, public_key, private_key_sealed) VALUES (1, $1, $2) ON CONFLICT (id) DO NOTHING', [made.publicKey, seal(made.privatePem)])
  const saved = (await read())!
  return { publicKey: saved.public_key, privatePem: unseal(saved.private_key_sealed) }
}

// ---------------------------------------------------------------- sending
interface Outgoing { uuid: string; kind: string; target_type: string; deduplication_key: string | null; title: string; body: string; push_groups: string[] | null; device: string; endpoint: string; p256dh: string; auth: string }

/** SQL: changes when the password changes, so a lost phone stops receiving as soon as the password is changed. */
export const AUTH_MARK_SQL = "encode(sha256(convert_to(u.password, 'UTF8')), 'hex')"

async function deliver(o: Outgoing, key: ServerKey): Promise<void> {
  const subject = settings().CSRF_TRUSTED_ORIGINS.find(v => v.startsWith('https://')) ?? 'https://localhost'
  const message = Buffer.from(JSON.stringify({ uuid: o.uuid, title: o.title, body: o.body }), 'utf8')
  for (let attempt = 1; ; attempt++) {
    let status = 0
    try {
      const r = await httpFetch(o.endpoint, {
        method: 'POST', redirect: 'manual', signal: AbortSignal.timeout(10_000), body: new Uint8Array(encrypt(message, o.p256dh, o.auth)),
        headers: { Authorization: vapidHeader(o.endpoint, key, subject, now()), 'Content-Encoding': 'aes128gcm', 'Content-Type': 'application/octet-stream', TTL: '86400', Urgency: 'high' },
      })
      status = r.status
      await r.body?.cancel().catch(() => {})
    } catch { /* network: tried once more below */ }
    if (status >= 200 && status < 300) return
    // The person removed the app or blocked notifications.
    if (status === 404 || status === 410) { await currentDb().query('DELETE FROM push_domain_device WHERE uuid = $1', [o.device]); return }
    if (attempt === 2 || (status >= 400 && status < 500 && status !== 429)) { console.error('push not delivered', new URL(o.endpoint).hostname, status); return }
  }
}

/**
 * One pass: take the notifications nobody has looked at yet and send them to their owners' phones. Each is taken once
 * (SKIP LOCKED), so two API processes never send twice. Older than 10 minutes (the server was down) stay in the bell only.
 */
export async function send_pending(): Promise<number> {
  const db = currentDb(), at = now()
  const taken = (await db.query<{ uuid: string }>(
    `UPDATE dashboard_domain_notification SET pushed_at = $1 WHERE uuid IN (
       SELECT uuid FROM dashboard_domain_notification WHERE pushed_at IS NULL AND created_at > $2 ORDER BY created_at LIMIT 200 FOR UPDATE SKIP LOCKED)
     RETURNING uuid`, [at, new Date(at.getTime() - 10 * 60_000)])).rows.map(r => r.uuid)
  if (!taken.length) return 0
  const rows = (await db.query<Outgoing>(
    `SELECT n.uuid, n.kind, n.target_type, n.deduplication_key, n.title, n.body, p.push_groups, d.uuid AS device, d.endpoint, d.p256dh, d.auth
     FROM dashboard_domain_notification n
     JOIN push_domain_device d ON d.employee_id = n.recipient_id AND d.created_at <= n.created_at
     JOIN people_domain_employee e ON e.uuid = n.recipient_id AND e.employment_status IN ('probation', 'official')
     JOIN auth_user u ON u.id = e.identity_user_id AND u.is_active AND ${AUTH_MARK_SQL} = d.auth_mark
     LEFT JOIN preferences_domain_notificationpreference p ON p.employee_id = n.recipient_id
     WHERE n.uuid = ANY($1::uuid[]) AND n.read_at IS NULL ORDER BY n.created_at`, [taken])).rows
    .filter(r => { const g = group_of(r); return g === null || (r.push_groups ?? DEFAULT_GROUPS).includes(g) })
  if (!rows.length) return 0
  const key = await server_key()
  for (let i = 0; i < rows.length; i += 10) await Promise.all(rows.slice(i, i + 10).map(r => deliver(r, key)))
  return rows.length
}

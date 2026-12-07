// Port of leave_domain/source_retention.py: expire private attendance source files, retaining attendance and version history.
import { randomUUID } from 'node:crypto'
import { existsSync, statSync, unlinkSync } from 'node:fs'
import path from 'node:path'
import { atomic, currentConfig, currentDb, now as tzNow } from '@mrerp/core'
import type { TeamAttendancePublication } from './models.js'

export const MONTHS = 3
const OFFSET_MS = 7 * 60 * 60 * 1000 // TIME_ZONE Asia/Bangkok

function toDate(v: string | Date): Date {
  if (v instanceof Date) return v
  const m = /^(\d{4}-\d{2}-\d{2})[ T](\d{2}:\d{2}:\d{2})(?:\.(\d{1,6}))?(Z|[+-]\d{2}(?::?\d{2})?)?$/.exec(v.trim())
  if (!m) return new Date(v)
  let tz = m[4] ?? 'Z'
  if (/^[+-]\d{2}$/.test(tz)) tz += ':00'
  return new Date(`${m[1]}T${m[2]}.${(m[3] ?? '').padEnd(3, '0').slice(0, 3)}${tz}`)
}

type Dated = Pick<TeamAttendancePublication, 'published_at' | 'created_at'> | { published_at: string | Date | null; created_at: string | Date }

/** published_at (or created_at) plus three calendar months in local time, the day clamped to the month's end. */
export function expires_at(item: Dated): Date {
  const start = toDate((item.published_at || item.created_at) as string | Date)
  const local = new Date(start.getTime() + OFFSET_MS)
  const index = local.getUTCFullYear() * 12 + local.getUTCMonth() + MONTHS
  const year = Math.floor(index / 12), month = (index % 12) + 1
  const last = new Date(Date.UTC(2000 + (year % 400), month, 0)).getUTCDate()
  const day = Math.min(local.getUTCDate(), last)
  const t = new Date(0)
  t.setUTCFullYear(year, month - 1, day)
  t.setUTCHours(local.getUTCHours(), local.getUTCMinutes(), local.getUTCSeconds(), local.getUTCMilliseconds())
  return new Date(t.getTime() - OFFSET_MS)
}

export function source_available(item: Dated & { file_deleted_at: string | Date | null }, now: Date | null = null): boolean {
  return !item.file_deleted_at && expires_at(item).getTime() > (now ?? tzNow()).getTime()
}

export function retained_preview(item: Pick<TeamAttendancePublication, 'preview'>): Record<string, any> {
  return Object.fromEntries(Object.entries(item.preview ?? {}).filter(([key]) => key === 'monthly_grid' || key === 'attendance_notice'))
}

/** settings.MEDIA_ROOT (MRERP_MEDIA_ROOT, default <app>/media). */
export function media_root(): string {
  const cfg = (() => { try { return currentConfig<any>() } catch { return undefined } })()
  return cfg?.extra?.MRERP_MEDIA_ROOT ?? cfg?.mediaRoot ?? process.env.MRERP_MEDIA_ROOT ?? path.resolve('media')
}

export class PyValueError extends Error {}

export function source_path(key: string): string {
  if (!/^attendance-team\/[0-9a-f]{32}\.(?:png|jpg|jpeg|xlsx)$/.test(key)) throw new PyValueError('Invalid attendance source namespace.')
  const root = path.resolve(media_root())
  const target = path.resolve(root, key)
  const rel = path.relative(root, target)
  if (!rel || rel.startsWith('..') || path.isAbsolute(rel) || path.dirname(target) !== path.join(root, 'attendance-team')) {
    throw new PyValueError('Attendance source resolves outside its namespace.')
  }
  return target
}

export interface PurgeReport { expired: number; purged: number; bytes_removed: number; deferred_shared: number; failed: number }

export async function purge_expired_sources(o: { dry_run?: boolean; limit?: number; now?: Date | null } = {}): Promise<PurgeReport> {
  const dry_run = o.dry_run ?? false, limit = o.limit ?? 500
  const now = o.now ?? tzNow()
  // Three calendar months last at least 89 days. Check the exact calendar
  // expiry per item to handle Jan 31 -> Apr 30 and leap years correctly.
  const latest_candidate = new Date(now.getTime() - 89 * 86400000)
  const candidates = (await currentDb().query<{ uuid: string; board_id: string }>(
    `SELECT uuid, board_id FROM leave_domain_teamattendancepublication WHERE file_deleted_at IS NULL
       AND (published_at <= $1 OR (published_at IS NULL AND created_at <= $1))
     ORDER BY created_at LIMIT $2`, [latest_candidate, limit])).rows
  const report: PurgeReport = { expired: 0, purged: 0, bytes_removed: 0, deferred_shared: 0, failed: 0 }
  for (const { uuid: item_id, board_id } of candidates) {
    try {
      await atomic(async () => {
        const db = currentDb()
        // Match publish's lock order so cleanup cannot race a draft's
        // first publication, which starts a fresh retention window.
        if (!(await db.query('SELECT uuid FROM leave_domain_teamattendanceboard WHERE uuid = $1 FOR UPDATE', [board_id])).rows.length) {
          throw new Error('TeamAttendanceBoard matching query does not exist.')
        }
        const item = (await db.query<TeamAttendancePublication>('SELECT * FROM leave_domain_teamattendancepublication WHERE uuid = $1 FOR UPDATE', [item_id])).rows[0]
        if (!item) throw new Error('TeamAttendancePublication matching query does not exist.')
        if (source_available(item, now) || item.file_deleted_at) return
        report.expired += 1
        const others = (await db.query<TeamAttendancePublication>(
          'SELECT * FROM leave_domain_teamattendancepublication WHERE storage_key = $1 AND uuid <> $2', [item.storage_key, item.uuid])).rows
        if (others.some(other => source_available(other, now))) { report.deferred_shared += 1; return }
        const file = source_path(item.storage_key)
        const isFile = existsSync(file) && statSync(file).isFile()
        const size = isFile ? statSync(file).size : 0
        if (dry_run) return
        try { unlinkSync(file) } catch (e: any) { if (e?.code !== 'ENOENT') throw e }
        await db.query('UPDATE leave_domain_teamattendancepublication SET preview = $2, file_deleted_at = $3 WHERE uuid = $1',
          [item.uuid, JSON.stringify(retained_preview(item)), now])
        await db.query(
          `INSERT INTO people_domain_auditevent (uuid, actor_id, action, target_type, target_uuid, changes, correlation_id, created_at)
           VALUES ($1, NULL, 'attendance.source.expired', 'TeamAttendancePublication', $2, $3, $4, $5)`,
          [randomUUID(), String(item.uuid), JSON.stringify({ retention_months: MONTHS, file_bytes: size }), randomUUID(), tzNow()])
        report.purged += 1
        report.bytes_removed += size
      })
    } catch {
      report.failed += 1
      // logger.exception('Attendance source cleanup failed', extra={'publication_uuid': ...}): no file names or content.
      console.error(JSON.stringify({ logger: 'mrerp.attendance_retention', message: 'Attendance source cleanup failed', publication_uuid: String(item_id) }))
    }
  }
  return report
}

// people_domain.services.audit: one AuditEvent row; during view-as the acting Admin is named (ADR-0101).
import { randomUUID } from 'node:crypto'
import type { Ctx, Queryable } from '@mrerp/core'
import { actingAdmin } from './identity.js'

export async function audit(ctx: Ctx, opts: { db?: Queryable; actorId: number | null; action: string; targetType: string; targetUuid: string; changes?: Record<string, unknown> }) {
  const changes: Record<string, unknown> = { ...(opts.changes ?? {}) }
  const admin = actingAdmin(ctx)
  if (admin && !('acting_admin' in changes)) changes.acting_admin = admin
  const uuid = randomUUID()
  await (opts.db ?? ctx.db).query(
    `INSERT INTO people_domain_auditevent (uuid, actor_id, action, target_type, target_uuid, changes, correlation_id, created_at)
     VALUES ($1, $2, $3, $4, $5, $6, $7, now())`,
    [uuid, opts.actorId, opts.action, opts.targetType, opts.targetUuid, JSON.stringify(changes), randomUUID()])
  return uuid
}

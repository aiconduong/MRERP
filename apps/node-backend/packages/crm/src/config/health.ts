// Port of crm_config/health.py: readiness probe at /healthz/ (no authentication, no CRM middleware semantics).
import { type Ctx, currentDb, defineView, respond } from '@mrerp/core'

/** readiness(request): {"ready": bool}; 405 for other methods, 503 when the database does not answer SELECT 1. */
export async function readiness(request: Ctx) {
  if (!['GET', 'HEAD'].includes(request.method)) return respond(405, { ready: false })
  let ready: boolean
  try {
    const row = (await currentDb().query<{ v: number }>('SELECT 1 AS v')).rows[0]
    ready = row !== undefined && Number(row.v) === 1
  } catch {
    ready = false
  }
  return respond(ready ? 200 : 503, { ready }, { 'Cache-Control': 'no-store' })
}

/** A plain Django view: every method reaches readiness(), no DRF authentication or permissions. */
export const ReadinessView = defineView(
  { get: readiness, post: readiness, put: readiness, patch: readiness, delete: readiness },
  { auth: 'none', permissions: [] },
)

// crm_domain/automation_context.py — ERP context for background jobs, signed with the CRM automation key.
import { createHash, createPrivateKey, randomUUID, sign as signRaw } from 'node:crypto'
import { readFileSync } from 'node:fs'
import { currentDb, httpFetch } from '@mrerp/core'

export const PATH = '/api/v1/integrations/crm/automation-context/'
export const CONFIG_PATH = '/run/crm-automation/config.json'

const b64url = (buf: Buffer) => buf.toString('base64').replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '')

/** jwt.encode(payload, key, algorithm='EdDSA', headers={'kid': ...}) as PyJWT 2 lays it out (sorted header keys). */
export function encode_eddsa(payload: Record<string, unknown>, privateKeyPem: Buffer | string, kid: string): string {
  const header = { alg: 'EdDSA', kid, typ: 'JWT' }
  const input = `${b64url(Buffer.from(JSON.stringify(header)))}.${b64url(Buffer.from(JSON.stringify(payload)))}`
  const sig = signRaw(null, Buffer.from(input), createPrivateKey(privateKeyPem))
  return `${input}.${b64url(sig)}`
}

export async function automation_context(employee: unknown, team: unknown): Promise<any> {
  const config = JSON.parse(readFileSync(CONFIG_PATH, 'utf8'))
  // This approval is for the local Docker bridge only.
  if (config.origin !== 'http://backend:8000') throw new Error('Invalid automation origin')
  const raw = Buffer.from(JSON.stringify({ employee_uuid: String(employee), team_uuid: String(team) }))
  const issued = Math.floor(Date.now() / 1000) - 2
  const token = encode_eddsa({
    iss: 'mrecrm-automation', aud: 'mrerp-automation-context', iat: issued, exp: issued + 30,
    jti: randomUUID(),
    scope: 'crm:automation-context', method: 'POST', target: PATH,
    body_sha256: createHash('sha256').update(raw).digest('hex'),
  }, readFileSync(config.private_key_path), config.key_id)
  // NoRedirect + timeout=8: a redirect or any non-2xx answer is an error (urllib HTTPError).
  const response = await httpFetch(config.origin + PATH, {
    method: 'POST', body: raw, redirect: 'manual', signal: AbortSignal.timeout(8000),
    headers: { 'Content-Type': 'application/json', Authorization: 'Bearer ' + token },
  })
  if (response.status < 200 || response.status >= 300) throw new Error(`HTTP Error ${response.status}`)
  const data = Buffer.from(await response.arrayBuffer())
  if (data.length > 2_000_000) throw new Error('Context too large')
  const ctx = JSON.parse(data.toString('utf8'))
  const teams = new Set((ctx.teams as any[]).map(t => t.uuid))
  if (ctx.employee_uuid !== String(employee) || !['ceo', 'leader'].includes(ctx.role) || teams.size !== 1 || !teams.has(String(team))) {
    throw new Error('Context scope mismatch')
  }
  let mod: any = null
  try {
    mod = await import('./erp_ads_codes.js')
  } catch (e: any) {
    // an older worker image without the module skips it
    if (e?.code !== 'ERR_MODULE_NOT_FOUND') throw e
  }
  if (mod) await mod.sync_quietly(ctx) // ADR-0121
  return ctx
}

/** People who set this Team up in CRM, newest first (schedule, reads, CPQC rule, Webcake keys). */
export async function team_actors(team: unknown): Promise<string[]> {
  const db = currentDb()
  const t = String(team)
  const found: string[] = []
  const queries = [
    `SELECT s.actor_uuid::text AS a FROM crm_domain_campaignschedule s JOIN crm_domain_campaignconnection c ON c.uuid = s.connection_id WHERE c.team_uuid = $1`,
    `SELECT b.actor_uuid::text AS a FROM crm_domain_campaigncollection b JOIN crm_domain_campaignconnection c ON c.uuid = b.connection_id WHERE c.team_uuid = $1 ORDER BY b.created_at DESC LIMIT 20`,
    `SELECT actor_uuid::text AS a FROM crm_domain_webcakehistoryrun WHERE team_uuid = $1 ORDER BY created_at DESC LIMIT 20`,
    `SELECT actor_uuid::text AS a FROM crm_domain_cpqcpolicy WHERE team_uuid = $1 ORDER BY created_at DESC LIMIT 20`,
  ]
  for (const sql of queries) found.push(...(await db.query<{ a: string }>(sql, [t])).rows.map(r => r.a))
  const policies = (await db.query<{ policy: any }>('SELECT policy FROM crm_domain_webcakeemployeeconnection WHERE team_uuid = $1 LIMIT 200', [t])).rows
  for (const { policy } of policies) {
    if (policy && typeof policy === 'object' && !Array.isArray(policy) && policy.actor_uuid) found.push(String(policy.actor_uuid))
  }
  return [...new Set(found)]
}

/** ADR-0108: run as the person who set the job up; if they lost CEO/Leader rights for the Team (left, moved),
 * as another person who set this Team up and still has them. ERP decides every time; nobody new is granted. */
export async function team_automation(primary: unknown, team: unknown, limit = 6, fetch: ((actor: string, team: unknown) => any) | null = null): Promise<any> {
  const tried: string[] = []
  let error: unknown = null
  for (const actor of new Set([String(primary), ...await team_actors(team)])) {
    if (tried.length >= limit) break
    tried.push(actor)
    try {
      return await (fetch ?? automation_context)(actor, team)
    } catch (exc) { // ERP refused this person or was unreachable; try the next one
      error = exc
    }
  }
  throw error ?? new Error('No automation actor')
}

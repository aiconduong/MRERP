// Port of crm_domain/webcake_connections.py: local multi-account webhook credentials, restricted to explicit page
// bindings.
import { timingSafeEqual } from 'node:crypto'
import { isDict, pyLen, pyTruthy } from '../../../core/src/extra/crm-webcake-a-py.js'
import { authenticationFailed } from './webcake_api_configurations.js'

/** Modules not ported yet are loaded lazily, like Python does. */
const load = (name: string): Promise<any> => import(/* @vite-ignore */ `./${name}.js`)

/** hmac.compare_digest(a.encode(), b.encode()) */
function compare_digest(a: string, b: string): boolean {
  const x = Buffer.from(a, 'utf8'), y = Buffer.from(b, 'utf8')
  return x.length === y.length && timingSafeEqual(x, y)
}

export async function authenticated_config(config: Record<string, any>, authorization: string): Promise<Record<string, any>> {
  const { configured } = await load('webcake_page_access')
  if (await configured() && (config['dynamic_webhook_connections'] !== true
                             || (config['report_webhook'] ?? {})['enabled'] !== true)) {
    throw authenticationFailed('Cấu hình page chưa sẵn sàng.', 'page_access_unavailable')
  }
  if (config['dynamic_webhook_connections'] === true) {
    const { authenticate } = await load('webcake_dynamic')
    return authenticate(config, authorization)
  }

  const denied = (): never => { throw authenticationFailed('Không xác thực được kết nối.') }

  const connections = Object.prototype.hasOwnProperty.call(config, 'webhook_connections') ? config['webhook_connections'] : null
  if (connections === null || connections === undefined) {
    if (!Object.prototype.hasOwnProperty.call(config, 'token')) throw new Error("KeyError: 'token'")
    if (!compare_digest(authorization, 'Bearer ' + config['token'])) denied()
    return config
  }

  // Opt-in mode replaces the legacy credential; it must not remain a bypass.
  if (!Array.isArray(connections) || !connections.length) denied()
  const { page_configs } = await load('webcake_webhook')
  const pages: Record<string, any>[] = await page_configs(config)
  const by_id = new Map<unknown, Record<string, any>>()
  for (const p of pages) by_id.set(p['report_binding']['page_id'], p)
  if (by_id.size !== pages.length) denied()
  const used_ids = new Set<string>(), used_tokens = new Set<string>(), used_pages = new Set<string>()
  let selected: Record<string, any> | null = null
  for (const connection of connections) {
    if (!isDict(connection)) denied()
    const key = connection['id'], token = connection['token'], allowed = connection['page_ids']
    if (typeof key !== 'string' || !key || used_ids.has(key)
        || typeof token !== 'string' || pyLen(token) < 40 || used_tokens.has(token)
        || !Array.isArray(allowed) || !allowed.length
        || allowed.some(p => typeof p !== 'string' || !by_id.has(p))
        || new Set(allowed).size !== allowed.length || allowed.some(p => used_pages.has(p))) {
      denied()
    }
    used_ids.add(key); used_tokens.add(token); for (const p of allowed) used_pages.add(p)
    const matches = compare_digest(authorization, 'Bearer ' + token)
    if (matches && connection['enabled'] === true) selected = connection
  }
  if (selected === null) denied()
  const allowed_pages = (selected!['page_ids'] as string[]).map(p => by_id.get(p)!)
  if (allowed_pages.some(p => !pyTruthy(p['enabled']))) denied()
  const root = { ...allowed_pages[0], additional_pages: allowed_pages.slice(1) }
  return { ...config, report_webhook: root }
}

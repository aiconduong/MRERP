// Test harness for CRM modules: PGlite with the production CRM schema, the CRM middleware and a stubbed ERP
// context endpoint (what crm_domain tests did by patching identity.build_opener).
import { readFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import { type App, type Db, type Settings, createApp, pgliteDb, type Runtime, runWith, memoryCache } from '@mrerp/core'
import { type CrmConfig, crmDefaultPermissions, crmErrorBody, crmMiddleware, sessionBridge } from './identity.js'

const SCHEMA = fileURLToPath(new URL('../../../../schema/', import.meta.url))

export async function crmTestDb(): Promise<Db> {
  // Django test databases run the migrations: 0002_write_lock and 0024_webcake_durable_inbox seed WriteLock rows 1 and 2.
  return pgliteDb([readFileSync(SCHEMA + 'crm.sql', 'utf8'), readFileSync(SCHEMA + 'crm-page-owner.sql', 'utf8'), readFileSync(SCHEMA + 'crm-shopee.sql', 'utf8'), readFileSync(SCHEMA + 'crm-person-targets.sql', 'utf8'), readFileSync(SCHEMA + 'crm-camp-rules.sql', 'utf8'), readFileSync(SCHEMA + 'crm-inbox-version-index.sql', 'utf8'), 'INSERT INTO public.crm_domain_writelock (id) VALUES (1), (2) ON CONFLICT DO NOTHING;'])
}

/** A CRM context as ERP's /api/v1/integrations/crm/context/ returns it. */
export function context(over: Record<string, any> = {}) {
  return { role: 'ceo', employee_uuid: '00000000-0000-4000-8000-000000000001', display_name: 'CEO QA', teams: [], employees: [], ...over }
}

export interface CrmTestApp {
  app: App
  db: Db
  config: CrmConfig
  /** The ERP context the stub returns (null = ERP answers 403 not_authenticated). */
  erp: { context: any; rewards: any; calls: { url: string; method: string; headers: Record<string, string> }[] }
  /** Shared runtime (db, cache, config, now, fetch, enqueue); mutate now/fetch/enqueue in tests. */
  rt: Runtime
  /** Run ported functions directly (outside a request) with this runtime. */
  run<T>(fn: () => T): T
  request(method: string, url: string, body?: unknown, headers?: Record<string, string>): Promise<{ status: number; json: any; text: string; headers: Record<string, any> }>
}

export async function crmTestApp(registerModules: ((app: App, config: CrmConfig) => void)[], over: { config?: Partial<CrmConfig>; db?: Db } = {}): Promise<CrmTestApp> {
  const db = over.db ?? await crmTestDb()
  const erp = { context: context() as any, rewards: null as any, calls: [] as CrmTestApp['erp']['calls'] }
  const config: CrmConfig = {
    env: 'test', contextUrl: 'http://erp.test/api/v1/integrations/crm/context/', mrerpSessionCookieName: 'sessionid',
    mrerpCsrfCookieName: 'csrftoken', bridgeSigningConfigPath: '', contextEnrichers: [], extra: {},
    transport: async (url, init) => {
      erp.calls.push({ url, ...init })
      const body = url.endsWith('/rewards-context/') ? erp.rewards : erp.context
      return body ? { status: 200, body: structuredClone(body) } : { status: 403, body: { code: 'not_authenticated', detail: 'x' } }
    },
    ...over.config,
  }
  const settings: Settings = { env: 'test', secretKey: 'crm-test', trustProxyHeaders: false, allowedHosts: [], csrfTrustedOrigins: [], sessionCookieName: 'crm-unused', csrfCookieName: 'crm-unused', secureCookies: false }
  const rt: Runtime = { db, cache: memoryCache(), config, enqueue: () => {} }
  const app = createApp({ settings, db, middleware: crmMiddleware(config), authenticate: sessionBridge, errorBody: crmErrorBody, defaultPermissions: crmDefaultPermissions, runtime: rt })
  for (const r of registerModules) r(app, config)
  await app.fastify.ready()
  return {
    app, db, config, erp, rt, run: fn => runWith(rt, fn),
    async request(method, url, body, headers = {}) {
      const isJson = body !== undefined && !Buffer.isBuffer(body) && typeof body !== 'string'
      const r = await app.fastify.inject({ method: method as any, url, headers: { host: 'testserver', cookie: 'sessionid=s; csrftoken=c', ...(isJson ? { 'content-type': 'application/json' } : {}), ...headers }, payload: isJson ? JSON.stringify(body) : (body as any) })
      let json: any
      try { json = JSON.parse(r.body) } catch { json = undefined }
      return { status: r.statusCode, json, text: r.body, headers: r.headers }
    },
  }
}

// Dùng bởi rehearse.sh STAGE=compare: in cây route GET của erp-api / crm-api bản Node.
// Liệt kê đường dẫn GET của ERP và CRM bản Node (không mở cổng, không truy vấn CSDL).
const which = process.argv[2]
const routes: string[] = []
const { createApp } = await import('@mrerp/core')
const orig = createApp
let app: any
if (which === 'erp') {
  process.env.MRERP_DB_ENGINE = 'postgres'; process.env.MRERP_IDENTITY_MODE = 'native'; process.env.MRERP_MOCK_IDENTITY = 'false'
  const { get_wsgi_application } = await import('/srv/packages/erp/src/config/wsgi.ts' as any)
  app = await get_wsgi_application()
} else {
  const crm = await import('@mrerp/crm')
  app = orig({ settings: { env: 'development', secretKey: 'x', trustProxyHeaders: false, allowedHosts: ['*'], csrfTrustedOrigins: [], sessionCookieName: 'a', csrfCookieName: 'b', secureCookies: false }, db: {} as any, middleware: crm.crmMiddleware({ env: 'development', contextUrl: 'http://backend:8000/api/v1/integrations/crm/context/', extra: {}, contextEnrichers: [] } as any), authenticate: crm.sessionBridge })
  for (const r of crm.modules) r(app, { contextEnrichers: [], extra: {} } as any)
}
const f = app.fastify ?? app
f.addHook?.('onRoute', () => {})
await f.ready()
console.log(f.printRoutes({ commonPrefix: false, includeHooks: false }))
process.exit(0)

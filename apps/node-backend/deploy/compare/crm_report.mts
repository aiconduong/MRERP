// Chạy trong container CRM Node nháp: cùng việc với crm_report.py (report_cpqc từng Team, kỳ FROM..TO). Đọc ngữ cảnh CEO từ stdin.
import { runWith, memoryCache } from '/srv/packages/core/src/index.ts'
import { crmProduct } from '/srv/services/workers/src/products.ts'
const s = crmProduct()
const ctx = JSON.parse(process.env.CTX!)
const out: Record<string, any> = {}
await runWith({ db: s.db, cache: memoryCache(), config: s.config, enqueue: async () => {} } as any, async () => {
  const { unrestricted } = await import('/srv/packages/crm/src/domain/history_access.ts')
  const { with_google_units } = await import('/srv/packages/crm/src/domain/ads_units.ts')
  const { report_cpqc } = await import('/srv/packages/crm/src/domain/cpqc.ts')
  ctx.history_unrestricted = unrestricted(ctx)
  try { await with_google_units(ctx) } catch { /* như Python */ }
  for (const team of ctx.teams.map((t: any) => t.uuid)) {
    try {
      out[team] = await report_cpqc({ report_source: 'facebook_sheet', from: process.env.FROM, to: process.env.TO, team }, ctx)
    } catch (e: any) { out[team] = { error: e?.name, detail: String(e?.message).slice(0, 200) } }
  }
})
const sortKeys = (v: any): any => Array.isArray(v) ? v.map(sortKeys) : v && typeof v === 'object' ? Object.fromEntries(Object.keys(v).sort().map(k => [k, sortKeys(v[k])])) : v
process.stdout.write(JSON.stringify(sortKeys(out)), () => process.exit(0))
